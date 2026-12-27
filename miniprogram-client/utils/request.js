// 统一请求层：拼 BASE_URL、自动带 JWT、统一错误处理。
// 真后端模式（USE_MOCK=false）下，api/ 里的函数会调用它。
const { MEMBER_POINTS_PREVIEW, BASE_URL, READONLY_CATALOG_PREVIEW, CATALOG_STORE_ID, LOGIN_PILOT, PAYMENT_PILOT, FORMAL_CHECKOUT } = require('../config');
const { cataloguePath } = require('../api/store-catalog');
const { getToken } = require('./auth');

function transportRequest({ url, method = 'GET', data = {}, timeout = 10000, trace = null }) {
  if (!BASE_URL) return Promise.reject({ transportUnavailable: true, sandboxOffline: true });
  // Anonymous payment timing id only; never an order, member or payment reference.
  const traceId = typeof trace === 'string' && /^[0-9a-f]{16}$/.test(trace) ? trace : '';
  if (CATALOG_STORE_ID && !READONLY_CATALOG_PREVIEW) return Promise.reject({errMsg: '门店菜单仅在只读预览中启用'});
  const menuPath = CATALOG_STORE_ID ? cataloguePath(CATALOG_STORE_ID) : '/api/menu';
  if (READONLY_CATALOG_PREVIEW && (method !== 'GET' || url !== menuPath)) {
    return Promise.reject({ errMsg: '只读菜单预览：登录、订单、充值和支付均未连接' });
  }
  const membershipRoute = (method === 'GET' && url === '/api/user/membership') ||
    (method === 'POST' && ['/api/user/membership/join', '/api/user/membership/starter-card', '/api/user/membership/starter-intro'].includes(url)) ||
    (method === 'GET' && url === '/api/user/legacy-membership') ||
    (method === 'POST' && url === '/api/user/legacy-membership/claim');
  const accountWrite = (method === 'PUT' && url === '/api/user/info') ||
    (method === 'POST' && url === '/api/auth/bind-phone');
  const pointsRead = MEMBER_POINTS_PREVIEW === true && method === 'GET' && url === '/api/user/points/transactions';
  if (LOGIN_PILOT && !(pointsRead || membershipRoute || accountWrite || (method === 'GET' && ['/api/menu', '/api/user/info', '/api/announcements'].includes(url)) ||
      (method === 'POST' && url === '/api/auth/wx-login'))) {
    return Promise.reject({ statusCode: 503, data: { error: 'CUSTOMER_LOGIN_ONLY' } });
  }
  // Formal checkout is scoped to one immutable order, never a legacy table bill/cart.
  if (FORMAL_CHECKOUT && !PAYMENT_PILOT && /^\/(?:payment-pilot\/)?api\/table(?:[/?#]|$)/.test(url)) {
    return Promise.reject({statusCode:503,data:{error:'FORMAL_SINGLE_ORDER_ONLY'}});
  }
  let route = url;
  if (PAYMENT_PILOT) {
    const publicRead = method === 'GET' && ['/api/menu', '/api/user/info', '/api/announcements'].includes(url);
    const login = method === 'POST' && url === '/api/auth/wx-login';
    const orderRead = method === 'GET' && (
      ['/api/pilot/capabilities', '/api/order/history', '/api/order/cart/confirm-result'].includes(url) ||
      /^\/api\/order\/[A-Za-z0-9_-]{1,64}\/detail$/.test(url) ||
      /^\/api\/payment\/query\/[A-Za-z0-9_-]{1,64}$/.test(url));
    const orderWrite = method === 'POST' && ['/api/order/cart/confirm', '/api/payment/miniprogram/create'].includes(url);
    const cancel = method === 'DELETE' && /^\/api\/order\/[A-Za-z0-9_-]{1,64}$/.test(url);
    if (!/^https:\/\/[^/]+\/?$/.test(BASE_URL || '') || !(publicRead || login || membershipRoute || accountWrite || orderRead || orderWrite || cancel)) {
      return Promise.reject({ statusCode: 503, data: { error: 'PAYMENT_PILOT_ROUTE_BLOCKED' } });
    }
    if (orderRead || orderWrite || cancel) route = '/payment-pilot' + url;
  }
  return new Promise((resolve, reject) => {
    const token = READONLY_CATALOG_PREVIEW ? null : getToken();
    wx.request({
      url: (PAYMENT_PILOT ? BASE_URL.replace(/\/$/, '') : BASE_URL) + route,
      method,
      data,
      ...(timeout == null ? {} : { timeout }),
      header: {
        'Content-Type': 'application/json',
        ...((url === '/api/user/membership' || url.startsWith('/api/user/membership/')) &&
          wx.getAccountInfoSync?.().miniProgram?.envVersion === 'release'
          ? { 'X-TOS-Starter-Edition': 'first-public-selection-v1' } : {}),
        ...(token ? { Authorization: 'Bearer ' + token } : {}),
        ...(traceId ? { 'X-TOS-Trace': traceId } : {})
      },
      success(res) {
        // An old account's response must not replace data or log out a newer login.
        if (token && getToken() !== token) {
          reject({ errMsg: '登录状态已变化，请刷新后重试', sessionChanged: true });
          return;
        }
        if (res.statusCode === 401) {
          // token 失效/过期：清掉登录态，让调用方自己决定是否跳登录页
          const { logout } = require('./auth');
          if (token) logout();
          reject({ ...res, errMsg: '登录已过期，请重新登录', needLogin: true });
          return;
        }
        const body = res.data || {};
        const detail = body.detail;
        const code = body.error_code || body.error ||
          (typeof detail === 'string' ? detail : detail && (detail.error_code || detail.code));
        if (res.statusCode === 403 && code === 'ACCOUNT_DISABLED') {
          if (token) require('./auth').logout();
          reject({ ...res, accountDisabled: true, errMsg: '账号暂不可用，请联系门店' });
          return;
        }
        if (res.statusCode >= 200 && res.statusCode < 300) {
          resolve(res.data);
        } else {
          reject(res);
        }
      },
      fail(err) { reject({ ...err, transportUnavailable: true }); }
    });
  });
}

// Small session-only reuse window for display reads. Never cache table evidence,
// cart versions, quotes, payment reconciliation, order detail or failed replies.
const displayReads = new Map();
const displayListeners = new Set();
function subscribeDisplayChanges(listener) {
  displayListeners.add(listener);
  return () => displayListeners.delete(listener);
}
let displayOwner, displayEpoch = 0;
const copy = value => value == null ? value : JSON.parse(JSON.stringify(value));
function request(options) {
  // Public catalogue previews have no session and must never read credentials.
  if (READONLY_CATALOG_PREVIEW) return transportRequest(options);
  const method=options.method || 'GET',url=options.url || '',path=url.split('?')[0];
  const owner=getToken() || '';
  if(owner!==displayOwner){displayReads.clear();displayOwner=owner;displayEpoch++;}
  const summary=path==='/api/order/history' &&
    (/(?:[?&])view=summary(?:&|$)/.test(url) || options.data && options.data.view==='summary');
  const display=method==='GET' && (summary || ['/api/menu','/api/announcements','/api/user/info',
    '/api/user/membership','/api/user/legacy-membership','/api/user/points/transactions'].includes(path));
  const paymentQuery=/^\/api\/(?:shared\/)?payment\/query\//.test(path);
  const changesDisplay=(method!=='GET' && path!=='/api/dining/shared-cart/read') || paymentQuery;
  const notifyDisplay=paymentQuery || method!=='GET' &&
    /^\/api\/(?:(?:shared\/)?order\/(?!cart\/quote$)|(?:shared\/)?payment\/|(?:shared\/)?points\/vouchers\/|user\/|recharge\/|auth\/bind)/.test(path);
  const invalidate=()=>{displayReads.clear();displayEpoch++;};
  if(changesDisplay)invalidate();
  if(!display) {
    const result=transportRequest(options);
    return changesDisplay ? result.finally(() => {
      invalidate();
      if(notifyDisplay)displayListeners.forEach(listener => listener());
    }) : result;
  }
  const key=url+'|'+JSON.stringify(options.data || {}),now=Date.now();
  const deliver=value=>{
    if((getToken() || '')!==owner)throw {sessionChanged:true,errMsg:'登录状态已变化，请刷新后重试'};
    return copy(value);
  };
  const previous=displayReads.get(key);
  if(previous && (previous.pending || previous.expires>now))return previous.promise.then(deliver);
  // Bound memory even when the customer searches many different terms.
  if(displayReads.size>=32)displayReads.delete(displayReads.keys().next().value);
  const epoch=displayEpoch,record={pending:true,expires:0};
  record.promise=transportRequest(options).then(value=>{
    record.pending=false;record.expires=Date.now()+3000;
    if(displayOwner!==owner || displayEpoch!==epoch || (getToken() || '')!==owner || !value || value.success!==true) {
      if(displayReads.get(key)===record)displayReads.delete(key);
    }
    return value;
  },error=>{
    if(displayReads.get(key)===record)displayReads.delete(key);
    throw error;
  });
  displayReads.set(key,record);
  return record.promise.then(deliver);
}
module.exports = { request, subscribeDisplayChanges };
