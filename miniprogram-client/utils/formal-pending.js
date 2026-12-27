const config=require('../config');
const BASE_URL=config.RECOVERY_STORAGE_ORIGIN || config.BASE_URL;
const wire=require('./formal-checkout');
const prefix='tevo_formal_checkout_v1:'+encodeURIComponent(BASE_URL || '')+':';
function key(owner) { return prefix+encodeURIComponent(String(owner)); }
function validate(r,owner) {
  if (!r || r.version!==1 || r.ownerId!==String(owner) || !/^[A-Za-z0-9_-]{16,64}$/.test(r.requestId || '') || !Number.isFinite(r.createdAt) || !['creating','created'].includes(r.phase) || (r.phase==='created' && !/^F[0-9a-f]{31}$/.test(r.orderId || ''))) throw {userMessage:'原正式订单记录异常，请联系服务人员，勿重复提交'};
  wire.validateSnapshot(r.snapshot);
  if(r.controlledScope){
    const controlled=require('../api/controlled-test'),s=controlled.scope(r.controlledScope);
    controlled.checkSnapshot(s,r.snapshot);
    if(r.requestId!==s.checkout_request_id || r.orderId && r.orderId!==s.order_id)throw {userMessage:'原测试订单记录不一致，请联系服务人员'};
  }
  return r;
}
function read(owner) { const r=wx.getStorageSync(key(owner));return r ? validate(r,owner) : null; }
function save(r) { validate(r,r.ownerId);try { wx.setStorageSync(key(r.ownerId),r);if (JSON.stringify(read(r.ownerId))!==JSON.stringify(r)) throw Error(); } catch (_) { throw {userMessage:'原订单保存失败，请勿再次提交，先查询原单'}; } }
function clearRejected(r) {
  const current=read(r.ownerId);
  if (!current || current.requestId!==r.requestId || current.phase!=='creating') throw {userMessage:'原订单记录已变化，请查询原单'};
  wx.removeStorageSync(key(r.ownerId));if (read(r.ownerId)) throw {userMessage:'原订单记录未清除，请查询原单'};
}
module.exports={read,save,clearRejected};

function archiveRejectedAttempt(r,reason) {
  const current=read(r.ownerId);
  if(!['order_not_sent','quote_changed'].includes(reason) || !current ||
      JSON.stringify(current)!==JSON.stringify(r) || r.phase!=='creating' || r.orderId)
    throw {userMessage:'原提交记录已变化，请查询原单'};
  const archiveKey=key(r.ownerId)+':rejected:'+r.requestId;
  const archived={record:r,reason,checkedAt:Date.now()};
  try {
    wx.setStorageSync(archiveKey,archived);
    if(JSON.stringify(wx.getStorageSync(archiveKey))!==JSON.stringify(archived))throw Error();
  } catch(_) {throw {userMessage:'未生成订单的提交记录保存失败，请稍后重试'};}
  clearRejected(r);
}
module.exports.archiveRejectedAttempt=archiveRejectedAttempt;

function archiveSupersededAttempt(r,scope) {
  const current=read(r.ownerId),controlled=require('../api/controlled-test');
  scope=controlled.scope(scope);
  if(!current || JSON.stringify(current)!==JSON.stringify(r) || current.phase!=='creating' || current.orderId ||
      !controlled.active(scope) || current.requestId===scope.checkout_request_id || current.snapshot.store_id!==scope.store_id)
    throw {userMessage:'原提交记录或测试范围已变化，请重新查询'};
  // Retain the full original reference for audit. No server cancellation,
  // basket deletion, payment attempt deletion, or automatic resubmission.
  const archiveKey=key(r.ownerId)+':superseded:'+r.requestId;
  const archived={record:r,supersededByScopeId:scope.scope_id,checkedAt:Date.now()};
  try {
    wx.setStorageSync(archiveKey,archived);
    if(JSON.stringify(wx.getStorageSync(archiveKey))!==JSON.stringify(archived))throw Error();
  } catch(_) {throw {userMessage:'旧提交记录保存失败，请保留当前页面后重试'};}
  clearRejected(r);
}
module.exports.archiveSupersededAttempt=archiveSupersededAttempt;

function recoverOriginal(r,result) {
  const current=read(r.ownerId),controlled=require('../api/controlled-test'),payment=require('./formal-payment');
  if(!current || JSON.stringify(current)!==JSON.stringify(r) || r.phase!=='creating' || r.orderId || !r.controlledScope)
    throw {userMessage:'原提交记录已变化，请重新查询'};
  const snapshot=payment.snapshot(result);
  wire.result(result,snapshot,r.ownerId);controlled.checkOrder(r.controlledScope,result);
  const archiveKey=key(r.ownerId)+':candidate-before-recovery:'+r.requestId;
  try {
    wx.setStorageSync(archiveKey,r);
    if(JSON.stringify(wx.getStorageSync(archiveKey))!==JSON.stringify(r))throw Error();
  } catch(_) {throw {userMessage:'原提交记录保存失败，请稍后查询'};}
  const saved={...r,snapshot,phase:'created',orderId:result.order_id};save(saved);return saved;
}
module.exports.recoverOriginal=recoverOriginal;

function clearResolved(r,result) {
  const current=read(r.ownerId),pay=require('./formal-payment');
  if(!current || current.requestId!==r.requestId || current.orderId!==result.order_id || !pay.state(result).terminal) throw {userMessage:'原订单仍待确认，不能清除'};
  wire.result(result,r.snapshot,r.ownerId);
  if(!r.snapshot.is_takeaway) {
    const f=result.fulfillment;
    // Keep only original request/snapshot references. Fresh server reads, never
    // this local archive, decide whether another round may begin.
    const k=roundKey(r.ownerId,r.snapshot.store_id,f.table_id,f.round_id,f.entry_id);
    try {
      wx.setStorageSync(k,r);
      if(JSON.stringify(wx.getStorageSync(k))!==JSON.stringify(r))throw Error();
    } catch(_) { throw {userMessage:'原订单历史记录保存失败，请保留当前订单后重试'}; }
  }
  wx.removeStorageSync(key(r.ownerId));if(read(r.ownerId))throw {userMessage:'原订单记录未清除，请稍后重试'};
}
module.exports.clearResolved=clearResolved;

function roundKey(owner,store,table,round,entry) {
  if(!/^[A-Za-z0-9_-]{1,64}$/.test(store) || ![table,round].every(n=>Number.isSafeInteger(n)&&n>0) || !/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(entry || ''))throw {userMessage:'原桌次记录无法核对'};
  return 'tevo_formal_round_v1:'+encodeURIComponent(BASE_URL || '')+':'+owner+':'+store+':'+table+':'+round+':'+entry;
}
function completedRound(owner,store,table,round,entry) {
  if(read(owner))throw {userMessage:'请先查询并结束本机原订单，再重新扫码'};
  const r=wx.getStorageSync(roundKey(owner,store,table,round,entry));
  if(!r)return null;
  validate(r,owner);
  if(r.phase!=='created' || r.snapshot.store_id!==store || r.snapshot.entry_id!==entry || r.snapshot.expected_round_id!==round || r.snapshot.is_takeaway)throw {userMessage:'原桌次历史订单不一致'};
  return r;
}
module.exports.completedRound=completedRound;
