// Home and menu follow the same saved request; neither creates an opening.
const auth = require('./auth');
const scanned = require('./scanned-table');
const handoff = require('./opening-menu-handoff');
const opening = require('../api/dining-open');
const entries = require('../api/dining-entry');

function stop(owner) {
  clearTimeout(owner._scannedOpeningTimer);
  owner._scannedOpeningTimer = undefined;
  owner._openingFollowGeneration = (owner._openingFollowGeneration || 0) + 1;
}

function start(owner, { visible, table, onTable, onLabel }) {
  stop(owner);
  const hint = scanned.current(), token = auth.getToken();
  if (onLabel) onLabel(hint);
  if (!hint || !auth.isLoggedIn() || table || !visible()) return;
  const generation = owner._openingFollowGeneration;
  const pending = handoff.current(hint, token);
  const current = () => {
    const latest = scanned.current();
    return visible() && generation === owner._openingFollowGeneration && token === auth.getToken() && latest &&
      latest.at === hint.at && latest.storeId === hint.storeId && latest.tableId === hint.tableId;
  };
  let attempts = 0;
  const retry = () => {
    if (!current()) return;
    const delay = attempts < 12 ? 800 : attempts < 18 ? 1500 : 2000;
    attempts += 1;
    owner._scannedOpeningTimer = setTimeout(query, delay);
  };
  async function query() {
    if (!current()) return;
    try {
      if (!opening.saved(hint.storeId, hint.tableId)) return;
      const result = await opening.query(hint.storeId, hint.tableId);
      if (!current()) return;
      if (pending && result.request_id !== pending.requestId) { retry(); return; }
      if (result.status === 'opened' && result.can_continue) {
        const entry = await entries.adoptOpening(result);
        if (!current()) return;
        entries.rememberCurrentTable(entry);
        onTable(entry);
        if (pending) handoff.clear(pending);
      } else if (result.status === 'opened' && !result.can_continue) {
        scanned.clear();
        if (pending) handoff.clear(pending);
        if (onLabel) onLabel(null);
      } else if (pending && ['unknown', 'rejected', 'not_found'].includes(result.status)) {
        handoff.clear(pending);
        require('./scan-failure').home(result.status === 'unknown'
          ? '门店开台结果尚未确认，请联系店员核对，勿重复开台。'
          : '本次开台申请尚未完成，请联系店员核对。');
      } else if (['queued', 'executing'].includes(result.status)) {
        // Waiting for the other scan is not a failed opening. Keep following
        // while visible, including after the former 28-second polling limit.
        retry();
      }
    } catch (error) {
      if (pending) retry();
    }
  }
  return query();
}

module.exports = { start, stop };
