// Authoritative dining basket only. Never imports another member's order/payment.
const {request}=require('../utils/request');
const auth=require('../utils/auth');
const wire=require('../utils/formal-checkout');
let current=null,chain=Promise.resolve(),preview=null,importing=false,expiredRecovery=null;
const listeners=new Set();
function subscribe(listener){listeners.add(listener);return ()=>listeners.delete(listener);}
function changed(){for(const listener of listeners){try{listener();}catch(_){/* Rendering must not change a durable operation's outcome. */}}}
function context() {
  if(!require('../config').SHARED_CART_CHECKOUT || !wire.enabled())return null;
  const table=require('./dining-entry').currentTable(),user=auth.getUser(),token=auth.getToken();
  if(!table || !user || !token)return null;
  return {owner:String(user.id),token,store_id:table.storeId,table_number:table.id,
    entry_id:table.entryId,expected_round_id:table.roundId};
}
function identity(c){return JSON.stringify(c);}
function same(c){
  const actual=context(),u=auth.getUser();
  if(identity(c)!==identity(actual) && !(actual===null && current && current.enabled && current.key===identity(c) && u && String(u.id)===c.owner && auth.getToken()===c.token))throw {userMessage:'账号或桌次已变化，请重新扫码'};
}
function visit(c){return {store_id:c.store_id,table_number:c.table_number,entry_id:c.entry_id,expected_round_id:c.expected_round_id};}
function state(){
  const c=context();
  if(current && c && current.key===identity(c))return current;
  // Retain the original round only to reconcile its completion.
  const u=auth.getUser();
  return !c && current && current.enabled && u && String(u.id)===current.context.owner && auth.getToken()===current.context.token?current:null;
}
function enabled(){const s=state();return !!(context() && s && s.enabled && !['completed','expired'].includes(s.cart.state));}
function validate(r,c) {
  if(!r || r.success!==true || r.store_id!==c.store_id || r.round_id!==c.expected_round_id || !Number.isSafeInteger(r.version) || r.version<0 ||
     !['open','frozen','completed','expired'].includes(r.state) || !Array.isArray(r.items) || !Array.isArray(r.display))throw {userMessage:'共享购物车暂时无法核对'};
  if(r.payment_confirmed!==undefined && typeof r.payment_confirmed!=='boolean')throw {userMessage:'共享购物车状态异常'};
  if(r.payment_confirmed && (r.state==='open' || r.items.length || r.display.length))throw {userMessage:'共享购物车状态异常'};
  if(r.checkout_handover_available!==undefined && (typeof r.checkout_handover_available!=='boolean' ||
      r.checkout_handover_available && (r.state!=='frozen' || r.payment_confirmed || r.checkout_owned)))throw {userMessage:'接手付款状态无法核对'};
  if(r.handover_note!==undefined && typeof r.handover_note!=='string')throw {userMessage:'订单备注无法核对'};
  if(r.checkout_order_id!==undefined){
    if(r.checkout_owned!==true || r.state!=='frozen' || r.payment_confirmed)throw {userMessage:'原结账订单暂时无法核对'};
    require('../utils/formal-payment').orderId(r.checkout_order_id);
  }
  if(r.items.length)wire.validateCart({store_id:c.store_id,items:r.items});
  if(r.state==='completed' && r.items.length)throw {userMessage:'共享购物车状态异常'};
  if(r.state==='expired' && (r.items.length || r.display.length || r.payment_confirmed))throw {userMessage:'共享购物车超时状态无法核对'};
  return r;
}
function apply(r,c){
  same(c);validate(r,c);const old=state();
  const activeTable=r.state==='expired'?require('./dining-entry').currentTable():null;
  const prevItems=r.state==='expired' && old && old.cart && old.cart.state!=='expired' && !old.cart.payment_confirmed?list():[];
  // A delayed pre-payment read of the same frozen version cannot restore paid items.
  const olderPayment=old && old.cart && old.cart.payment_confirmed && r.version===old.cart.version && r.state!=='completed' && !r.payment_confirmed;
  const expiredReplay=old && old.cart.state==='expired' && r.state!=='expired';
  if(!olderPayment && !expiredReplay && (!old || !old.cart || r.version>=old.cart.version))current={key:identity(c),context:c,enabled:true,cart:r};
  const closed=['completed','expired'].includes(current.cart.state);
  if(current.cart.payment_confirmed || closed)preview=null;
  const released=closed?require('./dining-entry').releaseClosedTable({
    storeId:c.store_id,roundId:c.expected_round_id,entryId:c.entry_id
  }):false;
  if(current.cart.state==='expired' && !current.cart.payment_confirmed && released && prevItems.length && activeTable && activeTable.tableId!=null) {
    expiredRecovery={
      owner:c.owner,
      storeId:c.store_id,
      tableId:activeTable.tableId,
      tableNumber:activeTable.id,
      roundId:c.expected_round_id,
      items:prevItems.map(row=>({...row,modifiers:(row.modifiers || []).map(m=>({...m}))})),
      count:prevItems.reduce((n,row)=>n+row.qty,0)
    };
  } else if(current.cart.state==='open' && expiredRecovery && expiredRecovery.roundId!==current.cart.round_id) {
    expiredRecovery=null;
  }
  if(Array.isArray(current.cart.groupon_coupons)){
    require('./groupon').setAttachedFromServer(current.cart.round_id, current.cart.groupon_coupons);
  }
  return current.cart;
}
function takeExpiredRecovery(){
  const saved=expiredRecovery;
  expiredRecovery=null;
  if(!saved || !saved.items.length)return null;
  const user=auth.getUser();
  if(!user || String(user.id)!==saved.owner || context())return null;
  return saved;
}
function clearExpiredRecovery(){expiredRecovery=null;}
async function sync() {
  // An old visit may still need readback after its table display is released.
  // It must not take over the editable private basket while that read is pending.
  const previous=state();
  const c=context() || (previous && previous.enabled && !['completed','expired'].includes(previous.cart.state) && previous.context);
  if(!c){current=null;return false;}
  // The authenticated dining endpoint owns this capability. The formal health
  // route may still belong to the original payment service during migration.
  // A failed read must remain an error, never silently select a local basket.
  const r=await request({url:'/api/dining/shared-cart/read',method:'POST',data:visit(c)});same(c);
  const before=JSON.stringify(state() && state().cart);apply(r,c);
  return before!==JSON.stringify(r);
}
function list(){const s=state();if(!s || !s.enabled || !s.cart)return [];
  return s.cart.items.map(i=>{
    const d=s.cart.display.find(d=>d.item_id===i.item_id && JSON.stringify((d.options || []).map(o=>[o.group_id,o.option_id]).sort())===JSON.stringify(i.options.map(o=>[o.group_id,o.option_id]).sort()));
    const modifiers=(d && d.options || i.options).map(o=>({groupId:o.group_id,optionId:o.option_id,group:o.group_name || '',optionName:o.option_name || '',price:0}));
    return {menuItemId:i.item_id,imageStoreId:s.context.store_id,img:require('../utils/product-images').get(s.context.store_id,i.item_id),qty:i.quantity,modifiers,name:d && d.name || '已选商品',unit:d && d.unit || '',basePrice:d?d.unit_price_cents/100:0,unitPrice:d?d.unit_price_cents/100:0,key:require('../utils/cart').makeKey(i.item_id,modifiers)};
  });
}
function fulfillmentNotice(){
  const s=state();
  return s && s.cart && s.cart.state==='frozen' && s.cart.payment_confirmed
    ? s.context.table_number+' 桌正在出单，请稍后再加菜':'';
}
function version(){const s=state();if(!s || !s.enabled || !s.cart || s.cart.state!=='open')throw {userMessage:fulfillmentNotice() || (s && s.cart && s.cart.checkout_handover_available?'同桌有人发起付款，可到结算页选择“由我付款”。':s && s.cart && s.cart.checkout_order_id?'请到结算页取消未付款订单，再修改菜品。':'同桌正在结账或已结束，请查询处理状态')};return s.cart.version;}
function pendingOrderId(){const s=state();return s && s.cart && s.cart.checkout_order_id || null;}
function canTakeover(){const s=state();return !!(enabled() && s.cart.checkout_handover_available);}
function takeOver() {
  const c=context(),s=state();
  if(!c || !canTakeover())return Promise.reject({userMessage:'本桌结账状态已变化，请刷新后核对'});
  const data={...visit(c),version:s.cart.version};
  return enqueue(async()=>{
    same(c);
    const result=apply(await request({url:'/api/dining/shared-cart/release-payment',method:'POST',data}),c);
    changed();return result;
  });
}
// A temporary UI projection only. list()/version() remain server-authoritative
// for quotes and payment. Polling cannot apply the same optimistic delta twice.
function beginPreview(operation,item) {
  const c=context();if(!c || !enabled())return null;
  if(preview && preview.key===identity(c))throw {userMessage:'正在同步上一项菜品，请稍候'};
  version();
  if(wx.getStorageSync(operationKey(c)))return null;
  let rows=list().map(row=>({...row}));
  if(operation.clear)rows=[];
  else {
    const key=require('../utils/cart').makeKey(operation.line.item_id,operation.line.options.map(o=>({groupId:o.group_id,optionId:o.option_id})));
    let row=rows.find(row=>row.key===key);
    if(!row && item && operation.delta>0){row={...item,key,unitPrice:item.basePrice+(item.modifiers || []).reduce((sum,m)=>sum+(m.price || 0),0),qty:0};rows.push(row);}
    if(!row)return null;
    if(!Number.isFinite(row.unitPrice) || row.unitPrice<0)return null;
    row.qty+=operation.delta;
    if(!Number.isSafeInteger(row.qty) || row.qty<0 || row.qty>99)return null;
    rows=rows.filter(row=>row.qty>0);
  }
  preview={key:identity(c),rows};changed();return preview;
}
function endPreview(handle){if(handle && preview===handle){preview=null;changed();}}
function presentation(){const c=context(),active=c && preview && preview.key===identity(c);return {items:active?preview.rows.map(row=>({...row})):list(),syncing:!!active || importing,fulfillmentNotice:fulfillmentNotice()};}
function operationKey(c){const config=require('../config');return 'tevo_shared_operation_v1:'+encodeURIComponent(config.RECOVERY_STORAGE_ORIGIN || config.BASE_URL)+':'+c.owner+':'+c.store_id+':'+c.expected_round_id;}
function saveOperation(c,data,transfer){const k=operationKey(c),saved=transfer?{...data,draft_transfer:transfer}:data;wx.setStorageSync(k,saved);if(JSON.stringify(wx.getStorageSync(k))!==JSON.stringify(saved))throw {userMessage:'购物车恢复记录保存失败，尚未提交'};}
async function recoverOperation(c) {
  const k=operationKey(c),saved=wx.getStorageSync(k);if(!saved)return false;
  const {draft_transfer:transfer,...data}=saved;
  if(data.store_id!==c.store_id || data.entry_id!==c.entry_id || data.expected_round_id!==c.expected_round_id || !/^[A-Za-z0-9_-]{16,64}$/.test(data.request_id || ''))throw {userMessage:'原购物车操作记录异常，请联系服务人员'};
  try {apply(await request({url:'/api/dining/shared-cart/edit',method:'POST',data}),c);same(c);finishOperation(c,data,transfer);}
  catch(e){if(e.statusCode===409){same(c);wx.removeStorageSync(k);}else throw e;}
  return true;
}
function finishOperation(c,data,transfer) {
  same(c);
  // Keep the original operation until both the server reply and local removal
  // are durable. A restart replays that ID; consumption is idempotent too.
  if(transfer)require('../utils/cart').consumeDraft(transfer,data.request_id);
  wx.removeStorageSync(operationKey(c));
}
function importDraft() {
  const c=context();
  if(!c || !require('../utils/cart').pendingDraft().items.length)return Promise.resolve(false);
  return enqueue(async()=>{
    same(c);importing=true;changed();
    try {
      await recoverOperation(c);await sync();same(c);
      const cart=require('../utils/cart'),draft=cart.pendingDraft();
      for(const item of draft.items) {
        const request_id=await require('../utils/pending-checkout').newRequestId();same(c);
        if(identity(context())!==identity(c))return true;
        const data={...visit(c),version:version(),request_id,
          line:{item_id:Number(item.menuItemId),quantity:1,options:(item.modifiers || []).map(m=>({group_id:m.groupId,option_id:m.optionId}))},delta:item.qty};
        const transfer={owner:draft.owner,key:item.key,quantity:item.qty,revision:cart.revision()};
        saveOperation(c,data,transfer);
        try {
          apply(await request({url:'/api/dining/shared-cart/edit',method:'POST',data}),c);
          finishOperation(c,data,transfer);
        } catch(e) {
          if(e.statusCode===409){same(c);wx.removeStorageSync(operationKey(c));}
          throw {...e,userMessage:e.userMessage || '预选商品尚未全部加入本桌，请联网后重试结算'};
        }
      }
      return true;
    } finally {importing=false;changed();}
  });
}
function discardDraft() {
  const c=context();
  return enqueue(async()=>{
    if(!c)throw {userMessage:'桌次已变化，请回到菜单核对预选商品'};
    same(c);
    // Resolve a lost edit reply before discarding only the unmerged remainder.
    await recoverOperation(c);same(c);
    require('../utils/cart').clearDraft();changed();
  });
}
function enqueue(work) {
  const promise=chain.then(work);
  // The queue tracks completion, not the previous caller's error. Return the
  // original promise so this operation's failure still blocks its caller.
  chain=promise.catch(()=>{});
  return promise;
}
function edit(operation,expectedVersion=null) {
  const c=context();
  if(expectedVersion===null && enabled() && (operation.clear || operation.delta<0))expectedVersion=version();
  return enqueue(async()=>{
    if(!c)throw {userMessage:'请重新扫码核对桌次'};
    same(c);
    if(await recoverOperation(c)){await sync();throw {userMessage:'已核对上次购物车操作，请查看菜品后再操作'};}
    if(!enabled())await sync();same(c);if(!enabled())return false;
    for(let attempt=0;attempt<2;attempt++) {
      const request_id=await require('../utils/pending-checkout').newRequestId();same(c);
      const data={...visit(c),version:expectedVersion===null?version():expectedVersion,request_id,...operation};
      saveOperation(c,data);
      try {const result=apply(await request({url:'/api/dining/shared-cart/edit',method:'POST',data}),c);wx.removeStorageSync(operationKey(c));return result;}
      catch(e){
        // A lost reply retains the ORIGINAL operation for recovery. Only an
        // explicit version-conflict rejection proves this add did not commit.
        if(e.statusCode===409){same(c);wx.removeStorageSync(operationKey(c));}
        let refreshed=false;try{await sync();refreshed=true;}catch(_){}
        if(!attempt && refreshed && operation.delta>0 && !operation.clear && e.statusCode===409 && e.data && e.data.detail==='SHARED_CART_VERSION_CONFLICT')continue;
        const rejection=e.statusCode===409 && e.data && {
          SHARED_AUTHORITY_SKU_DENIED:'这道菜、规格或数量暂不在当前可下单范围，请调整后重试',
          SHARED_AUTHORITY_CART_LIMIT:'菜品数量超过当前下单上限，请调整购物车',
          SHARED_AUTHORITY_WINDOW_CLOSED:'当前下单时段已结束，请联系门店'
        }[e.data.detail];
        throw {...e,userMessage:rejection || (refreshed?(fulfillmentNotice() || '共享购物车已刷新，请核对菜品；同桌结账期间不能修改'):'同步结果暂未确认，请联网后核对购物车，勿重复操作')};
      }
    }
  });
}
function settled(){
  const c=context();
  // Recovery shares the edit queue: concurrent quote requests cannot replay
  // over a newer edit or remove its durable recovery record.
  return enqueue(async()=>{
    if(c){same(c);if(await recoverOperation(c))await sync();}
  });
}
module.exports={discardDraft,importDraft,sync,enabled,list,version,pendingOrderId,canTakeover,takeOver,edit,settled,beginPreview,endPreview,presentation,subscribe,takeExpiredRecovery,clearExpiredRecovery};
