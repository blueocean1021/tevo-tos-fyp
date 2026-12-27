// Authenticated, server-defined single-order test. No credentials or client grants.
const config=require('../config');
const auth=require('../utils/auth');
const wire=require('../utils/formal-checkout');
const {request}=require('../utils/request');
const dining=require('./dining-entry');
const timing=require('../utils/payment-timing');
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
function fail(message='测试范围无法核对，请查询原订单或联系服务人员') { throw {userMessage:message}; }
function session() {
  const u=auth.getUser(),token=auth.getToken();
  if (!wire.canRecover() || !token || !u || !Number.isSafeInteger(Number(u.id)) || Number(u.id)<=0) fail('请先登录后核对测试订单');
  return {id:String(u.id),token};
}
function same(owner) { const now=session();if(now.id!==owner.id || now.token!==owner.token)fail('账号已变化，请重新核对测试订单'); }
function scope(raw) {
  if (!raw || (raw.schema_version!==undefined && ![1,2,3].includes(raw.schema_version)) || !uuid.test(raw.scope_id || '') || !/^[A-Za-z0-9_-]{16,64}$/.test(raw.checkout_request_id || '') || !/^F[0-9a-f]{31}$/.test(raw.order_id || '') ||
      typeof raw.store_id!=='string' || !/^[A-Za-z0-9_-]{1,64}$/.test(raw.store_id) ||
      ![raw.table_id,raw.expected_round_id,raw.product_id,raw.amount_fen].every(n=>Number.isSafeInteger(n)&&n>0) || raw.amount_fen>99999999999 || raw.quantity!==1 ||
      typeof raw.table_number!=='string' || !raw.table_number.trim() || raw.table_number.length>20 ||
      typeof raw.name!=='string' || !raw.name.trim() || raw.name.length>200 || typeof raw.unit!=='string' || !raw.unit.trim() || raw.unit.length>8 ||
      typeof raw.expires_at!=='string' || !/(Z|[+-]\d\d:\d\d)$/.test(raw.expires_at) || !Number.isFinite(Date.parse(raw.expires_at)) || !/^[0-9a-f]{40}$/.test(raw.backend_commit || '')) fail();
  const result={schema_version:raw.schema_version===undefined?1:raw.schema_version};
  for(const key of ['scope_id','checkout_request_id','order_id','store_id','table_id','table_number','expected_round_id','product_id','name','unit','quantity','amount_fen','expires_at','backend_commit'])result[key]=raw[key];
  if(raw.member_pricing!==undefined) {
    const p=raw.member_pricing;
    if(result.schema_version!==3 || !p || Object.keys(p).sort().join(',')!=='discount_fen,regular_amount_fen' ||
        ![p.regular_amount_fen,p.discount_fen].every(n=>Number.isSafeInteger(n)&&n>0&&n<=99999999999) ||
        p.regular_amount_fen-p.discount_fen!==result.amount_fen)fail();
    result.member_pricing={regular_amount_fen:p.regular_amount_fen,discount_fen:p.discount_fen};
  }
  wire.validateCart(cart(result));
  return result;
}
function active(s) { return !!s && wire.enabled() && Date.parse(s.expires_at)>Date.now() && (!config.FORMAL_BACKEND_SHA || config.FORMAL_BACKEND_SHA===s.backend_commit); }
function cart(s) { return {store_id:s.store_id,items:[{item_id:s.product_id,quantity:1,options:[]}]}; }
async function get() {
  const owner=session(),r=await timing.measure('scope',()=>request({url:'/api/controlled-test',trace:timing.trace()}));same(owner);
  if (!r || r.success!==true || typeof r.available!=='boolean' || (r.available && !r.scope))fail();
  const s=r.scope?scope(r.scope):null;
  return {available:r.available && active(s),scope:s,owner};
}
async function available(expected) {
  const r=await get();
  if (!r.available)fail('测试暂未开放或已到期；原订单仍可查询，请勿重新付款');
  if (config.FORMAL_STORE_ID && r.scope.store_id!==config.FORMAL_STORE_ID)fail();
  if (expected && JSON.stringify(scope(expected))!==JSON.stringify(r.scope))fail('测试范围已变化，请查询原订单，不要重新下单');
  return r;
}
function checkQuote(s,q) {
  const line=q && q.items && q.items[0];
  const pricing=s.member_pricing,regular=pricing?pricing.regular_amount_fen:s.amount_fen,discount=pricing?pricing.discount_fen:0;
  if (!q || q.store_id!==s.store_id || q.currency!=='CNY' || q.total_fen!==s.amount_fen || q.regular_total_fen!==regular || q.member_discount_fen!==discount || q.items.length!==1 ||
      !line || line.id!==s.product_id || line.quantity!==1 || line.name!==s.name || line.unit!==s.unit || line.member_price_used!==!!pricing || !Array.isArray(line.selected_options) || line.selected_options.length)fail('测试商品或金额不一致，已停止提交');
  if(pricing && (line.member_price_cents!==s.amount_fen || line.regular_price_cents!==regular || line.unit_price_cents!==s.amount_fen || line.line_total_cents!==s.amount_fen ||
      !q.membership_basis || q.membership_basis.status!=='active' || String(q.membership_basis.member_id)!==session().id || !q.membership_basis.consent_version || !q.membership_basis.joined_at))fail('会员资格或会员金额已变化，请重新核对价格');
}
function checkSnapshot(s,snapshot) {
  wire.validateSnapshot(snapshot);
  if (snapshot.is_takeaway || snapshot.table_number!==s.table_number || snapshot.expected_round_id!==s.expected_round_id || !uuid.test(snapshot.entry_id || '') ||
      JSON.stringify(wire.validateCart({store_id:snapshot.store_id,items:snapshot.items}))!==JSON.stringify(cart(s)))fail();
}
function checkOrder(s,result) {
  if (result.order_id!==s.order_id || result.fulfillment.table_id!==s.table_id)fail();
  checkSnapshot(s,require('../utils/formal-payment').snapshot(result));checkQuote(s,result.quote);
}
function checkPayableOrder(s,result) {
  checkOrder(s,result);
  if(result.payment_status==='unpaid' && result.pos_fulfillment && !['not_started','prepared'].includes(result.pos_fulfillment.submission_status))fail('门店接单结果待核对，请联系服务人员，勿再次付款');
}
async function entry(r) {
  const s=r.scope,e=await timing.measure('entry',()=>dining.enter(s.store_id,s.table_id,{queryOnly:true}));same(r.owner);
  if (!active(s) || e.status!=='pos_table_confirmed' || e.can_submit_pos_order!==true || e.controlled_test_scope_id!==s.scope_id || e.checkout_request_id!==s.checkout_request_id || e.table_number!==s.table_number || e.round_id!==s.expected_round_id)fail('本次桌台与测试范围尚未核实，请查询扫码记录');
  return e;
}
async function authorizeRecord(record) {
  if (!record.controlledScope)fail('桌台轮次尚未核实，暂不能提交堂食订单，请联系服务人员');
  const r=await available(record.controlledScope);
  if(record.ownerId!==r.owner.id || record.requestId!==r.scope.checkout_request_id)fail();
  checkSnapshot(r.scope,record.snapshot);
  const e=await entry(r);if(e.entry_id!==record.snapshot.entry_id)fail();
  return r.scope;
}
async function authorizePayment(id,snapshot) {
  const r=await available();if(id!==r.scope.order_id)fail();checkSnapshot(r.scope,snapshot);
  const e=await entry(r);if(e.entry_id!==snapshot.entry_id)fail();return r.scope;
}
module.exports={scope,active,cart,get,available,checkQuote,checkSnapshot,checkOrder,checkPayableOrder,entry,authorizeRecord,authorizePayment};
