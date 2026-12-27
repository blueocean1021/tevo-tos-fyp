function navigate(page,url) {
  if(page.openInlineCheckout && url.startsWith('/pages/login/login?next=')) {
    const next=decodeURIComponent(url.split('?next=')[1]);
    if(/^\/pages\/checkout-formal\/checkout-formal(?:\?|$)/.test(next))return page.openInlineCheckout(next);
  }
  if(page.openInlineCheckout && /^\/pages\/checkout-formal\/checkout-formal(?:\?|$)/.test(url))return page.openInlineCheckout(url);
  wx.navigateTo({url});
}
// UI continuation only. Neither a URL nor a scan grants permission to order.
function checkoutUrl() {
  const table=require('../api/dining-entry').currentTable();
  return table ? '/pages/checkout-formal/checkout-formal?from_cart=1&table_id='+table.tableId : null;
}
function begin(page,mode) {
  if(page._checkoutNavigationBusy)return;
  // Finished original orders must not replace the customer's NEW basket.
  // Uncertain or still-active orders retain priority until verified by GET.
  try {
    const auth=require('./auth'),user=auth.isLoggedIn() && auth.getUser();
    const record=user && require('./formal-pending').read(String(user.id));
    if(record)return recoverBeforeNewBasket(page,mode,record,auth.getToken());
  } catch(e) {require('./display-language').toast({title:e.userMessage || '请先核对原订单',icon:'none'});return;}
  return continueNewBasket(page,mode);
}
async function recoverBeforeNewBasket(page,mode,record,token) {
  const generation=page._checkoutNavigationGeneration=(page._checkoutNavigationGeneration || 0)+1;
  page._checkoutNavigationBusy=true;page.setData({checkoutNavigating:true,showFulfillmentChoice:false});
  const current=()=>{
    const auth=require('./auth'),user=auth.isLoggedIn() && auth.getUser();
    return generation===page._checkoutNavigationGeneration && user && String(user.id)===record.ownerId && auth.getToken()===token;
  };
  try {
    const result=await require('../api/formal-order').lookup(record);
    if(!current())return;
    if(result && result.found===false && record.phase==='creating' && !record.orderId && require('../api/formal-order').isShared(record.snapshot)) {
      const table=await require('../api/dining-entry').refreshCurrentTable().catch(()=>null);
      if(!current())return;
      if(!table || table.roundId!==record.snapshot.expected_round_id || table.entryId!==record.snapshot.entry_id) {
        if(JSON.stringify(require('./formal-pending').read(record.ownerId))===JSON.stringify(record)) {
          require('./formal-pending').archiveRejectedAttempt(record,'order_not_sent');
          return continueNewBasket(page,mode);
        }
      }
    }
    if(require('./formal-payment').state(result).terminal!==true) {
      navigate(page,'/pages/checkout-formal/checkout-formal');return;
    }
    // Archive first, then release only this exact original. Never change the
    // new basket, server order, refund or payment-attempt record.
    require('./formal-pending').clearResolved(record,result);
    return continueNewBasket(page,mode);
  } catch(e) {
    if(current()) {
      require('./display-language').toast({title:e.userMessage || '原订单尚未核对，请查询后继续',icon:'none'});
      navigate(page,'/pages/checkout-formal/checkout-formal');
    }
  } finally {
    if(generation===page._checkoutNavigationGeneration){page._checkoutNavigationBusy=false;page.setData({checkoutNavigating:false});}
  }
}
function continueNewBasket(page,mode) {
  if(!['dine','takeaway'].includes(mode)) {
    const table=require('../api/dining-entry').currentTable(),hint=require('./scanned-table').current();
    page.setData({showFulfillmentChoice:true,fulfillmentChoice:'',hasVerifiedTable:!!table,
      hasScannedTable:!!hint,choiceTableNumber:table?table.id:(hint?hint.tableNumber:'')});return;
  }
  page.setData({showFulfillmentChoice:false});
  const hint=require('./scanned-table').current();
  // Packing changes the preparation request, not the verified table/round.
  const suffix=mode==='takeaway'?'&packing=1':'';
  navigate(page,(checkoutUrl() || (hint?'/pages/scan/scan?i='+hint.tableId+'&resume=1&after=checkout':'/pages/scan/scan?camera=1&after=checkout'))+suffix);
}
function cancel(page){page._checkoutNavigationGeneration=(page._checkoutNavigationGeneration || 0)+1;page._checkoutNavigationBusy=false;page.setData({checkoutNavigating:false});}
module.exports={begin,checkoutUrl,cancel};
