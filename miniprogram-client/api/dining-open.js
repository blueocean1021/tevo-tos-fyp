// Durable opening intent; a scan or a submitted tap never proves POS opening.
const config=require('../config');
const auth=require('../utils/auth');
const wire=require('../utils/formal-checkout');
const {request}=require('../utils/request');
const {newRequestId,validRequestId}=require('../utils/pending-checkout');
const prefix='tevo_dining_open_v1:'+encodeURIComponent(config.RECOVERY_STORAGE_ORIGIN || config.BASE_URL || '')+':';
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const states=['queued','executing','unknown','opened','rejected'];
const flights=new Map(),admissions=new WeakMap();
function fail(message='开台结果待确认，请查询原请求，勿重复开台') { throw {userMessage:message}; }
function enabled() { return config.FORMAL_TABLE_OPEN===true && wire.enabled(); }
function owner() {
  const user=auth.getUser(),token=auth.getToken();
  if(!wire.canRecover() || !token || !user || !Number.isSafeInteger(Number(user.id)) || Number(user.id)<=0)fail('请先登录，再核对开台请求');
  return {id:String(user.id),token};
}
function same(who) { const now=owner();if(now.id!==who.id || now.token!==who.token)fail('登录状态已变化，请重新核对原开台请求'); }
function key(who,storeId,tableId) {
  if(typeof storeId!=='string' || !/^[A-Za-z0-9_-]{1,64}$/.test(storeId) || !Number.isSafeInteger(tableId) || tableId<=0)fail('门店或桌码尚未核实');
  return prefix+who.id+':'+storeId+':'+tableId;
}
function read(k,who,storeId,tableId) {
  const r=wx.getStorageSync(k);
  if(!r)return null;
  if(r.version!==1 || r.ownerId!==who.id || r.storeId!==storeId || r.tableId!==tableId || !validRequestId(r.requestId) || !Number.isSafeInteger(r.people) || r.people<=0 || !Number.isFinite(r.createdAt))fail('原开台记录无法读取，请联系服务人员');
  if((r.scopeId!==undefined || r.roundGeneration!==undefined) && (!uuid.test(r.scopeId || '') || !Number.isSafeInteger(r.roundGeneration) || r.roundGeneration<0))fail('原开台范围记录无法核对');
  return r;
}
function saved(storeId,tableId) { const who=owner();return !!read(key(who,storeId,tableId),who,storeId,tableId); }
function savedPeople(storeId,tableId) {
  const who=owner();
  return read(key(who,storeId,tableId),who,storeId,tableId)?.people;
}
async function admission(who,storeId,tableId,people) {
  key(who,storeId,tableId);
  if(!enabled())fail('开台测试暂未开放，原请求仍可查询');
  const raw=await request({url:'/api/dining/open-availability?table_id='+tableId+(people>1?'&people='+people:'')});same(who);
  if(!enabled())fail('开台测试已关闭，原请求仍可查询');
  if(!raw || raw.success!==true || raw.available!==true || raw.reason!==null) {
    if(raw && raw.success===true && raw.available===false && raw.reason==='SHARED_TABLE_MEMBER_NOT_ALLOWED')
      throw {code:raw.reason,userMessage:'当前账号尚未加入本桌测试，请联系门店接入后再扫码。'};
    if(raw && raw.success===true && raw.available===false && raw.reason==='TABLE_OPEN_ALREADY_OCCUPIED')
      fail('本桌已在收银台点单，请直接向店员加单或清台后重新扫码');
    const expires=raw && raw.scope && raw.scope.expires_at;
    if(raw && raw.success===true && raw.available===false && raw.reason==='TABLE_OPEN_DISABLED' &&
       typeof expires==='string' && /(Z|[+-]\d\d:\d\d)$/.test(expires) && Number.isFinite(Date.parse(expires)) && Date.parse(expires)<=Date.now())
      fail('本次开台测试时段已结束，请联系门店重新开启；原申请仍保留');
    if(raw && raw.success===true && raw.available===false && raw.reason==='TABLE_OPEN_REQUEST_ALREADY_ACTIVE')
      fail('本桌已有开台申请，请联系服务人员核对；不会重复开台');
    fail('门店开台服务暂未就绪，可稍后刷新；原请求仍可查询');
  }
  const s=raw.scope;
  if(!s || s.store_id!==storeId || s.table_id!==tableId || !Number.isSafeInteger(people) || people<=0 || s.people!==people || typeof s.table_number!=='string' || !s.table_number.trim() || s.table_number.length>20 ||
      typeof s.expires_at!=='string' || !/(Z|[+-]\d\d:\d\d)$/.test(s.expires_at) || !Number.isFinite(Date.parse(s.expires_at)) || Date.parse(s.expires_at)<=Date.now())fail('当前桌码或人数不属于有效开台范围，请联系服务人员');
  const versioned=s.scope_id!==undefined || raw.round_generation!==undefined || raw.current_round_id!==undefined;
  if(versioned && (!uuid.test(s.scope_id || '') || !Number.isSafeInteger(raw.round_generation) || raw.round_generation<0 || raw.current_round_id!==null))fail('新桌次开台范围尚未核实');
  const gate={store_id:s.store_id,table_id:s.table_id,table_number:s.table_number,people:s.people,...(s.capacity?{capacity:s.capacity}:{}),expires_at:s.expires_at,...(versioned?{scope_id:s.scope_id,round_generation:raw.round_generation,current_round_id:null}:{})};
  return Object.freeze(gate);
}
function reuseAdmission(candidate,who,storeId,tableId,people) {
  const meta=candidate && admissions.get(candidate);
  if(meta)admissions.delete(candidate);
  if(!meta || meta.id!==who.id || meta.token!==who.token || people!==1 ||
     candidate.store_id!==storeId || candidate.table_id!==tableId ||
     !enabled() || Date.parse(candidate.expires_at)<=Date.now())return null;
  return candidate;
}
async function available(storeId,tableId,people) {
  const who=owner();
  const gate=await admission(who,storeId,tableId,people);
  if(people===1)admissions.set(gate,who);
  return gate;
}
function save(k,r) {
  try { wx.setStorageSync(k,r);if(JSON.stringify(wx.getStorageSync(k))!==JSON.stringify(r))throw Error('storage'); }
  catch(_) { fail('开台记录保存失败，尚未提交，请稍后重试'); }
}
function receipt(raw,r,isQuery) {
  if(!raw || raw.success!==true || (isQuery ? raw.found!==true : typeof raw.replayed!=='boolean') || raw.request_id!==r.requestId || raw.store_id!==r.storeId || raw.table_id!==r.tableId || raw.people!==r.people ||
      typeof raw.table_number!=='string' || !raw.table_number.trim() || raw.table_number.length>20 || !states.includes(raw.status) || typeof raw.can_continue!=='boolean' ||
      !(raw.reason_code===null || typeof raw.reason_code==='string' && /^[A-Za-z0-9_-]{1,80}$/.test(raw.reason_code)))fail();
  const opened=raw.status==='opened';
  if(raw.can_retry!==undefined && (typeof raw.can_retry!=='boolean' || raw.can_retry &&
      (raw.status!=='rejected' || !['TABLE_OPEN_SCOPE_EXPIRED','TABLE_OPEN_PREFLIGHT_FAILED','TABLE_OPEN_ALREADY_OCCUPIED','TABLE_OPEN_EMPTY_CANCELLED'].includes(raw.reason_code))))fail();
  if(raw.can_start_empty_round!==undefined && (typeof raw.can_start_empty_round!=='boolean' || raw.can_start_empty_round &&
      (!opened || raw.can_continue || raw.reason_code!=='TABLE_OPEN_ROUND_CHANGED')))fail();
  if((!opened && raw.can_continue) || (opened && (raw.can_continue ? raw.reason_code!==null : raw.reason_code!=='TABLE_OPEN_ROUND_CHANGED')) || (opened ?
      !Number.isSafeInteger(raw.round_id) || raw.round_id<=0 || !uuid.test(raw.entry_id || '') || !validRequestId(raw.entry_request_id) || !['cloud-pos-open-observation-v1','reviewed-original-pos-open-evidence-v1'].includes(raw.evidence_source) :
      raw.round_id!==null || raw.entry_id!==null || raw.entry_request_id!==null || raw.evidence_source!==null))fail();
  // Do not surface arbitrary backend messages or infer opening from a menu screen.
  const out={};
  for(const k of ['request_id','store_id','table_id','table_number','people','status','can_continue','round_id','entry_id','entry_request_id','evidence_source','reason_code'])out[k]=raw[k];
  out.can_retry=raw.can_retry===true;
  out.can_start_empty_round=raw.can_start_empty_round===true;
  return out;
}
async function run(who,storeId,tableId,k,people,create,resend,freshScan,stillCurrent,verifiedGate=null) {
  let emptyRoundRenewal=false;
  const context=()=>{
    same(who);if(stillCurrent && !stillCurrent())fail('扫码页面已变化，请重新扫码');
    if(emptyRoundRenewal && require('../utils/formal-pending').read(who.id))fail('请先核对本机原订单，再重新扫码');
  };
  let renewalGate=null,previous=null;
  let r=read(k,who,storeId,tableId),result;
  if(r || !create || resend || freshScan)admissions.delete(verifiedGate);
  if(r) {
    if(create && people!==r.people)fail('本桌已有原开台请求，人数不能通过重新提交修改');
    result=await request({url:'/api/dining/open-requests/by-request/'+r.requestId});
    same(who);
    if(!result || result.success!==true || result.found!==false) {
      const original=receipt(result,r,true);
      if(freshScan && original.status==='rejected' && original.can_retry) {
        // Only the server can certify a pre-intent rejection OR an audited
        // empty-table cancellation and reservation release. UNKNOWN itself
        // never permits retry. Query/foreground never creates a new request.
        emptyRoundRenewal=true;context();
        if(require('../utils/formal-pending').read(who.id))fail('请先核对本机原订单，再重新扫码');
        renewalGate=await admission(who,storeId,tableId,people);context();
        if(!renewalGate.scope_id || !Number.isSafeInteger(r.roundGeneration) ||
            renewalGate.round_generation<r.roundGeneration)fail('桌次已变化，请联系服务人员核对');
        // A terminal, server-certified rejection cannot reserve future rounds.
        // Fresh admission proves the table is currently empty even if other
        // customers have used it since this failed request. Preserve the old ID.
        previous=r;
      } else {
      if(!freshScan || original.status!=='opened' || original.can_continue)return original;
      context();
      // The same customer may already have a newer verified opening (e.g.
      // another preview/device). Recover it, never reopen or rewrite old IDs.
      if(result.current_opening!==undefined) {
        const current=result.current_opening;
        if(!current || !validRequestId(current.request_id) || current.request_id===r.requestId)fail();
        const recovered={version:1,ownerId:who.id,storeId,tableId,people,
          requestId:current.request_id,createdAt:Date.now()};
        const verified=receipt(current,recovered,true);
        if(verified.status!=='opened' || !verified.can_continue || verified.round_id<=original.round_id ||
            verified.entry_id===original.entry_id || verified.entry_request_id===original.entry_request_id)fail();
        context();
        save(k+':history:'+r.requestId,r);
        save(k,recovered);
        return verified;
      }
      const pending=require('../utils/formal-pending');
      if(original.can_start_empty_round && !pending.read(who.id)) {
        // An audited empty closure needs no order reference only when this
        // phone has none. Retained pointers take the verified recovery below.
        emptyRoundRenewal=true;context();
        renewalGate=await admission(who,storeId,tableId,people);context();
        if(!renewalGate.scope_id || renewalGate.round_generation!==original.round_id)
          fail('桌次已变化，请联系服务人员核对');
      } else {
      // An explicit fresh scan may finish local recovery of THIS closed round.
      // A still-present pointer is not proof that the server order is active.
      // A phone may retain an older opening beside a newer checkout (another
      // preview/device opened that round). Verify the exact newer order too;
      // never infer closure from the stale opening or mutate server money.
      let active=pending.read(who.id);
      if(active && active.phase==='creating' && !active.orderId && active.snapshot.store_id===storeId &&
          !active.snapshot.is_takeaway && active.snapshot.expected_round_id<=original.round_id) {
        const lookup=await require('./formal-order').lookup(active);context();
        if(lookup && lookup.found===false) {
          if(JSON.stringify(pending.read(who.id))!==JSON.stringify(active))fail('原订单记录已变化，请重新查询');
          pending.archiveRejectedAttempt(active,'order_not_sent');active=null;
        }
      }
      if(active && active.phase==='created' && active.snapshot.store_id===storeId &&
          !active.snapshot.is_takeaway && active.snapshot.table_number!==original.table_number) {
        // The account-wide checkout pointer may belong to another table.
        // Resolve its exact order before considering this table's own history.
        const other=await require('./formal-order').detail(active.orderId,active.snapshot,{diningCompletion:true});context();
        const final=require('../utils/formal-final-checkout');
        if(!(final.project(other).verified || final.refundedUnfulfilled(other) ||
            final.refundedCancelled(other) || final.cancelledUnsubmitted(other)))
          fail('另一桌的原订单仍待确认，请在我的订单中查询');
        if(JSON.stringify(pending.read(who.id))!==JSON.stringify(active))fail('原订单记录已变化，请重新查询');
        pending.clearResolved(active,other);active=null;
      }
      if(active && (active.phase!=='created' || active.snapshot.is_takeaway || active.snapshot.store_id!==storeId ||
          active.snapshot.expected_round_id<original.round_id ||
          (active.snapshot.expected_round_id===original.round_id ? active.snapshot.entry_id!==original.entry_id : active.snapshot.entry_id===original.entry_id)))
        fail('请先查询并结束本机原订单，再重新扫码');
      const reference=active || pending.completedRound(who.id,storeId,tableId,original.round_id,original.entry_id);
      const serverReference=!reference && result.original_order_id;
      if(!reference && serverReference===undefined) {
        // A phone may retain an empty visit older than the latest retired round.
        // Fresh server admission checks vacancy and unsettled orders; archive
        // this pointer only after proving the table has advanced beyond it.
        emptyRoundRenewal=true;context();
        renewalGate=await admission(who,storeId,tableId,people);context();
        if(!renewalGate.scope_id || renewalGate.round_generation<=original.round_id)
          fail('请先查询并结束原订单，保留原单记录后重新扫码');
      } else {
      if(!reference && !/^F[0-9a-f]{31}$/.test(serverReference || ''))fail('请先查询并结束原订单，保留原单记录后重新扫码');
      const expectedRound=active?active.snapshot.expected_round_id:original.round_id;
      const expectedEntry=active?active.snapshot.entry_id:original.entry_id;
      const orders=require('./formal-order');
      const order=reference?await orders.lookup(reference):await orders.detail(serverReference,undefined,{diningCompletion:true});context();
      const final=require('../utils/formal-final-checkout');
      const proof=final.project(order),refunded=final.refundedUnfulfilled(order),cancelled=final.cancelledUnsubmitted(order);
      // A server-provided ID replaces only the missing local index. The owned
      // detail must still prove this exact visit was completely checked out.
      if(serverReference && (pending.read(who.id) || order.order_id!==serverReference ||
          order.quote.store_id!==storeId || order.fulfillment.table_number!==original.table_number ||
          order.fulfillment.expected_round_id!==expectedRound || !proof.verified || !proof.canStartNewRound))
        fail('原订单结账结果或当前桌台待核对，请查询原单');
      const p=order && order.pos_fulfillment;
      const retiredCancelled=original.can_start_empty_round && final.refundedCancelled(order);
      if(!order || order.found===false || !order.fulfillment || order.fulfillment.table_id!==tableId ||
          order.fulfillment.round_id!==expectedRound || order.fulfillment.entry_id!==expectedEntry ||
          !(proof.verified && proof.canStartNewRound || refunded || cancelled || retiredCancelled))fail('原订单结账结果或当前桌台待核对，请查询原单');
      // Audited retirement also covers a fully refunded order that never
      // reached POS. Keep its exact order/round/entry and terminal refund
      // checks before archiving the phone pointer and requesting fresh entry.
      const retiredRefunded=refunded && order.status==='cancelled' && order.payment_status==='refunded' &&
        ['success','refunded'].includes(order.refund_status) && p.review_required===false &&
        p.native_order_id===null && p.bookkeeping_status==='unverified' && p.bookkeeping_verified===false;
      if(original.can_start_empty_round && (!(cancelled || retiredRefunded || retiredCancelled) || expectedRound!==original.round_id || expectedEntry!==original.entry_id))
        fail('原订单与已结束桌次不一致，请查询原单');
      renewalGate=await admission(who,storeId,tableId,people);context();
      if(!renewalGate.scope_id || renewalGate.round_generation<order.fulfillment.round_id ||
          original.can_start_empty_round && renewalGate.round_generation!==original.round_id ||
          r.scopeId===renewalGate.scope_id && r.roundGeneration===renewalGate.round_generation)fail('新轮次开台资格尚未核实，请联系服务人员');
      if(active) {
        if(JSON.stringify(pending.read(who.id))!==JSON.stringify(active))fail('原订单记录已变化，请重新查询');
        // Reuses the strict terminal-state check and verified archive-before-
        // removal path. An archive/storage failure must prevent a new POST.
        pending.clearResolved(active,order);
      }
      // A new pending order during request-ID generation must also block the
      // renewal after the previous terminal order has been archived.
      emptyRoundRenewal=true;context();
      if(serverReference)r={...r,recoveredOrderId:order.order_id};
      }
      }
      previous=r;
      }
    } else {

    // A fresh customer scan is an opening action, just like the explicit retry.
    // A missing read may race a delayed POST: always reuse the immutable intent
    // and server unique key. Polling/foreground recovery still remain GET-only.
    if(!resend)return {status:'not_found',can_continue:false};
    await admission(who,r.storeId,r.tableId,r.people);
    context();
    result=await request({url:'/api/dining/open-requests',method:'POST',data:{request_id:r.requestId,store_id:r.storeId,table_id:r.tableId,people:r.people}});
    same(who);
    return receipt(result,r,false);
    }
  }
  if(!create)fail('本机未找到原开台请求，请扫描原桌码核对');
  if(!enabled())fail('开台测试暂未开放，可先浏览菜单');
  if(!Number.isSafeInteger(people) || people<=0)fail('请核对入座人数');
  const gate=renewalGate || (!r && !resend && !freshScan && reuseAdmission(verifiedGate,who,storeId,tableId,people)) || await admission(who,storeId,tableId,people);context();
  const requestId=await newRequestId();context();
  if(!enabled() || Date.parse(gate.expires_at)<=Date.now())fail('开台测试已关闭或到期');
  r={version:1,ownerId:who.id,storeId,tableId,people,requestId,createdAt:Date.now(),...(gate.scope_id?{scopeId:gate.scope_id,roundGeneration:gate.round_generation}:{})};
  if(previous)save(k+':history:'+previous.requestId,previous);
  save(k,r);
  result=await request({url:'/api/dining/open-requests',method:'POST',data:{request_id:requestId,store_id:storeId,table_id:tableId,people}});
  same(who);
  return receipt(result,r,false);
}
function execute(storeId,tableId,people,create,resend=false,freshScan=false,stillCurrent=null,verifiedGate=null) {
  let who,k;
  try { who=owner();k=key(who,storeId,tableId); }
  catch(e) { admissions.delete(verifiedGate);return Promise.reject(e); }
  const current=flights.get(k);
  if(current) {
    admissions.delete(verifiedGate);
    if(current.token!==who.token || create && current.people!==people)return Promise.reject({userMessage:'原开台请求正在核对，请稍后查询'});
    // Recovery may return null or a newer visit; it is not this request's wire
    // result. Wait for it, then read the durable identity again under this owner.
    if(current.recovery)return current.promise.catch(()=>null).then(()=>{
      same(who);if(stillCurrent && !stillCurrent())fail('扫码页面已变化，请重新扫码');
      return execute(storeId,tableId,people,create,resend,freshScan,stillCurrent);
    });
    return current.promise;
  }
  const promise=run(who,storeId,tableId,k,people,create,resend,freshScan,stillCurrent,verifiedGate).finally(()=>flights.delete(k));
  flights.set(k,{token:who.token,people,promise});
  return promise;
}
// A fresh scan first recovers this account's existing opening. Joining first
// would create a different entry request and collide with the opening's entry.
// This path can only GET; it never renews a scope or submits an opening.
function recoverCurrent(storeId,tableId,stillCurrent=()=>true) {
  const who=owner(),k=key(who,storeId,tableId),r=read(k,who,storeId,tableId);
  if(!r)return Promise.resolve(null);
  const check=()=>{same(who);if(!stillCurrent())fail('扫码页面已变化，请重新扫码');};
  const current=flights.get(k);
  if(current) {
    if(current.token!==who.token)return Promise.reject({userMessage:'账号已变化，请重新扫码'});
    return current.promise.catch(()=>null).then(()=>{
      check();return recoverCurrent(storeId,tableId,stillCurrent);
    });
  }
  const promise=(async()=>{
    const raw=await request({url:'/api/dining/open-requests/by-request/'+r.requestId});check();
    if(raw && raw.success===true && raw.found===false)return null;
    const original=receipt(raw,r,true);
    if(original.status==='opened' && original.can_continue)return original;
    if(original.status!=='opened' || original.can_continue || raw.current_opening===undefined)return null;
    const next=raw.current_opening;
    if(!next || !validRequestId(next.request_id) || next.request_id===r.requestId)fail();
    const recovered={...r,requestId:next.request_id,createdAt:Date.now()};
    delete recovered.scopeId;delete recovered.roundGeneration;
    const verified=receipt(next,recovered,true);
    if(verified.status!=='opened' || !verified.can_continue || verified.round_id<=original.round_id ||
        verified.entry_id===original.entry_id || verified.entry_request_id===original.entry_request_id)fail();
    check();save(k+':history:'+r.requestId,r);save(k,recovered);
    return verified;
  })().finally(()=>flights.delete(k));
  flights.set(k,{token:who.token,people:r.people,promise,recovery:true});return promise;
}
module.exports={enabled,saved,savedPeople,available,recoverCurrent,rescan:(storeId,tableId,people,stillCurrent)=>execute(storeId,tableId,people,true,true,true,stillCurrent),open:(storeId,tableId,people,stillCurrent,verifiedGate)=>execute(storeId,tableId,people,true,false,false,stillCurrent,verifiedGate),query:(storeId,tableId)=>execute(storeId,tableId,null,false),resend:(storeId,tableId,stillCurrent)=>execute(storeId,tableId,null,false,true,false,stillCurrent)};
