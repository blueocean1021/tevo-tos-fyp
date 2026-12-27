const wire=require('../utils/formal-checkout');
const {request}=require('../utils/request');
const auth=require('../utils/auth');
const timing=require('../utils/payment-timing');
function session(requireEnabled=true) {
  if (!(requireEnabled ? wire.enabled() : wire.canRecover())) throw {userMessage:'正式下单暂未开放'};
  const user=auth.getUser(),token=auth.getToken();
  if (!token || !user || !Number.isSafeInteger(Number(user.id)) || Number(user.id)<=0) throw {userMessage:'请先登录'};
  return {token,id:String(user.id)};
}
function same(owner,requireEnabled=true) { const now=session(requireEnabled);if (owner.id!==now.id || owner.token!==now.token) throw {userMessage:'账号已变化，请重新打开订单'}; }
function requestId(id) { if (!/^[A-Za-z0-9_-]{16,64}$/.test(id || '')) throw {userMessage:'原下单编号无效'}; }
function isShared(snapshot) {
  if(!snapshot || snapshot.shared_cart_version===undefined)return false;
  wire.validateSnapshot(snapshot);
  if(snapshot.is_takeaway || !snapshot.entry_id || !snapshot.expected_round_id)throw {userMessage:'共享订单缺少原桌次记录，请查询原订单'};
  return true;
}
function route(path,snapshot) {return isShared(snapshot)?path.replace(/^\/api\//,'/api/shared/'):path;}
function code(e) { const d=e && e.data || {};return typeof d.detail==='string'?d.detail:d.error_code || d.error || d.detail && (d.detail.error_code || d.detail.code); }
function paymentError(e) {
  if(e && typeof e.errMsg==='string' && /cancel/i.test(e.errMsg))return '';
  const messages={
    SHARED_PAYMENT_WORKER_NOT_READY:'门店接单服务暂未就绪，原订单已保留，请稍后刷新付款状态。',
    FORMAL_PAYMENTS_DISABLED:'门店暂未开放付款，原订单已保留。',
    ORDER_PAYMENT_WINDOW_EXPIRED:'本单付款时间已到，请刷新原订单状态。',
    SHARED_AUTHORITY_EXPIRED:'本轮点单服务已关闭，请联系店员核对原订单。'
  };
  return e.userMessage || messages[code(e)] || '暂未能完成微信付款，请刷新原订单状态后再试。';
}
function quoteError(e={}) {
  if(e.userMessage)return e;
  const reason=code(e);
  if(['FORMAL_QUOTE_DISABLED','FORMAL_CHECKOUT_DISABLED'].includes(reason))return {quoteBlocked:true,userMessage:'暂未开放下单，已选菜品已保留，可返回购物车继续调整。'};
  if(e.needLogin || e.statusCode===401)return {quoteBlocked:true,userMessage:'登录已过期，请重新登录后核对订单。'};
  if(e.statusCode===403)return {quoteBlocked:true,userMessage:reason==='STORE_NOT_ALLOWED'?'当前门店暂不支持下单，已选菜品已保留。':'当前账号或订单不在本次测试范围内，请联系服务人员。已选菜品已保留。'};
  if(e.statusCode===409 && ['VOUCHER_NOT_FOUND','VOUCHER_NOT_AVAILABLE','VOUCHER_ALREADY_BOUND','VOUCHER_EXPIRED','VOUCHER_TARGET_NOT_IN_CART','VOUCHER_QUANTITY_EXCEEDS_CART'].includes(reason)) {
    return {...e,voucherRejected:true,userMessage:'所选商品券状态已变化或与菜品规格不匹配，请核对后重试。'};
  }
  return {...e,userMessage:'暂时无法核对价格，已选菜品已保留，请检查网络后重试。'};
}
async function availability({shared=false}={}) {
  const owner=session();
  // Shared dining must read its own runtime. The legacy single-account health
  // may be enabled while the shared checkout is still closed.
  const r=await request({url:shared?'/api/shared/formal/health':'/api/formal/health'});same(owner);
  if(!r || r.status!=='ok' || typeof r.quote_enabled!=='boolean' || typeof r.checkout_enabled!=='boolean')throw {userMessage:'暂时无法确认下单状态，已选菜品已保留，请稍后重试。'};
  if(shared && (r.shared_cart_enabled!==true || typeof r.payments_enabled!=='boolean'))throw {quoteBlocked:true,userMessage:'暂时无法确认共享点单服务，已选菜品已保留，请稍后重试。'};
  if(!r.quote_enabled || !r.checkout_enabled)throw {quoteBlocked:true,userMessage:'暂未开放下单，已选菜品已保留，可返回购物车继续调整。'};
  return {paymentsEnabled:!shared || r.payments_enabled};
}
async function quote(cart,{shared=false}={}) {
  const owner=session(),input=wire.validateCart(cart);
  try {
    const r=await request({url:shared?'/api/shared/order/cart/quote':'/api/order/cart/quote',method:'POST',data:input});same(owner);
    if (!r || r.success!==true) throw {userMessage:'暂时无法取得报价，已选菜品已保留'};
    return wire.quote(r.quote,input,owner.id);
  } catch(e) {same(owner);throw quoteError(e);}
}
async function confirm(record) {
  const owner=session();requestId(record.requestId);
  if (record.ownerId!==owner.id) throw {userMessage:'原订单账号不一致'};
  const snapshot=wire.validateSnapshot(record.snapshot);
  const shared=isShared(snapshot);
  if(shared && record.controlledScope)throw {orderNotSent:true,userMessage:'共享订单与旧测试记录冲突，请查询原单'};
  // Shared admission/frozen basket/payer are validated atomically by its server.
  // Legacy orders retain their original single-request authorization.
  const controlled=require('./controlled-test');
  let scope;
  try {
    scope=!snapshot.is_takeaway && !shared?await controlled.authorizeRecord(record):null;
  }
  catch(e) { throw {...e,orderNotSent:true}; }
  same(owner);
  try {
    const r=await request({url:route('/api/order/cart/confirm',snapshot),method:'POST',data:{...snapshot,request_id:record.requestId},trace:timing.trace()});same(owner);
    const result=wire.result(r,snapshot,owner.id);
    if(scope)controlled.checkOrder(scope,result);
    return result;
  } catch(e) {
    same(owner);
    if(shared && e.statusCode===422 && code(e)==='POS_ORDER_NOTE_TOO_LONG')throw {orderNotSent:true,userMessage:'备注过长：外带附加备注最多19字，堂食最多22字，请修改后再下单'};
    if(shared && e.statusCode===503 && ['SHARED_PAYMENT_WORKER_NOT_READY','FORMAL_PAYMENTS_DISABLED','FORMAL_CHECKOUT_DISABLED','SHARED_CART_DISABLED'].includes(code(e)))throw {orderNotSent:true,userMessage:'当前桌台与收银机开台状态不一致或服务繁忙，本次订单未生成；请重新扫描桌码开台后再试。'};
    if(shared && e.statusCode===409 && ['DINING_ENTRY_EXPIRED','DINING_ROUND_CHANGED','DINING_TABLE_UNAVAILABLE','DINING_ENTRY_NOT_FOUND'].includes(code(e)))throw {orderNotSent:true,userMessage:'当前桌次已结束或开台已过期，本次订单未生成；请重新扫描桌码开台。'};
    if(shared && e.statusCode===409 && code(e)==='SHARED_COMPOSITE_EXPLICIT_AUTHORITY_REQUIRED')throw {orderNotSent:true,userMessage:'本次订单未生成，开台状态暂未核实，菜品已保留。'};
    if(shared && e.statusCode===409 && ['SHARED_CART_FROZEN','SHARED_CART_VERSION_CONFLICT'].includes(code(e)))throw {
      orderNotSent:true,sharedConflict:true,userMessage:code(e)==='SHARED_CART_FROZEN'?'同桌有人正在结账；你的订单未生成。刷新后可选择由你付款。':'菜品已被同桌修改，请返回购物车核对后重新结账。'};
    if (e.statusCode===409 && ['VOUCHER_NOT_FOUND','VOUCHER_NOT_AVAILABLE','VOUCHER_ALREADY_BOUND','VOUCHER_EXPIRED','VOUCHER_TARGET_NOT_IN_CART','VOUCHER_QUANTITY_EXCEEDS_CART'].includes(code(e))) throw {orderNotSent:true,quoteChanged:true,userMessage:'商品券状态已更新，请重新核价后再确认'};
    if (e.statusCode===409 && code(e)==='QUOTE_CHANGED_RECONFIRM_REQUIRED') throw {quoteChanged:true,userMessage:'价格或会员资格已变化，请查看新报价后再次确认'};
    if (e.statusCode===409 && code(e)==='IDEMPOTENCY_CONFLICT') throw {userMessage:'本次测试编号已有原订单，不能重复生成。请查询原单；原单已关闭时需由服务人员重置测试。'};
    throw e;
  }
}
async function lookup(record) {
  const owner=session(false);requestId(record.requestId);
  if (owner.id!==record.ownerId) throw {userMessage:'原订单账号不一致'};
  const snapshot=wire.validateSnapshot(record.snapshot);
  const r=await request({url:route('/api/order/checkout/'+record.requestId,snapshot)});same(owner,false);
  if (r && r.success===true && r.found===false) return {found:false};
  let result;
  try {result=wire.result(r,snapshot,owner.id);}
  catch(error) {
    // A provisional resubmission can conflict with the fixed test order.
    // Recover ONLY that exact authenticated original, never a different ID.
    if(record.phase!=='creating' || record.orderId || !record.controlledScope || !r || r.order_id!==record.controlledScope.order_id)throw error;
    result=wire.result(r,require('../utils/formal-payment').snapshot(r),owner.id);
    require('./controlled-test').checkOrder(record.controlledScope,result);
    result={...result,recoveredOriginalSnapshot:true};
  }
  if(record.controlledScope)require('./controlled-test').checkOrder(record.controlledScope,result);
  if (record.orderId && result.order_id!==record.orderId) throw {userMessage:'查单结果与原订单不一致'};
  return result;
}
module.exports={quote,confirm,lookup};

// Only the currently pinned, single-request test can supersede a missing
// local attempt. A missing lookup alone never releases recovery protection.
async function supersededAttempt(record) {
  const owner=session();
  if(record.ownerId!==owner.id || record.phase!=='creating' || record.orderId || isShared(record.snapshot))return null;
  wire.validateSnapshot(record.snapshot);requestId(record.requestId);
  const controlled=require('./controlled-test'),gate=await controlled.available();same(owner);
  if(gate.scope.checkout_request_id===record.requestId || gate.scope.store_id!==record.snapshot.store_id)return null;
  const original=await lookup(record);same(owner);
  if(original.found!==false)return null;
  // Recheck the exact server scope after the serialized canonical lookup.
  await controlled.available(gate.scope);same(owner);
  return gate.scope;
}
module.exports.supersededAttempt=supersededAttempt;

const payment=require('../utils/formal-payment');
function checkOrder(r,owner,id,expected) {
  const result=payment.normalize(r,owner.id,id,expected);
  require('../utils/customer-partial-refund').receipt(result);
  return result;
}
async function detail(id,expected,{diningCompletion=false}={}) {
  const owner=session(false);payment.orderId(id);
  const options={url:route('/api/order/'+id+'/detail',expected)};
  if(diningCompletion)options.data={dining_completion:true};
  const r=await request(options);same(owner,false);
  if (!r || r.success!==true) throw {userMessage:'原订单暂时无法读取'};
  return checkOrder(r.order,owner,id,expected);
}
async function queryPayment(id,expected) {
  const owner=session(false);payment.orderId(id);
  const r=await timing.measure('query',()=>request({url:route('/api/payment/query/'+id,expected),trace:timing.trace()}));same(owner,false);
  const result=checkOrder(r,owner,id,expected);
  if (!['SUCCESS','REFUND','NOTPAY','CLOSED'].includes(r.trade_state) || typeof r.paid!=='boolean' ||
      (r.trade_state==='SUCCESS' && (r.payment_status!=='paid' || !r.paid || typeof r.kitchen_synced!=='boolean')) ||
      (r.trade_state==='REFUND' && (r.payment_status!=='refunded' || r.paid)) ||
      (r.trade_state==='NOTPAY' && (r.payment_status!=='unpaid' || r.paid)) ||
      (r.trade_state==='CLOSED' && (r.payment_status!=='unpaid' || r.paid || r.status!=='cancelled' || r.can_retry_payment!==false)) ||
      (r.can_retry_payment!==undefined && typeof r.can_retry_payment!=='boolean') ||
      (r.can_retry_payment===true && (r.trade_state!=='NOTPAY' || !payment.state(result).canPay))) throw {userMessage:'支付结果无法核对，请查询原单'};
  return result;
}
async function createPayment(id,expected,beforeCreate) {
  const owner=session();payment.orderId(id);
  const controlled=require('./controlled-test');
  const shared=isShared(expected);
  if(shared)await availability({shared:true});
  const scope=expected && !expected.is_takeaway && !shared?await controlled.authorizePayment(id,expected):null;
  same(owner);
  return createAuthorizedPayment(owner,id,expected,scope,beforeCreate);
}
// Private: no exported API accepts an untrusted raw authorization scope.
async function createAuthorizedPayment(owner,id,expected,scope,beforeCreate) {
  const controlled=require('./controlled-test');
  same(owner);
  if(scope && !controlled.active(scope))throw {userMessage:'测试已到期，请查询原订单'};
  // One fresh authorization per click. The page persists its intent and checks
  // lifecycle synchronously here, immediately before the irreversible POST.
  if(beforeCreate!==undefined) {
    if(typeof beforeCreate!=='function')throw {userMessage:'付款申请无法核对，请返回原订单'};
    beforeCreate(scope);
    same(owner);
  }
  const r=await timing.measure('prepay',()=>request({url:route('/api/payment/miniprogram/create',expected),method:'POST',data:{order_id:id},trace:timing.trace()}));same(owner);
  if (!r || r.success!==true || r.order_id!==id) throw {userMessage:'付款申请结果待确认，请查询原单'};
  if (r.need_payment===false) return {need_payment:false,result:checkOrder(r,owner,id,expected)};
  if (r.need_payment!==true) throw {userMessage:'付款申请结果待确认，请查询原单'};
  if(scope && !controlled.active(scope))throw {userMessage:'测试已到期，请查询原订单'};
  return {need_payment:true,payment:payment.parameters(r.payment),controlledScope:scope};
}
async function preparePayment(id,expected,confirmed=null) {
  const owner=session();payment.orderId(id);
  // Freeze the exact original snapshot; neither parallel branch can change its scope.
  const snapshot=wire.validateSnapshot(JSON.parse(JSON.stringify(expected)));
  const controlled=require('./controlled-test');
  // Start independent checks together. Authorization alone never creates a payment.
  // Capture its rejection immediately even if query fails or returns already paid.
  // Shared query checks the frozen cart and current payment admission on the
  // server; create checks them again under the order lock. Health adds no proof.
  const authorization=(!isShared(snapshot) && !snapshot.is_takeaway?controlled.authorizePayment(id,snapshot):Promise.resolve(null))
    .then(scope=>({scope,at:Date.now()}),error=>({error}));
  // Only the current confirm→pay action supplies a new, non-replayed order.
  // Create owns the live payment checks; recovery and retry still query first.
  const firstPayment=!!(confirmed && isShared(snapshot) && confirmed.replayed===false && !payment.attempted(owner.id,id));
  const fresh=firstPayment?checkOrder(confirmed,owner,id,snapshot):await queryPayment(id,snapshot);same(owner);
  let used=false;
  return {fresh,firstPayment,create:async beforeCreate=>{
    if(used || typeof beforeCreate!=='function')throw {userMessage:'请返回原订单重新核对付款'};
    used=true;
    if(!payment.state(fresh).canPay || !firstPayment && fresh.can_retry_payment!==true)throw {userMessage:'订单已变化，请查询原单'};
    const grant=await authorization;same(owner);
    if(grant.error)throw grant.error;
    if(Date.now()-grant.at>10000)throw {userMessage:'付款核验已超时，请查询原单后重试'};
    if(grant.scope)controlled.checkPayableOrder(grant.scope,fresh);
    return createAuthorizedPayment(owner,id,snapshot,grant.scope,beforeCreate);
  }};
}
async function cancel(id,expected) {
  const owner=session();payment.orderId(id);
  const r=await request({url:route('/api/order/'+id,expected),method:'DELETE'});same(owner);
  const result=checkOrder(r,owner,id,expected);
  if (!['cancelled','closed'].includes(result.status) && !['paid','refunded'].includes(result.payment_status)) throw {userMessage:'取消结果待确认，请查询原单'};
  return result;
}
async function history({limit=20,cursor=null,q='',view='full'}={}) {
  const owner=session(false);
  if (!Number.isInteger(limit) || limit<1 || limit>50) throw {userMessage:'分页参数无效'};
  if(typeof q!=='string' || q.trim().length>80 || !['full','summary'].includes(view))throw {userMessage:'搜索条件无效'};
  q=q.trim();
  if (cursor!==null) payment.orderId(cursor);
  try {
    const r=await request({url:'/api/order/history',data:{limit,...(cursor?{cursor}:{}),...(q?{q}:{}),view}});same(owner,false);
    // An old server may ignore an unknown query parameter. Never show its
    // unfiltered first page as if it were a successful search.
    if(q && (!r || r.search_query!==q))throw {userMessage:'订单搜索暂未就绪，请稍后重试'};
    if (!r || r.success!==true || !Array.isArray(r.orders) || r.orders.length>limit || (r.next_cursor!==null && (typeof r.next_cursor!=='string' || r.next_cursor===cursor))) throw {userMessage:'订单列表暂时无法核对'};
    if (r.next_cursor!==null) payment.orderId(r.next_cursor);
    const seen=new Set(),orders=r.orders.map(o=>{const result=checkOrder(o,owner,o && o.order_id);if(seen.has(result.order_id))throw {userMessage:'订单列表重复，请刷新'};seen.add(result.order_id);return result;});
    if (r.next_cursor && (!orders.length || orders[orders.length-1].order_id!==r.next_cursor)) throw {userMessage:'订单分页无法核对'};
    return {orders,next_cursor:r.next_cursor};
  } catch (e) {
    // Do not call same() here: request() may already have cleared an expired
    // session. Preserve the original 401/403 for the page's account-safe handler.
    throw require('../utils/order-history-error').historyError(e);
  }
}
Object.assign(module.exports,{detail,queryPayment,createPayment,preparePayment,cancel,history,availability,quoteError,paymentError,isShared});
