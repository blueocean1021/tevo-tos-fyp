// 外带自提下单通道。
// Mock（config.TAKEAWAY_MOCK === true）时完全本地闭环；
// 关闭开关后走已上线生产接口 /api/shared/takeaway/*，失败时不做任何本地兜底。
const config = require('../config');
const { request } = require('../utils/request');

const ORDERS_KEY = 'tevo_takeaway_orders_v1';
const PICKUP_BLESSINGS = [
  { zh: '万事胜意', poem: '玉杵清寒捣玄霜\n一盏汀梵沁晚凉\n浮世尘嚣俱抛却\n独留幽韵满回廊' },
  { zh: '平安喜乐', poem: '满架蔷薇一院香\n晴窗轻乳泛茶光\n闲来莫道春归去\n且饮清欢岁月长' },
  { zh: '顺遂无虞', poem: '松风拂槛竹影斜\n半瓯新焙紫芽茶\n莫愁前路无知己\n自有清香伴晚霞' },
  { zh: '得偿所愿', poem: '云岫含烟细雨微\n翠芽初展露华肥\n浮生偷得半日静\n一缕幽香满袖归' },
  { zh: '岁岁常欢', poem: '素瓷盛玉映清晖\n细品幽兰暑气微\n但愿常怀今日兴\n年年花下共茶杯' },
  { zh: '吉庆有余', poem: '山泉沸雪起松涛\n一盏清茗兴致高\n莫问流光何处去\n闲情都在此中陶' },
  { zh: '心想事成', poem: '竹露滴清响玉阶\n茶烟轻袅入幽怀\n人间何必求多事\n一碗春风百念开' },
  { zh: '福履绥之', poem: '青瓷盏里浮新绿\n静听檐声细雨绵\n岁月悠长茶味远\n清欢常伴好人间' }
];
const MAX_LOCAL_ORDERS = 30;

function isMock() { return config.TAKEAWAY_MOCK === true; }

function assertNotPilot() {
  if (config.LOGIN_PILOT) {
    throw { statusCode: 503, data: { error: 'CUSTOMER_LOGIN_ONLY' } };
  }
}

function ownerId() {
  const user = require('../utils/auth').getUser();
  return user && user.id != null ? String(user.id) : 'guest';
}

function pad(n) { return String(n).padStart(2, '0'); }

function isoNow() {
  const d = new Date();
  const offset = -d.getTimezoneOffset();
  const sign = offset >= 0 ? '+' : '-';
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T` +
    `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}` +
    `${sign}${pad(Math.floor(Math.abs(offset) / 60))}:${pad(Math.abs(offset) % 60)}`;
}

function randomHex(length) {
  let out = '';
  for (let i = 0; i < length; i++) out += '0123456789abcdef'[Math.floor(Math.random() * 16)];
  return out;
}

// ---------- 本地 Mock 订单存储 ----------
function readStore() {
  try {
    const saved = wx.getStorageSync(ORDERS_KEY);
    return saved && saved.version === 1 && Array.isArray(saved.orders)
      ? { version: 1, orders: saved.orders } : { version: 1, orders: [] };
  } catch (_) { return { version: 1, orders: [] }; }
}

function writeStore(store) {
  const orders = store.orders
    .filter(order => order && typeof order.order_id === 'string')
    .sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at))
    .slice(0, MAX_LOCAL_ORDERS);
  try { wx.setStorageSync(ORDERS_KEY, { version: 1, orders }); } catch (_) { /* 演示数据允许写入失败 */ }
}

function nextOrderId(store) {
  const day = isoNow().slice(0, 10).replace(/-/g, '');
  const used = new Set(store.orders.map(order => order.order_id));
  for (let seq = 1; seq <= 9999; seq++) {
    const id = 'T' + day + String(seq).padStart(4, '0');
    if (!used.has(id)) return { id, seq };
  }
  return { id: 'T' + day + randomHex(4), seq: 1 };
}

function nextPickupCode(seq) {
  return PICKUP_BLESSINGS[(seq - 1) % PICKUP_BLESSINGS.length];
}

function displayLinesToItems(lines) {
  return (lines || []).map((line, index) => {
    const quantity = Number(line.qty) || 1;
    const unitFen = Math.round(Number(line.unitPrice || 0) * 100);
    return {
      key: String(index),
      id: line.menuItemId,
      name: line.name || '',
      name_en: line.nameEn || line.name_en || '',
      quantity,
      unit: line.unit || '',
      img: line.img || '',
      unit_fen: unitFen,
      line_total_cents: unitFen * quantity,
      selected_options: (line.modifiers || []).map(m => ({
        group: m.group || m.groupId || '',
        label: m.optionName || m.optionId || '',
        delta_cents: Math.round(Number(m.price || 0) * 100)
      }))
    };
  });
}

function mockQuote(lines) {
  const items = displayLinesToItems(lines);
  const totalFen = items.reduce((sum, item) => sum + item.line_total_cents, 0);
  return {
    store_id: config.FORMAL_STORE_ID || 'tevo-lounge',
    quote_fingerprint: randomHex(64),
    currency: 'CNY',
    items,
    regular_total_fen: totalFen,
    member_discount_fen: 0,
    voucher_discount_fen: 0,
    packaging_fen: 0,
    total_fen: totalFen
  };
}

function findLocal(orderId) {
  const store = readStore();
  return { store, order: store.orders.find(row => row.order_id === orderId) || null };
}

function progress(order) {
  if ((order.pickup_status === 'preparing' || order.pickup_status === 'making') && order.payment_time) {
    const paidAt = Date.parse(order.payment_time);
    if (Number.isFinite(paidAt) && Date.now() - paidAt > 15000) return { ...order, pickup_status: 'completed' };
  }
  return order;
}

function localOrderView(order) {
  const fresh = progress(order);
  return JSON.parse(JSON.stringify(fresh));
}

// ---------- Mock 实现 ----------
function mockQuoteResponse(payload, displayLines) {
  const quote = mockQuote(displayLines || payload.lines || []);
  return { success: true, quote };
}

function mockConfirm(payload, displayLines) {
  const quote = mockQuote(displayLines || payload.lines || []);
  const store = readStore();
  const { id, seq } = nextOrderId(store);
  const entry = nextPickupCode(seq);
  const nowIso = isoNow();
  const displayNumber = nowIso.slice(0, 10).replace(/-/g, '') + '-' + nowIso.slice(11, 19).replace(/:/g, '') + '-' + String(seq).padStart(2, '0');
  const order = {
    order_id: id,
    display_number: displayNumber,
    store_id: quote.store_id || config.FORMAL_STORE_ID || 'tevo-lounge',
    owner: ownerId(),
    is_takeaway: true,
    pickup_blessing: entry.zh,
    pickup_code: entry.zh,
    pickup_code_en: '',
    pickup_poem: entry.poem,
    pickup_status: 'awaiting_payment',
    payment_status: 'unpaid',
    payment_method: 'wechat_miniprogram',
    pos_status: 'not_submitted',
    note: typeof payload.note === 'string' ? payload.note.slice(0, 22) : '',
    regular_total_fen: quote.regular_total_fen,
    member_discount_fen: quote.member_discount_fen,
    voucher_discount_fen: quote.voucher_discount_fen,
    total_fen: quote.total_fen,
    packaging_fen: 0,
    quote_fingerprint: quote.quote_fingerprint,
    created_at: nowIso,
    payment_time: null,
    items: quote.items
  };
  store.orders.unshift(order);
  writeStore(store);
  return {
    success: true,
    order_id: order.order_id,
    display_number: order.display_number,
    is_takeaway: true,
    pickup_blessing: order.pickup_blessing,
    pickup_code: order.pickup_code,
    pickup_code_en: '',
    pickup_poem: order.pickup_poem,
    total_fen: order.total_fen,
    need_payment: true,
    status: order.pickup_status,
    payment_status: order.payment_status
  };
}

function mockPay(orderId) {
  const { store, order } = findLocal(orderId);
  if (!order) throw { userMessage: '外带订单不存在，请返回菜单重新下单' };
  if (order.payment_status === 'paid') return localOrderView(order);
  order.payment_status = 'paid';
  order.pickup_status = 'preparing';
  order.pos_status = 'submitted';
  order.payment_time = isoNow();
  writeStore(store);
  return localOrderView(order);
}

// ---------- 真实接口（已上线生产前缀 /api/shared/takeaway/*） ----------
function errorCode(error) {
  const data = error && error.data || {};
  if (typeof data.detail === 'string') return data.detail;
  return data.error_code || data.error || (data.detail && (data.detail.error_code || data.detail.code)) || '';
}

function adaptationError(error) {
  if (error && error.userMessage) return error;
  if (error && (error.needLogin || error.statusCode === 401)) {
    return { ...error, userMessage: '登录已过期，请重新登录后下单' };
  }
  const code = errorCode(error);
  const messages = {
    FORMAL_QUOTE_DISABLED: '门店暂未开放外带下单，请稍后再试',
    FORMAL_CHECKOUT_DISABLED: '门店暂未开放外带下单，请稍后再试',
    FORMAL_PAYMENTS_DISABLED: '门店暂未开放支付，请稍后再试',
    POS_ORDER_NOTE_TOO_LONG: '备注字数超出限制，请精简至22字以内',
    QUOTE_CHANGED: '菜品价格或库存已更新，请重新核对价格',
    IDEMPOTENCY_CONFLICT: '下单内容已变化，请返回购物车重新结算',
    ORDER_PAYMENT_WINDOW_EXPIRED: '本单支付已超时，请返回菜单重新下单',
    STORE_NOT_ALLOWED: '当前门店暂不支持外带下单'
  };
  if (code && messages[code]) return { ...error, userMessage: messages[code] };
  return { userMessage: '网络不给力，请稍后重试' };
}

async function realQuote(payload) {
  const response = await request({ url: '/api/shared/takeaway/order/quote', method: 'POST', data: payload });
  if (!response || response.success !== true || !response.quote || !Array.isArray(response.quote.items)) {
    throw { userMessage: '暂时无法核对价格，请稍后重试' };
  }
  return response;
}

async function realConfirm(payload) {
  const response = await request({ url: '/api/shared/takeaway/order/confirm', method: 'POST', data: payload });
  if (!response || response.success !== true || !response.order_id) {
    throw { userMessage: '下单结果待确认，请到订单列表核对，勿重复提交' };
  }
  return response;
}

async function realRecoverCheckout(requestId) {
  const response = await request({
    url: '/api/shared/takeaway/order/checkout/' + encodeURIComponent(requestId)
  });
  if (!response || response.success !== true) throw { userMessage: '暂时无法查询原订单，请稍后重试' };
  return response;
}

async function realCreatePayment(orderId) {
  assertNotPilot();
  try {
    const response = await request({
      url: '/api/shared/takeaway/payment/miniprogram/create',
      method: 'POST',
      data: { order_id: orderId }
    });
    if (!response || response.success !== true) throw { userMessage: '暂时无法发起微信支付，请重试' };
    return response;
  } catch (error) { throw adaptationError(error); }
}

async function realCancelOrder(orderId) {
  const response = await request({
    url: '/api/shared/takeaway/order/' + encodeURIComponent(orderId),
    method: 'DELETE'
  });
  return response;
}

async function realGetOrderDetail(orderId) {
  const response = await request({
    url: '/api/shared/order/' + encodeURIComponent(orderId) + '/detail'
  });
  if (!response || response.success !== true || !response.order) {
    throw { userMessage: '原订单暂时无法读取' };
  }
  return normalizeRealOrder(response.order);
}

function normalizeRealItem(item, index) {
  const quantity = Number(item.quantity || item.qty || 1);
  const unitFen = Number(item.unit_fen != null ? item.unit_fen :
    (item.unit_price_cents != null ? item.unit_price_cents : item.unitPrice * 100)) || 0;
  return {
    key: String(item.key != null ? item.key : index),
    id: item.id != null ? item.id : item.item_id,
    name: item.name || '',
    name_en: item.name_en || item.nameEn || '',
    quantity,
    unit: item.unit || '',
    img: item.img || '',
    unit_fen: unitFen,
    line_total_cents: Number(item.line_total_cents != null ? item.line_total_cents : unitFen * quantity) || 0,
    selected_options: (item.selected_options || []).map(option => ({
      group: option.group || option.group_name || '',
      label: option.label || option.option_name || '',
      delta_cents: Number(option.delta_cents || 0)
    }))
  };
}

function normalizeRealOrder(order) {
  if (!order || typeof order !== 'object') return null;
  const fulfillment = order.fulfillment || {};
  const quote = order.quote || {};
  const paid = order.payment_status === 'paid' || order.payment_status === 'refunded';
  const pickupCode = order.pickup_blessing || order.pickup_code || fulfillment.pickup_code || '';
  const fallbackStatus = order.refund_status === 'refunded' || order.payment_status === 'refunded'
    ? 'refunded'
    : order.status === 'cancelled'
      ? 'cancelled'
      : paid
        ? (order.status === 'completed' || order.order_status === 'completed' ? 'completed' : 'preparing')
        : 'awaiting_payment';
  return {
    order_id: order.order_id || order.id,
    display_number: order.display_number || '',
    store_id: quote.store_id || order.store_id || config.FORMAL_STORE_ID || 'tevo-lounge',
    is_takeaway: order.is_takeaway === true || fulfillment.is_takeaway === true,
    pickup_blessing: order.pickup_blessing || '',
    pickup_code: pickupCode,
    pickup_code_en: order.pickup_code_en || fulfillment.pickup_code_en || '',
    pickup_poem: typeof order.pickup_poem === 'string' ? order.pickup_poem : '',
    pickup_status: order.pickup_status || fallbackStatus,
    status: order.status || '',
    order_status: order.order_status || '',
    payment_status: order.payment_status || 'unpaid',
    payment_method: order.payment_method || '',
    pos_fulfillment: order.pos_fulfillment || null,
    pos_status: order.pos_status || '',
    note: order.note || '',
    regular_total_fen: Number(quote.regular_total_fen || 0),
    member_discount_fen: Number(quote.member_discount_fen || 0),
    voucher_discount_fen: Number(quote.voucher_discount_fen || 0),
    groupon_deduct_fen: Number(order.groupon_deduct_fen || quote.groupon_deduct_fen || 0),
    vouchers: Array.isArray(quote.vouchers) ? quote.vouchers : [],
    total_fen: Number(order.total_fen != null ? order.total_fen :
      (quote.total_fen != null ? quote.total_fen : Number(order.total_amount || 0) * 100)) || 0,
    packaging_fen: Number(quote.packaging_fen || order.packaging_fen || 0),
    created_at: order.created_at || '',
    payment_time: order.payment_time || '',
    refund_status: order.refund_status || '',
    refund_lines: Array.isArray(order.refund_lines) ? order.refund_lines.map(line => ({
      name: line.name || '',
      quantity: Number(line.quantity || 0),
      amount_fen: Number(line.amount_fen != null ? line.amount_fen : line.refund_fen) || 0
    })) : [],
    items: ((quote.items || order.items || [])).map(normalizeRealItem)
  };
}

// ---------- 对外接口 ----------
async function quote(payload, displayLines) {
  assertNotPilot();
  if (isMock()) return mockQuoteResponse(payload, displayLines);
  try { return await realQuote(payload); }
  catch (error) { throw adaptationError(error); }
}

async function confirm(payload, displayLines) {
  assertNotPilot();
  if (isMock()) return mockConfirm(payload, displayLines);
  try { return await realConfirm(payload); }
  catch (error) { throw adaptationError(error); }
}

async function recoverCheckout(requestId) {
  assertNotPilot();
  if (isMock()) return { success: true, found: false };
  try { return await realRecoverCheckout(requestId); }
  catch (error) { throw adaptationError(error); }
}

async function cancelOrder(orderId) {
  assertNotPilot();
  if (isMock()) {
    const { store, order } = findLocal(orderId);
    if (order && order.payment_status !== 'paid') {
      order.pickup_status = 'cancelled';
      writeStore(store);
    }
    return { success: true };
  }
  try { return await realCancelOrder(orderId); }
  catch (error) { throw adaptationError(error); }
}

async function payMockOrder(orderId) {
  assertNotPilot();
  return mockPay(orderId);
}

async function queryPayment(orderId) {
  assertNotPilot();
  if (isMock()) {
    const { order } = findLocal(orderId);
    if (!order) throw { userMessage: '外带订单不存在，请返回菜单重新下单' };
    const fresh = localOrderView(order);
    return {
      success: true,
      order_id: orderId,
      payment_status: fresh.payment_status,
      pickup_status: fresh.pickup_status,
      pickup_blessing: fresh.pickup_blessing || fresh.pickup_code || '',
      pickup_poem: fresh.pickup_poem || '',
      paid: fresh.payment_status === 'paid',
      trade_state: fresh.payment_status === 'paid' ? 'SUCCESS' : 'NOTPAY',
      order: fresh
    };
  }
  try {
    const response = await request({ url: '/api/shared/takeaway/payment/query/' + encodeURIComponent(orderId) });
    if (!response || response.success !== true) throw { userMessage: '支付结果待确认，请稍后查询' };
    return response;
  } catch (error) { throw adaptationError(error); }
}

async function getOrderDetail(orderId) {
  assertNotPilot();
  if (isMock()) {
    const { order } = findLocal(orderId);
    if (!order) throw { userMessage: '外带订单不存在' };
    return localOrderView(order);
  }
  try { return await realGetOrderDetail(orderId); }
  catch (error) { throw adaptationError(error); }
}

function localOrderRows() {
  if (!isMock()) return [];
  return readStore().orders
    .filter(order => order.owner === ownerId())
    .sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at))
    .map(localOrderView);
}

async function getHistory() {
  assertNotPilot();
  if (isMock()) return localOrderRows();
  try {
    const response = await request({ url: '/api/order/history', data: { limit: 20, view: 'summary' } });
    return ((response && response.orders) || [])
      .map(normalizeRealOrder)
      .filter(order => order && order.is_takeaway);
  } catch (error) { throw adaptationError(error); }
}

module.exports = {
  isMock, quote, confirm, recoverCheckout, createPayment: realCreatePayment,
  queryPayment, cancelOrder, getOrderDetail, normalizeRealOrder,
  getHistory, payMockOrder, localOrderRows
};
