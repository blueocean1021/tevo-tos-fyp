const { request } = require('../utils/request');
const { getToken, getUser } = require('../utils/auth');
const offers = new WeakMap();
function owner() {
  const token = getToken(), id = String((getUser() || {}).id || '');
  if (!token || !/^[1-9][0-9]*$/.test(id) || !Number.isSafeInteger(Number(id))) throw new Error('LEGACY_SESSION_REQUIRED');
  return { token, id };
}
function normalize(response, expected) {
  const now = owner(), r = response && response.legacy_membership;
  if (now.token !== expected.token || now.id !== expected.id) throw new Error('LEGACY_SESSION_CHANGED');
  if (!response || response.success !== true || !r || String(r.member_id) !== expected.id ||
      !/^[A-Za-z0-9_-]{1,64}$/.test(r.store_id || '') ||
      !['phone_required', 'not_found', 'unavailable', 'review_required', 'eligible', 'claimed'].includes(r.status) ||
      r.consent_version !== 'legacy-phone-claim-v1') throw new Error('LEGACY_INVALID_RESPONSE');
  const a = r.assets;
  if (r.status === 'claimed' ? (!a || a.source !== 'meituan' ||
      !Number.isSafeInteger(a.source_points) || a.source_points < 0 ||
      !Number.isSafeInteger(a.source_balance_fen) || a.source_balance_fen < 0 ||
      a.balance_spendable !== false || a.points_imported !== false ||
      a.migration_status !== 'pending_asset_reconciliation' ||
      typeof a.snapshot_at !== 'string' || !Number.isFinite(Date.parse(a.snapshot_at))) : a !== null) {
    throw new Error('LEGACY_INVALID_ASSETS');
  }
  const result = Object.freeze({ state: r.status, storeId: r.store_id,
    assets: a ? Object.freeze({ points: a.source_points, balanceFen: a.source_balance_fen,
      snapshotAt: a.snapshot_at }) : null, consentVersion: r.consent_version });
  offers.set(result, expected);
  return result;
}
async function read() {
  const expected = owner();
  return normalize(await request({ url: '/api/user/legacy-membership' }), expected);
}
async function claim(offer) {
  const expected = offers.get(offer), now = owner();
  if (!expected || offer.state !== 'eligible' || now.token !== expected.token || now.id !== expected.id) {
    throw new Error('LEGACY_REFRESH_REQUIRED');
  }
  offers.delete(offer);
  return normalize(await request({ url: '/api/user/legacy-membership/claim', method: 'POST',
    data: { consent: true, consent_version: offer.consentVersion } }), expected);
}
module.exports = { read, claim };
