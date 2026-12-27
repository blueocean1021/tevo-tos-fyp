// Read-only customer receipt. Never authorizes money, POS actions, basket
// clearing or a new dining round. The authenticated API validates ownership.
function fail() { throw {userMessage:'退款明细暂时无法核对，请刷新订单'}; }
function options(value) {
  if(!Array.isArray(value))fail();
  return JSON.stringify(value.map(o=>{
    if(!o || typeof o!=='object')fail();
    return [o.group_id,o.option_id,o.group_name,o.option_name,o.delta_cents];
  }).sort((a,b)=>JSON.stringify(a).localeCompare(JSON.stringify(b))));
}
function receipt(order) {
  if (!order.detail_view && order.partial_refund == null) return null;
  if (order.detail_view !== 'partial-refund-v1') fail();
  const r=order.partial_refund, q=order.quote;
  const nonnegative=n=>Number.isSafeInteger(n) && n>=0;
  if (!r || r.schema_version!==1 || r.order_id!==order.order_id ||
      !q || !Array.isArray(q.items) || !q.items.length ||
      !['paid','refunded'].includes(order.payment_status) ||
      !['refunding','partial_refunded','refunded'].includes(order.refund_status) ||
      !nonnegative(r.original_total_fen) || r.original_total_fen!==order.total_fen ||
      r.original_total_fen!==q.total_fen ||
      !nonnegative(r.refunded_fen) || !nonnegative(r.remaining_paid_fen) ||
      r.refunded_fen+r.remaining_paid_fen!==r.original_total_fen ||
      !nonnegative(r.pending_returns) || !nonnegative(r.points_reversed) ||
      !['settled','processing'].includes(r.points_status) ||
      !Array.isArray(r.lines) || r.lines.length!==q.items.length) fail();
  const status=r.refunded_fen===r.original_total_fen?'refunded':
    r.refunded_fen>0?'partially_refunded':'refund_processing';
  if(r.status!==status || (r.points_status==='settled' && r.pending_returns!==0))fail();
  const complete=r.points_status==='settled' && r.pending_returns===0;
  if ((order.payment_status==='refunded' || order.refund_status==='refunded') &&
      !(complete && status==='refunded' && order.payment_status==='refunded' && order.refund_status==='refunded'))fail();
  if(order.refund_status==='partial_refunded' && !(complete && status==='partially_refunded'))fail();
  let returned=0,remaining=0;
  const seen=new Set(),lines=r.lines.map(line=>{
    if(!line || typeof line.line_id!=='string' || seen.has(line.line_id))fail();
    seen.add(line.line_id);
    const index=q.items.findIndex((_,i)=>line.line_id===order.order_id+':'+(i+1));
    if(index<0)fail();
    const original=q.items[index];
    if(line.name!==original.name || line.unit!==original.unit ||
        line.quantity!==original.quantity || !Number.isSafeInteger(line.quantity) || line.quantity<=0 ||
        options(line.selected_options)!==options(original.selected_options) ||
        !nonnegative(line.refunded_quantity) || !nonnegative(line.remaining_quantity) ||
        line.refunded_quantity+line.remaining_quantity!==line.quantity ||
        !nonnegative(line.refunded_fen) || !nonnegative(line.remaining_paid_fen) ||
        line.refunded_fen+line.remaining_paid_fen!==original.line_total_cents)fail();
    if((line.refunded_quantity===0 && line.refunded_fen!==0) ||
        (line.remaining_quantity===0 && line.remaining_paid_fen!==0))fail();
    returned+=line.refunded_fen;remaining+=line.remaining_paid_fen;
    return {...line};
  });
  if(returned!==r.refunded_fen || remaining!==r.remaining_paid_fen)fail();
  return {...r,lines,needsPolling:!complete};
}
function regresses(previous,next) {
  const a=receipt(previous), b=receipt(next);
  if(!a || !b)return false;
  return b.refunded_fen<a.refunded_fen || b.points_reversed<a.points_reversed ||
    a.lines.some(line=>b.lines.find(row=>row.line_id===line.line_id).refunded_quantity<line.refunded_quantity);
}
module.exports={receipt,regresses};
