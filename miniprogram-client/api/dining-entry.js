// An authenticated scan receipt is association evidence, never POS acceptance.
const config = require('../config');
const auth = require('../utils/auth');
const wire = require('../utils/formal-checkout');
const { request } = require('../utils/request');
const { newRequestId } = require('../utils/pending-checkout');
const prefix = 'tevo_dining_entry_v1:' + encodeURIComponent(config.RECOVERY_STORAGE_ORIGIN || config.BASE_URL || '') + ':';
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const states = ['awaiting_pos_confirmation', 'pos_table_confirmed', 'expired', 'table_changed', 'round_changed', 'table_unavailable'];
const inFlight = new Map();
const verifiedReceipts = new WeakMap();
let currentDisplay = null;
let refreshFlight = null;
function fail(message) { throw { userMessage: message }; }
function owner(create) {
  if (!(create ? wire.enabled() : wire.canRecover())) fail('扫码进店暂未开放，可先浏览菜单');
  const user = auth.getUser(), token = auth.getToken();
  if (!token || !user || !Number.isSafeInteger(Number(user.id)) || Number(user.id) <= 0) fail('请先登录，再扫描桌码');
  return { id: String(user.id), token };
}
function same(who) {
  const now = owner(false);
  if (now.id !== who.id || now.token !== who.token) fail('账号已变化，请重新扫码');
}
function scope(storeId, tableId) {
  if (typeof storeId !== 'string' || !/^[A-Za-z0-9_-]{1,64}$/.test(storeId) || !Number.isSafeInteger(tableId) || tableId <= 0) fail('门店或桌码尚未核实，请联系服务人员');
}
function key(who, storeId, tableId) { return prefix + who.id + ':' + storeId + ':' + tableId; }
function read(k, who, storeId, tableId) {
  const r = wx.getStorageSync(k);
  if (!r) return null;
  if (r.version !== 1 || r.ownerId !== who.id || r.storeId !== storeId || r.tableId !== tableId || !/^[A-Za-z0-9_-]{16,64}$/.test(r.requestId || '') || !Number.isFinite(r.createdAt)) fail('原扫码记录无法读取，请联系服务人员');
  return r;
}
function save(k, r) {
  try {
    wx.setStorageSync(k, r);
    if (JSON.stringify(wx.getStorageSync(k)) !== JSON.stringify(r)) throw Error('storage');
  } catch (_) { fail('扫码记录保存失败，尚未提交，请稍后重试'); }
}
function receipt(r, storeId, tableId, who) {
  if (!r || r.success !== true || !uuid.test(r.entry_id || '') || r.store_id !== storeId || r.table_id !== tableId || typeof r.table_number !== 'string' || !r.table_number.trim() || r.table_number.length > 20 ||
      !(r.round_id === null || Number.isSafeInteger(r.round_id) && r.round_id > 0) || !states.includes(r.status) || typeof r.expires_at !== 'string' || !Number.isFinite(Date.parse(r.expires_at)) ||
      typeof r.pos_table_confirmed !== 'boolean' || r.pos_table_confirmed !== (r.status === 'pos_table_confirmed') || r.pos_customer_visible !== false || typeof r.can_submit_pos_order !== 'boolean' ||
      (r.pos_table_confirmed && !Number.isSafeInteger(r.round_id)) ||
      (r.can_submit_pos_order && (!r.pos_table_confirmed || !uuid.test(r.controlled_test_scope_id || '') || !/^[A-Za-z0-9_-]{16,64}$/.test(r.checkout_request_id || '')))) fail('桌台关联结果无法核对，请查询原扫码记录');
  // Native table proof is distinct from accepted order or completed bookkeeping.
  const entry = { entry_id:r.entry_id, store_id:r.store_id, table_id:r.table_id, table_number:r.table_number,
    round_id:r.round_id, expires_at:r.expires_at, status:Date.parse(r.expires_at) <= Date.now() ? 'expired' : r.status,
    can_submit_pos_order:r.can_submit_pos_order && Date.parse(r.expires_at)>Date.now(),
    controlled_test_scope_id:r.controlled_test_scope_id || null, checkout_request_id:r.checkout_request_id || null, can_renew:['expired','table_changed','round_changed'].includes(r.status) };
  verifiedReceipts.set(entry, {who, entry:{...entry}});
  return entry;
}
async function run(who, storeId, tableId, k, renew, queryOnly) {
  let r = read(k, who, storeId, tableId), result;
  if (r) {
    result = await request({url:'/api/dining/entries/by-request/' + r.requestId});
    same(who);
    if (result && result.success === true && result.found === false) fail('原扫码结果尚未确认，请稍后再扫码查询，勿重复提交');
    if (!result || result.found !== true) fail('原扫码结果待确认，请稍后查询');
    const existing=receipt(result,storeId,tableId,who);
    if (!renew) return existing;
    // Re-query immediately before explicit renewal. Local expiry or a lost reply
    // never permits a new request. Keep the invalidated reference for recovery.
    if (!existing.can_renew) fail('原桌台关联仍有效或待确认，不能重新创建');
    save(k + ':history:' + r.requestId, r);
    r=null;
  }
  if (!r) {
    if (queryOnly) fail('请先扫描本次测试桌码，不能自动创建桌台关联');
    if (!wire.enabled()) fail('扫码进店暂未开放');
    const requestId = await newRequestId();
    same(who);
    r = {version:1, ownerId:who.id, storeId, tableId, requestId, createdAt:Date.now()};
    save(k, r); // Durable before the POST, including a lost response or process restart.
    result = await request({url:'/api/dining/entries', method:'POST', data:{store_id:storeId, table_id:tableId, request_id:requestId}});
    same(who);
  }
  return receipt(result, storeId, tableId, who);
}
function enter(storeId, tableId, {renew=false,queryOnly=false}={}) {
  let who, k;
  try { scope(storeId, tableId);who = owner(false);k = key(who, storeId, tableId); }
  catch (e) { return Promise.reject(e); }
  const current = inFlight.get(k);
  if (current) {
    if (current.token !== who.token || current.adopting) return Promise.reject({userMessage:'桌台关联正在恢复，请等待原查询结束后重试'});
    return current.promise;
  }
  const promise = run(who, storeId, tableId, k, renew===true, queryOnly===true).finally(() => inFlight.delete(k));
  inFlight.set(k, {token:who.token, promise});
  return promise;
}
async function joinCurrent(storeId, tableId, {fresh=false,stillCurrent=()=>true,expectedRound=null}={}) {
  if(config.SHARED_CART_CHECKOUT!==true)return null;
  scope(storeId,tableId);const who=owner(false);
  const check=()=>{same(who);if(!stillCurrent())fail('扫码页面已变化，请重新扫码');};
  const hint=await request({url:'/api/dining/join-availability?table_id='+tableId});check();
  if(!hint || hint.success!==true || hint.store_id!==storeId || hint.table_id!==tableId ||
     typeof hint.can_join!=='boolean' || (hint.can_join ? !Number.isSafeInteger(hint.round_id) || hint.round_id<=0 : hint.round_id!==null))fail('当前桌次暂时无法核实，请稍后重试');
  if(expectedRound!==null && (!hint.can_join || hint.round_id!==expectedRound))
    fail('原桌次暂不可加入，请联系店员核对桌台');
  if(!hint.can_join)return null;
  let entry=await enter(storeId,tableId);check();
  if(entry.can_renew && fresh){entry=await enter(storeId,tableId,{renew:true});check();}
  if(entry.status!=='pos_table_confirmed' || entry.round_id!==hint.round_id)fail('当前桌次已变化，请重新扫描桌码');
  return entry;
}
// Opening creates a fresh entry on the server. Verify it before replacing an old
// null-round scan reference; never POST another entry or trust a local open flag.
function adoptOpening(opened, freshScan) {
  let who,k;
  try {
    if(!opened || opened.status!=='opened' || opened.can_continue!==true || !['cloud-pos-open-observation-v1','reviewed-original-pos-open-evidence-v1'].includes(opened.evidence_source) ||
        !/^[A-Za-z0-9_-]{16,64}$/.test(opened.request_id || '') || !uuid.test(opened.entry_id || '') || !/^[A-Za-z0-9_-]{16,64}$/.test(opened.entry_request_id || '') || !Number.isSafeInteger(opened.round_id) || opened.round_id<=0)fail('开台关联资料不完整，请查询原开台请求');
    scope(opened.store_id,opened.table_id);who=owner(false);k=key(who,opened.store_id,opened.table_id);
    const current=inFlight.get(k);
    if(current) {
      if(current.token!==who.token)fail('账号已变化，请重新扫码');
      // The hidden menu may still be verifying this entry when the camera
      // returns. Wait for that read, then recheck the server-created entry.
      return current.promise.catch(()=>null).then(()=>{same(who);return adoptOpening(opened, freshScan);});
    }
  } catch(e) { return Promise.reject(e); }
  const promise=(async()=>{
    const raw=await request({url:'/api/dining/entries/by-request/'+opened.entry_request_id});same(who);
    if(!raw || raw.found!==true)fail('新桌次关联尚未确认，请查询原开台请求');
    const e=receipt(raw,opened.store_id,opened.table_id,who);
    if(e.entry_id!==opened.entry_id || e.round_id!==opened.round_id || e.table_number!==opened.table_number)fail('开台桌次与当前关联不一致，请联系服务人员');
    if(raw.status==='expired') throw {code:'OPENING_ENTRY_EXPIRED',userMessage:'原桌次扫码关联已过期，请重新扫描桌码'};
    if(!['awaiting_pos_confirmation','pos_table_confirmed'].includes(e.status))fail('开台桌次与当前关联不一致，请联系服务人员');
    const previous=read(k,who,opened.store_id,opened.table_id);
    if(previous && previous.requestId!==opened.entry_request_id)save(k+':history:'+previous.requestId,previous);
    if(!previous || previous.requestId!==opened.entry_request_id)save(k,{version:1,ownerId:who.id,storeId:opened.store_id,tableId:opened.table_id,requestId:opened.entry_request_id,createdAt:Date.now()});
    // A verified opening plus its fresh, matching entry is enough to show the
    // current table/menu. Do not promote the entry's POS/payment permissions.
    verifiedReceipts.get(e).openingRequestId=opened.request_id;
    return e;
  })().finally(()=>inFlight.delete(k));
  inFlight.set(k,{token:who.token,promise,adopting:true});
  if(!freshScan)return promise;
  return promise.catch(error=>{
    if(error.code!=='OPENING_ENTRY_EXPIRED')throw error;
    same(who);
    if(!freshScan())fail('扫码页面已变化，请重新扫码');
    // Rejoin only a still-open verified round; the opening itself is never resubmitted.
    return joinCurrent(opened.store_id,opened.table_id,{fresh:true,expectedRound:opened.round_id,stillCurrent:freshScan});
  });
}
// Session-only display context; never ordering/payment permission. Only receipts
// validated by this API can be adopted, not scanned IDs or legacy storage.
function clearCurrentTable() { currentDisplay=null; }
function releaseClosedTable({storeId,roundId,entryId}) {
  const table=currentTable();
  if(!table || table.storeId!==storeId || table.roundId!==roundId || table.entryId!==entryId)return false;
  clearCurrentTable();
  const scanned=require('../utils/scanned-table'),hint=scanned.current();
  if(hint && hint.storeId===storeId && hint.tableId===table.tableId)scanned.clear();
  return true;
}
function currentTable() {
  if(!currentDisplay)return null;
  const {who,entry:e,openingRequestId}=currentDisplay;
  try { same(who); } catch(_) { clearCurrentTable();return null; }
  const opened=!!openingRequestId && e.status==='awaiting_pos_confirmation';
  if((e.status!=='pos_table_confirmed' && !opened) || Date.parse(e.expires_at)<=Date.now() ||
      (config.FORMAL_STORE_ID && e.store_id!==config.FORMAL_STORE_ID)) { clearCurrentTable();return null; }
  return {id:e.table_number,tableId:e.table_id,storeId:e.store_id,roundId:e.round_id,entryId:e.entry_id};
}
function rememberCurrentTable(entry) {
  const verified=verifiedReceipts.get(entry);
  if(!verified)return null;
  currentDisplay=verified;
  return currentTable();
}
function refreshCurrentTable() {
  const table=currentTable(),expected=currentDisplay;
  if(!table)return Promise.resolve(null);
  if(refreshFlight && refreshFlight.expected===expected)return refreshFlight.promise;
  const flight={expected};
  flight.promise=recheckCurrentTable(table,expected).finally(()=>{
    if(refreshFlight===flight)refreshFlight=null;
  });
  refreshFlight=flight;
  return flight.promise;
}
async function recheckCurrentTable(table,expected) {
  try {
    let e;
    if(expected.openingRequestId) {
      // Revalidate the original opening as well as the entry; no POST or cached
      // label can re-establish this display context after a table turnover.
      const opened=await require('./dining-open').query(table.storeId,table.tableId);
      if(currentDisplay!==expected)return currentTable();
      if(opened.request_id!==expected.openingRequestId)throw Error('opening changed');
      if(opened.status==='opened' && !opened.can_continue) {
        releaseClosedTable(table);return null;
      }
      e=await adoptOpening(opened);
    } else e=await enter(table.storeId,table.tableId,{queryOnly:true});
    if(currentDisplay!==expected)return currentTable();
    if(e.entry_id!==table.entryId || e.round_id!==table.roundId || e.table_number!==table.id) {
      clearCurrentTable();return null;
    }
    return rememberCurrentTable(e);
  } catch(error) {
    // A temporary read failure does not revoke an already verified display.
    // Keep only this session's unexpired receipt; currentTable rechecks owner,
    // token and expiry. No ordering permission or new association is created.
    const transient=error && !error.needLogin && !error.sessionChanged && !error.accountDisabled &&
      (error.transportUnavailable===true || [408,429,500,502,504].includes(error.statusCode) ||
       error.statusCode===503 && error.data && error.data.detail==='FORMAL_DATABASE_UNAVAILABLE');
    if(currentDisplay===expected && !transient)clearCurrentTable();
    return currentTable();
  }
}
module.exports = { enter, joinCurrent, adoptOpening, currentTable, rememberCurrentTable, refreshCurrentTable, clearCurrentTable, releaseClosedTable };
