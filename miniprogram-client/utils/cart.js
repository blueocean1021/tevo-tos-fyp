const { LOGIN_PILOT, PAYMENT_PILOT, FORMAL_CHECKOUT, SHARED_CART_CHECKOUT, BASE_URL: API_ORIGIN, RECOVERY_STORAGE_ORIGIN, FORMAL_STORE_ID } = require('../config');
const BASE_URL = RECOVERY_STORAGE_ORIGIN || API_ORIGIN;
// 购物车。两种模式：
//   separate（各点各的，默认）—— 纯本地，存 app.globalData.cart + storage，跟以前一模一样
//   together（一起点一起结）—— 服务端按桌台轮次存一份，几个人的手机改的是同一份
//
// 关键取舍：**对外接口保持同步**（list/count/total 都同步返回），页面代码一行不用改。
// together 模式下本地这份是「镜像」——先乐观改本地让手感跟以前一样快，同时把增量
// 操作推给服务端，服务端返回的权威结果再覆盖回来。别人加的菜靠 syncFromServer()
// 拉（购物车页开着时轮询）。
const STORE_KEY = 'tevo_cart';
const MODE_KEY = 'tevo_cart_mode';
const REVISION_KEY = 'tevo_cart_revision_v1';
const DRAFT_KEY='tevo_unseated_cart_v1:'+encodeURIComponent(BASE_URL)+':'+encodeURIComponent(FORMAL_STORE_ID || '');
const usesDraft=SHARED_CART_CHECKOUT && FORMAL_CHECKOUT && !PAYMENT_PILOT;
function draftState() {
  const user=require('./auth').getUser(),owner=user && user.id!=null?String(user.id):'guest';
  const saved=wx.getStorageSync(DRAFT_KEY);
  const baskets=saved && saved.version===1 && saved.baskets && typeof saved.baskets==='object'?saved.baskets:{};
  // Claim anonymous selections in one storage write when login completes.
  if(owner!=='guest' && baskets.guest && Array.isArray(baskets.guest.items) && baskets.guest.items.length) {
    const rows=[...((baskets[owner] && baskets[owner].items) || [])].map(row=>({...row}));
    for(const item of baskets.guest.items){const found=rows.find(row=>row.key===item.key);if(found)found.qty+=item.qty;else rows.push({...item});}
    baskets[owner]={items:rows,lastTransfer:null};delete baskets.guest;
    wx.setStorageSync(DRAFT_KEY,{version:1,baskets});
  }
  const basket=baskets[owner] || {items:[],lastTransfer:null};
  if(!Array.isArray(basket.items))throw {userMessage:'预选购物车无法读取，请联系服务人员'};
  return {owner,baskets,basket};
}
function clearDraft(){_persist([]);}
function pendingDraft(){const d=draftState();return {owner:d.owner,items:d.basket.items.map(row=>({...row}))};}
function consumeDraft(transfer,requestId) {
  const d=draftState();
  if(!transfer || transfer.owner!==d.owner || typeof transfer.key!=='string' || !Number.isSafeInteger(transfer.quantity) || transfer.quantity<1)throw {userMessage:'预选商品所属账号已变化，请重新核对'};
  if(d.basket.lastTransfer===requestId)return;
  // A late transfer can finish after this table is released and the customer
  // has edited their private basket. It must not consume those new selections.
  if(transfer.revision!==undefined && transfer.revision!==revision())return;
  const items=d.basket.items.map(row=>({...row})),row=items.find(row=>row.key===transfer.key);
  if(!row || row.qty!==transfer.quantity)throw {userMessage:'预选商品已变化，请先核对本桌购物车'};
  d.baskets[d.owner]={items:items.filter(item=>item.key!==transfer.key),lastTransfer:requestId};
  wx.setStorageSync(DRAFT_KEY,{version:1,baskets:d.baskets});
}


function _app() { return getApp(); }
function pilotKey() {
  const user = require('./auth').getUser();
  return 'tevo_payment_pilot_cart:' + encodeURIComponent(BASE_URL) + ':' + encodeURIComponent(user && user.id != null ? String(user.id) : 'guest');
}
function _persist(list) {
  if (PAYMENT_PILOT) { wx.setStorageSync(pilotKey(), list); return; }
  // Advance before a mutation so an old paid order can never erase a newly
  // added identical basket, including after a page/process restart.
  const next=revision()+1;
  if(!Number.isSafeInteger(next))throw Error('CART_REVISION_EXHAUSTED');
  wx.setStorageSync(REVISION_KEY,next);
  if(usesDraft){const d=draftState();d.baskets[d.owner]={items:list,lastTransfer:d.basket.lastTransfer};wx.setStorageSync(DRAFT_KEY,{version:1,baskets:d.baskets});return;}
  wx.setStorageSync(STORE_KEY, list);
  _app().globalData.cart = list;
}
function revision() {
  const value=wx.getStorageSync(REVISION_KEY);
  if(value===undefined || value===null || value==='')return 0;
  if(!Number.isSafeInteger(value) || value<0)throw Error('CART_REVISION_INVALID');
  return value;
}

// 由 商品 + 已选规格 生成唯一 key，用来合并相同项
function makeKey(menuItemId, modifiers) {
  const ids = FORMAL_CHECKOUT && !PAYMENT_PILOT
    ? JSON.stringify((modifiers || []).map(m => [m.groupId, m.optionId]).sort())
    : (modifiers || []).map(m => m.optionId).sort().join(',');
  return menuItemId + '|' + ids;
}

function list() {
  if (SHARED_CART_CHECKOUT && FORMAL_CHECKOUT && !PAYMENT_PILOT && require('../api/shared-cart').enabled()) return require('../api/shared-cart').list();
  if (scannedDining()) return [];
  if (PAYMENT_PILOT) {
    const saved = wx.getStorageSync(pilotKey());
    return Array.isArray(saved) ? saved : [];
  }
  return usesDraft?pendingDraft().items:(_app().globalData.cart || []);
}

// ---- 模式 ----
// 本地存一份就够：服务端那份是全桌共用的权威值，进桌/轮询时会同步回来。
function getMode() {
  if (SHARED_CART_CHECKOUT && FORMAL_CHECKOUT && !PAYMENT_PILOT && require('../api/shared-cart').enabled()) return 'together';
  if (PAYMENT_PILOT || FORMAL_CHECKOUT) return 'separate';
  const m = wx.getStorageSync(MODE_KEY);
  return m === 'together' ? 'together' : 'separate';
}
function _setModeLocal(mode) {
  wx.setStorageSync(MODE_KEY, mode === 'together' ? 'together' : 'separate');
}
// 没选桌台就谈不上共享，一律按本地走
function isShared() { return getMode() === 'together' && !!(_app().globalData.table); }

// 切模式：本地先记上，再告诉服务端（全桌共用），然后把车拉回来对齐
function setMode(mode) {
  if (PAYMENT_PILOT || FORMAL_CHECKOUT) return Promise.resolve(false);
  if (LOGIN_PILOT) return Promise.resolve(false);
  _setModeLocal(mode);
  if (!_app().globalData.table) return Promise.resolve();
  return require('../api/tablecart').setMode(mode)
    .then(r => { _persist(_fromServer(r.items)); return r; })
    .catch(() => { /* 网络不好不拦人，下次同步再对齐 */ });
}

// 服务端行 → 本地行（字段本来就同构，这里只兜一下数字类型）
function _fromServer(items) {
  return (items || []).map(it => ({
    ...it,
    qty: Number(it.qty || 0),
    unitPrice: Number(it.unitPrice || 0),
  }));
}

// 从服务端拉一份覆盖本地（购物车页轮询用）。返回是否有变化。
function syncFromServer() {
  if (SHARED_CART_CHECKOUT && FORMAL_CHECKOUT && !PAYMENT_PILOT) return prepareShared().catch(()=>false);
  if (PAYMENT_PILOT || FORMAL_CHECKOUT) return Promise.resolve(false);
  if (LOGIN_PILOT) return Promise.resolve(false);
  if (!isShared()) return Promise.resolve(false);
  return require('../api/tablecart').getCart().then(r => {
    const next = _fromServer(r.items);
    const changed = JSON.stringify(next) !== JSON.stringify(list());
    if (changed) _persist(next);
    // 服务端说这桌改回「各点各的」了，跟着切
    if (r.mode && r.mode !== getMode()) _setModeLocal(r.mode);
    return changed;
  }).catch(() => false);
}

// 推给服务端，用权威结果覆盖本地镜像
function _push(p) {
  return p.then(r => { _persist(_fromServer(r.items)); return r; })
    .catch(() => { /* 失败就保留乐观结果，下次 sync 会纠正 */ });
}

// item: { menuItemId, name, basePrice, emoji, modifiers:[{group,optionId,optionName,price}], qty }
function add(item, checked=false) {
  if (SHARED_CART_CHECKOUT && FORMAL_CHECKOUT && !PAYMENT_PILOT && !checked) return formalEdit(()=>add(item,true),{line:formalLine(item),delta:item.qty},item);
  if (LOGIN_PILOT) return Promise.resolve(false);
  if (PAYMENT_PILOT) {
    const pilot = require('./payment-pilot');
    if (!pilot.allowed() || !pilot.cartItem(item) || list().length !== 0) {
      require('./display-language').toast({ title: '内测限购 1 件测试商品；权限失效请刷新菜单', icon: 'none' });
      return false;
    }
  }
  const cart = list().map(line=>({...line}));
  const key = makeKey(item.menuItemId, item.modifiers);
  const lineTotal = item.basePrice + (item.modifiers || []).reduce((s, m) => s + (m.price || 0), 0);
  const found = cart.find(c => c.key === key);
  if (found) {
    found.qty += item.qty;
  } else {
    cart.push({ ...item, key, unitPrice: lineTotal });
  }
  _persist(cart);                                  // 先本地，手感不变

  if (isShared()) {
    _push(require('../api/tablecart').addItem({ ...item, key, unitPrice: lineTotal }));
  }
}

function changeQty(key, delta, checked=false) {
  if (SHARED_CART_CHECKOUT && FORMAL_CHECKOUT && !PAYMENT_PILOT && !checked) { const it=list().find(c=>c.key===key);if(!it)return;return formalEdit(()=>changeQty(key,delta,true),{line:formalLine(it),delta}); }
  if (LOGIN_PILOT) return Promise.resolve(false);
  let cart = list().map(line=>({...line}));
  const it = cart.find(c => c.key === key);
  if (!it) return;
  if (PAYMENT_PILOT && (!Number.isInteger(delta) || it.qty + delta > 1)) {
    require('./display-language').toast({ title: '内测每单限 1 件', icon: 'none' });
    return false;
  }
  it.qty += delta;
  if (it.qty <= 0) cart = cart.filter(c => c.key !== key);
  _persist(cart);

  if (isShared()) _push(require('../api/tablecart').changeQty(key, delta));
}

function remove(key, checked=false) {
  if (SHARED_CART_CHECKOUT && FORMAL_CHECKOUT && !PAYMENT_PILOT && !checked) { const it=list().find(c=>c.key===key);if(!it)return;return formalEdit(()=>remove(key,true),{line:formalLine(it),delta:-it.qty}); }
  if (LOGIN_PILOT) return Promise.resolve(false);
  const shared = isShared();
  _persist(list().filter(c => c.key !== key));
  if (shared) _push(require('../api/tablecart').removeItem(key));
}

function clear(checked=false) {
  if (SHARED_CART_CHECKOUT && FORMAL_CHECKOUT && !PAYMENT_PILOT && !checked) return formalEdit(()=>clear(true),{clear:true});
  if (LOGIN_PILOT) return Promise.resolve(false);
  const shared = isShared();
  _persist([]);
  if (shared) _push(require('../api/tablecart').clearCart());
}

function count() { return list().reduce((s, c) => s + c.qty, 0); }

function total() {
  return list().reduce((s, c) => s + c.unitPrice * c.qty, 0);
}

let preparingShared = 0;
async function prepareShared() {
  if(!SHARED_CART_CHECKOUT)return;
  const api=require('../api/shared-cart');
  preparingShared += 1;
  try {
    await api.settled();
    const changed=await api.sync();
    return await api.importDraft() || changed;
  } finally {
    preparingShared = Math.max(0, preparingShared - 1);
  }
}
function formalLine(item) { return {item_id:Number(item.menuItemId),quantity:1,options:(item.modifiers || []).map(m=>({group_id:m.groupId,option_id:m.optionId}))}; }
function presentation() {
  const value=SHARED_CART_CHECKOUT && FORMAL_CHECKOUT && !PAYMENT_PILOT && require('../api/shared-cart').enabled()
    ? require('../api/shared-cart').presentation():{items:list(),syncing:false,fulfillmentNotice:''};
  const draftPending=!!(usesDraft && scannedDining() && pendingDraft().items.length);
  const syncing = !!value.syncing || (preparingShared > 0 && draftPending);
  return {...value,syncing,draftPending,fulfillmentNotice:value.fulfillmentNotice || (draftPending?'部分预选商品尚未加入本桌，请重试或移除未同步预选':''),count:value.items.reduce((n,row)=>n+row.qty,0),total:value.items.reduce((n,row)=>n+row.qty*row.unitPrice,0)};
}
function subscribe(listener){return SHARED_CART_CHECKOUT && FORMAL_CHECKOUT && !PAYMENT_PILOT?require('../api/shared-cart').subscribe(listener):()=>{};}
async function formalEdit(local,operation,item) {
  const shared=require('../api/shared-cart');
  if(!shared.enabled() && !scannedDining())return local();
  if(pendingDraft().items.length){try{await prepareShared();}catch(e){require('./display-language').toast({title:e.userMessage || '预选商品尚未同步，请重试',icon:'none'});return false;}}
  let expected=null,preview=null;
  try {if(shared.enabled() && (operation.clear || operation.delta<0))expected=shared.version();}
  catch(e){require('./display-language').toast({title:e.userMessage,icon:'none'});return false;}
  try {const api=require('../api/shared-cart');preview=api.beginPreview(operation,item);if(!api.enabled())await api.sync();if(api.enabled())return await api.edit(operation,expected);if(scannedDining())throw {userMessage:'本桌点单尚未连接，请重新扫描桌码恢复；本次未加购'};return local();}
  catch(e){require('./display-language').toast({title:e.userMessage || '购物车同步失败，请刷新后重试',icon:'none'});return false;}
  finally {shared.endPreview(preview);}
}
function scannedDining() {
  return SHARED_CART_CHECKOUT && FORMAL_CHECKOUT && !PAYMENT_PILOT &&
    !!require('../api/dining-entry').currentTable();
}
let expiredModalOpen = false;
function restoreExpiredItems(items) {
  if (!usesDraft || scannedDining() || !Array.isArray(items) || !items.length) return false;
  const next = pendingDraft().items.map(row => ({ ...row }));
  for (const item of items) {
    if (!item || !Number.isSafeInteger(item.qty) || item.qty < 1) continue;
    const modifiers = Array.isArray(item.modifiers) ? item.modifiers.map(m => ({ ...m })) : [];
    const key = item.key || makeKey(item.menuItemId, modifiers);
    const found = next.find(row => row.key === key);
    if (found) found.qty += item.qty;
    else next.push({ ...item, modifiers, key });
  }
  _persist(next);
  return next.length > 0;
}
function promptExpiredRecovery(onBeforeNavigate) {
  if (!usesDraft || expiredModalOpen) return false;
  const shared = require('../api/shared-cart');
  const recovery = shared.takeExpiredRecovery ? shared.takeExpiredRecovery() : null;
  if (!recovery) return false;
  expiredModalOpen = true;
  const release = () => { expiredModalOpen = false; };
  require('./display-language').modal({
    title: '桌台已被重置',
    content: '当前桌台已由收银台重置，是否重新开台并恢复刚选的 ' + recovery.count + ' 件商品？',
    confirmText: '重新开台并恢复',
    cancelText: '暂不恢复',
    success(result) {
      release();
      if (!result || !result.confirm) return;
      restoreExpiredItems(recovery.items);
      if (typeof onBeforeNavigate === 'function') onBeforeNavigate();
      wx.navigateTo({ url: '/pages/scan/scan?i=' + encodeURIComponent(recovery.tableId) + '&landing=menu' });
    },
    fail() { release(); },
    complete() { release(); }
  });
  return true;
}
module.exports = {
  pendingDraft, consumeDraft, clearDraft, restoreExpiredItems, promptExpiredRecovery, discardDraft:()=>require('../api/shared-cart').discardDraft(), prepareShared, presentation, subscribe, makeKey, list, add, changeQty, remove, clear, count, total, revision,
  getMode, setMode, isShared, syncFromServer,
};
