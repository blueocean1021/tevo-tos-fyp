// 同桌多人 · 2026-07-31
// 本桌已点（同桌所有人都看得到）+ 一起结账（一个人付掉本桌所有没付的单）
const { request } = require('../utils/request');
const { isEn } = require('../utils/i18n');

// 本桌本轮已点。免登录也能看——同桌的人都该 access 得到。
async function getRound(tableNumber) {
  const r = await request({ url: '/api/table/round', data: { table_number: tableNumber } });
  const _en = isEn();
  return {
    tableNumber: r.table_number,
    roundId: r.round_id,
    items: (r.items || []).map(it => ({
      key: it.order_id + '-' + it.name + '-' + it.quantity,
      // 英文模式优先英文名，后台没录就退回中文（宁可中文也别空白）
      name: (_en && it.name_en) ? it.name_en : it.name,
      qty: it.quantity,
      amount: (Number(it.price) * it.quantity).toFixed(2),
      paid: !!it.paid,
      mine: !!it.mine,
      who: it.who || ''
    })),
    orderCount: r.order_count || 0,
    itemCount: r.item_count || 0,
    total: Number(r.total || 0),
    paid: Number(r.paid || 0),
    unpaid: Number(r.unpaid || 0)
  };
}

// 发起一起结账：服务端把本桌当前所有未付单钉进一张 TBL- 买单记录再唤起微信
function payAll(tableNumber) {
  return request({ url: '/api/table/pay-all', method: 'POST', data: { table_number: tableNumber } });
}

// 回调偶尔慢几秒，付完主动确认几次
function queryPayAll(paymentId) {
  return request({ url: '/api/table/pay-all/' + paymentId });
}

module.exports = { getRound, payAll, queryPayAll };
