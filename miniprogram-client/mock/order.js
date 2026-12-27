// 订单 mock：内存里存订单，支付后按"已支付时间"自动推进状态，给轮询页演示用。
const { mockResp } = require('./_util');

const store = {};   // id -> 本次会话下的订单
let seq = 1000;

const FLOW = ['已支付', '制作中', '待取/已好', '已上桌', '已完成'];

// 一批"历史订单"假数据（已完成），给"订单"列表/会员消费记录用
const HISTORY = [
  { id: 'TEVO0998', table: { label: '6 号桌' }, total_amount: 46, status: '已完成', payment_status: 'paid', time: '05-30 14:22', summary: '茉莉初雪 ×1、黑糖鹿丸 ×1' },
  { id: 'TEVO0991', table: { label: '3 号桌' }, total_amount: 18, status: '已完成', payment_status: 'paid', time: '05-28 16:05', summary: '伯爵鲜奶茶 ×1' },
  { id: 'TEVO0975', table: { label: '8 号桌' }, total_amount: 40, status: '已完成', payment_status: 'paid', time: '05-25 11:40', summary: '原味舒芙蕾 ×1、冷萃茉莉绿 ×1' }
];

// 根据已支付时间算当前状态
function computeStatus(o) {
  if (!o.paidAt) return o.status;
  const sec = (Date.now() - o.paidAt) / 1000;
  const idx = Math.min(FLOW.length - 1, Math.floor(sec / 8));
  return FLOW[idx];
}

// 把一条订单 items 拼成一句话摘要
function summarize(items) {
  if (!items || !items.length) return '';
  return items.map(i => `${i.name} ×${i.qty}`).join('、');
}

// 建订单（待支付）。payload: { table, items, total_amount }
function createOrder(payload) {
  const id = 'TEVO' + (++seq);
  store[id] = {
    id,
    table: payload.table || null,
    items: payload.items || [],
    total_amount: payload.total_amount || 0,
    status: '待支付',
    payment_status: 'unpaid',
    createdAt: Date.now(),
    paidAt: null
  };
  return mockResp({ order_id: id, total_amount: store[id].total_amount, payment_status: 'unpaid' });
}

// mock 支付成功（真环境是 wx.requestPayment + 后端回调）
function payOrder(id) {
  const o = store[id];
  if (o) { o.payment_status = 'paid'; o.paidAt = Date.now(); o.status = '已支付'; }
  return mockResp({ ok: true });
}

// 单个订单（轮询用）
function getOrder(id) {
  const o = store[id];
  if (!o) {
    // 可能是历史订单
    const h = HISTORY.find(x => x.id === id);
    return mockResp(h || null);
  }
  return mockResp({ ...o, status: computeStatus(o) });
}

// 订单列表（"订单" tab 用）：本次会话下的单 + 历史单，新的在前
function getOrders() {
  const placed = Object.values(store)
    .sort((a, b) => b.createdAt - a.createdAt)
    .map(o => ({
      id: o.id,
      table: o.table,
      total_amount: o.total_amount,
      status: computeStatus(o),
      payment_status: o.payment_status,
      time: '刚刚',
      summary: summarize(o.items)
    }));
  return mockResp([...placed, ...HISTORY]);
}

module.exports = { createOrder, payOrder, getOrder, getOrders, FLOW };
