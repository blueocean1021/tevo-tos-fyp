// This is a recovery reference, never proof of payment or a source of prices.
const { BASE_URL: API_ORIGIN, RECOVERY_STORAGE_ORIGIN, PAYMENT_PILOT } = require('../config');
const BASE_URL = RECOVERY_STORAGE_ORIGIN || API_ORIGIN;
// Pilot recovery must never consume an order reference from the ordinary service.
const PREFIX = 'tevo_pending_checkout_v1:' + encodeURIComponent((BASE_URL || '') + (PAYMENT_PILOT ? '/payment-pilot' : '')) + ':';

function key(ownerId) { return PREFIX + encodeURIComponent(String(ownerId)); }
function validRequestId(value) { return typeof value === 'string' && /^[A-Za-z0-9_-]{16,64}$/.test(value); }
function newRequestId() {
  return new Promise((resolve, reject) => {
    const fail = () => reject({ userMessage: '无法生成下单编号，请稍后重试' });
    if (typeof wx.getRandomValues !== 'function') return fail();
    wx.getRandomValues({ length: 16, fail, success(result) {
      if (!result || !result.randomValues || result.randomValues.byteLength !== 16) return fail();
      resolve(Array.from(new Uint8Array(result.randomValues), byte => byte.toString(16).padStart(2, '0')).join(''));
    } });
  });
}
function read(ownerId) {
  const value = wx.getStorageSync(key(ownerId));
  if (!value) return null;
  if (value.version !== 1 || value.ownerId !== String(ownerId) ||
      !['creating', 'payment'].includes(value.phase) ||
      !['wechat', 'balance'].includes(value.method) ||
      !Number.isFinite(value.createdAt) || typeof value.cartFingerprint !== 'string' ||
      (value.requestId !== undefined && !validRequestId(value.requestId)) ||
      (value.phase === 'payment' && !value.orderId)) {
    throw { userMessage: '原订单记录无法读取，请在订单中核对或联系店员' };
  }
  if (value.snapshot !== undefined) {
    try { require('./checkout-snapshot').validate(value.snapshot); }
    catch (_) { throw { userMessage: '原下单内容无法读取，请联系店员，勿重复提交' }; }
  }
  return value;
}
function save(record) {
  try {
    wx.setStorageSync(key(record.ownerId), record);
    if (JSON.stringify(read(record.ownerId)) !== JSON.stringify(record)) throw new Error('storage mismatch');
  } catch (_) {
    throw { userMessage: '无法保存原订单，请勿重复下单，请在订单中核对或联系店员' };
  }
}
function clear(record) {
  const current = read(record.ownerId);
  if (current && current.requestId === record.requestId && current.createdAt === record.createdAt && current.orderId === record.orderId) {
    wx.removeStorageSync(key(record.ownerId));
    if (read(record.ownerId)) throw { userMessage: '原订单记录未清除，请稍后重试' };
  }
}
function fingerprint(items, table, shared) {
  return JSON.stringify({
    table: table || null, shared: !!shared,
    items: items.map(item => ({
      id: item.menuItemId, key: item.key, qty: item.qty, price: item.unitPrice,
      modifiers: (item.modifiers || []).map(m => [m.groupId, m.optionId]).sort()
    })).sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)))
  });
}
module.exports = { read, save, clear, fingerprint, validRequestId, newRequestId };
