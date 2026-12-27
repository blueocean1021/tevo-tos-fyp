// 开票 · 2026-08-03
// 顾客把抬头/税号自己打字填准（听写公司名和税号最容易错），
// 提交成一张待开工单，店员在后台 iPad 上照着去电子税务局开。
const { request } = require('../utils/request');

// 这单开过票没（决定订单页显不显示「开发票」）
function ofOrder(orderId) {
  return request({ url: '/api/invoice/order/' + orderId });
}

function apply(payload) {
  return request({ url: '/api/invoice/apply', method: 'POST', data: payload });
}

function mine() {
  return request({ url: '/api/invoice/mine' });
}

module.exports = { ofOrder, apply, mine };
