// 登录态：只负责把 JWT 和用户信息存进本地、取出来、清掉。
// user_id / 账号模型是后端的事，前端不管。
const TOKEN_KEY = 'tevo_jwt';
const USER_KEY = 'tevo_user';

function getToken() { return wx.getStorageSync(TOKEN_KEY) || ''; }
function setToken(t) { wx.setStorageSync(TOKEN_KEY, t || ''); }
function getUser() { return wx.getStorageSync(USER_KEY) || null; }
function setUser(u) { wx.setStorageSync(USER_KEY, u || null); }
function isLoggedIn() { return !!getToken(); }
function logout() {
  wx.removeStorageSync(TOKEN_KEY);
  wx.removeStorageSync(USER_KEY);
}

// 会员入会引导「只提示一次」的跨页标记：登录流程里已经弹过入会资料界面后，
// 跳转到「我的」页不得再自动弹出（按账号维度存，避免换号相互串扰）。
const JOIN_HINT_PREFIX = 'member_join_auto_hinted:';
function setJoinHinted(userId) {
  if (userId == null) return;
  try { wx.setStorageSync(JOIN_HINT_PREFIX + userId, 1); } catch (_) {}
}
function isJoinHinted(userId) {
  if (userId == null) return false;
  try { return !!wx.getStorageSync(JOIN_HINT_PREFIX + userId); } catch (_) { return false; }
}

module.exports = { getToken, setToken, getUser, setUser, isLoggedIn, logout, setJoinHinted, isJoinHinted };
