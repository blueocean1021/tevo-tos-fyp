// Read-only status projection and durable payment intent; never infer payment from the cashier.
const wire=require('./formal-checkout');
const config=require('../config');
const BASE_URL=config.RECOVERY_STORAGE_ORIGIN || config.BASE_URL;
const prefix='tevo_formal_payment_v1:'+encodeURIComponent(BASE_URL)+':';
function orderId(id) { if (typeof id!=='string' || !/^F[0-9a-f]{31}$/.test(id)) throw {userMessage:'正式订单编号无效'};return id; }
function key(owner,id) { orderId(id);if (!/^[1-9][0-9]*$/.test(String(owner))) throw {userMessage:'订单账号无效'};return prefix+owner+':'+id; }
function attempted(owner,id) { const v=wx.getStorageSync(key(owner,id));if (v && (v.version!==1 || v.orderId!==id || v.ownerId!==String(owner))) throw {userMessage:'付款记录异常，请联系服务人员'};return !!v; }
function mark(owner,id) {
  const k=key(owner,id);
  try { wx.setStorageSync(k,{version:1,ownerId:String(owner),orderId:id});if (!attempted(owner,id)) throw Error(); }
  catch (_) { throw {userMessage:'付款恢复记录保存失败，尚未发起付款'}; }
}
function snapshot(r) {
  const q=r && r.quote, f=r && r.fulfillment;
  if (!q || !Array.isArray(q.items) || !f) throw {userMessage:'订单明细无法核对'};
  const vouchers=Array.isArray(q.vouchers) && q.vouchers.length ? {voucher_redemption_nos:q.vouchers.map(v=>v.redemption_no)} : {};
  return wire.validateSnapshot({store_id:q.store_id,items:q.items.map(i=>({item_id:i.id,quantity:i.quantity,options:(i.selected_options || []).map(o=>({group_id:o.group_id,option_id:o.option_id}))})),...vouchers,quote_fingerprint:q.quote_fingerprint,is_takeaway:f.is_takeaway,table_number:f.table_number,note:r.note || '',...(f.shared_cart_version!=null?{shared_cart_version:f.shared_cart_version}:{}),...(f.entry_id!=null?{entry_id:f.entry_id,expected_round_id:f.expected_round_id}:{})});
}
function normalize(r,owner,id,expected) {
  orderId(id);
  const result=wire.result(r,expected || snapshot(r),owner);
  if (result.order_id!==id || typeof result.status!=='string' || typeof result.order_status!=='string' || typeof result.kitchen_status!=='string') throw {userMessage:'订单状态无法核对，请查询原单'};
  return result;
}
function retryPresentation(r,queried) {
  const unpaid=!!queried && r.trade_state==='NOTPAY' && r.paid===false && r.payment_status==='unpaid';
  if(!unpaid || r.can_retry_payment!==false)return {blocked:false,label:'查询付款结果',notice:''};
  const messages={
    SHARED_PAYMENT_WORKER_NOT_READY:'已确认尚未付款。门店接单服务暂时繁忙，原订单已保留；恢复后可继续支付。',
    ORDER_PAYMENT_WINDOW_EXPIRED:'已确认尚未付款。本单剩余时间不足以发起微信支付，请刷新原订单状态，关闭后重新扫码下单。',
    SHARED_AUTHORITY_EXPIRED:'已确认尚未付款。本轮测试已结束，请联系店员处理原单。'
  };
  return {blocked:true,label:'刷新付款状态',notice:messages[r.retry_blocker] || '已确认尚未付款，原订单暂不可支付。请稍后刷新，或联系店员处理原单。'};
}
function state(r) {
  const final=require('./formal-final-checkout'),reviewedCancelled=final.refundedCancelled(r);
  const refund=r.refund_status, refunded=r.payment_status==='refunded' || ['success','refunded'].includes(refund);
  const refundActive=refund!=='none';
  const refundNeedsPolling=refundActive && !refunded && refund!=='failed';
  const closed=['cancelled','closed'].includes(r.status) || ['cancelled','closed'].includes(r.order_status) || r.payment_status==='closed';
  const zeroOrder=!!(r.quote && r.quote.total_fen===0);
  const paid=r.payment_status==='paid' && !(closed && zeroOrder);
  const reversal=require('./formal-settlement-reversal').project(r);
  const hasReversal=!!(r.pos_fulfillment && r.pos_fulfillment.settlement_reversal);
  const canPay=!closed && !refundActive && !refunded && !(hasReversal && ['verified','unknown'].includes(reversal.status)) && r.payment_status==='unpaid' && ['confirmed','pending'].includes(r.status);
  const paymentTimedOut=r.payment_timed_out===true;
  const payment=refunded?'已退款':paid?'付款成功':paymentTimedOut?'付款超时':closed?'订单已关闭':canPay?'待支付':'支付结果待确认';
  const showReversal=!!(hasReversal && ['unknown','verified'].includes(reversal.status) ||
    (refundActive || refunded) && (hasReversal || r.fulfillment && r.fulfillment.is_takeaway===false));
  const settlementReversal=reviewedCancelled?'原POS订单已核实撤销':showReversal?reversal.text:'';
  const settlementNeedsPolling=!reviewedCancelled && showReversal && !reversal.notRequired &&
    (!reversal.verified || !refunded && refund!=='failed');
  const refundNotice=!reviewedCancelled && refunded && showReversal && !reversal.verified && !reversal.notRequired?'退款成功，门店账务待处理':
    reversal.verified && !refunded?'门店账务已由店员核实处理；微信退款尚未完成':'';
  const refundText=refunded?'退款成功':({none:reversal.verified?'尚未发起微信退款':'无退款',pending:'退款处理中',processing:'退款处理中',refunding:'退款处理中',failed:'退款失败'})[refund] || '退款结果待确认';
  // Only the original authenticated order response may carry this projection.
  // Internal kitchen status remains insufficient evidence of POS acceptance.
  const pos=r.pos_fulfillment ? require('./formal-pos-display').project(r.pos_fulfillment,r.fulfillment,r) : null;
  const kitchen=reviewedCancelled?'门店原单已核实撤销':refunded?(reversal.verified?'店员已核实门店退单':'门店退单状态待核对'):closed?'门店订单状态待核对':paid?(pos?pos.submission:'等待门店接单'):'付款后交由门店处理';
  const bookkeeping=reviewedCancelled?'原POS订单已撤销':(paid || refunded) && pos ? pos.bookkeeping : '';
  const dining=r.fulfillment && r.fulfillment.is_takeaway===false;
  const checkout=dining?final.project(r):null;
  const paymentTerminal=refunded || closed || (paid && !refundActive);
  const refundedBeforeSubmit=dining && final.refundedUnfulfilled(r);
  const cancelledBeforePayment=closed && (r.payment_status==='unpaid' || zeroOrder) && !refundActive && (!r.pos_fulfillment || ['not_started','cancelled_before_submit'].includes(r.pos_fulfillment.submission_status) || (zeroOrder && !r.pos_fulfillment.review_required && !r.pos_fulfillment.submission_verified));
  const terminal=dining ? (reviewedCancelled || refundedBeforeSubmit || paymentTerminal && checkout.verified || cancelledBeforePayment) : paymentTerminal;
  return {payment,paymentTimedOut,refund:refundText,refundNotice,refundNeedsPolling,settlementReversal,settlementNeedsPolling,kitchen,bookkeeping,canPay,paymentTerminal,terminal,checkout:reviewedCancelled?'退款成功，原POS订单已核实撤销；新下单请重新扫码核对桌台':refundedBeforeSubmit?'退款成功，原单未提交门店；新下单请重新扫码核对桌台':checkout?checkout.text:'',requiresNewScan:!!dining,roundClosed:!!(checkout && checkout.verified),canStartNewRound:!!(checkout && checkout.canStartNewRound)};
}
// A server read can arrive out of order. Only compare the same order/owner in the caller.
function regresses(previous,next) {
  const refunded=r=>r.payment_status==='refunded' || ['success','refunded'].includes(r.refund_status);
  const closed=r=>['cancelled','closed'].includes(r.status) || ['cancelled','closed'].includes(r.order_status) || r.payment_status==='closed';
  return (refunded(previous) && !refunded(next)) ||
    (previous.refund_status!=='none' && next.refund_status==='none') ||
    (previous.payment_timed_out===true && next.payment_timed_out!==true) ||
    (previous.payment_status==='paid' && next.payment_status==='unpaid') ||
    (closed(previous) && state(next).canPay);
}
function parameters(p) {
  if (!p || typeof p.timeStamp!=='string' || !/^[0-9]{10,13}$/.test(p.timeStamp) || typeof p.nonceStr!=='string' || !/^[A-Za-z0-9_-]{1,64}$/.test(p.nonceStr) || typeof p.package!=='string' || !/^prepay_id=[A-Za-z0-9_-]{1,256}$/.test(p.package) || p.signType!=='RSA' || typeof p.paySign!=='string' || !/^[A-Za-z0-9+/=]{32,1024}$/.test(p.paySign)) throw {userMessage:'微信付款参数无效，请查询原单'};
  return {timeStamp:p.timeStamp,nonceStr:p.nonceStr,package:p.package,signType:'RSA',paySign:p.paySign};
}
module.exports={orderId,attempted,mark,snapshot,normalize,state,regresses,parameters,retryPresentation};
