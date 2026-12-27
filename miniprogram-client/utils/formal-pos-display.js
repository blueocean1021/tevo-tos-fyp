// Customer-safe projection of the authenticated original-order response.
// This module never authorizes payment, submission, bookkeeping or compensation.
function project(value,fulfillment,order) {
  const unknown={submission:'门店接单结果待核对，请联系店员',bookkeeping:'门店记账结果待核对，请联系店员',verified:false};
  if (value && value.mode==='takeaway_virtual_table') {
    if (value.state==='completed') return {submission:'门店已出单，请凭口令取餐',bookkeeping:'门店已确认记账',verified:true};
    if (value.state==='failed') return {submission:'出单核对中，请稍候或联系店员',bookkeeping:'门店记账待人工核对，请联系店员',verified:false};
    if (value.state==='cancelled') return {submission:'订单已取消',bookkeeping:'未记账',verified:true};
    if (['awaiting_payment','queued','executing'].includes(value.state)) return {submission:'门店制作中，请留意吧台出餐',bookkeeping:'门店记账处理中',verified:false};
    return unknown;
  }
  if (!value || value.provider!=='meituan' || value.can_retry_pos_submission!==false ||
      typeof value.submission_verified!=='boolean' || typeof value.bookkeeping_verified!=='boolean' ||
      typeof value.review_required!=='boolean') return unknown;
  if(require('./formal-cancelled-round').project({...order,pos_fulfillment:value,fulfillment}))
    return {submission:'门店已取消订单',bookkeeping:'本轮已结束',verified:true};
  if(['shared-verified-composite-acceptance-v2','shared-native-protocol-acceptance-v1'].includes(value.verification_source)) {
    const completed=require('./formal-final-checkout').project({pos_fulfillment:value,fulfillment});
    return completed.verified ? {submission:'门店已确认接单',bookkeeping:'整桌结账已完成',verified:true} : unknown;
  }
  const identity=v=>typeof v==='string' && /^[A-Za-z0-9_-]{1,100}$/.test(v);
  const attendedV2=value.verification_source==='attended-single-order-acceptance-v2';
  const attendedV3=value.verification_source==='attended-single-order-acceptance-v3';
  const automated=value.verification_source==='automated-single-order-acceptance-v1';
  const attended=attendedV2 || attendedV3;
  const legacy=value.verification_source===undefined && value.native_visit_verified===undefined &&
    value.native_line_id_verified===undefined && value.native_order_number===undefined && value.native_order_identity_verified===undefined;
  // The business order number is a separate identifier, never a native ID.
  // Only the authenticated backend's explicit attended source permits number-only evidence.
  const attendedEvidence=attendedV2 && value.native_visit_verified===false && value.native_line_id_verified===false &&
    (value.native_order_id===null || identity(value.native_order_id)) &&
    (value.native_order_number===null || identity(value.native_order_number)) &&
    (identity(value.native_order_id) || identity(value.native_order_number));
  const compositeEvidence=(attendedV3 && value.native_order_identity_verified===false || automated && value.native_order_identity_verified===true) && value.native_visit_verified===false && value.native_line_id_verified===false && value.native_order_id===null && value.native_order_number===null && value.final_checkout && value.final_checkout.schema_version===1 && value.final_checkout.mode==='whole_table_per_order';
  const accepted=value.submission_status==='accepted' && value.submission_verified===true &&
    (legacy && identity(value.native_order_id) || attendedEvidence || compositeEvidence);
  if (value.submission_verified!==accepted || (value.submission_status==='accepted' && !accepted) ||
      (!accepted && (value.native_order_id!==null || !legacy))) return unknown;
  const statuses={not_started:'等待门店接单',prepared:'门店待提交',cancelled_before_submit:'门店提交已取消',unknown:'门店接单结果待核对，请联系店员',needs_review:'门店接单待人工核对，请联系店员',accepted:'门店已确认接单'};
  const final=require('./formal-final-checkout').project({pos_fulfillment:value,fulfillment});
  if(accepted && (attended || automated) && final.verified)return {submission:automated?'门店已确认接单':'店员已确认接单',bookkeeping:value.final_checkout.verification_source==='automated-whole-table-final-checkout-v1'?'整桌结账已完成':'店员已核实整桌结账',verified:true};
  if (!statuses[value.submission_status] || !['unverified','confirmed','needs_review'].includes(value.bookkeeping_status)) return unknown;
  const booked=accepted && value.bookkeeping_status==='confirmed' && value.bookkeeping_verified===true;
  // v2 confirms supervised acceptance only; it has no verified native payment/line receipt.
  if ((attended || automated) && (value.bookkeeping_verified || value.bookkeeping_status==='confirmed')) return unknown;
  if (value.bookkeeping_verified!==booked || (value.bookkeeping_status==='confirmed' && !booked)) return unknown;
  if (value.review_required && !['needs_review','unknown'].includes(value.submission_status) && value.bookkeeping_status!=='needs_review' && !(value.final_checkout && value.final_checkout.mode==='whole_table_per_order' && value.final_checkout.review_required===true)) return unknown;
  return {submission:accepted && attended?'店员已确认接单':statuses[value.submission_status],bookkeeping:booked?'门店已确认记账':value.bookkeeping_status==='needs_review'?'门店记账待人工核对，请联系店员':'门店记账尚未确认',verified:accepted};
}
module.exports={project};
