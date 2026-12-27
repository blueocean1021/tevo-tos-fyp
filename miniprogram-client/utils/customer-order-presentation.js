// Display only. Never use this projection to authorize payment, fulfillment,
// basket clearing or a new dining round. Those retain their original guards.
function present(result, state) {
  const partial=require('./customer-partial-refund').receipt(result);
  if(partial) return {
    title:partial.status==='refunded'?'退款成功':partial.refunded_fen>0?'部分退款成功':'退款处理中',
    hint:partial.pending_returns>0?'其余退款处理中，请留意原支付渠道通知。':'',
    amountLabel:'实付金额',refunded:partial.status==='refunded' && !partial.needsPolling,
    partial,
    pointsText:partial.points_status==='settled'?`退款积分已冲回：${partial.points_reversed} 分`:'退款积分正在更新'
  };
  if(result.refund_status==='partial_refunded')return {
    title:'部分退款成功',hint:'打开订单查看已退菜品和金额。',amountLabel:'实付金额',refunded:false
  };
  const refunded = result.payment_status === 'refunded' ||
    ['success', 'refunded'].includes(result.refund_status);
  const refund = result.refund_status || 'none';
  if (refunded) return { title: '退款成功', hint: '', amountLabel: '已退金额', refunded: true };
  if (refund !== 'none') return {
    title: refund === 'failed' ? '退款未完成' :
      ['pending', 'processing', 'refunding'].includes(refund) ? '退款处理中' : '退款状态待确认',
    hint: refund === 'failed' ? '请联系店员处理，请勿重复付款。' : '请留意原支付渠道的退款通知。',
    amountLabel: '实付金额', refunded: false
  };
  if (result.payment_status === 'paid') return {
    title: '支付成功',
    // Retain a truthful receipt/progress hint while suppressing ledger jargon.
    hint: state.kitchen || '订单处理中，请勿重复付款。',
    amountLabel: '实付金额', refunded: false
  };
  return { title: state.payment, hint: state.paymentTimedOut?'付款超时，请重新扫码下单':'', amountLabel: '应付金额', refunded: false };
}

module.exports = { present };
