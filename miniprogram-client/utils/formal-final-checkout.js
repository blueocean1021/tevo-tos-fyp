// Read-only proof from the authenticated original order, never a local grant.
const source='attended-whole-table-final-checkout-v3';
const automatedSource='automated-whole-table-final-checkout-v1';
const uuid=/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/;
function project(order) {
  const cancelled=require('./formal-cancelled-round').project(order);
  if(cancelled)return cancelled;
  const unknown={verified:false,canStartNewRound:false,text:'整桌结账结果待确认，请查询原单'};
  const p=order && order.pos_fulfillment,f=order && order.fulfillment,c=p && p.final_checkout;
  if(!f || f.is_takeaway || !c || ![1,2].includes(c.schema_version) || c.mode!=='whole_table_per_order' ||
      !['not_started','processing','unknown','verified','failed'].includes(c.status) ||
      !['round_closed','requires_new_scan','can_start_new_round','review_required'].every(k=>typeof c[k]==='boolean') ||
      !Number.isSafeInteger(c.table_id) || c.table_id<=0 || c.table_id!==f.table_id ||
      !Number.isSafeInteger(c.round_id) || c.round_id<=0 || c.round_id!==f.round_id || c.round_id!==f.expected_round_id ||
      !uuid.test(c.entry_id || '') || c.entry_id!==f.entry_id)return unknown;
  // Native protocol closure and the older composite proof carry different
  // identity guarantees. Keep their sources and verification flags paired.
  if(c.schema_version===2) {
    const native=p.verification_source==='shared-native-protocol-acceptance-v1';
    const accepted=native ?
      c.verification_source==='shared-native-protocol-closure-v1' &&
      typeof p.native_order_id==='string' && /^[0-9a-f]{32}$/.test(p.native_order_id) &&
      p.native_order_number===null && p.native_visit_verified===false && p.native_line_id_verified===true &&
      p.native_order_identity_verified===true && p.native_payment_receipt_verified===true :
      p.verification_source==='shared-verified-composite-acceptance-v2' &&
      ['shared-composite-whole-table-v2','shared-composite-report-completion-v1'].includes(c.verification_source) &&
      p.native_order_id===null && p.native_order_number===null && p.native_visit_verified===false &&
      p.native_line_id_verified===false && p.native_order_identity_verified===false && p.native_payment_receipt_verified===false;
    if(c.status!=='verified' || p.evidence_kind!=='verified_opening_composite' ||
        !accepted ||
        !c.round_closed || !c.requires_new_scan || c.review_required || p.review_required!==false ||
        p.provider!=='meituan' || p.submission_status!=='accepted' || p.submission_verified!==true ||
        p.can_retry_pos_submission!==false ||
        p.bookkeeping_status!=='native_confirmed' || p.bookkeeping_verified!==true ||
        p.bookkeeping_verification_source!==c.verification_source ||
        typeof p.completion_evidence_fingerprint!=='string' || !/^[0-9a-f]{64}$/.test(p.completion_evidence_fingerprint) ||
        typeof c.completed_at!=='string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z$/.test(c.completed_at) ||
        !Number.isFinite(Date.parse(c.completed_at)))return unknown;
    return {verified:true,canStartNewRound:c.can_start_new_round,text:'整桌结账已完成，本轮已结束；加单请重新扫码'};
  }
  if(c.status!=='verified') {
    if(c.round_closed || c.requires_new_scan || c.can_start_new_round || c.completed_at!==null || c.verification_source!==null)return unknown;
    return {...unknown,text:({not_started:'等待门店整桌结账',processing:'门店正在整桌结账',failed:'整桌结账失败，请联系店员'})[c.status] || unknown.text};
  }
  const identity=x=>typeof x==='string' && /^[A-Za-z0-9_-]{1,100}$/.test(x);
  if(p.verification_source==='shared-native-order-acceptance-v1') {
    const sharedIdentity=x=>typeof x==='string' && /^[A-Za-z0-9_:.-]{1,100}$/.test(x);
    if(c.verification_source!=='shared-native-whole-table-v1' || !c.round_closed || !c.requires_new_scan ||
        c.review_required || p.review_required!==false || p.provider!=='meituan' ||
        p.submission_status!=='accepted' || p.submission_verified!==true || p.can_retry_pos_submission!==false ||
        !sharedIdentity(p.native_order_id) || p.native_visit_verified!==true || p.native_line_id_verified!==true ||
        p.native_order_identity_verified!==true || p.bookkeeping_status!=='native_confirmed' ||
        p.bookkeeping_verified!==true || p.bookkeeping_verification_source!==c.verification_source ||
        p.native_payment_receipt_verified!==false ||
        typeof c.completed_at!=='string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z$/.test(c.completed_at) ||
        !Number.isFinite(Date.parse(c.completed_at)))return unknown;
    return {verified:true,canStartNewRound:c.can_start_new_round,text:'整桌结账已完成，本轮已结束；加单请重新扫码'};
  }
  const accepted=p.verification_source==='attended-single-order-acceptance-v2' && p.native_visit_verified===false && p.native_line_id_verified===false && (identity(p.native_order_id) || identity(p.native_order_number)) ||
    p.verification_source==='attended-single-order-acceptance-v3' && p.native_visit_verified===false && p.native_line_id_verified===false && p.native_order_identity_verified===false && p.native_order_id===null && p.native_order_number===null ||
    p.verification_source==='automated-single-order-acceptance-v1' && p.native_visit_verified===false && p.native_line_id_verified===false && p.native_order_identity_verified===true && p.native_order_id===null && p.native_order_number===null;
  if(!accepted || !c.round_closed || !c.requires_new_scan || c.review_required || ![source,automatedSource].includes(c.verification_source) ||
      typeof c.completed_at!=='string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z$/.test(c.completed_at) || !Number.isFinite(Date.parse(c.completed_at)) ||
      p.provider!=='meituan' || p.review_required!==false || p.submission_status!=='accepted' || p.submission_verified!==true || p.can_retry_pos_submission!==false ||
      p.bookkeeping_status!=='attended_confirmed' || p.bookkeeping_verified!==true || p.bookkeeping_verification_source!==c.verification_source || p.native_payment_receipt_verified!==false)return unknown;
  return {verified:true,canStartNewRound:c.can_start_new_round,text:c.verification_source===automatedSource?'整桌结账已完成，本轮已结束；加单请重新扫码':'店员已核实整桌结账，本轮已结束；加单请重新扫码'};
}
function refundedUnfulfilled(order) {
  const p=order && order.pos_fulfillment;
  return !!(order && (order.payment_status==='refunded' || ['success','refunded'].includes(order.refund_status)) &&
    p && p.provider==='meituan' && p.submission_verified===false && p.can_retry_pos_submission===false &&
    ['not_started','cancelled_before_submit'].includes(p.submission_status));
}
function refundedCancelled(order) {
  const p=order && order.pos_fulfillment;
  return !!(p && order.status==='cancelled' && order.payment_status==='refunded' &&
    ['success','refunded'].includes(order.refund_status) && p.provider==='meituan' &&
    p.submission_status==='cancelled' && p.submission_verified===false &&
    p.verification_source==='reviewed-refunded-pos-cancelled-round-v1' && p.can_retry_pos_submission===false &&
    p.review_required===false && p.native_order_id===null && p.native_order_number===null &&
    p.bookkeeping_status==='unverified' && p.bookkeeping_verified===false);
}
function cancelledUnsubmitted(order) {
  const p=order && order.pos_fulfillment;
  const zeroOrder=!!(order && order.quote && order.quote.total_fen===0);
  // This only permits checking NEW opening admission. It never closes a table,
  // revives the cancelled order, or grants a payment/submission permission.
  return !!(order && order.status==='cancelled' && order.payment_status==='unpaid' && order.refund_status==='none' &&
    p && p.provider==='meituan' && (p.submission_status==='not_started' || (zeroOrder && ['cancelled','processing'].includes(p.submission_status))) && p.submission_verified===false &&
    p.can_retry_pos_submission===false && p.review_required===false && p.native_order_id===null &&
    p.bookkeeping_status==='unverified' && p.bookkeeping_verified===false);
}
function preserveVerified(previous,next) {
  if(!previous || previous.order_id!==next.order_id || !project(previous).verified || project(next).verified)return next;
  // Closure is immutable. Do not let a delayed read revive a closed round,
  // but never carry a stale permission to open again into a newer response.
  const p=previous.pos_fulfillment,merged={...(next.pos_fulfillment || {})};
  for(const k of ['provider','submission_status','submission_verified','verification_source','native_order_id','native_order_number','native_visit_verified','native_line_id_verified','native_order_identity_verified','can_retry_pos_submission','bookkeeping_status','bookkeeping_verified','bookkeeping_verification_source','native_payment_receipt_verified','evidence_kind','completion_evidence_fingerprint'])if(p[k]!==undefined)merged[k]=p[k];
  merged.final_checkout={...p.final_checkout,can_start_new_round:false};
  if(project(previous).cancelled) {
    merged.cancelled_round={...p.cancelled_round,can_start_new_round:false};
    merged.settlement_reversal={...p.settlement_reversal};
    merged.review_required=false;
    return {...next,status:previous.status,payment_status:previous.payment_status,refund_status:previous.refund_status,pos_fulfillment:merged};
  }
  return {...next,pos_fulfillment:merged};
}
module.exports={project,refundedUnfulfilled,refundedCancelled,cancelledUnsubmitted,preserveVerified,source};
