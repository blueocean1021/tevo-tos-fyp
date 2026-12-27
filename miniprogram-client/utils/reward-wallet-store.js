// Shared main-package reward wallet, server voucher sync & checkout voucher matcher.
// Zero subpackage imports so main-package tabs (Menu / Home / Checkout) can safely require this on launch.
const INITIAL_DEMO_POINTS = 20000;
const IDENTIFIER = /^[A-Za-z0-9_-]{8,64}$/;

const DEFAULT_PRODUCTS = [
  { id: 'luoxia', points: 500 },
  { id: 'tevo', points: 500 },
  { id: 'xuanshuang', points: 300 },
  { id: 'hedong', points: 300 },
  { id: 'chicken-ciabatta', points: 300 },
  { id: 'salami-ciabatta', points: 350 },
  { id: 'veggie-ciabatta', points: 300 },
  { id: 'yogurt-cheesecake', points: 200 },
  { id: 'blueberry-cheesecake', points: 200 },
  { id: 'grain-bagel', points: 200 },
  { id: 'plain-bagel', points: 200 }
];
const DEFAULT_EDITIONS = ['atlas', 'showprint', 'passage', 'manuscript', 'theatre', 'bookplate'];

function makeRedemptionNo(serial) {
  const rand = Math.random().toString(36).slice(2, 8).toUpperCase();
  return 'VCH_' + Date.now().toString(36).toUpperCase() + '_' + serial + '_' + rand;
}

function createWallet(products, editions, snapshot = {}) {
  const product = id => products.find(p => p.id === id);
  const owned = (snapshot.owned || []).filter(v => product(v.id) && ['active', 'used'].includes(v.state))
    .map(v => ({
      ...v,
      design: editions.includes(v.design) ? v.design : product(v.id).originalDesign || editions[0],
    }));
  const decks = {};
  let serial = Math.max(0, ...owned.map(v => v.n));
  let serverBalance = typeof snapshot.serverBalance === 'number' ? snapshot.serverBalance : null;
  let serverHeldPoints = typeof snapshot.serverHeldPoints === 'number' ? snapshot.serverHeldPoints : null;
  let serverDebtPoints = typeof snapshot.serverDebtPoints === 'number' ? snapshot.serverDebtPoints : 0;
  let serverNextExpiry = snapshot.serverNextExpiry || null;
  let serverExpiryBuckets = Array.isArray(snapshot.serverExpiryBuckets) ? snapshot.serverExpiryBuckets : [];
  function shuffle(last) {
    const deck = editions.slice();
    for (let i = deck.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [deck[i], deck[j]] = [deck[j], deck[i]];
    }
    if (deck[0] === last) [deck[0], deck[1]] = [deck[1], deck[0]];
    return deck;
  }
  for (const { id } of products) {
    const saved = snapshot.decks && snapshot.decks[id];
    const issued = owned.filter(v => v.id === id);
    const last = issued[issued.length - 1];
    decks[id] = Array.isArray(saved) && saved.length && new Set(saved).size === saved.length &&
      saved.every(x => editions.includes(x)) ? saved.slice() : shuffle(last && last.design);
  }
  function balance() {
    if (!hasAuthToken()) return 0;
    if (serverBalance !== null) return serverBalance;
    return 0;
  }
  function heldPoints() {
    if (!hasAuthToken()) return 0;
    if (serverHeldPoints !== null) return serverHeldPoints;
    return 0;
  }
  function debtPoints() { return serverDebtPoints; }
  function nextExpiry() { return serverNextExpiry; }
  function expiryBuckets() { return serverExpiryBuckets; }
  function hasServerBalance() {
    return serverBalance !== null;
  }
  function setBalance(liveBalance) {
    if (typeof liveBalance === 'number' && Number.isFinite(liveBalance) && liveBalance >= 0) {
      serverBalance = Math.floor(liveBalance);
    }
  }
  function setHeldPoints(liveHeld) {
    if (typeof liveHeld === 'number' && Number.isFinite(liveHeld) && liveHeld >= 0) {
      serverHeldPoints = Math.floor(liveHeld);
    }
  }
  function setMeta(meta) {
    if (!meta || typeof meta !== 'object') return;
    if (typeof meta.debtPoints === 'number' && Number.isFinite(meta.debtPoints) && meta.debtPoints >= 0) {
      serverDebtPoints = Math.floor(meta.debtPoints);
    }
    if (meta.nextExpiry !== undefined) serverNextExpiry = meta.nextExpiry || null;
    if (Array.isArray(meta.expiryBuckets)) serverExpiryBuckets = meta.expiryBuckets;
  }
  function consumeHeld(points) {
    if (serverHeldPoints !== null && typeof points === 'number' && Number.isFinite(points) && points > 0) {
      serverHeldPoints = Math.max(0, serverHeldPoints - Math.floor(points));
    }
  }
  function resetOwner() {
    owned.length = 0;
    serverBalance = null;
    serverHeldPoints = null;
    serverDebtPoints = 0;
    serverNextExpiry = null;
    serverExpiryBuckets = [];
    serial = 0;
  }
  function setServerState(rows, liveBalance, liveHeldPoints, meta) {
    setBalance(liveBalance);
    setMeta(meta);
    if (typeof liveHeldPoints === 'number' && Number.isFinite(liveHeldPoints) && liveHeldPoints >= 0) {
      setHeldPoints(liveHeldPoints);
    } else if (Array.isArray(rows)) {
      const computedHeld = rows.reduce((sum, r) => (
        r && r.status === 'RESERVED' && product(r.catalog_item_id) ? sum + product(r.catalog_item_id).points : sum
      ), 0);
      setHeldPoints(computedHeld);
    }
    if (!Array.isArray(rows)) return;
    owned.length = 0;
    let idx = 0;
    for (const r of rows.slice().reverse()) {
      if (!product(r.catalog_item_id)) continue;
      if (r.status !== 'RESERVED' && r.status !== 'DELIVERED') continue;
      const design = editions.includes(r.design_code) ? r.design_code : editions[idx % editions.length];
      owned.push({
        n: ++idx,
        id: r.catalog_item_id,
        design,
        state: r.status === 'DELIVERED' ? 'used' : 'active',
        redemptionNo: r.redemption_no,
        boundOrderId: r.bound_order_id || null,
        expiresDate: r.expires_date_bj || (r.hold_expires_at ? String(r.hold_expires_at).slice(0, 10) : ''),
        serverBacked: true,
      });
    }
    serial = Math.max(serial, idx);
  }
  function issue(id) {
    const prod = product(id);
    if (!prod || balance() < prod.points) return;
    const design = decks[id].shift();
    if (!decks[id].length) decks[id] = shuffle(design);
    const nextSerial = ++serial;
    if (serverBalance !== null) serverBalance = Math.max(0, serverBalance - prod.points);
    if (serverHeldPoints !== null) serverHeldPoints += prod.points;
    const voucher = {
      n: nextSerial,
      id,
      design,
      state: 'active',
      redemptionNo: makeRedemptionNo(nextSerial),
      boundOrderId: null,
      expiresDate: serverNextExpiry && serverNextExpiry.expires_date_bj ? serverNextExpiry.expires_date_bj : '',
      serverBacked: false,
    };
    owned.push(voucher);
    return voucher;
  }
  function release(n) {
    const index = owned.findIndex(v => v.n === n && v.state === 'active');
    if (index >= 0) {
      const removed = owned[index];
      const prod = product(removed.id);
      if (serverBalance !== null && prod) serverBalance += prod.points;
      if (serverHeldPoints !== null && prod) serverHeldPoints = Math.max(0, serverHeldPoints - prod.points);
      owned.splice(index, 1);
      return removed;
    }
    return null;
  }
  return { owned, decks, balance, heldPoints, debtPoints, nextExpiry, expiryBuckets, hasServerBalance, issue, release, setBalance, setHeldPoints, setMeta, consumeHeld, resetOwner, setServerState };
}

const MENU_MAP = {
  luoxia: { menuId: '1007', group: 'drinks', zh: '落霞', en: 'Golden Hours', requiredOptions: [] },
  tevo: { menuId: '1008', group: 'drinks', zh: '汀梵', en: 'Tévo', requiredOptions: [] },
  xuanshuang: { menuId: '1017', group: 'drinks', zh: '玄霜', en: 'Bitter Tonic', requiredOptions: [] },
  hedong: { menuId: '1016', group: 'drinks', zh: '鹤洞', en: 'Crimson Tropic', requiredOptions: [] },
  'chicken-ciabatta': { menuId: '1049', group: 'food', zh: '鸡肉番茄三明治', en: 'Chicken Tomato Sando', requiredOptions: [{ group_id: 'size', option_id: 'full' }] },
  'salami-ciabatta': { menuId: '1052', group: 'food', zh: '牛肉萨拉米三明治', en: 'Salami Sando', requiredOptions: [{ group_id: 'size', option_id: 'full' }] },
  'veggie-ciabatta': { menuId: '1048', group: 'food', zh: '拉布尼素食三明治', en: 'Labneh Sando', requiredOptions: [{ group_id: 'size', option_id: 'full' }] },
  'yogurt-cheesecake': { menuId: '1055', group: 'food', zh: '草莓酸奶芝士蛋糕', en: 'Strawberry Yogurt Cheesecake', requiredOptions: [] },
  'blueberry-cheesecake': { menuId: '1056', group: 'food', zh: '蓝莓酸奶芝士蛋糕', en: 'Blueberry Yogurt Cheesecake', requiredOptions: [] },
  'grain-bagel': { menuId: '1042', group: 'food', zh: '厚抹奶酪谷物贝果', en: 'Seeded Bagel with Cream Cheese', requiredOptions: [] },
  'plain-bagel': { menuId: '1041', group: 'food', zh: '厚抹奶酪经典贝果', en: 'NYC Cream Cheese Bagel', requiredOptions: [] }
};

const DEMO_PREVIEW_FALLBACK = false;

let sharedWallet = null;
let lastOwnerToken = '';
let pendingMenuJump = null;
let lastUsedGroup = '';
const preferredRedemptionNos = new Set();
const selectedRedemptionNos = new Set();
let userCustomizedSelection = false;
const pendingRedeemPromises = new Set();
const pointsListeners = new Set();
let pendingSummarySync = null;
let mutationEpoch = 0;
let checkoutVouchersEnabled = true;

function getStoredToken() {
  try {
    if (typeof wx !== 'undefined' && typeof wx.getStorageSync === 'function') {
      return wx.getStorageSync('tevo_jwt') || wx.getStorageSync('token') || '';
    }
  } catch (_) {}
  return '';
}

function hasAuthToken() {
  return !!getStoredToken();
}

function syncOwner() {
  const tok = getStoredToken();
  if (tok !== lastOwnerToken) {
    lastOwnerToken = tok;
    mutationEpoch += 1;
    lastUsedGroup = '';
    preferredRedemptionNos.clear();
    selectedRedemptionNos.clear();
    userCustomizedSelection = false;
    checkoutVouchersEnabled = true;
    if (sharedWallet) sharedWallet.resetOwner();
  }
}

function getWallet(products, editions) {
  if (!sharedWallet) {
    lastOwnerToken = getStoredToken();
    sharedWallet = createWallet(products || DEFAULT_PRODUCTS, editions || DEFAULT_EDITIONS);
  } else {
    syncOwner();
  }
  return sharedWallet;
}

function getPointsSummary() {
  syncOwner();
  if (!hasAuthToken() || !sharedWallet || !sharedWallet.hasServerBalance()) return null;
  return {
    availablePoints: sharedWallet.balance(),
    heldPoints: sharedWallet.heldPoints(),
    debtPoints: sharedWallet.debtPoints(),
    nextExpiry: sharedWallet.nextExpiry(),
    expiryBuckets: sharedWallet.expiryBuckets(),
  };
}

function notifyPointsListeners() {
  const summary = getPointsSummary();
  pointsListeners.forEach(listener => listener(summary));
}

function subscribePoints(listener) {
  pointsListeners.add(listener);
  return () => pointsListeners.delete(listener);
}

async function syncFromServer({ vouchersOnly = false } = {}) {
  if (!hasAuthToken()) return false;
  const token = getStoredToken();
  const wallet = getWallet();
  if (pendingRedeemPromises.size > 0) {
    await Promise.allSettled([...pendingRedeemPromises]);
  }
  if (getStoredToken() !== token) return false;
  const startEpoch = mutationEpoch;
  try {
    const vouchersApi = require('../api/vouchers');
    const pointsApi = !vouchersOnly ? require('../api/points') : null;
    const [res, pts] = await Promise.all([
      vouchersApi.listVouchers(),
      pointsApi && typeof pointsApi.refresh === 'function'
        ? pointsApi.refresh().catch(() => null)
        : Promise.resolve(null),
    ]);
    if (getStoredToken() !== token || mutationEpoch !== startEpoch) return false;
    const rows = Array.isArray(res) ? res : res.vouchers;
    const liveBalance = res && typeof res.availablePoints === 'number'
      ? res.availablePoints
      : (pts && typeof pts.balance === 'number' ? pts.balance : undefined);
    const liveHeld = res && typeof res.heldPoints === 'number' ? res.heldPoints : undefined;
    wallet.setServerState(rows, liveBalance, liveHeld, {
      debtPoints: res && typeof res.debtPoints === 'number' ? res.debtPoints : 0,
      nextExpiry: res ? (res.nextExpiry || null) : null,
      expiryBuckets: res && Array.isArray(res.expiryBuckets) ? res.expiryBuckets : [],
    });
    notifyPointsListeners();
    return true;
  } catch (_) {
    return false;
  }
}

function syncPointsSummary() {
  if (!hasAuthToken()) return Promise.resolve(null);
  const token = getStoredToken();
  if (pendingSummarySync && pendingSummarySync.token === token) return pendingSummarySync.promise;
  const op = { token };
  op.promise = syncFromServer({ vouchersOnly: true })
    .then(ok => (getStoredToken() === token && (ok || getPointsSummary()) ? getPointsSummary() : null))
    .finally(() => {
      if (pendingSummarySync === op) pendingSummarySync = null;
    });
  pendingSummarySync = op;
  return op.promise;
}

async function ensureSynced() {
  if (!hasAuthToken()) return false;
  return syncFromServer({ vouchersOnly: true });
}

function redeemWithServer(catalogItemId) {
  syncOwner();
  if (!hasAuthToken()) return null;
  const wallet = getWallet();
  const record = wallet.issue(catalogItemId);
  if (!record) return null;
  mutationEpoch += 1;
  notifyPointsListeners();
  if (hasAuthToken()) {
    const vouchersApi = require('../api/vouchers');
    const op = vouchersApi.redeemVoucher({
      redemptionNo: record.redemptionNo,
      catalogItemId,
      designCode: record.design,
    }).then(res => {
      record.serverBacked = true;
      if (res && (res.expires_date_bj || res.hold_expires_at)) {
        record.expiresDate = res.expires_date_bj || String(res.hold_expires_at).slice(0, 10);
      }
      if (res && typeof res.availablePoints === 'number') wallet.setBalance(res.availablePoints);
      if (res && typeof res.heldPoints === 'number') wallet.setHeldPoints(res.heldPoints);
      if (res) wallet.setMeta(res);
      notifyPointsListeners();
    }).catch(err => {
      mutationEpoch += 1;
      wallet.release(record.n);
      notifyPointsListeners();
      if (typeof wx !== 'undefined' && typeof wx.showToast === 'function') {
        wx.showToast({ title: (err && err.userMessage) || '积分兑换失败，请稍后重试', icon: 'none' });
      }
    }).finally(() => {
      pendingRedeemPromises.delete(op);
    });
    pendingRedeemPromises.add(op);
  }
  return record;
}

async function cancelWithServer(n) {
  const wallet = getWallet();
  if (pendingRedeemPromises.size > 0) {
    await Promise.allSettled([...pendingRedeemPromises]);
  }
  const target = wallet.owned.find(v => v.n === n && v.state === 'active');
  if (!target) return false;
  let res = null;
  if (hasAuthToken() && target.serverBacked && target.redemptionNo) {
    const vouchersApi = require('../api/vouchers');
    res = await vouchersApi.cancelVoucher(target.redemptionNo);
  }
  mutationEpoch += 1;
  preferredRedemptionNos.delete(target.redemptionNo);
  selectedRedemptionNos.delete(target.redemptionNo);
  wallet.release(n);
  if (res && typeof res.availablePoints === 'number') wallet.setBalance(res.availablePoints);
  if (res && typeof res.heldPoints === 'number') wallet.setHeldPoints(res.heldPoints);
  if (res) wallet.setMeta(res);
  notifyPointsListeners();
  return true;
}

function requestUseInMenu(voucherId, redemptionNo) {
  const meta = MENU_MAP[voucherId] || { menuId: '', group: 'food', zh: '', en: '', requiredOptions: [] };
  lastUsedGroup = meta.group || 'food';
  if (redemptionNo && IDENTIFIER.test(redemptionNo)) {
    preferredRedemptionNos.add(redemptionNo);
    selectedRedemptionNos.add(redemptionNo);
    userCustomizedSelection = false;
    checkoutVouchersEnabled = true;
  }
  pendingMenuJump = {
    voucherId,
    redemptionNo: redemptionNo || '',
    menuId: meta.menuId,
    group: meta.group,
    zh: meta.zh,
    en: meta.en,
    requiredOptions: meta.requiredOptions || [],
    at: Date.now()
  };
}

function setCheckoutVouchersEnabled(enabled) {
  checkoutVouchersEnabled = !!enabled;
  if (!checkoutVouchersEnabled) {
    selectedRedemptionNos.clear();
    userCustomizedSelection = true;
  } else {
    userCustomizedSelection = false;
  }
}

function isCheckoutVouchersEnabled() {
  return checkoutVouchersEnabled;
}

function slotKeyOf(itemId, options) {
  const opts = (options || []).map(o => o.group_id + ':' + o.option_id).sort().join(',');
  return String(itemId) + '|' + opts;
}

function activeServerCandidates() {
  if (!sharedWallet) return [];
  const candidates = sharedWallet.owned.filter(v =>
    v.state === 'active' &&
    v.serverBacked === true &&
    !v.boundOrderId &&
    typeof v.redemptionNo === 'string' &&
    IDENTIFIER.test(v.redemptionNo) &&
    MENU_MAP[v.id]
  );
  candidates.sort((a, b) => {
    const pa = preferredRedemptionNos.has(a.redemptionNo) ? 0 : 1;
    const pb = preferredRedemptionNos.has(b.redemptionNo) ? 0 : 1;
    return pa - pb || a.n - b.n;
  });
  return candidates;
}

function normalizeSlots(formalItems) {
  if (!Array.isArray(formalItems)) return [];
  return formalItems.map(line => ({
    itemId: String(line.item_id),
    qty: line.quantity,
    opts: new Set((line.options || []).map(o => o.group_id + ':' + o.option_id)),
    slotKey: slotKeyOf(line.item_id, line.options),
  }));
}

function findMatchingSlot(slots, meta, { requireRemaining = false } = {}) {
  const req = meta.requiredOptions || [];
  return slots.find(r =>
    (!requireRemaining || r.qty > 0) &&
    r.itemId === String(meta.menuId) &&
    req.every(o => r.opts.has(o.group_id + ':' + o.option_id))
  );
}

// Match server-backed active unbound vouchers against formal cart lines (up to each line's quantity).
function matchCartVouchers(formalItems, { allowToggleOff = true } = {}) {
  if (allowToggleOff && !checkoutVouchersEnabled) return [];
  if (!Array.isArray(formalItems) || !formalItems.length) return [];
  const candidates = activeServerCandidates();
  if (!candidates.length) return [];
  const remaining = normalizeSlots(formalItems);
  const pool = (allowToggleOff && userCustomizedSelection)
    ? candidates.filter(v => selectedRedemptionNos.has(v.redemptionNo))
    : candidates;
  const matched = [];
  for (const v of pool) {
    const slot = findMatchingSlot(remaining, MENU_MAP[v.id], { requireRemaining: true });
    if (slot) {
      slot.qty -= 1;
      matched.push(v.redemptionNo);
    }
  }
  if (allowToggleOff && !userCustomizedSelection) {
    selectedRedemptionNos.clear();
    for (const no of matched) selectedRedemptionNos.add(no);
  }
  return matched.sort();
}

function listCartVoucherOptions(formalItems, priceBySlotKey = {}) {
  const candidates = activeServerCandidates();
  if (!candidates.length) return [];
  const chosen = new Set(matchCartVouchers(formalItems, { allowToggleOff: true }));
  const slots = normalizeSlots(formalItems);
  const idCounts = {};
  for (const v of candidates) idCounts[v.id] = (idCounts[v.id] || 0) + 1;
  const rows = candidates.map(v => {
    const meta = MENU_MAP[v.id];
    const matchedSlot = findMatchingSlot(slots, meta, { requireRemaining: false });
    const eligible = !!(matchedSlot && matchedSlot.qty > 0);
    const sameItemWrongSpec = !eligible && slots.some(s => s.itemId === String(meta.menuId) && s.qty > 0);
    const discountText = matchedSlot && priceBySlotKey[matchedSlot.slotKey] ? priceBySlotKey[matchedSlot.slotKey] : '';
    return {
      redemptionNo: v.redemptionNo,
      codeHint: idCounts[v.id] > 1 ? v.redemptionNo.slice(-4) : '',
      id: v.id,
      menuId: String(meta.menuId),
      zh: meta.zh,
      en: meta.en,
      eligible,
      checked: chosen.has(v.redemptionNo),
      discountText,
      reasonZh: sameItemWrongSpec ? '需选整份规格' : '本单未点该菜品',
      reasonEn: sameItemWrongSpec ? 'Requires Full size' : 'Item not in cart',
    };
  });
  rows.sort((a, b) => (a.eligible === b.eligible ? 0 : a.eligible ? -1 : 1));
  return rows;
}

function toggleVoucherByNo(redemptionNo, formalItems) {
  const candidates = activeServerCandidates();
  const target = candidates.find(v => v.redemptionNo === redemptionNo);
  if (!target) return false;
  const slots = normalizeSlots(formalItems);
  const slot = findMatchingSlot(slots, MENU_MAP[target.id], { requireRemaining: false });
  if (!slot || slot.qty <= 0) return false;

  const baseline = new Set(matchCartVouchers(formalItems, { allowToggleOff: true }));
  selectedRedemptionNos.clear();
  for (const no of baseline) selectedRedemptionNos.add(no);
  userCustomizedSelection = true;

  if (selectedRedemptionNos.has(redemptionNo)) {
    selectedRedemptionNos.delete(redemptionNo);
  } else {
    const sameSlotChosen = candidates.filter(v =>
      selectedRedemptionNos.has(v.redemptionNo) &&
      findMatchingSlot([slot], MENU_MAP[v.id], { requireRemaining: false })
    );
    while (sameSlotChosen.length >= slot.qty) {
      selectedRedemptionNos.delete(sameSlotChosen.shift().redemptionNo);
    }
    selectedRedemptionNos.add(redemptionNo);
  }
  checkoutVouchersEnabled = selectedRedemptionNos.size > 0;
  return true;
}

function countAvailableCartVouchers(formalItems) {
  return matchCartVouchers(formalItems, { allowToggleOff: false }).length;
}

function markOrderVouchersUsed(redemptionNos) {
  if (!sharedWallet || !Array.isArray(redemptionNos) || !redemptionNos.length) return;
  const set = new Set(redemptionNos);
  let consumedPoints = 0;
  for (const v of sharedWallet.owned) {
    if (set.has(v.redemptionNo)) {
      if (v.state === 'active') {
        const prod = DEFAULT_PRODUCTS.find(p => p.id === v.id);
        if (prod) consumedPoints += prod.points;
      }
      v.state = 'used';
      preferredRedemptionNos.delete(v.redemptionNo);
      selectedRedemptionNos.delete(v.redemptionNo);
    }
  }
  if (consumedPoints > 0 && typeof sharedWallet.consumeHeld === 'function') {
    mutationEpoch += 1;
    sharedWallet.consumeHeld(consumedPoints);
    notifyPointsListeners();
  }
  lastUsedGroup = '';
  userCustomizedSelection = false;
  checkoutVouchersEnabled = true;
}

function peekPendingMenuJump() {
  if (pendingMenuJump && Date.now() - pendingMenuJump.at > 30000) {
    pendingMenuJump = null;
  }
  return pendingMenuJump;
}

function consumePendingMenuJump() {
  const next = peekPendingMenuJump();
  pendingMenuJump = null;
  return next;
}

function getBubbleKind() {
  const active = hasAuthToken()
    ? activeServerCandidates()
    : (sharedWallet ? sharedWallet.owned.filter(v => v.state === 'active' && !v.boundOrderId) : []);
  if (active.some(v => (MENU_MAP[v.id] && MENU_MAP[v.id].group) === 'food')) return 'food';
  if (active.some(v => (MENU_MAP[v.id] && MENU_MAP[v.id].group) === 'drinks')) return 'drinks';
  return DEMO_PREVIEW_FALLBACK ? 'food' : '';
}

module.exports = {
  MENU_MAP,
  hasAuthToken,
  getWallet,
  getPointsSummary,
  syncPointsSummary,
  subscribePoints,
  syncFromServer,
  ensureSynced,
  redeemWithServer,
  cancelWithServer,
  requestUseInMenu,
  setCheckoutVouchersEnabled,
  isCheckoutVouchersEnabled,
  matchCartVouchers,
  listCartVoucherOptions,
  toggleVoucherByNo,
  countAvailableCartVouchers,
  markOrderVouchersUsed,
  peekPendingMenuJump,
  consumePendingMenuJump,
  getBubbleKind
};
