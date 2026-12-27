// 整单快照建单；金额由服务端核定，付款后才进入 TOS 自有厨房。
const { USE_MOCK, LOGIN_PILOT, PAYMENT_PILOT, FORMAL_CHECKOUT } = require('../config');
const { request } = require('../utils/request');
const mock = require('../mock/order');

// 后端统一状态(order_status) → 顾客端步骤文字（pages/order 的 STEPS 用同一套）
// 状态文案走 i18n（顾客切英文时整页都要英文）
function statusCn(s) {
  const { t } = require('../utils/i18n');
  const map = {
    pending: 'step_placed', paid: 'st_paid', making: 'step_making',
    ready: 'step_serving', done: 'step_done',
    cancelled: 'st_cancelled', refunded: 'st_refunded'
  };
  return t(map[String(s || '').toLowerCase()] || 'step_placed');
}

// Read-only projection. Payment, POS receipts and refunds are independent facts.
// These optional fields are not yet published by the production customer API.
function businessStatus(o) {
  const { t } = require('../utils/i18n');
  const isPos = o.fulfillment_target === 'meituan_pos';
  const refund = String(o.refund_status || 'none').toLowerCase();
  const hasRefund = refund !== 'none';
  const payment = String(o.payment_status || '').toLowerCase();
  const refunded = refund === 'refunded' || refund === 'success' || payment === 'refunded';
  const refundActive = hasRefund || refunded;
  const rows = [];
  let headline = '';
  let needsPolling = false;
  const row = (id, label, value) => rows.push({ id, label: t(label), text: t(value) });
  const lookup = (map, value, fallback = 'biz_unknown') =>
    typeof value === 'string' && Object.prototype.hasOwnProperty.call(map, value) ? map[value] : fallback;
  if (isPos || refundActive) {
    row('payment', 'biz_payment', lookup({
      paid: 'st_paid', unpaid: 'biz_unpaid', pending: 'biz_pending',
      refunded: 'st_refunded', failed: 'biz_failed', closed: 'biz_closed'
    }, payment));
  }
  if (isPos) {
    const accepted = o.pos_order_status === 'ACCEPTED';
    row('pos_order', 'biz_pos_order', lookup({
      NOT_SUBMITTED: 'biz_not_submitted', PENDING: 'biz_pending', ACCEPTED: 'biz_accepted',
      UNKNOWN: 'biz_unknown', NEEDS_REVIEW: 'biz_review', FAILED: 'biz_failed', CANCELLED: 'st_cancelled'
    }, o.pos_order_status));
    row('pos_settlement', 'biz_pos_settlement', lookup({
      NOT_STARTED: 'biz_not_started', PENDING: 'biz_pending', SETTLED: 'biz_settled',
      UNKNOWN: 'biz_unknown', NEEDS_REVIEW: 'biz_review', FAILED: 'biz_failed'
    }, o.pos_settlement_status));
    // Neither a legacy order status nor SIMULATED proves POS acceptance.
    headline = payment === 'paid'
      ? t(accepted ? 'biz_accepted' : 'biz_paid_waiting')
      : t(payment === 'unpaid' ? 'biz_unpaid' : 'biz_unknown');
    needsPolling = !['ACCEPTED', 'CANCELLED', 'FAILED'].includes(o.pos_order_status)
      || !['SETTLED', 'FAILED'].includes(o.pos_settlement_status);
  }
  if (refundActive) {
    const key = refunded ? 'biz_refund_success' : lookup({
      pending: 'biz_refund_pending', refunding: 'biz_refund_processing',
      processing: 'biz_refund_processing', failed: 'biz_refund_failed'
    }, refund, 'biz_refund_unknown');
    row('refund', 'biz_refund', key);
    headline = t(key);
    needsPolling = needsPolling || (!refunded && refund !== 'failed');
    if (isPos) {
      const compensation = o.pos_compensation_status;
      row('pos_compensation', 'biz_pos_compensation', lookup({
        NOT_REQUIRED: 'biz_not_required', PENDING: 'biz_pending', SUCCEEDED: 'biz_compensated',
        FAILED: 'biz_failed', UNKNOWN: 'biz_unknown'
      }, compensation));
      const compensated = ['NOT_REQUIRED', 'SUCCEEDED'].includes(compensation);
      if (refunded && !compensated) headline = t('biz_refunded_pos_pending');
      needsPolling = needsPolling || !compensated;
    }
  }
  return { isPos, rows, headline, needsPolling, refundActive, refunded };
}

function fmtTime(iso) {
  if (!iso) return '';
  return String(iso).replace('T', ' ').slice(5, 16);   // 07-28 18:30
}

// New contracts use integer fen; legacy yuan is display-only compatibility.
function amountYuan(o) {
  if (o.total_fen != null) {
    if (!Number.isSafeInteger(o.total_fen) || o.total_fen < 0 || (o.currency && o.currency !== 'CNY')) return null;
    return o.total_fen / 100;
  }
  if (o.total == null || o.total === '') return null;
  const amount = Number(o.total);
  return Number.isFinite(amount) && amount >= 0 ? amount : null;
}
function summarize(items) {
  if (!items || !items.length) return '';
  const { dishName, isEn } = require('../utils/i18n');
  const sep = isEn() ? ', ' : '、';
  return items.map(i => `${dishName(i)} ×${i.quantity || i.qty || 1}`).join(sep);
}
function legacyReceipt(o, business) {
  return require('../utils/order-receipt').legacy({...o,id:o.order_id,
    status:business.headline || statusCn(o.order_status),business,
    time:require('../utils/order-time').display(o.created_at) || fmtTime(o.created_at),
    table:o.table_number?{label:o.table_number}:null,total_amount:amountYuan(o)},require('../utils/i18n').isEn());
}

// One immutable snapshot, no shared cart mutations.
async function createOrder(payload, onCreated) {
  if (LOGIN_PILOT) return Promise.reject({ statusCode: 503, data: { error: 'CUSTOMER_LOGIN_ONLY' } });

  if (USE_MOCK && !PAYMENT_PILOT) return mock.createOrder(payload);

  if (!require('../utils/pending-checkout').validRequestId(payload.request_id)) {
    throw { orderNotCreated: true, userMessage: '缺少有效下单编号，请重新打开结算页' };
  }

  const snapshotUtil = require('../utils/checkout-snapshot');
  const snapshot = payload.snapshot ? snapshotUtil.validate(payload.snapshot) : snapshotUtil.build(payload);
  if (PAYMENT_PILOT) {
    try {
      const pilot = require('../utils/payment-pilot');
      pilot.assertSnapshot(snapshot);
      const token = require('../utils/auth').getToken();
      await pilot.refresh();
      if (!pilot.allowed() || token !== require('../utils/auth').getToken()) throw { userMessage: '内测权限已变化，请刷新后重试' };
    } catch (error) { throw { ...error, orderNotCreated: true }; }
  }
  const r = await request({
    url: '/api/order/cart/confirm', method: 'POST',
    data: { request_id: payload.request_id, ...snapshot }
  });
  if (!r || r.success === false || (r.request_id != null && r.request_id !== payload.request_id)) {
    throw { userMessage: '原下单结果待核对，请勿重复提交' };
  }
  const orderId = r && r.order_id;
  if (!orderId) throw new Error('下单失败：没拿到单号');
  // Persist the reference before any optional detail request or payment attempt.
  if (onCreated) onCreated(orderId);
  // 4) 补拉一次详情。⚠️ 单已建成,详情拉不到不算失败——金额退回用确认接口给的,
  //    否则误报"下单失败"会诱导顾客重下,产生重复真单
  let o = {};
  try {
    const dr = await request({ url: '/api/order/' + orderId + '/detail' });
    o = dr && dr.order && String(dr.order.order_id) === String(orderId) ? dr.order : {};
  } catch (e) { /* 忽略,轮询页会再拉 */ }
  return {
    order_id: orderId,
    total_amount: amountYuan(o.total_fen != null ? o : r.total_fen != null ? r : o.total != null ? o : r),
    payment_status: o.payment_status || 'unpaid',
    refund_status: o.refund_status || r.refund_status || 'none',
    order_status: o.order_status || r.order_status,
    points_used: (r && r.points_used) || 0,
    points_message: (r && r.points_message) || ''
  };
}

function getOrderCreation(requestId) {
  if (LOGIN_PILOT) return Promise.reject({ statusCode: 503, data: { error: 'CUSTOMER_LOGIN_ONLY' } });
  if (!require('../utils/pending-checkout').validRequestId(requestId)) {
    return Promise.reject({ userMessage: '原下单编号无效，请联系店员' });
  }
  return request({ url: '/api/order/cart/confirm-result', data: { request_id: requestId } });
}

// 订单状态（轮询用）：GET /api/order/:id/detail
function getOrder(id) {
  if (LOGIN_PILOT) return Promise.reject({ statusCode: 503, data: { error: 'CUSTOMER_LOGIN_ONLY' } });

  if (USE_MOCK && !PAYMENT_PILOT) return mock.getOrder(id).then(o=>o?{...o,receipt:require('../utils/order-receipt').legacy(o,require('../utils/i18n').isEn())}:null);
  return request({ url: '/api/order/' + id + '/detail' }).then(r => {
    const o = (r && r.order) || null;
    if (!o) return null;
    const business = businessStatus(o);
    return {
      id: o.order_id,
      status: business.headline || statusCn(o.order_status),
      business,
      receipt:legacyReceipt(o,business),
      rawStatus: String(o.order_status || '').toLowerCase(),
      payment_status: o.payment_status,
      refund_status: o.refund_status,
      items: (o.items || []).map(it => ({
        name: require('../utils/i18n').dishName(it),
        qty: it.quantity || it.qty || 1,
        unit_price: it.price != null ? it.price : (it.unit_price || 0),
        modifiers: []
      })),
      total_amount: amountYuan(o),
      discount: o.discount || 0,
      points_used: o.points_used || 0,
      table: o.table_number ? { label: o.table_number } : null
    };
  });
}

// 我的订单列表：GET /api/order/history
function getOrders() {
  if (FORMAL_CHECKOUT && !PAYMENT_PILOT) return getFormalOrdersPage().then(r=>r.orders);
  if (LOGIN_PILOT) return Promise.reject({ statusCode: 503, data: { error: 'CUSTOMER_LOGIN_ONLY' } });

  if (USE_MOCK && !PAYMENT_PILOT) return mock.getOrders().then(rows=>rows.map(o=>({...o,receipt:require('../utils/order-receipt').legacy(o,require('../utils/i18n').isEn())})));
  return request({ url: '/api/order/history', data: { limit: 20 } }).then(r => {
    const orders = (r && r.orders) || [];
    return orders.map(o => {
      const business = businessStatus(o);
      return {
        id: o.order_id,
        table: o.table_number ? { label: o.table_number } : null,
        total_amount: amountYuan(o),
        status: business.headline || statusCn(o.order_status),
        business,
        receipt:legacyReceipt(o,business),
        payment_status: o.payment_status,
        rawStatus: String(o.order_status || '').toLowerCase(),
        time: fmtTime(o.created_at),
        summary: summarize(o.items)
      };
    });
  });
}

// 「支付」按钮：真订单模式下不动钱——单子保持待支付，店员 POS 收款后自动流转。
// （真微信支付接入后，这里换成 wx.requestPayment，见 checkout._wxPay）
function mockPay(id) {
  if (PAYMENT_PILOT) return Promise.reject({ statusCode: 503, data: { error: 'PAYMENT_PILOT_ROUTE_BLOCKED' } });
  if (LOGIN_PILOT) return Promise.reject({ statusCode: 503, data: { error: 'CUSTOMER_LOGIN_ONLY' } });

  if (USE_MOCK) return mock.payOrder(id);
  return Promise.resolve({ ok: true });
}

// 真微信支付第一步：让服务端下预支付单（openid/金额/appid 全由服务端定，客户端不传）
// 返回 { need_payment, payment:{timeStamp,nonceStr,package,signType,paySign} }
// need_payment=false 表示服务端核实原单已付款；前端仍查原单，不把它当积分免付能力。
async function createPayment(orderId) {
  if (LOGIN_PILOT) return Promise.reject({ statusCode: 503, data: { error: 'CUSTOMER_LOGIN_ONLY' } });

  if (PAYMENT_PILOT) {
    const pilot = require('../utils/payment-pilot');
    const token = require('../utils/auth').getToken();
    await pilot.refresh();
    const detail = await request({ url: '/api/order/' + orderId + '/detail' });
    if (!pilot.allowed() || token !== require('../utils/auth').getToken()) throw { userMessage: '内测权限已变化，请查询原单' };
    if (!detail || detail.success !== true) throw { userMessage: '原测试订单待确认，请稍后查询' };
    pilot.assertOrder(detail.order, orderId);
  }
  return request({
    url: '/api/payment/miniprogram/create', method: 'POST',
    data: { order_id: orderId }
  });
}

function cancelOrder(orderId) {
  if (LOGIN_PILOT) return Promise.reject({ statusCode: 503, data: { error: 'CUSTOMER_LOGIN_ONLY' } });

  return request({ url: '/api/order/' + orderId, method: 'DELETE' });
}

// 支付后确认服务端已入账（微信回调偶尔慢几秒，这个接口自带补偿查询）
function queryPayment(orderId) {
  if (LOGIN_PILOT) return Promise.reject({ statusCode: 503, data: { error: 'CUSTOMER_LOGIN_ONLY' } });

  return request({ url: '/api/payment/query/' + orderId });
}

module.exports = { createOrder, getOrderCreation, getOrder, getOrders, mockPay, createPayment, cancelOrder, queryPayment };

// Formal history retains the authoritative quote and separate kitchen/refund states.
function formalSummary(o) {
  const state=require('../utils/formal-payment').state(o);
  const customer=require('../utils/customer-order-presentation').present(o,state);
  const compact=o.history_view==='summary-v1';
  const partial=customer.partial;
  const refundPolling=partial?partial.needsPolling:
    o.refund_status==='partial_refunded'?false:state.refundNeedsPolling || (!compact && state.settlementNeedsPolling);
  const time=require('../utils/order-time');
  const isTakeaway=!!(o.fulfillment && o.fulfillment.is_takeaway);
  const pickupCode=typeof o.pickup_blessing==='string' && o.pickup_blessing?o.pickup_blessing:typeof o.pickup_code==='string'?o.pickup_code:(o.fulfillment && o.fulfillment.pickup_code)||'';
  const pickupPoem=typeof o.pickup_poem==='string'?o.pickup_poem:'';
  const pickupStatus=o.pickup_status || (isTakeaway && (o.status==='completed' || o.order_status==='completed')?'completed':'');
  const takeawayNeedsPolling=pickupStatus?!['completed','cancelled','refunded'].includes(pickupStatus):(o.payment_status==='paid' || o.payment_status==='refunded' || !['cancelled','closed'].includes(o.status));
  return {id:o.order_id,isTakeaway,pickupCode,pickupPoem,pickupStatus,receipt:require('../utils/order-receipt').formal(o,state,customer,require('../utils/i18n').isEn()),table:{label:isTakeaway?'外带':o.fulfillment.table_number},total_amount:o.total_fen/100,status:customer.title,customerView:true,customerHint:compact && o.refund_status==='none'?'':customer.hint,rawStatus:o.order_status,payment_status:o.payment_status,refund_status:o.refund_status,time:time.display(o.created_at),paidTime:time.display(o.payment_time),
    summary:o.quote.items.map(i=>i.name+' ×'+i.quantity+' '+require('../utils/format').unitLabel(i.unit,require('../utils/i18n').isEn())+(i.selected_options.length?'（'+i.selected_options.map(p=>p.option_name).join(' / ')+'）':'')).join('、'),
    business:{rows:[{id:'payment',label:'支付',text:state.payment},{id:'kitchen',label:'门店',text:state.kitchen},{id:'refund',label:'退款',text:state.refund},...(state.bookkeeping?[{id:'bookkeeping',label:'记账',text:state.bookkeeping}]:[]),...(state.settlementReversal?[{id:'settlement_reversal',label:'门店账务',text:state.settlementReversal}]:[]),...(state.checkout?[{id:'checkout',label:'结账',text:state.checkout}]:[])],refundNeedsPolling:refundPolling,needsPolling:partial?partial.needsPolling:refundPolling || (!compact && (state.settlementNeedsPolling || (isTakeaway?takeawayNeedsPolling:!state.terminal))),refunded:o.payment_status==='refunded' || ['success','refunded'].includes(o.refund_status)}};
}
async function getFormalOrderSummary(id) {
  return formalSummary(await require('./formal-order').detail(id));
}
async function getFormalOrdersPage(options) {
  if (LOGIN_PILOT) throw {statusCode:503,data:{error:'CUSTOMER_LOGIN_ONLY'}};
  const page=await require('./formal-order').history({view:'summary',...options});
  return {orders:page.orders.map(formalSummary),next_cursor:page.next_cursor};
}
module.exports.getFormalOrdersPage=getFormalOrdersPage;
module.exports.getFormalOrderSummary=getFormalOrderSummary;
