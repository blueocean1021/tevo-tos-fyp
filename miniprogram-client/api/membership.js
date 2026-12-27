// Contract: membership owner docs/00-current/MEMBERSHIP_CONTRACT_20261013.md.
// Always use the authenticated canonical account API, including in a payment pilot.
const { request } = require('../utils/request');
const { getToken, getUser } = require('../utils/auth');
const { getLang } = require('../utils/i18n');
const { CARD_THEMES } = require('../utils/member-card-style');
const offers = new WeakMap();

function identity() {
  const token = getToken(), user = getUser();
  const id = user && String(user.id);
  if (!token || !/^[1-9][0-9]*$/.test(id || '') || !Number.isSafeInteger(Number(id))) {
    throw { code: 'MEMBERSHIP_SESSION_REQUIRED' };
  }
  return { token, id };
}
function errorCode(error) {
  const data = error && error.data || {};
  return typeof data.detail === 'string' ? data.detail : data.error || error && error.code;
}
function normalize(response, owner, locale) {
  const current = identity();
  if (owner.token !== current.token || owner.id !== current.id) throw { code: 'MEMBERSHIP_SESSION_CHANGED' };
  const m = response && response.membership, c = response && response.consent;
  if (!response || response.success !== true || !m || String(m.member_id) !== owner.id ||
      !['not_joined', 'active', 'phone_required', 'revoked'].includes(m.status) ||
      typeof m.is_member !== 'boolean' || m.is_member !== (m.status === 'active') ||
      ![null, 'active', 'revoked'].includes(m.enrollment_status) ||
      typeof m.phone_bound !== 'boolean' || typeof m.phone_verified !== 'boolean' ||
      m.phone_required !== !(m.phone_bound && m.phone_verified) ||
      (m.status === 'active' && (m.enrollment_status !== 'active' || m.phone_required)) ||
      (m.status === 'phone_required' && (m.enrollment_status !== 'active' || !m.phone_required)) ||
      (m.status === 'not_joined' && m.enrollment_status !== null) ||
      (m.status === 'revoked' && m.enrollment_status !== 'revoked') ||
      !c || c.phone_required !== true || typeof c.version !== 'string' || !c.version || c.version.length > 64 ||
      !c.text || typeof c.text[locale] !== 'string' || !c.text[locale].trim() ||
      (['active', 'phone_required'].includes(m.status) && (!m.joined_at || !m.consent_version))) {
    throw { code: 'MEMBERSHIP_INVALID_RESPONSE' };
  }
  const result = Object.freeze({
    state: m.status === 'active' ? 'enrolled' : m.status === 'not_joined' ? 'not_enrolled' : m.status,
    starterIntroSeen: m.starter_intro_seen === true,
    showStarterIntro: m.show_starter_intro === true,
    starterChoicePending: m.starter_choice_pending === true,
    starterCardTheme: m.starter_card_theme || null,
    ownedThemes: m.is_member && Array.isArray(m.owned_card_themes)
      ? CARD_THEMES.filter(theme => m.owned_card_themes.includes(theme)) : [],
    phoneVerified: m.phone_bound && m.phone_verified,
    needsPhone: m.phone_required,
    consent: Object.freeze({ version: c.version, text: c.text[locale], locale })
  });
  offers.set(result, owner);
  return result;
}
async function getEnrollment() {
  const owner = identity(), locale = getLang() === 'en' ? 'en' : 'zh';
  try {
    return normalize(await request({ url: '/api/user/membership', data: { starter_choice: true } }), owner, locale);
  } catch (error) {
    if (error && [404, 503].includes(error.statusCode)) return { state: 'unavailable' };
    throw error;
  }
}
async function join(offer) {
  const owner = offers.get(offer), current = identity();
  if (!owner || owner.token !== current.token || owner.id !== current.id || offer.state !== 'not_enrolled' || offer.phoneVerified !== true) {
    throw { code: 'MEMBERSHIP_CONSENT_REFRESH_REQUIRED' };
  }
  offers.delete(offer); // A second click must query status or obtain fresh consent first.
  const response = await request({ url: '/api/user/membership/join', method: 'POST', data: {
    consent: true, consent_version: offer.consent.version, locale: offer.consent.locale
  } });
  return normalize(response, owner, offer.consent.locale);
}
async function pickStarter(theme) {
  const owner = identity(), locale = getLang() === 'en' ? 'en' : 'zh';
  return normalize(await request({ url: '/api/user/membership/starter-card', method: 'POST', data: { theme } }), owner, locale);
}
async function beginStarterIntro() {
  const owner = identity(), locale = getLang() === 'en' ? 'en' : 'zh';
  return normalize(await request({ url: '/api/user/membership/starter-intro', method: 'POST' }), owner, locale);
}
module.exports = { getEnrollment, join, pickStarter, beginStarterIntro, errorCode };
