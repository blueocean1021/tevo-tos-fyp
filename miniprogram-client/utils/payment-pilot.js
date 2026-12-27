// Server permission is account-bound and never persisted. It is not a payment receipt.
const config = require('../config');
const { getToken } = require('./auth');
const { request } = require('./request');
let approval = null;
let generation = 0;
function active() { return !!config.PAYMENT_PILOT && !config.LOGIN_PILOT && !config.READONLY_CATALOG_PREVIEW; }
function denied() { return { userMessage: '支付内测暂未开放或权限已变化，请刷新菜单后重试' }; }
function valid(c) {
  return !!c && c.success === true && c.scope === 'payment_pilot' && c.sku === 1088 &&
    c.total_fen === 1 && c.quantity === 1 && c.currency === 'CNY' && c.takeaway_only === true &&
    c.checkout_enabled === true && c.payments_enabled === true &&
    c.points_enabled === false && c.refund_submission_enabled === false;
}
function allowed() {
  return active() && !!approval && approval.token === getToken() && Date.now() < approval.until;
}
async function refresh() {
  const version = ++generation;
  approval = null;
  const token = getToken();
  if (!active() || !token) throw denied();
  const c = await request({ url: '/api/pilot/capabilities' });
  if (version !== generation || token !== getToken() || !valid(c)) throw denied();
  approval = { token, until: Date.now() + 30000 };
  return true;
}
function menuItem(item) {
  return !!item && item.id === '1088' && item.price === 0.01 && item.is_available === true &&
    item.soldOut === false && Array.isArray(item.modifiers) && item.modifiers.length === 0;
}
function cartItem(item) {
  return !!item && (item.menuItemId === '1088' || item.menuItemId === 1088) && item.basePrice === 0.01 &&
    item.qty === 1 && Array.isArray(item.modifiers) && item.modifiers.length === 0 && !item.note;
}
function assertSnapshot(s) {
  if (!s || s.is_takeaway !== true || s.table_number !== null || s.use_points !== 0 ||
      !Array.isArray(s.items) || s.items.length !== 1 || s.items[0].item_id !== 1088 ||
      s.items[0].quantity !== 1 || s.items[0].temperature !== null) {
    throw { userMessage: '内测仅支持 1 件 0.01 元测试商品，外带且不选规格' };
  }
}
function assertOrder(o, id) {
  if (!o || o.order_id !== id || o.total_fen !== 1 || o.currency !== 'CNY' ||
      o.is_takeaway !== true || o.table_number !== null || o.fulfillment_target !== 'tos_test_kitchen' ||
      !Array.isArray(o.items) || o.items.length !== 1 || o.items[0].id !== 1088 || o.items[0].quantity !== 1) {
    throw { userMessage: '原测试订单范围或金额不符，请联系店员核对' };
  }
}
module.exports = { active, valid, allowed, refresh, menuItem, cartItem, assertSnapshot, assertOrder };
