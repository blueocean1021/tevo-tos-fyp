// Read-only customer projection. A staff-verified POS reversal never proves a
// WeChat refund, restores payment permission, or changes the points ledger.
const source='staff-attested-settled-order-reversal-v1';
const reportSource='meituan-complete-order-return-export-v1';
function project(order) {
  const unknown={status:'unknown',verified:false,notRequired:false,text:'门店账务处理结果待核实'};
  const v=order && order.pos_fulfillment && order.pos_fulfillment.settlement_reversal;
  if(!v || order.pos_fulfillment.provider!=='meituan' || v.schema_version!==1 || v.scope!=='original_settled_order' ||
     !['not_required','not_started','unknown','verified'].includes(v.status) ||
     !/^F[0-9a-f]{31}$/.test(v.order_id || '') || v.order_id!==order.order_id ||
     !Number.isSafeInteger(v.amount_fen) || v.amount_fen<=0 || v.amount_fen!==order.total_fen ||
     v.currency!=='CNY' || order.currency!=='CNY' || v.native_automated!==false ||
     typeof v.sales_reversed!=='boolean' || typeof v.payment_reversed!=='boolean' || typeof v.review_required!=='boolean')return unknown;
  if(v.status==='verified') {
    if(!v.sales_reversed || !v.payment_reversed || v.review_required || ![source,reportSource].includes(v.verification_source) ||
       typeof v.verified_at!=='string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z$/.test(v.verified_at) || !Number.isFinite(Date.parse(v.verified_at)))return unknown;
    return {status:'verified',verified:true,notRequired:false,text:v.verification_source===reportSource?'门店退单及账务冲回已核实':'店员已核实门店销售撤销及收款冲回'};
  }
  if(v.sales_reversed || v.payment_reversed || v.verified_at!==null || v.verification_source!==null)return unknown;
  if(v.status==='not_required' && !v.review_required)return {status:'not_required',verified:false,notRequired:true,text:'本单无需进行已结账冲回'};
  if(v.status==='not_started')return {status:'not_started',verified:false,notRequired:false,text:'门店账务待处理'};
  return unknown;
}
module.exports={project};
