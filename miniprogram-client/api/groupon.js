// Meituan / Dianping groupon coupon verification, shared-cart attachment, quote & confirm API.
const { request } = require('../utils/request');
const config = require('../config');

const COUPON_RE = /\d{10,20}/;
const TAKEAWAY_GROUPON_KEY = 'tevo_takeaway_groupons_v1';
const listeners = new Set();
let attachedCoupons = [];
let attachedRoundId = null;
let takeawayCouponsCache = null;
let takeawayOwnerCache = '';
const checkCache = new Map(); // coupon_code -> { checkToken, coupon, selection }

function subscribe(listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function notify() {
  for (const fn of listeners) {
    try { fn(); } catch (_) { /* UI listeners must not break API state. */ }
  }
}

function extractCouponCode(raw) {
  if (typeof raw !== 'string' || !raw.trim()) return '';
  const compact = raw.trim().replace(/(?<=\d)[\s-]+(?=\d)/g, '');
  const match = compact.match(COUPON_RE);
  return match ? match[0] : '';
}

function formatCouponCode(code) {
  const clean = String(code || '').replace(/\s+/g, '');
  return clean.replace(/(.{4})(?=.)/g, '$1 ');
}

function currentVisitContext() {
  const sharedCart = require('./shared-cart');
  const table = require('./dining-entry').currentTable();
  if (!table || !table.storeId || !table.id || !table.entryId || !table.roundId) {
    return null;
  }
  let version = null;
  if (typeof sharedCart.version === 'function') {
    const v = sharedCart.version();
    if (Number.isSafeInteger(v)) version = v;
  } else if (typeof sharedCart.state === 'function') {
    const s = sharedCart.state();
    if (s && s.cart && Number.isSafeInteger(s.cart.version)) version = s.cart.version;
  }
  return {
    store_id: table.storeId,
    table_number: table.id,
    entry_id: table.entryId,
    expected_round_id: table.roundId,
    version,
  };
}

function currentStoreId() {
  const table = require('./dining-entry').currentTable();
  return (table && table.storeId) || config.FORMAL_STORE_ID || 'tevo-lounge';
}

function takeawayOwnerKey() {
  try {
    const auth = require('../utils/auth');
    const user = auth && typeof auth.getUser === 'function' ? auth.getUser() : null;
    if (user && user.id != null) return String(user.id);
  } catch (_) {}
  return 'guest';
}

function readTakeawayBuckets() {
  try {
    if (typeof wx !== 'undefined' && typeof wx.getStorageSync === 'function') {
      const saved = wx.getStorageSync(TAKEAWAY_GROUPON_KEY);
      if (saved && saved.version === 1 && saved.buckets && typeof saved.buckets === 'object') {
        return saved.buckets;
      }
    }
  } catch (_) {}
  return {};
}

function writeTakeawayRows(rows) {
  const owner = takeawayOwnerKey();
  const clean = Array.isArray(rows) ? rows.slice() : [];
  takeawayOwnerCache = owner;
  takeawayCouponsCache = clean;
  try {
    if (typeof wx !== 'undefined' && typeof wx.setStorageSync === 'function') {
      const buckets = readTakeawayBuckets();
      buckets[owner] = clean;
      wx.setStorageSync(TAKEAWAY_GROUPON_KEY, { version: 1, buckets });
    }
  } catch (_) {}
  notify();
  return clean.slice();
}

function loadTakeawayRaw() {
  const owner = takeawayOwnerKey();
  if (takeawayCouponsCache !== null && takeawayOwnerCache === owner) {
    return takeawayCouponsCache.slice();
  }
  const buckets = readTakeawayBuckets();
  const rows = Array.isArray(buckets[owner]) ? buckets[owner] : [];
  takeawayOwnerCache = owner;
  takeawayCouponsCache = rows.slice();
  return rows.slice();
}

function takeawayAttachedList() {
  return loadTakeawayRaw().map(item => ({
    ...normalizeAttachment(item),
    check_token: item.check_token || '',
    selections: Array.isArray(item.selections) ? item.selections : [],
  }));
}

function takeawayAttachedCount() {
  return loadTakeawayRaw().length;
}

function clearTakeawayLocal() {
  writeTakeawayRows([]);
}

function takeawayCouponsRequestPayload(rows) {
  return (rows || []).map(item => ({
    check_token: item.check_token,
    selections: Array.isArray(item.selections) ? item.selections : [],
  }));
}

function attachedList() {
  const table = require('./dining-entry').currentTable();
  if (attachedRoundId != null && table && table.roundId !== attachedRoundId) {
    attachedCoupons = [];
    attachedRoundId = table.roundId;
  }
  return attachedCoupons.slice();
}

function attachedCount() {
  return attachedList().length;
}

function clearLocal() {
  attachedCoupons = [];
  attachedRoundId = null;
  checkCache.clear();
  notify();
}

function saveCheckSnapshot(code, checkToken, coupon, selection) {
  if (!code) return;
  const prev = checkCache.get(code) || {};
  checkCache.set(code, {
    checkToken: checkToken || prev.checkToken || '',
    coupon: coupon || prev.coupon || null,
    selection: selection !== undefined ? selection : (prev.selection || null),
  });
}

function getCheckSnapshot(code) {
  return checkCache.get(code) || null;
}

function setAttachedFromServer(roundId, serverCoupons) {
  attachedRoundId = roundId;
  attachedCoupons = Array.isArray(serverCoupons) ? serverCoupons.map(normalizeAttachment) : [];
  notify();
  return attachedList();
}

function normalizeAttachment(item) {
  const code = String(item.coupon_code || item.code || '');
  const snap = checkCache.get(code);
  const couponType = Number(item.coupon_type != null ? item.coupon_type : 2);
  const dishes = Array.isArray(item.selected_dishes) ? item.selected_dishes : [];
  const editable = !!(snap && snap.coupon && Array.isArray(snap.coupon.groups) &&
    snap.coupon.groups.some(g => g.choice_type !== 'FIXED'));
  return {
    coupon_code: code,
    code,
    platform: item.coupon_platform || item.platform || 'MT',
    deal_id: item.deal_id || 0,
    coupon_type: couponType,
    kind: couponType === 1 ? 'cash' : 'package',
    title: item.coupon_title || item.title || '美团团购券',
    buy_price_fen: Number(item.buy_price_fen || 0),
    value_fen: Number(item.value_fen || 0),
    buy_yuan: formatYuanNumber(item.buy_price_fen || 0),
    formatted_code: formatCouponCode(code),
    estimated_points: Math.max(0, Math.floor(Number(item.buy_price_fen || 0) / 100)),
    check_token: item.check_token || (snap && snap.checkToken) || '',
    selected_dishes: dishes,
    editable,
    summary: couponType === 1
      ? ('满额抵扣 ¥' + formatYuanNumber(item.value_fen || 0))
      : dishes.map(d => d.name + (d.temp_note ? '（' + d.temp_note + '）' : (d.spec_name ? '（' + d.spec_name + '）' : '')) + '×' + (d.quantity || 1)).join('、'),
  };
}

function formatYuanNumber(fen) {
  const n = Number(fen || 0);
  return (n / 100).toFixed(n % 100 ? 2 : 0);
}

function scanCouponCode() {
  return new Promise((resolve, reject) => {
    if (typeof wx === 'undefined' || typeof wx.scanCode !== 'function') {
      reject({ userMessage: '当前环境不支持扫码，请手动输入券码' });
      return;
    }
    wx.scanCode({
      onlyFromCamera: false,
      scanType: ['qrCode', 'barCode'],
      success(res) {
        const raw = String((res && res.result) || '');
        const code = extractCouponCode(raw);
        if (!code) {
          reject({ userMessage: '未识别到有效团购券码，请对准券码重试' });
          return;
        }
        resolve({ raw, code });
      },
      fail(err) {
        const msg = String((err && err.errMsg) || '');
        if (/cancel/i.test(msg)) {
          resolve({ cancelled: true, code: '' });
          return;
        }
        reject({ userMessage: '扫码失败，请重试或手动输入券码' });
      },
    });
  });
}

function readClipboardCode() {
  return new Promise((resolve, reject) => {
    if (typeof wx === 'undefined' || typeof wx.getClipboardData !== 'function') {
      reject({ userMessage: '当前环境无法读取剪贴板' });
      return;
    }
    wx.getClipboardData({
      success(res) {
        const raw = String((res && res.data) || '');
        resolve({ raw, code: extractCouponCode(raw) });
      },
      fail() {
        reject({ userMessage: '未读取到剪贴板内容，请手动粘贴' });
      },
    });
  });
}

function formatApiError(err, fallback) {
  if (err && err.userMessage) return err.userMessage;
  if (err && err.needLogin) return '登录已过期，请重新登录后再试';
  if (err && err.transportUnavailable) return '网络连接超时，请检查网络后重试';
  const data = err && err.data;
  const rawDetail = data && (data.message || data.detail || data.error_code || data.error);
  const code = typeof rawDetail === 'string'
    ? rawDetail
    : (rawDetail && (rawDetail.error_code || rawDetail.code || rawDetail.message)) || '';
  const map = {
    GROUPON_DISABLED: '当前门店暂未开启自助验券，请联系店员核销',
    GROUPON_VERIFY_TIMEOUT: '美团查券响应超时，请稍后重试',
    GROUPON_VERIFIER_NOT_CONFIGURED: '验券通道维护中，请联系店员核销',
    GROUPON_COUPON_ALREADY_RESERVED: '该团购券已被其他订单占用',
    GROUPON_COUPON_ALREADY_ATTACHED: '该团购券已加入本桌购物车',
    GROUPON_DEAL_LIMIT_EXCEEDED: '同一团购套餐已达本桌限用张数',
    GROUPON_CHECK_TOKEN_EXPIRED: '验券结果已过期，请重新查券',
    SHARED_CART_VERSION_CONFLICT: '同桌购物车已更新，请重试',
    SHARED_CART_FROZEN: '本桌已有待支付订单，暂不可修改团购券',
    TABLE_ENTRY_REQUIRED: '请先扫描桌码入桌后再验券',
    TABLE_ROUND_MISMATCH: '桌台状态已更新，请重新扫码入桌',
  };
  if (code && map[code]) return map[code];
  if (err && err.statusCode === 422) return '查券参数异常，请刷新页面后重试';
  if (err && err.statusCode >= 500) return '服务繁忙，请稍后重试';
  return fallback;
}

async function verifyCoupon({ rawCode, inputSource = 'paste' }) {
  const code = extractCouponCode(rawCode);
  if (!code) {
    return {
      usable: false,
      block_code: 'GROUPON_CODE_INVALID',
      message: '未识别到有效的 10-20 位团购券码',
    };
  }
  const visit = currentVisitContext();
  if (!visit) {
    throw { userMessage: '请先扫描桌码入桌后再验券' };
  }
  const payload = {
    store_id: visit.store_id,
    table_number: visit.table_number,
    entry_id: visit.entry_id,
    expected_round_id: visit.expected_round_id,
    raw_input: code,
    input_source: inputSource === 'scan' ? 'scan' : 'paste',
  };
  let r;
  try {
    r = await request({ url: '/api/dining/groupon/verify', method: 'POST', data: payload, timeout: 25000 });
  } catch (err) {
    throw { userMessage: formatApiError(err, '查券失败，请稍后重试') };
  }
  if (!r || r.success !== true) {
    throw { userMessage: (r && (r.message || r.detail)) || '验券服务暂不可用，请稍后重试' };
  }
  if (r.usable && r.coupon) {
    saveCheckSnapshot(r.coupon.coupon_code || code, r.check_token, r.coupon);
  }
  return r;
}

async function ensureOpenSharedCart() {
  const sharedCart = require('./shared-cart');
  let visit = currentVisitContext();
  if (!visit) {
    throw { userMessage: '请先扫描桌码入桌后再绑定团购券' };
  }
  if (visit.version == null) {
    await sharedCart.sync();
    visit = currentVisitContext();
  }
  if (!visit || visit.version == null) {
    throw { userMessage: '共享购物车同步中，请稍后再试' };
  }
  return visit;
}

async function attachCoupon({ checkToken, selections = [], couponCode = '', selectionState = null }) {
  const sharedCart = require('./shared-cart');
  const visit = await ensureOpenSharedCart();
  let r;
  try {
    r = await request({
      url: '/api/dining/shared-cart/groupon/attach',
      method: 'POST',
      data: {
        store_id: visit.store_id,
        table_number: visit.table_number,
        entry_id: visit.entry_id,
        expected_round_id: visit.expected_round_id,
        version: visit.version,
        check_token: checkToken,
        selections,
      },
    });
  } catch (err) {
    throw { userMessage: formatApiError(err, '加入团购券失败，请重试') };
  }
  if (!r || r.success !== true) {
    throw { userMessage: (r && (r.message || r.detail)) || '加入团购券失败，请重试' };
  }
  if (couponCode) saveCheckSnapshot(couponCode, checkToken, null, selectionState);
  setAttachedFromServer(r.round_id, r.groupon_coupons);
  try { await sharedCart.sync(); } catch (_) { /* Keep server-returned attachment list. */ }
  return r;
}

async function detachCoupon({ couponCode }) {
  const sharedCart = require('./shared-cart');
  const visit = await ensureOpenSharedCart();
  const r = await request({
    url: '/api/dining/shared-cart/groupon/detach',
    method: 'POST',
    data: {
      store_id: visit.store_id,
      table_number: visit.table_number,
      entry_id: visit.entry_id,
      expected_round_id: visit.expected_round_id,
      version: visit.version,
      coupon_code: couponCode,
    },
  });
  if (!r || r.success !== true) {
    throw { userMessage: (r && (r.message || r.detail)) || '移除团购券失败，请重试' };
  }
  setAttachedFromServer(r.round_id, r.groupon_coupons);
  try { await sharedCart.sync(); } catch (_) { /* Keep server-returned attachment list. */ }
  return r;
}

async function reselectCoupon({ couponCode, checkToken, selections = [], selectionState = null }) {
  const exists = attachedList().some(item => item.coupon_code === couponCode);
  if (exists) {
    await detachCoupon({ couponCode });
  }
  return attachCoupon({ checkToken, selections, couponCode, selectionState });
}

async function quoteGroupon({ extraItemsSubtotalFen = 0 }) {
  const visit = await ensureOpenSharedCart();
  const r = await request({
    url: '/api/dining/groupon/quote',
    method: 'POST',
    data: {
      store_id: visit.store_id,
      table_number: visit.table_number,
      entry_id: visit.entry_id,
      expected_round_id: visit.expected_round_id,
      extra_items_subtotal_fen: Math.max(0, Math.round(Number(extraItemsSubtotalFen || 0))),
    },
  });
  if (!r || r.success !== true || !r.quote) {
    throw { userMessage: (r && (r.message || r.detail)) || '团购试算失败，请重试' };
  }
  setAttachedFromServer(r.round_id, r.groupon_coupons);
  return r;
}

async function confirmGroupon({ requestId, extraItems = [], extraItemsSubtotalFen = 0, note = '' }) {
  const visit = await ensureOpenSharedCart();
  const r = await request({
    url: '/api/dining/groupon/confirm',
    method: 'POST',
    data: {
      store_id: visit.store_id,
      table_number: visit.table_number,
      entry_id: visit.entry_id,
      expected_round_id: visit.expected_round_id,
      shared_cart_version: visit.version,
      request_id: requestId,
      extra_items: extraItems,
      extra_items_subtotal_fen: Math.max(0, Math.round(Number(extraItemsSubtotalFen || 0))),
      note: String(note || '').slice(0, 80),
    },
  });
  if (!r || r.success !== true || !r.order_id) {
    throw { userMessage: (r && (r.message || r.detail)) || '团购下单失败，请重试' };
  }
  if (r.need_payment === false) {
    clearLocal();
  }
  return r;
}

async function getOrderReceipt(orderId) {
  const r = await request({
    url: '/api/dining/groupon/order/' + encodeURIComponent(orderId) + '/receipt',
    method: 'GET',
  });
  if (!r || r.success !== true || !r.receipt) {
    throw { userMessage: '暂时无法读取团购订单回执' };
  }
  return r.receipt;
}

async function createGrouponPayment(orderId) {
  let r;
  try {
    r = await request({
      url: '/api/dining/groupon/payment/create',
      method: 'POST',
      data: { order_id: orderId },
    });
  } catch (err) {
    throw { userMessage: formatApiError(err, '拉起微信补差支付失败，请重试') };
  }
  if (!r || r.success !== true) {
    throw { userMessage: (r && (r.message || r.detail)) || '拉起微信补差支付失败，请重试' };
  }
  return r;
}

async function queryGrouponPayment(orderId) {
  let r;
  try {
    r = await request({
      url: '/api/dining/groupon/payment/query/' + encodeURIComponent(orderId),
      method: 'GET',
    });
  } catch (err) {
    throw { userMessage: formatApiError(err, '查询支付结果失败，请稍后重试') };
  }
  if (!r || r.success !== true) {
    throw { userMessage: '查询支付结果失败，请稍后重试' };
  }
  return r;
}

async function cancelGrouponOrder(orderId) {
  try {
    return await request({
      url: '/api/dining/groupon/order/' + encodeURIComponent(orderId),
      method: 'DELETE',
    });
  } catch (err) {
    throw { userMessage: formatApiError(err, '取消未支付订单失败') };
  }
}

async function verifyTakeawayCoupon({ rawCode, inputSource = 'paste' }) {
  const code = extractCouponCode(rawCode);
  if (!code) {
    return {
      usable: false,
      block_code: 'GROUPON_CODE_INVALID',
      message: '未识别到有效的 10-20 位团购券码',
    };
  }
  let r;
  try {
    r = await request({
      url: '/api/dining/takeaway/groupon/verify',
      method: 'POST',
      data: {
        store_id: currentStoreId(),
        raw_input: code,
        input_source: inputSource === 'scan' ? 'scan' : 'paste',
      },
      timeout: 25000,
    });
  } catch (err) {
    throw { userMessage: formatApiError(err, '查券失败，请稍后重试') };
  }
  if (!r || r.success !== true) {
    throw { userMessage: (r && (r.message || r.detail)) || '验券服务暂不可用，请稍后重试' };
  }
  if (r.usable && r.coupon) {
    saveCheckSnapshot(r.coupon.coupon_code || code, r.check_token, r.coupon);
  }
  return r;
}

async function _validateAndPersistTakeawayCoupons(candidateRows) {
  let r;
  try {
    r = await request({
      url: '/api/dining/takeaway/groupon/quote',
      method: 'POST',
      data: {
        store_id: currentStoreId(),
        coupons: takeawayCouponsRequestPayload(candidateRows),
        extra_items: [],
        extra_items_subtotal_fen: 0,
      },
    });
  } catch (err) {
    throw { userMessage: formatApiError(err, '加入团购券失败，请重试') };
  }
  if (!r || r.success !== true || !Array.isArray(r.groupon_coupons)) {
    throw { userMessage: (r && (r.message || r.detail)) || '加入团购券失败，请重试' };
  }
  const merged = r.groupon_coupons.map((srv, idx) => {
    const src = candidateRows[idx] || {};
    return {
      ...srv,
      check_token: src.check_token || srv.check_token || '',
      selections: Array.isArray(src.selections) ? src.selections : [],
    };
  });
  writeTakeawayRows(merged);
  return { ...r, groupon_coupons: takeawayAttachedList() };
}

async function attachTakeawayCoupon({ checkToken, selections = [], couponCode = '', selectionState = null }) {
  const existing = loadTakeawayRaw();
  const next = existing.filter(item => !couponCode || item.coupon_code !== couponCode);
  next.push({ coupon_code: couponCode, check_token: checkToken, selections: Array.isArray(selections) ? selections : [] });
  const r = await _validateAndPersistTakeawayCoupons(next);
  if (couponCode) saveCheckSnapshot(couponCode, checkToken, null, selectionState);
  return r;
}

async function reselectTakeawayCoupon({ couponCode, checkToken, selections = [], selectionState = null }) {
  return attachTakeawayCoupon({ checkToken, selections, couponCode, selectionState });
}

async function detachTakeawayCoupon({ couponCode }) {
  const remaining = loadTakeawayRaw().filter(item => item.coupon_code !== couponCode);
  writeTakeawayRows(remaining);
  return { success: true, groupon_coupons: takeawayAttachedList() };
}

async function quoteTakeawayGroupon({ extraItems = [], extraItemsSubtotalFen = 0 } = {}) {
  const current = loadTakeawayRaw();
  if (!current.length) {
    throw { userMessage: '请先添加团购券' };
  }
  let r;
  try {
    r = await request({
      url: '/api/dining/takeaway/groupon/quote',
      method: 'POST',
      data: {
        store_id: currentStoreId(),
        coupons: takeawayCouponsRequestPayload(current),
        extra_items: Array.isArray(extraItems) ? extraItems : [],
        extra_items_subtotal_fen: Math.max(0, Math.round(Number(extraItemsSubtotalFen || 0))),
      },
    });
  } catch (err) {
    throw { userMessage: formatApiError(err, '团购试算失败，请重试') };
  }
  if (!r || r.success !== true || !r.quote) {
    throw { userMessage: (r && (r.message || r.detail)) || '团购试算失败，请重试' };
  }
  if (Array.isArray(r.groupon_coupons)) {
    const merged = r.groupon_coupons.map((srv, idx) => ({
      ...srv,
      check_token: (current[idx] && current[idx].check_token) || srv.check_token || '',
      selections: (current[idx] && current[idx].selections) || [],
    }));
    writeTakeawayRows(merged);
  }
  return r;
}

async function confirmTakeawayGroupon({ requestId, extraItems = [], extraItemsSubtotalFen = 0, note = '' }) {
  const current = loadTakeawayRaw();
  if (!current.length) {
    throw { userMessage: '请先添加团购券' };
  }
  let r;
  try {
    r = await request({
      url: '/api/dining/takeaway/groupon/confirm',
      method: 'POST',
      data: {
        store_id: currentStoreId(),
        request_id: requestId,
        coupons: takeawayCouponsRequestPayload(current),
        extra_items: Array.isArray(extraItems) ? extraItems : [],
        extra_items_subtotal_fen: Math.max(0, Math.round(Number(extraItemsSubtotalFen || 0))),
        note: String(note || '').slice(0, 45),
      },
    });
  } catch (err) {
    throw { userMessage: formatApiError(err, '外带团购下单失败，请重试') };
  }
  if (!r || r.success !== true || !r.order_id) {
    throw { userMessage: (r && (r.message || r.detail)) || '外带团购下单失败，请重试' };
  }
  if (r.need_payment === false) {
    clearTakeawayLocal();
  }
  return r;
}

module.exports = {
  extractCouponCode,
  formatCouponCode,
  scanCouponCode,
  readClipboardCode,
  verifyCoupon,
  attachCoupon,
  detachCoupon,
  reselectCoupon,
  quoteGroupon,
  confirmGroupon,
  verifyTakeawayCoupon,
  attachTakeawayCoupon,
  detachTakeawayCoupon,
  reselectTakeawayCoupon,
  quoteTakeawayGroupon,
  confirmTakeawayGroupon,
  takeawayAttachedList,
  takeawayAttachedCount,
  clearTakeawayLocal,
  getOrderReceipt,
  createGrouponPayment,
  queryGrouponPayment,
  cancelGrouponOrder,
  attachedList,
  attachedCount,
  clearLocal,
  subscribe,
  saveCheckSnapshot,
  getCheckSnapshot,
  setAttachedFromServer,
};
