const { getToken, getUser } = require('./auth');
const { normalizeTheme } = require('./member-card-style');

function storageKey(memberId) {
  const user = getToken() ? getUser() : null;
  const owner = String(memberId || user && user.id || '');
  return 'tevo_card_theme:' + (/^[1-9][0-9]*$/.test(owner) ? owner : 'guest');
}

function read(memberId) {
  return normalizeTheme(wx.getStorageSync(storageKey(memberId)));
}

function write(memberId, theme) {
  wx.setStorageSync(storageKey(memberId), theme);
}

module.exports = { read, write };
