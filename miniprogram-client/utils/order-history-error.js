// Only classify failures; never turn a rejected read into an empty order list.
function historyError(error) {
  const e = error || {}, data = e.data || {}, detail = data.detail;
  const code = data.error_code || data.error ||
    (typeof detail === 'string' ? detail : detail && (detail.error_code || detail.code));
  let kind = 'service';
  if (e.accountDisabled || ['ACCOUNT_DISABLED', 'MEMBER_UNAVAILABLE'].includes(code)) kind = 'disabled';
  else if (e.needLogin || e.statusCode === 401) kind = 'login';
  else if (e.statusCode === 403) kind = 'permission';
  else if (!e.statusCode && /request:fail|network|offline|timeout/i.test(e.errMsg || e.message || '')) kind = 'network';
  return { ...e, historyErrorKind: kind, errorKey: 'orders_error_' + kind,
    ...(kind === 'login' ? { needLogin: true } : {}),
    ...(kind === 'disabled' ? { accountDisabled: true } : {}) };
}
module.exports = { historyError };
