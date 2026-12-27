// 认证接口 · 真后端路由 = /api/auth/*（TOS 后端 ordersystem）
// 后端返回 LoginResponse {success, token, user:{id,nickname,...}, is_new_user}，
// 这里归一成页面认的结构（user_id / wx_bound / phone_bound）。
const { USE_MOCK, READONLY_CATALOG_PREVIEW, LOGIN_PILOT, PAYMENT_PILOT } = require('../config');
const { request } = require('../utils/request');
const mock = require('../mock/auth');

// 后端 user 对象 → 页面用户对象
function normLogin(r) {
  r = r || {};
  const u = r.user || {};
  if (r.success === false || !r.token || u.id == null) {
    throw new Error('INVALID_LOGIN_RESPONSE');
  }
  return {
    user_id: String(u.id), token: r.token, is_new_user: !!r.is_new_user,
    user: normalizeUser(u)
  };
}

function normalizeUser(u) {
  return {
    id: u.id, nickname: u.nickname || '', avatar: u.avatar || '', phone: u.phone || '',
    phone_masked: u.phone_masked || '',
    phone_verified: u.phone_verified === true,
    points: u.points || 0, level: u.level || 'normal',
    wx_bound: u.wx_bound != null ? !!u.wx_bound : !!u.openid,
    phone_bound: u.phone_bound != null ? !!u.phone_bound : !!u.phone
  };
}

// Validate an existing token without exchanging a new WeChat code.
function getCurrentUser() {
  return request({ url: '/api/user/info' }).then(r => {
    if (!r || r.success !== true || !r.user || r.user.id == null) {
      throw new Error('INVALID_SESSION_RESPONSE');
    }
    return normalizeUser(r.user);
  });
}

// 微信一键登录：code(+可选微信资料) → user_id + JWT
function wxLogin(code, profile) {
  if (READONLY_CATALOG_PREVIEW) return Promise.reject({ code: 'LOGIN_UNAVAILABLE' });
  if (USE_MOCK && !PAYMENT_PILOT && !LOGIN_PILOT) return mock.wxLogin(code);
  profile = profile || {};
  return request({
    url: '/api/auth/wx-login', method: 'POST',
    data: { code, nickname: profile.nickname, avatar: profile.avatar }
  }).then(normLogin);
}

// Both the full page and the login sheet use the same real WeChat code flow.
// Never substitute a fake code after a real wx.login failure.
async function loginWithWeChat() {
  if (READONLY_CATALOG_PREVIEW) throw { code: 'LOGIN_UNAVAILABLE' };
  const code = await new Promise((resolve, reject) => wx.login({
    success: result => result.code ? resolve(result.code) : reject(new Error('WECHAT_CODE_MISSING')),
    fail: reject
  }));
  return wxLogin(code);
}

function loginErrorKey(error, fallback = 'login_fail') {
  const body = error && error.data || {};
  const detail = body.detail;
  const code = body.error_code || body.error ||
    (typeof detail === 'string' ? detail : detail && (detail.error_code || detail.code));
  if (READONLY_CATALOG_PREVIEW || (error && error.code === 'LOGIN_UNAVAILABLE') || code === 'RECOVERY_READ_ONLY') return 'login_unavailable';
  if (code === 'ACCOUNT_DISABLED' || (error && error.accountDisabled)) return 'login_account_disabled';
  if (code === 'SESSION_INVALID' || (error && error.needLogin)) return 'login_session_expired';
  if (code === 'WECHAT_CODE_INVALID') return 'login_code_expired';
  if (code === 'CUSTOMER_LOGIN_ONLY' || code === 'PAYMENT_PILOT_ROUTE_BLOCKED') return 'customer_feature_unavailable';
  if (code === 'WECHAT_LOGIN_UNAVAILABLE' || code === 'CUSTOMER_DATABASE_UNAVAILABLE' || (error && error.statusCode === 503)) return 'login_service_unavailable';
  return fallback;
}

// 手机号 → 发验证码（⚠️ 真后端 dev 模式验证码固定 = 123456，不是 1234）
function sendCode(phone) {
  if (LOGIN_PILOT || PAYMENT_PILOT) return Promise.reject({ statusCode: 503, data: { error: 'CUSTOMER_LOGIN_ONLY' } });

  if (USE_MOCK) return mock.sendCode(phone);
  return request({ url: '/api/auth/send-sms', method: 'POST', data: { phone } })
    .then(r => ({ ok: !!(r && (r.success || r.ok)), ...(r || {}) }));
}

// 手机号 + 验证码 → user_id + JWT
function verifyPhone(phone, code) {
  if (LOGIN_PILOT || PAYMENT_PILOT) return Promise.reject({ statusCode: 503, data: { error: 'CUSTOMER_LOGIN_ONLY' } });

  if (USE_MOCK) return mock.verifyPhone(phone, code);
  return request({ url: '/api/auth/phone-login', method: 'POST', data: { phone, code } })
    .then(normLogin);
}

// 已登录 → 用微信 getPhoneNumber 的一次性 code 绑定手机号。
// 绑定账号与加入会员是两件独立的事，成功绑定不会虚构会员资格。
function bind(type, payload) {
  if (USE_MOCK && !LOGIN_PILOT && !PAYMENT_PILOT) return mock.bind(type);
  payload = payload || {};
  if (type === 'phone') {
    if (!payload.code) return Promise.reject(new Error('PHONE_CODE_REQUIRED'));
    return request({
      url: '/api/auth/bind-phone', method: 'POST',
      data: { code: payload.code }
    });
  }
  // 后端目前没有「手机号账号再绑微信」的接口；避免静默失败
  return Promise.reject(new Error('unsupported bind type: ' + type));
}

module.exports = { getCurrentUser, wxLogin, loginWithWeChat, loginErrorKey, sendCode, verifyPhone, bind };
