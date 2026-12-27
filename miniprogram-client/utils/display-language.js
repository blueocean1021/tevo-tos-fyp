// Presentation only. Never feed translated copy back into payment/round guards,
// request payloads, stored orders, names, notes, identifiers or monetary values.
const messages = require('./ui-messages');
const phrases = Object.keys(messages).sort((a, b) => b.length - a.length);
function text(value, lang, fallback = 'Status unavailable. Please refresh or ask our team for help.') {
  if (lang !== 'en' || typeof value !== 'string' || !/[\u3400-\u9fff]/.test(value)) return value;
  if (Object.prototype.hasOwnProperty.call(messages, value)) return messages[value];
  const reversed = /^退款积分已冲回：(\d+) 分$/.exec(value);
  if (reversed) return 'Refund points reversed: ' + reversed[1];
  const table = /^(\d+) 桌$/.exec(value);
  if (table) return 'Table ' + table[1];
  let translated = value;
  // Complete known phrases also occur in combined status lines and notices
  // containing a table number. Match longest first, leaving data untouched.
  phrases.forEach(phrase => { if (translated.includes(phrase)) translated = translated.split(phrase).join(messages[phrase]); });
  return /[\u3400-\u9fff]/.test(translated) ? fallback : translated;
}
const fields = ['error','errorText','notice','recoveryMessage','basketNotice','fulfillmentNotice','customerTitle','customerHint','customerPoints','customerAmountLabel','paymentStage','paymentAction','paymentRecoveryLabel','paymentStatus','refundStatus','kitchenStatus','bookkeepingStatus','settlementReversalStatus','checkoutStatus','pointsEarnStatus','pointsReversalStatus','finishLabel'];
function view(patch, lang, previous) {
  const copy = { ...previous };
  let changed = false;
  fields.forEach(key => {
    if (!Object.prototype.hasOwnProperty.call(patch, key)) return;
    copy[key] = text(patch[key], lang, key === 'error' || key === 'errorText'
      ? 'This action could not be confirmed. Check its status or ask our team for help; do not repeat an order or payment.'
      : undefined);
    changed = true;
  });
  return changed ? { ...patch, displayCopy: copy } : patch;
}
function receipt(value, lang) {
  if (lang !== 'en' || !value) return value;
  return { ...value, status: text(value.status, lang), hint: text(value.hint, lang),
    states: (value.states || []).map(row => ({ ...row, label: text(row.label, lang), value: text(row.value, lang) })),
    stateDetails: (value.stateDetails || []).map(row => ({ ...row, label: text(row.label, lang), value: text(row.value, lang) })) };
}
function nativeOptions(options, dialog = false) {
  const lang = require('./i18n').getLang();
  const localized = { ...options };
  ['title','content','placeholderText','confirmText','cancelText'].forEach(key => {
    // Editable content is the user's note/invoice title, not interface copy.
    if (key === 'content' && options.editable) return;
    if (options[key]) localized[key] = text(options[key], lang,
      'Please check again or ask our team for help.');
  });
  // Native dialogs otherwise inherit the phone's system language.
  if (dialog && lang === 'en') { localized.confirmText = localized.confirmText || 'OK'; localized.cancelText = localized.cancelText || 'Cancel'; }
  return localized;
}
function toast(options) { return wx.showToast(nativeOptions(options)); }
function modal(options) { return wx.showModal(nativeOptions(options, true)); }
function loading(options) { return wx.showLoading(nativeOptions(options)); }
module.exports = { text, view, receipt, toast, modal, loading };
