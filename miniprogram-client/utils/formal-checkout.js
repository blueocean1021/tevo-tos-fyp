// Formal-order wire contract. Prices and eligibility never come from the cart.
const config = require('../config');
const IDENTIFIER = /^[A-Za-z0-9_-]{1,64}$/;
const MAX_FEN = 99999999999;
function fail(message) { throw { userMessage: message || '正式订单资料不完整，请返回菜单检查' }; }
function canRecover() { return !config.PAYMENT_PILOT && !config.LOGIN_PILOT && !config.READONLY_CATALOG_PREVIEW && !config.USE_MOCK && !config.MOCK_PAYMENT; }
function enabled() { return config.FORMAL_CHECKOUT === true && canRecover(); }
function id(v) { if (typeof v === 'string' && /^[1-9][0-9]*$/.test(v)) v=Number(v); if (!Number.isSafeInteger(v) || v<=0 || v===1088) fail('商品不属于正式下单范围'); return v; }
function exact(value, keys) { return value && typeof value === 'object' && !Array.isArray(value) && Object.keys(value).every(k=>keys.includes(k)); }
function lineKey(line) { return JSON.stringify([line.item_id, line.options.map(o=>[o.group_id,o.option_id]).sort()]); }
function validateVouchers(list) {
  if (list === undefined) return;
  if (!Array.isArray(list) || !list.length || list.length > 20) fail('商品券参数无效');
  const seen = new Set();
  for (const no of list) {
    if (typeof no !== 'string' || !IDENTIFIER.test(no) || seen.has(no)) fail('商品券编号重复或无效');
    seen.add(no);
  }
}
function validateCart(input) {
  if (!exact(input,['store_id','items','voucher_redemption_nos']) || (typeof input.store_id!=='string' || !IDENTIFIER.test(input.store_id)) || !Array.isArray(input.items) || !input.items.length || input.items.length>50) fail();
  validateVouchers(input.voucher_redemption_nos);
  const seen = new Set();
  for (const line of input.items) {
    if (!exact(line,['item_id','quantity','options']) || id(line.item_id)!==line.item_id || !Number.isInteger(line.quantity) || line.quantity<1 || line.quantity>99 || !Array.isArray(line.options) || line.options.length>20) fail();
    const groups = new Set();
    for (const option of line.options) {
      if (!exact(option,['group_id','option_id']) || typeof option.group_id!=='string' || !IDENTIFIER.test(option.group_id) || typeof option.option_id!=='string' || !IDENTIFIER.test(option.option_id) || groups.has(option.group_id)) fail('规格编号重复或无效，请重新选择');
      groups.add(option.group_id);
    }
    if (seen.has(lineKey(line))) fail('购物车有重复规格行，请重新选择');
    seen.add(lineKey(line));
  }
  return JSON.parse(JSON.stringify(input));
}
function fromCart(storeId, lines) {
  if (!Array.isArray(lines)) fail();
  const grouped=new Map();
  for (const line of lines) {
    if (line.note || !Array.isArray(line.modifiers || [])) fail('单品备注暂不支持，请使用整单备注');
    const item={item_id:id(line.menuItemId),quantity:line.qty,options:(line.modifiers || []).map(m=>({group_id:m.groupId,option_id:m.optionId}))};
    validateCart({store_id:storeId,items:[item]});
    item.options.sort((a,b)=>a.group_id.localeCompare(b.group_id));
    const key=lineKey(item), existing=grouped.get(key);
    if (existing) existing.quantity+=item.quantity; else grouped.set(key,item);
  }
  return validateCart({store_id:storeId,items:Array.from(grouped.values()).sort((a,b)=>lineKey(a).localeCompare(lineKey(b)))});
}
function validateSnapshot(s) {
  if (!exact(s,['store_id','items','voucher_redemption_nos','quote_fingerprint','is_takeaway','table_number','note','entry_id','expected_round_id','shared_cart_version']) || !/^[0-9a-f]{64}$/.test(s.quote_fingerprint || '') || typeof s.is_takeaway!=='boolean' || typeof s.note!=='string' || s.note.length>500 ||
      (s.is_takeaway ? !(s.table_number===null || (typeof s.table_number==='string' && s.table_number.trim() && s.table_number.length<=20)) : typeof s.table_number!=='string' || !s.table_number.trim() || s.table_number.length>20)) fail();
  if(s.shared_cart_version!==undefined && (s.is_takeaway || !Number.isSafeInteger(s.shared_cart_version) || s.shared_cart_version<0))fail('共享购物车版本无效');
  const hasEntry=s.entry_id!==undefined || s.expected_round_id!==undefined;
  if(hasEntry && (s.is_takeaway || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(s.entry_id || '') || !Number.isSafeInteger(s.expected_round_id) || s.expected_round_id<=0)) fail('桌台关联或轮次无效，请查询原订单');
  // Legacy snapshots remain readable. New dining requires a fresh controlled
  // scope and verified table receipt in the API layer; this grants no access.
  validateCart({store_id:s.store_id,items:s.items,...(s.voucher_redemption_nos!==undefined?{voucher_redemption_nos:s.voucher_redemption_nos}:{})});
  return JSON.parse(JSON.stringify(s));
}
function money(v, positive=false) { return Number.isSafeInteger(v) && v >= (positive ? 1 : 0) && v<=MAX_FEN; }
function quote(raw, requested, memberId) {
  validateCart(requested);
  const reqVouchers = requested.voucher_redemption_nos || [];
  const hasVouchers = reqVouchers.length > 0;
  const q=raw, basis=q && q.membership_basis;
  if (!q || q.pricing_version!=='formal-quote-v1' || q.currency!=='CNY' || q.store_id!==requested.store_id || !/^[0-9a-f]{64}$/.test(q.quote_fingerprint || '') || typeof q.catalog_version!=='string' || !q.catalog_version || q.catalog_version.length>128 ||
      !basis || String(basis.member_id)!==String(memberId) || !['active','not_joined','phone_required','revoked'].includes(basis.status) || (basis.status==='active' && (!basis.consent_version || !basis.joined_at)) ||
      !money(q.total_fen,!hasVouchers) || !money(q.regular_total_fen,true) || !money(q.member_discount_fen) || !Array.isArray(q.items) || q.items.length!==requested.items.length) fail('服务端报价无法核对，请刷新报价');
  if (!hasVouchers && (q.voucher_discount_fen !== undefined || q.vouchers !== undefined)) fail('服务端报价无法核对，请刷新报价');
  if (hasVouchers) {
    if (!money(q.voucher_discount_fen,true) || !Array.isArray(q.vouchers) || q.vouchers.length!==reqVouchers.length) fail('商品券抵扣无法核对，请刷新报价');
    const gotNos = q.vouchers.map(v=>v && v.redemption_no).slice().sort().join(',');
    const expNos = reqVouchers.slice().sort().join(',');
    if (gotNos !== expNos) fail('商品券编号与本次选择不一致');
  }
  const expected=new Map(requested.items.map(i=>[lineKey(i),i]));let total=0,regular=0,voucherSum=0;
  for (const line of q.items) {
    if (!line || line.store_id!==q.store_id || !Array.isArray(line.selected_options) || !money(line.regular_price_cents,true) || (line.member_price_cents!==null && !money(line.member_price_cents,true)) || typeof line.member_price_used!=='boolean' || !money(line.unit_price_cents,true) || !money(line.line_total_cents,!hasVouchers) || typeof line.name!=='string' || !line.name || typeof line.unit!=='string' || !line.unit.trim()) fail('商品报价明细不完整');
    const selected={item_id:line.id,quantity:line.quantity,options:line.selected_options.map(o=>({group_id:o.group_id,option_id:o.option_id}))};
    validateCart({store_id:q.store_id,items:[selected]});
    const key=lineKey(selected), match=expected.get(key);
    if (!match || match.quantity!==line.quantity) fail('报价商品或规格与本次选择不一致');
    expected.delete(key);
    let delta=0;
    for (const option of line.selected_options) { if (!Number.isSafeInteger(option.delta_cents) || Math.abs(option.delta_cents)>MAX_FEN || typeof option.option_name!=='string' || typeof option.group_name!=='string') fail(); delta+=option.delta_cents; }
    const memberUsed=basis.status==='active' && line.member_price_cents!==null;
    const lineVoucherCount = hasVouchers ? line.voucher_count : 0;
    const lineVoucherDiscount = hasVouchers ? line.voucher_discount_cents : 0;
    if (hasVouchers && (!Number.isSafeInteger(lineVoucherCount) || lineVoucherCount<0 || lineVoucherCount>line.quantity || lineVoucherDiscount!==lineVoucherCount*line.unit_price_cents || !Array.isArray(line.voucher_redemption_nos) || line.voucher_redemption_nos.length!==lineVoucherCount)) fail('商品券行抵扣无法核对');
    if (line.member_price_used!==memberUsed || (line.member_price_cents!==null && line.member_price_cents>line.regular_price_cents) || line.unit_price_cents!==(memberUsed?line.member_price_cents:line.regular_price_cents)+delta || line.line_total_cents!==line.quantity*line.unit_price_cents-lineVoucherDiscount) fail('报价金额无法核对');
    total+=line.line_total_cents;regular+=(line.regular_price_cents+delta)*line.quantity;voucherSum+=lineVoucherDiscount;
  }
  const expectedVoucherTotal = hasVouchers ? q.voucher_discount_fen : 0;
  if (expected.size || !money(total,!hasVouchers) || !money(regular,true) || total!==q.total_fen || regular!==q.regular_total_fen || voucherSum!==expectedVoucherTotal || regular-total-voucherSum!==q.member_discount_fen) fail('报价合计无法核对');
  return JSON.parse(JSON.stringify(q));
}
function result(response, snapshot, memberId) {
  validateSnapshot(snapshot);
  if (!response || response.success!==true || response.found!==true || !/^F[0-9a-f]{31}$/.test(response.order_id || '')) fail('原订单结果待确认，请勿重复下单');
  const q=quote(response.quote,{store_id:snapshot.store_id,items:snapshot.items,...(snapshot.voucher_redemption_nos!==undefined?{voucher_redemption_nos:snapshot.voucher_redemption_nos}:{})},memberId);
  if (response.need_payment!==undefined && typeof response.need_payment!=='boolean') fail('付款标识无法核对');
  if (q.quote_fingerprint!==snapshot.quote_fingerprint || response.currency!=='CNY' || response.total_fen!==q.total_fen || !response.fulfillment || response.fulfillment.is_takeaway!==snapshot.is_takeaway || response.fulfillment.table_number!==snapshot.table_number || (response.note || '')!==snapshot.note || typeof response.payment_status!=='string' || typeof response.refund_status!=='string') fail('原订单与提交记录不一致，请联系服务人员');
  if(snapshot.entry_id!==undefined && (response.fulfillment.entry_id!==snapshot.entry_id || response.fulfillment.round_id!==snapshot.expected_round_id || response.fulfillment.expected_round_id!==snapshot.expected_round_id || !Number.isSafeInteger(response.fulfillment.table_id) || response.fulfillment.table_id<=0)) fail('原订单桌台关联或轮次不一致，请联系服务人员');
  if(snapshot.shared_cart_version!==undefined && response.fulfillment.shared_cart_version!==snapshot.shared_cart_version)fail('原共享购物车版本不一致');
  if(snapshot.is_takeaway && (response.fulfillment.entry_id!=null || response.fulfillment.round_id!=null)) fail('外带订单不应关联堂食桌次');
  if(response.payment_timed_out!==undefined && (typeof response.payment_timed_out!=='boolean' ||
      response.payment_timed_out && (response.payment_status!=='unpaid' || response.status!=='cancelled' || response.refund_status!=='none')))fail('付款超时状态无法核对，请查询原单');
  const normalized=JSON.parse(JSON.stringify(response));
  // Optional customer reference never replaces the canonical payment identity.
  normalized.display_number=typeof response.display_number==='string' && /^\d{8}-\d{6}-\d{2,10}$/.test(response.display_number)?response.display_number:null;
  return normalized;
}
module.exports={enabled,canRecover,fromCart,validateCart,validateSnapshot,quote,result,lineKey};
