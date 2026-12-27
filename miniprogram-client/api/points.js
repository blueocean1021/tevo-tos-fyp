// Canonical authenticated ledger only. Never derive balances from orders/profile/cache.
const config = require('../config');
const { request } = require('../utils/request');
const auth = require('../utils/auth');
let head = null, pending = null;
const listeners = new Set();
const clone = value => JSON.parse(JSON.stringify(value));
function peek() {
  const user = auth.getUser();
  if (!available() || !head || head.token !== auth.getToken() || head.id !== String(user && user.id)) return null;
  return { value: clone(head.value), updatedAt: head.updatedAt };
}
function subscribe(listener) { listeners.add(listener); return () => listeners.delete(listener); }
function available() {
  return !config.USE_MOCK && !config.READONLY_CATALOG_PREVIEW && !config.PAYMENT_PILOT &&
    (!config.LOGIN_PILOT || config.MEMBER_POINTS_PREVIEW === true);
}
function owner() {
  const token = auth.getToken(), user = auth.getUser(), id = user && String(user.id);
  if (!token || !/^[1-9][0-9]*$/.test(id || '') || !Number.isSafeInteger(Number(id))) throw { code: 'POINTS_SESSION_REQUIRED' };
  return { token, id };
}
function validId(id) { return Number.isSafeInteger(id) && id > 0; }
function invalid() { throw { code: 'POINTS_INVALID_RESPONSE' }; }
function normalize(r, memberId, limit, offset) {
  if (!r || r.success !== true || String(r.member_id) !== memberId || r.unit !== 'integer_points' ||
      !Number.isSafeInteger(r.balance) || r.balance < 0 || !Number.isSafeInteger(r.total) || r.total < 0 ||
      r.limit !== limit || r.offset !== offset || typeof r.has_more !== 'boolean' ||
      !['since_ledger_cutover', 'opening_pending'].includes(r.history_scope) ||
      !Array.isArray(r.transactions) || r.transactions.length !== Math.min(limit, Math.max(0, r.total - offset)) ||
      r.has_more !== (offset + r.transactions.length < r.total)) invalid();
  if ((!r.total && (r.balance !== 0 || r.history_scope !== 'opening_pending')) ||
      (r.total > 0 && r.history_scope !== 'since_ledger_cutover')) invalid();
  let previous;
  const transactions = r.transactions.map(row => {
    if (!row || !validId(row.id) || !Number.isSafeInteger(row.change) ||
        !Number.isSafeInteger(row.balance_after) || row.balance_after < 0 ||
        typeof row.reason !== 'string' || !row.reason ||
        typeof row.created_at !== 'string' || !row.created_at || !Number.isFinite(Date.parse(row.created_at)) ||
        (row.order_id != null && (typeof row.order_id !== 'string' || !/^[A-Za-z0-9_-]{1,64}$/.test(row.order_id))) ||
        (row.reverses_id != null && !validId(row.reverses_id))) invalid();
    if (row.reason === 'earn_order' && (row.change <= 0 || !row.order_id || row.reverses_id != null)) invalid();
    if (row.reason === 'earn_revoke' && (row.change >= 0 || !row.order_id || !validId(row.reverses_id))) invalid();
    if (previous && (previous.id <= row.id || previous.balance_after - previous.change !== row.balance_after)) invalid();
    previous = row;
    return { id: row.id, change: row.change, balance_after: row.balance_after, reason: row.reason,
      order_id: row.order_id || '', reverses_id: row.reverses_id || null,
      rule_version: typeof row.rule_version === 'string' ? row.rule_version : '', created_at: row.created_at };
  });
  if (offset === 0 && transactions.length && transactions[0].balance_after !== r.balance) invalid();
  if (r.consumption_points != null && (!Number.isSafeInteger(r.consumption_points) || r.consumption_points < 0)) invalid();
  return { balance: r.balance, consumption_points: r.consumption_points, total: r.total, hasMore: r.has_more, offset,
    historyScope: r.history_scope, transactions };
}
async function read({ limit = 20, offset = 0 } = {}) {
  if (!available()) throw { code: 'POINTS_UNAVAILABLE' };
  if (!Number.isInteger(limit) || limit < 1 || limit > 100 || !Number.isInteger(offset) || offset < 0 || offset > 100000) invalid();
  const before = owner();
  const r = await request({ url: '/api/user/points/transactions', data: { limit, offset, consumption_only: true } });
  const after = owner();
  if (before.token !== after.token || before.id !== after.id) throw { code: 'POINTS_SESSION_CHANGED' };
  if (!r || r.consumption_only !== true || r.balance !== r.consumption_points) invalid();
  const value = normalize(r, before.id, limit, offset);
  if (limit === 20 && offset === 0) {
    head = { ...before, value, updatedAt: Date.now() };
    listeners.forEach(listener => listener(clone(value)));
  }
  return value;
}
function refresh() {
  const session = owner();
  if (pending && pending.token === session.token && pending.id === session.id) return pending.promise;
  const operation = { ...session };
  operation.promise = read().finally(() => { if (pending === operation) pending = null; });
  pending = operation;
  return operation.promise;
}
module.exports = { available, read, normalize, peek, refresh, subscribe };
