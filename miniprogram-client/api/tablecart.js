// 同桌共享购物车 · 2026-08-01
// 「一起点一起结」模式下，几个人的手机改的是服务端同一份车。
// 所有写操作都是按行的增量操作，两个人同时加菜不会互相抹掉。
const { request } = require('../utils/request');

function _tb() {
  const t = getApp().globalData.table;
  return t ? t.id : null;
}

function getCart() {
  const table_number = _tb();
  if (!table_number) return Promise.reject(new Error('no table'));
  return request({ url: '/api/table/cart', data: { table_number } });
}

function setMode(mode) {
  return request({ url: '/api/table/cart/mode', method: 'POST',
    data: { table_number: _tb(), mode } });
}

function addItem(item) {
  return request({ url: '/api/table/cart/add', method: 'POST',
    data: { table_number: _tb(), item } });
}

function changeQty(key, delta) {
  return request({ url: '/api/table/cart/qty', method: 'POST',
    data: { table_number: _tb(), key, delta } });
}

function removeItem(key) {
  return request({ url: '/api/table/cart/remove', method: 'POST',
    data: { table_number: _tb(), key } });
}

function clearCart() {
  return request({ url: '/api/table/cart/clear', method: 'POST',
    data: { table_number: _tb() } });
}

module.exports = { getCart, setMode, addItem, changeQty, removeItem, clearCart };
