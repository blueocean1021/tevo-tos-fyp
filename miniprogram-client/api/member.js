// 会员接口 · 全部只读 · 真后端路由 = /api/user/*（TOS 后端 ordersystem）
const { USE_MOCK, LOGIN_PILOT, READONLY_CATALOG_PREVIEW, PAYMENT_PILOT } = require('../config');
const { request } = require('../utils/request');
const pointsApi = require('./points');
const mock = require('../mock/member');

function fmtDate(iso) {
  if (!iso) return '';
  return String(iso).replace('T', ' ').slice(0, 16);   // 2025-11-03T14:30:00 → 2025-11-03 14:30
}
function summarize(items) {
  if (!Array.isArray(items) || !items.length) return '—';
  const { dishName, isEn, t } = require('../utils/i18n');
  const sep = isEn() ? ', ' : '、';
  return items.map(it => (dishName(it) || t('item_fallback')) + ' ×' + (it.quantity || it.qty || 1)).join(sep);
}
// 状态文案走 i18n（英文模式整页都得是英文，不然中英混排很脏）
function statusText(s) {
  const { t } = require('../utils/i18n');
  const map = {
    pending: 'st_unpaid', unpaid: 'st_unpaid', paid: 'st_paid', preparing: 'st_preparing',
    ready: 'st_serving', served: 'st_served', completed: 'st_done',
    cancelled: 'st_cancelled', canceled: 'st_cancelled', refunded: 'st_refunded'
  };
  const key = map[String(s || '').toLowerCase()];
  return key ? t(key) : (s || '');
}

// Tévo member profile.
function getProfile() {
  if (USE_MOCK && !PAYMENT_PILOT && !LOGIN_PILOT && !READONLY_CATALOG_PREVIEW) return mock.getProfile();
  return request({ url: '/api/user/info' }).then(r => {
    const u = (r && r.user) || {};
    const memberId = r && r.success === true && /^[1-9][0-9]*$/.test(String(u.id)) && Number.isSafeInteger(Number(u.id)) ? String(Number(u.id)) : '';
    const memberNumber = u.member_number == null ? memberId : memberId && /^[1-9][0-9]*$/.test(String(u.member_number)) && Number.isSafeInteger(Number(u.member_number)) ? String(Number(u.member_number)) : '';
    return {
      member_id: memberId,
      member_number: memberNumber,
      nickname: u.nickname || 'Tevo用户',
      // 是否已由用户设置过昵称：资料步用它决定要不要展示，不能拿默认昵称冒充已完善。
      nickname_set: !!(u.nickname && String(u.nickname).trim()),
      gender: [0, 1, 2].includes(u.gender) ? u.gender : 0,
      birthday: typeof u.birthday === 'string' ? u.birthday : null,
      avatar: u.avatar || '',
      points: u.points || 0,
      phone: u.phone || '',
      phone_masked: u.phone_masked || maskPhone(u.phone),
      phone_verified: u.phone_verified === true,
      // New APIs expose binding flags, not the underlying WeChat identity.
      // Explicit false must win over any legacy fields in the response.
      wx_bound: u.wx_bound != null ? !!u.wx_bound : !!u.openid,
      phone_bound: u.phone_bound != null ? !!u.phone_bound : !!u.phone
    };
  });
}

function getLocalPoints() {
  return pointsApi.refresh().then(value => {
    if (!Number.isSafeInteger(value.consumption_points) || value.consumption_points < 0) {
      throw { code: 'POINTS_INVALID_RESPONSE' };
    }
    return { balance: value.consumption_points };
  });
}

async function getTotalPoints() {
  const localPromise = getLocalPoints();
  let summaryPromise = Promise.resolve(null);
  if (!USE_MOCK && !LOGIN_PILOT && !PAYMENT_PILOT && !READONLY_CATALOG_PREVIEW) {
    const walletStore = require('../utils/reward-wallet-store');
    if (walletStore && typeof walletStore.syncPointsSummary === 'function') {
      summaryPromise = walletStore.syncPointsSummary().catch(() => null);
    }
  }
  const [local, summary] = await Promise.all([localPromise, summaryPromise]);
  const hasAvailable = summary && Number.isSafeInteger(summary.availablePoints) && summary.availablePoints >= 0;
  return {
    available: true,
    points: hasAvailable ? summary.availablePoints : local.balance,
    heldPoints: hasAvailable && Number.isSafeInteger(summary.heldPoints) && summary.heldPoints > 0 ? summary.heldPoints : 0,
    ledgerPoints: local.balance
  };
}

function maskPhone(phone) {
  const value = String(phone || '');
  return /^1[3-9][0-9]{9}$/.test(value) ? value.slice(0, 3) + '****' + value.slice(-4) : '';
}

// 消费记录（历史订单）：GET /api/user/orders
function getRecords() {
  if (LOGIN_PILOT || PAYMENT_PILOT) return Promise.reject({ statusCode: 503, data: { error: 'CUSTOMER_LOGIN_ONLY' } });

  if (USE_MOCK) return mock.getRecords();
  return request({ url: '/api/user/orders', data: { limit: 20, offset: 0 } }).then(r => {
    const orders = (r && r.orders) || [];
    return orders.map(o => ({
      id: 'TEVO' + o.order_id,
      date: fmtDate(o.created_at),
      amount: o.total || 0,
      summary: summarize(o.items),
      status: statusText(o.status)
    }));
  });
}

// 积分流水：真账本 GET /api/user/points/transactions
// 规则（Jack 2026-07 定）：消费1元=1积分；100积分=1元（抵现，下一版接入结算）
function reasonText(r) {
  const { t } = require('../utils/i18n');
  const map = {
    earn_order: 'pts_earn', groupon_earn: 'pts_groupon_earn', redeem_order: 'pts_redeem', redeem_refund: 'pts_redeem_back',
    earn_revoke: 'pts_revoke', groupon_revoke: 'pts_groupon_revoke', adjust: 'pts_adjust'
  };
  const key = map[r];
  return key ? t(key) : (r || '');
}
function getPoints() {
  if (LOGIN_PILOT || PAYMENT_PILOT) return Promise.reject({ statusCode: 503, data: { error: 'CUSTOMER_LOGIN_ONLY' } });

  if (USE_MOCK) return mock.getPoints();
  return request({ url: '/api/user/points/transactions', data: { limit: 50, offset: 0, consumption_only: true } }).then(r => {
    const txs = (r && r.transactions) || [];
    return txs.map(t => ({
      id: 'p' + t.id,
      date: fmtDate(t.created_at),
      change: t.change || 0,
      reason: reasonText(t.reason) + (t.order_id ? ' · TEVO' + t.order_id : '')
    }));
  });
}

// 改昵称(输入框 type=nickname 可一键填微信昵称)
function updateNickname(nickname) {
  return updateProfile({ nickname });
}

function updateProfile(changes) {
  const fields = Object.keys(changes);
  if (!fields.length || fields.some(key => !['nickname', 'gender', 'birthday'].includes(key))) {
    return Promise.reject(new Error('INVALID_PROFILE_FIELDS'));
  }
  return request({ url: '/api/user/info', method: 'PUT', data: changes }).then(r => {
    if (!r || r.success !== true || !r.user || fields.some(key => r.user[key] !== changes[key])) {
      throw new Error('INVALID_PROFILE_UPDATE_RESPONSE');
    }
    return r.user;
  });
}

// 传头像(chooseAvatar 按钮拿到的临时文件 → 传我们服务器)
// ⚠️ 走 wx.uploadFile,域名要在 mp 后台「uploadFile合法域名」里(跟 request/downloadFile 是三个列表)
function uploadAvatar(filePath) {
  if (READONLY_CATALOG_PREVIEW) return Promise.reject({ code: 'LOGIN_UNAVAILABLE' });
  if (LOGIN_PILOT || PAYMENT_PILOT) return Promise.reject({ statusCode: 503, data: { error: 'CUSTOMER_LOGIN_ONLY' } });

  const { BASE_URL } = require('../config');
  const { getToken } = require('../utils/auth');
  const token = getToken();
  if (!token) return Promise.reject({ code: 'AVATAR_SESSION_CHANGED' });
  return new Promise((resolve, reject) => {
    wx.uploadFile({
      url: BASE_URL + '/api/user/avatar',
      filePath, name: 'avatar',
      timeout: 30000,
      header: { Authorization: 'Bearer ' + token },
      success(res) {
        if (getToken() !== token) { reject({ code: 'AVATAR_SESSION_CHANGED' }); return; }
        if (res.statusCode === 401) { reject({ code: 'AVATAR_SESSION_CHANGED' }); return; }
        if (res.statusCode === 413) { reject({ code: 'AVATAR_TOO_LARGE' }); return; }
        if (res.statusCode === 415) { reject({ code: 'AVATAR_FORMAT_UNSUPPORTED' }); return; }
        try {
          const d = typeof res.data === 'string' ? JSON.parse(res.data) : res.data;
          if (res.statusCode >= 200 && res.statusCode < 300 && d && d.success === true &&
              typeof d.avatar === 'string' && /^https?:\/\/[^\s]+$/.test(d.avatar) &&
              (!BASE_URL.startsWith('https://') || d.avatar.startsWith('https://'))) resolve(d);
          else reject({ code: 'AVATAR_SAVE_UNCONFIRMED' });
        } catch (e) { reject({ code: 'AVATAR_SAVE_UNCONFIRMED' }); }
      },
      fail(error) {
        // Keep credentials and raw platform diagnostics out of customer UI.
        // Domain rejection happens before upload; a timeout may follow a commit.
        const message = String(error && error.errMsg || '');
        const code = /not in.*domain|domain.*not.*(?:allow|list)|合法域名/i.test(message)
          ? 'AVATAR_UPLOAD_DOMAIN_BLOCKED' : /timeout/i.test(message)
            ? 'AVATAR_SAVE_UNCONFIRMED' : 'AVATAR_NETWORK_ERROR';
        reject({ code });
      }
    });
  });
}

function avatarErrorKey(error) {
  const keys = { AVATAR_UPLOAD_DOMAIN_BLOCKED: 'me_avatar_domain_error', AVATAR_TOO_LARGE: 'me_avatar_too_large',
    AVATAR_FORMAT_UNSUPPORTED: 'me_avatar_format_error', AVATAR_SESSION_CHANGED: 'me_avatar_session_error',
    AVATAR_SAVE_UNCONFIRMED: 'me_avatar_unknown', AVATAR_NETWORK_ERROR: 'me_avatar_network_error' };
  return keys[error && error.code] || 'me_save_fail';
}

module.exports = { getProfile, getRecords, getPoints, getLocalPoints, getTotalPoints, updateNickname, updateProfile, uploadAvatar, avatarErrorKey };
