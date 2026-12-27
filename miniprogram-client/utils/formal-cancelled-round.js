// Authenticated backend evidence only. Cancellation is not POS bookkeeping.
const source='refunded-pos-cancelled-round-v1';
const uuid=/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/;
function project(order) {
  const p=order && order.pos_fulfillment,f=order && order.fulfillment,c=p && p.cancelled_round,r=p && p.settlement_reversal;
  const identity=x=>typeof x==='string' && /^[A-Za-z0-9_-]{1,100}$/.test(x);
  const accepted=p && p.native_visit_verified===false && p.native_line_id_verified===false && (
    p.verification_source==='attended-single-order-acceptance-v2' && (identity(p.native_order_id) || identity(p.native_order_number)) ||
    p.verification_source==='attended-single-order-acceptance-v3' && p.native_order_identity_verified===false && p.native_order_id===null && p.native_order_number===null ||
    p.verification_source==='automated-single-order-acceptance-v1' && p.native_order_identity_verified===true && p.native_order_id===null && p.native_order_number===null);
  if(!order || order.status!=='cancelled' || order.payment_status!=='refunded' || order.refund_status!=='refunded' ||
      !f || f.is_takeaway!==false || !c || c.source!==source || c.status!=='verified' || c.round_closed!==true ||
      typeof c.can_start_new_round!=='boolean' || !Number.isSafeInteger(c.table_id) || c.table_id<=0 || c.table_id!==f.table_id ||
      !Number.isSafeInteger(c.round_id) || c.round_id<=0 || c.round_id!==f.round_id || c.round_id!==f.expected_round_id ||
      !uuid.test(c.entry_id || '') || c.entry_id!==f.entry_id ||
      typeof c.closed_at!=='string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z$/.test(c.closed_at) || !Number.isFinite(Date.parse(c.closed_at)) ||
      !accepted || p.provider!=='meituan' || p.submission_status!=='accepted' || p.submission_verified!==true || p.review_required!==false ||
      p.can_retry_pos_submission!==false || p.bookkeeping_status!=='unverified' || p.bookkeeping_verified!==false ||
      !r || r.schema_version!==1 || r.scope!=='original_unsettled_order' || r.status!=='verified' ||
      r.order_id!==order.order_id || r.verification_source!=='meituan-closed-unsettled-order-export-v1' ||
      r.sales_reversed!==true || r.payment_reversed!==false || r.review_required!==false)return null;
  return {verified:true,cancelled:true,canStartNewRound:c.can_start_new_round,text:'订单已取消并退款，本轮已结束；点餐请重新扫码'};
}
module.exports={project,source};
