// 认证 mock：返回结构对得上的假 user_id + JWT。
// 手机验证码 demo 固定为 1234。
const { mockResp } = require('./_util');

function wxLogin(code) {
  return mockResp({
    user_id: 'u_mock_wx',
    token: 'mock-jwt-wx-' + (code || 'x'),
    user: { nickname: '微信用户', avatar: '', wx_bound: true, phone_bound: false }
  });
}

function sendCode(phone) {
  // 真实环境这里触发短信；mock 直接成功，验证码写死 1234
  return mockResp({ ok: true, demo_code: '1234' });
}

function verifyPhone(phone, code) {
  if (code !== '1234') {
    return mockResp({ error: '验证码错误（demo 固定为 1234）' });
  }
  return mockResp({
    user_id: 'u_mock_phone',
    token: 'mock-jwt-phone',
    user: { nickname: '手机用户', avatar: '', wx_bound: false, phone_bound: true, phone }
  });
}

function bind(type) {
  return mockResp({ ok: true, type });
}

module.exports = { wxLogin, sendCode, verifyPhone, bind };
