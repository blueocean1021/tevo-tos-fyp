// 外带自提模式 + 独立本地购物车。
// 与堂食共享购物车（utils/cart.js、api/shared-cart.js）完全隔离：
//   - 不读写 tevo_cart / tevo_unseated_cart_v1，不触发开台、同桌同步；
//   - 模式标记单独存 tevo_order_mode_v1；
//   - 购物车按登录账号分桶，登录瞬间把游客选的外带菜并入本账号（与预选车同策略）。
const MODE_KEY = 'tevo_order_mode_v1';
const CART_KEY = 'tevo_takeaway_cart_v1';
const subscribers = [];

function owner() {
  const user = require('./auth').getUser();
  return user && user.id != null ? String(user.id) : 'guest';
}

function notify() {
  subscribers.slice().forEach(listener => {
    try { listener(); } catch (_) { /* 单个订阅异常不影响其它视图 */ }
  });
}

function subscribe(listener) {
  if (typeof listener !== 'function') return () => {};
  subscribers.push(listener);
  return () => {
    const index = subscribers.indexOf(listener);
    if (index >= 0) subscribers.splice(index, 1);
  };
}

function isTakeaway() {
  try { return wx.getStorageSync(MODE_KEY) === 'takeaway'; } catch (_) { return false; }
}

function setMode(mode) {
  wx.setStorageSync(MODE_KEY, mode === 'takeaway' ? 'takeaway' : 'dine');
  notify();
}

function enter() { setMode('takeaway'); }
function exit() { setMode('dine'); }

function savedBaskets() {
  const saved = wx.getStorageSync(CART_KEY);
  return saved && saved.version === 1 && saved.baskets && typeof saved.baskets === 'object'
    ? saved.baskets : {};
}

function validLine(line) {
  return line && typeof line.key === 'string' && Number.isSafeInteger(line.qty) && line.qty > 0 &&
    typeof line.menuItemId === 'string' && line.menuItemId && Number.isFinite(Number(line.unitPrice));
}

function state() {
  const current = owner();
  const baskets = savedBaskets();
  // 登录完成后一次性认领游客外带菜，避免登录前后购物车突然清空。
  if (current !== 'guest' && baskets.guest && Array.isArray(baskets.guest.items) && baskets.guest.items.length) {
    const rows = ((baskets[current] && baskets[current].items) || []).map(row => ({ ...row }));
    baskets.guest.items.forEach(item => {
      const found = rows.find(row => row.key === item.key);
      if (found) found.qty += item.qty; else rows.push({ ...item });
    });
    baskets[current] = { items: rows };
    delete baskets.guest;
    wx.setStorageSync(CART_KEY, { version: 1, baskets });
  }
  const basket = baskets[current] || { items: [] };
  return { owner: current, baskets, items: Array.isArray(basket.items) ? basket.items.filter(validLine) : [] };
}

function list() { return state().items.map(line => ({ ...line })); }

function persist(items) {
  const snapshot = state();
  snapshot.baskets[snapshot.owner] = { items };
  wx.setStorageSync(CART_KEY, { version: 1, baskets: snapshot.baskets });
  notify();
}

// 商品 + 已选规格 → 合并键（与堂食车同构，但存不同 key）
function makeKey(menuItemId, modifiers) {
  return String(menuItemId) + '|' + JSON.stringify((modifiers || []).map(m => [m.groupId, m.optionId]).sort());
}

// item: { menuItemId, name, basePrice, img, unit, modifiers:[{group,groupId,optionId,optionName,price}], qty }
function add(item) {
  if (!item || !item.menuItemId) return false;
  const cart = list();
  const key = makeKey(item.menuItemId, item.modifiers);
  const lineTotal = Number(item.basePrice || 0) +
    (item.modifiers || []).reduce((sum, m) => sum + (Number(m.price) || 0), 0);
  const found = cart.find(line => line.key === key);
  if (found) found.qty += item.qty;
  else cart.push({ ...item, menuItemId: String(item.menuItemId), key, unitPrice: (Math.round(lineTotal * 100)) / 100 });
  persist(cart);
  return true;
}

function changeQty(key, delta) {
  const cart = list().map(line => ({ ...line }));
  const line = cart.find(row => row.key === key);
  if (!line) return false;
  line.qty += Number(delta) || 0;
  persist(line.qty > 0 ? cart : cart.filter(row => row.key !== key));
  return true;
}

function remove(key) {
  persist(list().filter(row => row.key !== key));
  return true;
}

function clear() {
  persist([]);
  return true;
}

function count() { return list().reduce((sum, line) => sum + line.qty, 0); }
function total() { return list().reduce((sum, line) => sum + line.unitPrice * line.qty, 0); }

function presentation() {
  const items = list();
  return {
    items,
    count: items.reduce((sum, line) => sum + line.qty, 0),
    total: items.reduce((sum, line) => sum + line.unitPrice * line.qty, 0),
    syncing: false,
    draftPending: false,
    fulfillmentNotice: ''
  };
}

module.exports = {
  isTakeaway, setMode, enter, exit, subscribe,
  makeKey, list, add, changeQty, remove, clear, count, total, presentation
};
