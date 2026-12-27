const { USE_MOCK, READONLY_CATALOG_PREVIEW } = require('../config');
const { request } = require('../utils/request');

const CACHE_TTL_MS = 60 * 1000;
let cachedPayload = null;
let cachedAt = 0;
let inflight = null;

function normalizePayload(raw) {
  if (!raw || raw.ok !== true) return null;
  const popups = Array.isArray(raw.popups) ? raw.popups : [];
  const menuBars = Array.isArray(raw.menu_bars) ? raw.menu_bars : [];
  const autoAdvanceMs = Number(raw.auto_advance_ms);
  return {
    ok: true,
    updated_at: String(raw.updated_at || ''),
    auto_advance_ms: Number.isFinite(autoAdvanceMs) && autoAdvanceMs >= 1500 ? autoAdvanceMs : 4000,
    popups,
    menu_bars: menuBars
  };
}

function getAnnouncements({ force = false } = {}) {
  if (USE_MOCK || READONLY_CATALOG_PREVIEW) {
    return Promise.resolve(null);
  }
  const now = Date.now();
  if (!force && cachedPayload && now - cachedAt < CACHE_TTL_MS) {
    return Promise.resolve(cachedPayload);
  }
  if (!force && inflight) {
    return inflight;
  }
  const promise = Promise.resolve()
    .then(() => request({ url: '/api/announcements', method: 'GET', timeout: 2500 }))
    .then(res => {
      const normalized = normalizePayload(res);
      if (normalized) {
        cachedPayload = normalized;
        cachedAt = Date.now();
      }
      return normalized;
    })
    .catch(() => null)
    .finally(() => {
      if (inflight === promise) inflight = null;
    });
  inflight = promise;
  return promise;
}

function clearCache() {
  cachedPayload = null;
  cachedAt = 0;
  inflight = null;
}

module.exports = {
  getAnnouncements,
  clearCache
};
