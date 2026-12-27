const { USE_MOCK, READONLY_CATALOG_PREVIEW, LOGIN_PILOT, PAYMENT_PILOT } = require('../config');
const auth = require('./auth');
const authApi = require('../api/auth');
let inFlight = null;

// No token refresh or automatic login: only validate the current saved session.
function restoreSession() {
  if ((USE_MOCK && !LOGIN_PILOT && !PAYMENT_PILOT) || READONLY_CATALOG_PREVIEW) return Promise.resolve({ status: 'skipped' });
  const token = auth.getToken();
  if (!token) return Promise.resolve({ status: 'guest' });
  if (inFlight && inFlight.token === token) return inFlight.promise;
  const operation = { token };
  operation.promise = Promise.resolve().then(() => {
    if (auth.getToken() !== token) throw { sessionChanged: true };
    return authApi.getCurrentUser();
  }).then(user => {
    if (auth.getToken() !== token) return { status: 'changed' };
    auth.setUser(user);
    return { status: 'ready' };
  }).catch(error => {
    const current = auth.getToken();
    if ((error && error.sessionChanged) || (current && current !== token)) return { status: 'changed' };
    const messageKey = authApi.loginErrorKey(error, 'login_service_unavailable');
    if (messageKey === 'login_session_expired' || messageKey === 'login_account_disabled') {
      if (current === token) auth.logout();
      return { status: messageKey === 'login_account_disabled' ? 'disabled' : 'expired', messageKey };
    }
    if (!current) return { status: 'changed' };
    // Keep the candidate token during outages, but do not call it verified.
    return { status: 'unavailable', messageKey };
  }).finally(() => { if (inFlight === operation) inFlight = null; });
  inFlight = operation;
  return operation.promise;
}

module.exports = { restoreSession };
