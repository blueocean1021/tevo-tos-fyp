// Read-only receipt projection. Never use these display fields to authorize an action.
const { unitLabel, modifierText } = require('./format');
const time = require('./order-time');
const fen = n => '¥' + (n / 100).toFixed(2);
function labels(en) {
  return en ? { date:'Order date', number:'Order number', paidAt:'Paid at', method:'Payment method', payment:'Payment', fulfillment:'Fulfillment', refund:'Refund', refundDetails:'Refund details', subtotal:'Subtotal before discount', discount:'Discount', voucherDiscount:'Voucher discount', total:'Order total', item:'ITEM', qty:'QTY', unit:'Unit price', note:'Note', refunded:'Refunded', remaining:'Net paid', details:'View receipt', noImage:'TÉVO LOUNGE' }
    : { date:'下单时间', number:'订单编号', paidAt:'支付时间', method:'支付方式', payment:'支付状态', fulfillment:'门店处理', refund:'退款状态', refundDetails:'退款明细', subtotal:'优惠前小计', discount:'优惠', voucherDiscount:'商品券抵扣', total:'订单金额', item:'餐品明细', qty:'数量', unit:'单价', note:'备注', refunded:'已退金额', remaining:'退款后实付', details:'查看凭证', noImage:'TÉVO LOUNGE' };
}
function paymentMethod(value, en) {
  const methods={wechat_miniprogram:en?'WeChat Mini Program':'微信小程序',wechat_jsapi:en?'WeChat Pay':'微信支付',wechat_native:en?'WeChat Pay':'微信支付',wechat_pay:en?'WeChat Pay':'微信支付',points_voucher_zero:en?'Product voucher':'商品券抵扣',meituan_groupon_zero:en?'Meituan / Dianping Groupon':'美团/大众点评团购',alipay:en?'Alipay':'支付宝',alipay_f2f:en?'Alipay':'支付宝',cash:en?'Cash':'现金'};
  return typeof value==='string' && Object.prototype.hasOwnProperty.call(methods,value)?methods[value]:'';
}
function formal(order, state, customer, en = false) {
  // The caller has already validated the immutable quote and order identity.
  const q=order.quote, l=labels(en), partial=customer.partial;
  const compact=order.history_view==='summary-v1';
  const hasRefund=order.refund_status!=='none' || order.payment_status==='refunded';
  const refunded=order.payment_status==='refunded' || ['success','refunded'].includes(order.refund_status);
  const showMethod=order.payment_status==='paid' || refunded;
  const pickupCode=showMethod?(order.pickup_blessing || order.pickup_code || (order.fulfillment && order.fulfillment.pickup_code) || ''):'';
  const poem=showMethod && typeof order.pickup_poem==='string'?order.pickup_poem.trim():'';
  const metadata=[...(order.fulfillment.is_takeaway && pickupCode?[{label:en?'Pickup code':'取餐口令',value:pickupCode}]:[]),
    {label:l.number,value:order.display_number || order.order_id},
    {label:l.date,value:time.display(order.created_at)},
    {label:l.paidAt,value:time.display(order.payment_time)},
    {label:l.method,value:showMethod?paymentMethod(order.payment_method,en):''}].filter(row=>row.value);
  const closed=['cancelled','closed'].includes(order.status) || ['cancelled','closed'].includes(order.order_status) || order.payment_status==='closed';
  const zeroOrder=!!(q && q.total_fen===0);
  const paymentText=state.payment==='付款成功'?'支付成功':state.payment;
  const funds=hasRefund?customer.title:state.refundNotice?paymentText+' · '+state.refund:paymentText;
  const states=[{label:en?'Payment & refund':'资金状态',value:funds}];
  const final=require('./formal-final-checkout');
  const unsubmitted=!compact && final.refundedUnfulfilled(order),cancelled=!compact && final.refundedCancelled(order);
  const partialWithoutPos=order.detail_view==='partial-refund-v1' && !order.pos_fulfillment;
  const closedWithoutPos=closed && order.payment_status==='unpaid' && !hasRefund && !state.settlementReversal && (!order.pos_fulfillment || !order.pos_fulfillment.submission_verified);
  const zeroRefundWithoutPosReversal=refunded && zeroOrder && !unsubmitted && !cancelled;
  const stateDetails=[];
  if(!refunded && !partialWithoutPos)stateDetails.push({label:l.payment,value:paymentText});
  if(hasRefund)stateDetails.push({label:l.refund,value:customer.title});
  const hints=[];
  if(customer.hint && (!compact || hasRefund) && (customer.hint!==state.kitchen || /请联系|请查询|请重新扫码|请勿|不要重复|加单请/.test(customer.hint)))hints.push(customer.hint);
  // Only the full original-order response contains store evidence. These
  // display overrides do not grant payment, table closure or polling authority.
  if(!compact && !partialWithoutPos && !closedWithoutPos && !zeroRefundWithoutPosReversal) {
    let store=state.kitchen;
    if(unsubmitted)store=en?'Original order not sent to store':'原单未提交门店';
    else if(cancelled)store=en?'Original store order cancelled':'原门店订单已撤销';
    else if(state.settlementReversal || state.refundNotice)store=state.settlementReversal || state.refundNotice;
    stateDetails.push({label:l.fulfillment,value:store});
    if(!unsubmitted && !cancelled) {
      if(store!==state.kitchen)stateDetails.push({label:en?'Store order':'门店订单',value:state.kitchen});
    }
  }
  const visibleValues=new Set(states.map(row=>row.value));
  const extraStates=stateDetails.filter(row=>!visibleValues.has(row.value));
  return require('./display-language').receipt({ id:order.order_id, lang:en?'en':'zh', labels:l, status:customer.title, title:'Your order.',
    date:time.display(order.created_at).slice(0,10),
    blessing:order.fulfillment.is_takeaway?pickupCode:'',
    blessingLabel:order.fulfillment.is_takeaway && pickupCode?(en?'PICKUP CODE':'取餐码'):'',
    dining:order.fulfillment.is_takeaway?(en?'TAKEAWAY':'外带自提')+(pickupCode?' · '+(en?'CODE ':'口令 ')+pickupCode:''):(en?'TABLE ':'堂食 · ')+order.fulfillment.table_number,
    items:q.items.map((line,index)=>({key:String(index),storeId:q.store_id,itemId:line.id,
      name:line.name,nameEn:line.name_en || '',quantity:line.quantity,unit:unitLabel(line.unit,en),
      options:line.selected_options.map(o=>o.group_name+'：'+o.option_name).join(' / '),
      unitPrice:fen(line.unit_price_cents),lineTotal:fen(line.line_total_cents),image:''})),
    subtotal:fen(q.regular_total_fen),discount:q.member_discount_fen>0?'− '+fen(q.member_discount_fen):'',
    voucherDiscount:q.voucher_discount_fen>0?'− '+fen(q.voucher_discount_fen):'',total:fen(order.total_fen),
    metadata,states,stateDetails:extraStates,stateDetailsLabel:en?'Processing details':'处理详情',
    hint:[...new Set(hints)].join(' '),note:order.note || '',poem,
    refund:partial?{refunded:fen(partial.refunded_fen),remaining:fen(partial.remaining_paid_fen),
      lines:partial.lines.filter(line=>line.refunded_quantity>0).map(line=>{
        const original=q.items.find((_,i)=>line.line_id===order.order_id+':'+(i+1)) || {};
        return {key:line.line_id,name:line.name,storeId:q.store_id,itemId:original.id,nameEn:original.name_en || '',
        quantity:line.refunded_quantity,unit:unitLabel(line.unit,en),options:line.selected_options.map(o=>o.option_name).join(' / '),amount:fen(line.refunded_fen)};})}:null }, en ? 'en' : 'zh');
}
function legacy(order, en = false) {
  // Legacy optional values are normalized here; absent prices never become zero.
  const money=value=>value!==null && value!==undefined && value!=='' && Number.isFinite(Number(value)) && Number(value)>=0?'¥'+Number(value).toFixed(2):'';
  const l=labels(en), items=(order.items || []).map((line,index)=>{
    const qty=line.quantity ?? line.qty, price=line.price ?? line.unit_price;
    return {key:String(index),storeId:typeof order.store_id==='string'?order.store_id:'',itemId:line.menu_item_id ?? line.id,
      name:line.name || '',nameEn:line.name_en || '',quantity:qty ?? '',unit:unitLabel(line.unit,en),options:modifierText(line.modifiers),
      unitPrice:money(price),lineTotal:money(line.subtotal ?? (money(price) && Number.isSafeInteger(qty)?Number(price)*qty:null)),
      image:typeof line.image_url==='string' && /^https:\/\/[^\s/@]+(?:\/|$)/.test(line.image_url)?line.image_url:''};
  });
  return {id:order.id,lang:en?'en':'zh',labels:l,status:order.status,title:'Your order.',date:order.time || '',dining:order.table && order.table.label || '',items,
    summary:items.length?'':order.summary || '',total:money(order.total_amount) || '—',
    subtotal:money(order.subtotal),discount:Number(order.discount)>0?'− '+money(order.discount):'',
    metadata:[{label:l.number,value:order.id},{label:l.date,value:order.time},{label:l.method,value:paymentMethod(order.payment_method,en)}].filter(row=>row.value),
    states:(order.business && order.business.rows || []).map(row=>({label:row.label,value:row.text})),note:order.note || '',refund:null};
}
function takeaway(order, en = false) {
  if (!order || !order.order_id) return null;
  const l = labels(en);
  const i18n = require('./i18n');
  const dict = i18n.DICT[en ? 'en' : 'zh'] || i18n.DICT.zh;
  const presentation = require('./takeaway-presentation');
  const statusText = dict[presentation.statusKey(order)] || '';
  const refundStatus = order.refund_status || '';
  const refunded = order.payment_status === 'refunded' || order.pickup_status === 'refunded' || refundStatus === 'refunded';
  const partialRefunded = refundStatus === 'partial_refunded';
  const refunding = refundStatus === 'refunding';
  const paid = order.payment_status === 'paid' || refunded || partialRefunded || refunding;
  const closed = order.pickup_status === 'closed' || order.pickup_status === 'cancelled' || order.payment_status === 'closed';
  const codeZh = paid ? (order.pickup_blessing || order.pickup_code || '') : '';
  const codeEn = paid ? (order.pickup_code_en || '') : '';
  const heroBlessing = codeZh || codeEn;
  const diningCode = en ? (codeEn || codeZh) : codeZh;
  const fullCode = codeZh && codeEn ? (en ? codeEn + ' · ' + codeZh : codeZh + ' · ' + codeEn) : (codeZh || codeEn);
  const poem = paid && typeof order.pickup_poem === 'string' ? order.pickup_poem.trim() : '';
  const items = (order.items || []).map((line, index) => {
    const qty = Number(line.quantity || line.qty || 1);
    const unitFen = Number(line.unit_fen != null ? line.unit_fen : line.unit_price_cents || 0);
    const lineFen = Number(line.line_total_cents != null ? line.line_total_cents : unitFen * qty);
    return {
      key: String(line.key != null ? line.key : index),
      storeId: order.store_id || '',
      itemId: line.id != null ? line.id : line.item_id,
      name: line.name || (en ? 'Item' : '商品'),
      nameEn: line.name_en || '',
      quantity: qty,
      unit: unitLabel(line.unit, en),
      options: presentation.optionsText(line.selected_options, en),
      unitPrice: fen(unitFen),
      lineTotal: fen(lineFen),
      image: typeof line.img === 'string' ? line.img : ''
    };
  });
  const subtotalFen = Number(order.regular_total_fen || 0) ||
    (order.items || []).reduce((sum, item) => sum + (Number(item.line_total_cents) || 0), 0);
  const memberDiscountFen = Number(order.member_discount_fen || 0);
  const voucherDiscountFen = Number(order.voucher_discount_fen || 0);
  const grouponDeductFen = Number(order.groupon_deduct_fen || 0);
  const effectiveVoucherDiscountFen = voucherDiscountFen > 0 ? voucherDiscountFen : grouponDeductFen;
  const packagingFen = Number(order.packaging_fen || 0);
  const totalFen = Number(order.total_fen != null ? order.total_fen : subtotalFen + packagingFen);
  const receiptLabels = grouponDeductFen > 0 && voucherDiscountFen <= 0
    ? { ...l, voucherDiscount: en ? 'Groupon discount' : '团购券抵扣' }
    : l;
  const funds = refunded ? (en ? 'Refunded' : '退款成功')
    : partialRefunded ? (en ? 'Partially refunded' : '部分退款')
    : refunding ? (en ? 'Refunding' : '退款中')
    : paid ? (en ? 'Paid' : '支付成功')
    : closed ? (en ? 'Closed' : '已关闭')
    : (en ? 'Awaiting payment' : '待支付');
  const metadata = [
    { label: en ? 'Pickup code' : '取餐口令', value: fullCode },
    { label: l.number, value: order.display_number || order.order_id },
    { label: l.date, value: time.display(order.created_at) },
    { label: l.paidAt, value: time.display(order.payment_time) },
    { label: l.method, value: paid ? paymentMethod(order.payment_method || 'wechat_pay', en) : '' },
    { label: en ? 'Packaging' : '打包费', value: packagingFen > 0 ? fen(packagingFen) : '' }
  ].filter(row => row.value);
  const states = [{ label: en ? 'Payment & refund' : '资金状态', value: funds }];
  const stateDetails = statusText && statusText !== funds
    ? [{ label: en ? 'Pickup status' : '取餐状态', value: statusText }]
    : [];
  const rawRefundLines = Array.isArray(order.refund_lines) ? order.refund_lines : [];
  const refundedFen = rawRefundLines.reduce((sum, line) => sum + (Number(line.amount_fen) || 0), 0);
  const refund = (partialRefunded || rawRefundLines.length) ? {
    refunded: fen(refundedFen),
    remaining: fen(Math.max(0, totalFen - refundedFen)),
    lines: rawRefundLines.map((line, index) => ({
      key: String(index),
      name: line.name || '',
      storeId: order.store_id || '',
      itemId: null,
      nameEn: '',
      quantity: Number(line.quantity || 0),
      unit: unitLabel('', en),
      options: '',
      amount: fen(Number(line.amount_fen || 0))
    }))
  } : null;
  return {
    id: order.order_id,
    lang: en ? 'en' : 'zh',
    labels: receiptLabels,
    status: refunded ? funds : (statusText || funds),
    title: 'Your order.',
    date: (time.display(order.created_at) || '').slice(0, 10),
    blessing: heroBlessing,
    blessingLabel: heroBlessing ? (en ? 'PICKUP CODE' : '取餐码') : '',
    dining: (en ? 'TAKEAWAY' : '外带自提') + (diningCode ? ' · ' + (en ? 'CODE ' : '口令 ') + diningCode : ''),
    items,
    subtotal: subtotalFen > 0 ? fen(subtotalFen) : '',
    discount: memberDiscountFen > 0 ? '− ' + fen(memberDiscountFen) : '',
    voucherDiscount: effectiveVoucherDiscountFen > 0 ? '− ' + fen(effectiveVoucherDiscountFen) : '',
    total: fen(totalFen),
    metadata,
    states,
    stateDetails,
    stateDetailsLabel: en ? 'Processing details' : '处理详情',
    hint: paid ? (dict.takeaway_refund_hint || '') : '',
    note: order.note || '',
    poem,
    refund
  };
}
module.exports={formal,legacy,takeaway};
