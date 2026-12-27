const config=require('../../config');
const controlled=require('../../api/controlled-test');
const pointsDisplay=require('../../utils/points-display');
const wire=require('../../utils/formal-checkout');
const api=require('../../api/formal-order');
const pending=require('../../utils/formal-pending');
const cart=require('../../utils/cart');
const auth=require('../../utils/auth');
const payment=require('../../utils/formal-payment');
const timing=require('../../utils/payment-timing');
function amount(fen) { return '¥'+(fen/100).toFixed(2); }
function imageFields(store,id) {return {imageStoreId:store,menuItemId:id,img:require('../../utils/product-images').get(store,id)};}
module.exports = {
  _setView(patch, done) {
    if (patch.orderId!==undefined && patch.orderId!==this.data.orderId && patch.displayOrderNumber===undefined) patch.displayOrderNumber='';
    this.setData(require('../../utils/display-language').view(patch, this.data.lang, this.data.displayCopy), done);
  },
  data:{takeoverAvailable:false,controlled:false,fulfillmentChosen:false,enabled:wire.enabled(),busy:false,ready:false,pending:false,error:'',notice:'',items:[],voucherOptions:[],total:'—',regular:'—',discount:'—',voucherApplied:false,voucherCount:0,voucherDiscount:'¥0.00',availableVoucherCount:0,vouchersEnabled:true,zeroVoucherQuote:false,takeaway:true,table:null,note:'',orderId:'',paymentStatus:'',refundStatus:'',pointsEarnStatus:'',pointsReversalStatus:'',kitchenStatus:'',bookkeepingStatus:'',settlementReversalStatus:'',checkoutStatus:'',finishLabel:'返回菜单',canPay:false,canCancel:false,canFinish:false,paymentAction:'微信支付',customerClosed:false},
  onLoad(query={}) {
    require('../../utils/i18n').applyI18n(this);
    if(config.SHARED_CART_CHECKOUT===true && !query.id && query.fulfillment==='takeaway') {
      const table=require('../../api/dining-entry').currentTable();
      if(table)query={...query,from_cart:'1',packing:'1',table_id:table.tableId};
    }
    this._setView({receiptView:!!query.id,receipt:null,receiptPreview:false,quoteDraft:false,quoteBlocked:false,draftTotal:'—',canResumeCheckout:false,canRetryOriginal:false,detailsExpanded:false});
    this._cartDiningRoute=query.from_cart==='1';
    this._packing=this._cartDiningRoute && query.packing==='1';
    this._sharedDiningRoute=config.SHARED_CART_CHECKOUT===true && this._cartDiningRoute;
    this._cartTakeawayRoute=!this._cartDiningRoute && query.fulfillment==='takeaway';
    this._controlledRoute=query.controlled==='1';
    this._controlledTableId=Number(query.table_id);
    this._setView({controlled:this._controlledRoute});
    this._detailId=query.id || null;
    if (this._detailId) {try{payment.orderId(this._detailId);}catch(e){this._invalidId=true;this._setView({pending:true,error:e.userMessage});return;}}
    const channel=this.getOpenerEventChannel && this.getOpenerEventChannel();
    if(this._detailId && channel && channel.once) {
      const token=auth.getToken();
      channel.once('orderReceiptPreview',receipt=>{
        if(!token || token!==auth.getToken() || this._unloaded || this._result || receipt.id!==this._detailId)return;
        // Display-only list data cannot enable payment or replace a fresh detail.
        this._receiptPreview={receipt,token};
        this._setView({receipt,receiptPreview:true});
      });
    }
    const table=this._cartTakeawayRoute?null:getApp().globalData.table || null;
    this._setView({table,takeaway:this._cartDiningRoute?this._packing:!table,fulfillmentChosen:this._cartDiningRoute || this._cartTakeawayRoute});
  },
  onShow() {
    this._visible=true;this._posPollCount=0;
    if (this._paying || this._invalidId || this._scanRedirect) return;
    this._setView({receipt:null,receiptPreview:false,partialRefund:null,customerTitle:'',customerHint:'',customerPoints:'',customerPaid:false,customerRefunded:false,customerClosed:false,createdTime:'',paidTime:'',detailsExpanded:false,basketNotice:''});
    this._generation=(this._generation || 0)+1;
    this._quote=null;this._paymentScope=null;this._setView({ready:false,busy:false,takeoverAvailable:false,quoteBlocked:false,quoteDraft:false,draftTotal:'—',canRetryOriginal:false});
    try {
      if (!wire.canRecover()) return;
      const owner=this._session();
      this._record=this._detailId?null:pending.read(owner.id);
      if (!this._resultOwner || this._resultOwner.id!==owner.id || this._resultOwner.token!==owner.token) this._result=null;
      this._setView({pending:!!(this._detailId || this._record),canPay:false,canCancel:false,canFinish:false,orderId:this._detailId || this._record && this._record.orderId || '',notice:'',error:'',items:[],voucherOptions:[],total:'—',regular:'—',discount:'—',paymentStatus:'',refundStatus:'',kitchenStatus:'',bookkeepingStatus:'',settlementReversalStatus:'',checkoutStatus:'',finishLabel:'返回菜单',pointsEarnStatus:'',pointsReversalStatus:''});
      const currentId=this._detailId || this._record && this._record.orderId;
      if(this._result && this._result.order_id!==currentId)this._result=null;
      if(this._result)this._displayResult(this._result);
      else if(this._receiptPreview && this._receiptPreview.token===owner.token)this._setView({receipt:this._receiptPreview.receipt,receiptPreview:true});
      if (this._detailId || this._record) return this.recover();
      // Old checkout URLs still recover their original order first. New
      // shared orders must enter through scan/fulfillment selection.
      if(config.SHARED_CART_CHECKOUT===true && !this._cartDiningRoute && !this._controlledRoute) {
        this._scanRedirect=true;
        wx.redirectTo({url:this._cartTakeawayRoute?'/pages/scan/scan?camera=1&after=checkout&packing=1':'/pages/cart/cart'});
        return;
      }
      if (wire.enabled()) return this.loadQuote();
    } catch(e) {
      this._record=null;this._result=null;this._resultOwner=null;
      this._setView({pending:false,canPay:false,canCancel:false,canFinish:false,orderId:'',notice:'',items:[],voucherOptions:[],total:'—',regular:'—',discount:'—',paymentStatus:'',refundStatus:'',kitchenStatus:'',bookkeepingStatus:'',settlementReversalStatus:'',checkoutStatus:'',finishLabel:'返回菜单',pointsEarnStatus:'',pointsReversalStatus:'',error:e.userMessage || '请重新登录后查看订单',ready:false});
    }
  },
  onHide() { this._clearPosPoll();this._visible=false;if (this._paying) return;this._generation=(this._generation || 0)+1;this._quote=null;this._setView({ready:false}); },
  onUnload() { this._clearPosPoll();this._visible=false;this._unloaded=true;this._generation=(this._generation || 0)+1; },
  _session() {
    const token=auth.getToken(),u=auth.getUser();
    if (!token || !u || !Number.isSafeInteger(Number(u.id)) || Number(u.id)<=0) throw {userMessage:'请先登录后查看正式订单'};
    return {token,id:String(u.id)};
  },
  _same(owner,generation) {
    if (generation!==this._generation) return false;
    let current;
    try { current=this._session(); } catch (_) { current=null; }
    if (!current || owner.id!==current.id || owner.token!==current.token) {
      this._quote=null;this._record=null;this._result=null;
      this._setView({receipt:null,receiptPreview:false,partialRefund:null,customerTitle:'',customerHint:'',customerPoints:'',customerPaid:false,customerRefunded:false,customerClosed:false,createdTime:'',paidTime:'',detailsExpanded:false});
      this._setView({draftTotal:'—',quoteDraft:false,paymentStage:''});
      this._setView({takeoverAvailable:false,ready:false,pending:false,canPay:false,canCancel:false,canFinish:false,orderId:'',notice:'',items:[],voucherOptions:[],total:'—',regular:'—',discount:'—',paymentStatus:'',refundStatus:'',kitchenStatus:'',bookkeepingStatus:'',settlementReversalStatus:'',checkoutStatus:'',finishLabel:'返回菜单',pointsEarnStatus:'',pointsReversalStatus:'',error:'账号已变化，请重新打开结算页'});
      return false;
    }
    return true;
  },
  _input() {
    if(this._controlledRoute && !this._cartDiningRoute){if(!this._controlledScope)throw {userMessage:'测试范围尚未核对'};return controlled.cart(this._controlledScope);}
    if (cart.isShared && cart.isShared()) require('../../api/shared-cart').version();
    const app=getApp(),store=app.globalData.store;
    const storeId=store && store.id || config.FORMAL_STORE_ID;
    // No inferred store from a table number or a display name.
    const input=wire.fromCart(storeId,cart.list());
    if(this._cartDiningRoute && !this._sharedDiningRoute && (!this._controlledScope || JSON.stringify(input)!==JSON.stringify(controlled.cart(this._controlledScope))))throw {userMessage:'已选菜品已保留，但超出当前门店测试范围，暂不能下单。请联系服务人员核对。'};
    if(!this._controlledRoute) {
      const walletStore=require('../../utils/reward-wallet-store');
      const voucherNos=walletStore && typeof walletStore.matchCartVouchers==='function'?walletStore.matchCartVouchers(input.items):[];
      if(voucherNos.length)return wire.validateCart({...input,voucher_redemption_nos:voucherNos});
    }
    return input;
  },
  toggleVouchers() {
    if(this.data.busy || this._record || this._controlledRoute)return;
    const walletStore=require('../../utils/reward-wallet-store');
    if(!walletStore || typeof walletStore.setCheckoutVouchersEnabled!=='function')return;
    walletStore.setCheckoutVouchersEnabled(!walletStore.isCheckoutVouchersEnabled());
    return this.loadQuote();
  },
  onToggleVoucherItem(e) {
    if(this.data.busy || this._record || this._controlledRoute)return;
    const no=e && e.currentTarget && e.currentTarget.dataset && e.currentTarget.dataset.no;
    if(!no)return;
    const walletStore=require('../../utils/reward-wallet-store');
    if(!walletStore || typeof walletStore.toggleVoucherByNo!=='function')return;
    const storeId=getApp().globalData.store && getApp().globalData.store.id || config.FORMAL_STORE_ID;
    const base=wire.fromCart(storeId,cart.list());
    if(!walletStore.toggleVoucherByNo(no,base.items))return;
    return this.loadQuote();
  },
  _showQuote(q) {
    const walletStore=require('../../utils/reward-wallet-store');
    const formalLines=q.items.map(l=>({item_id:l.id,quantity:l.quantity,options:(l.selected_options || []).map(o=>({group_id:o.group_id,option_id:o.option_id}))}));
    const priceBySlotKey={};
    for(const l of q.items)priceBySlotKey[String(l.id)+'|'+(l.selected_options || []).map(o=>o.group_id+':'+o.option_id).sort().join(',')]=amount(l.unit_price_cents);
    const voucherCount=Array.isArray(q.vouchers)?q.vouchers.length:0;
    const voucherApplied=voucherCount>0 && Number.isSafeInteger(q.voucher_discount_fen) && q.voucher_discount_fen>0;
    const availableVoucherCount=(this._controlledRoute || !walletStore || typeof walletStore.countAvailableCartVouchers!=='function')?0:walletStore.countAvailableCartVouchers(formalLines);
    const voucherOptions=(this._controlledRoute || this._record || this._detailId || !walletStore || typeof walletStore.listCartVoucherOptions!=='function')?[]:walletStore.listCartVoucherOptions(formalLines,priceBySlotKey);
    const vouchersEnabled=!walletStore || typeof walletStore.isCheckoutVouchersEnabled!=='function'?true:walletStore.isCheckoutVouchersEnabled();
    this._setView({quoteDraft:false,quoteBlocked:false,draftTotal:'—',membershipApplied:q.membership_basis.status==='active' && q.items.some(line=>line.member_price_used),voucherApplied,voucherCount,voucherDiscount:amount(q.voucher_discount_fen || 0),availableVoucherCount,voucherOptions,vouchersEnabled,zeroVoucherQuote:voucherApplied && q.total_fen===0});
    this._setView({items:q.items.map((line,index)=>({...imageFields(q.store_id,line.id),key:String(index),name:line.name,quantity:line.quantity,unit:require('../../utils/format').unitLabel(line.unit,require('../../utils/i18n').isEn()),options:line.selected_options.map(o=>o.group_name+'：'+o.option_name).join(' / '),unitPrice:amount(line.unit_price_cents),regularUnitPrice:amount(line.regular_price_cents+line.selected_options.reduce((sum,o)=>sum+o.delta_cents,0)),lineTotal:amount(line.line_total_cents),memberPriceUsed:line.member_price_used,voucherCount:line.voucher_count || 0})),total:amount(q.total_fen),regular:amount(q.regular_total_fen),discount:amount(q.member_discount_fen)});
    this._loadItemImages();
  },
  _loadItemImages() {
    const images=require('../../utils/product-images'),items=this.data.items,generation=this._generation;
    const stores=[...new Set(items.map(i=>i.imageStoreId).filter(Boolean))];
    Promise.all(stores.map(store=>images.ensure(store))).then(()=>{
      if(generation!==this._generation || this.data.items!==items || this._visible===false || this._unloaded)return;
      this._setView({items:items.map(i=>({...i,img:images.get(i.imageStoreId,i.menuItemId)}))});
    });
  },
  _showDraft() {
    // Display-only draft. Never reuse cached/local prices as an authoritative quote.
    const rows=this._controlledRoute && !this._cartDiningRoute
      ? (this._controlledScope?[{menuItemId:this._controlledScope.product_id,imageStoreId:this._controlledScope.store_id,name:this._controlledScope.name,qty:1,unit:this._controlledScope.unit}]:[])
      : cart.list();
    const format=require('../../utils/format');
    let sum=0,complete=rows.length>0;
    const items=rows.map((line,index)=>{
      const cents=typeof line.unitPrice==='number' && Number.isFinite(line.unitPrice) && line.unitPrice>=0?Math.round(line.unitPrice*100):NaN;
      const valid=Number.isSafeInteger(cents) && cents>=0 && cents<=99999999999 && Number.isSafeInteger(line.qty) && line.qty>0 && Number.isSafeInteger(cents*line.qty);
      if(valid)sum+=cents*line.qty;else complete=false;
      const store=line.imageStoreId || getApp().globalData.store && getApp().globalData.store.id || config.FORMAL_STORE_ID;
      const en=this.data.lang==='en',checking=en?'Checking price':'待核价';
      return {...imageFields(store,line.menuItemId),key:String(index),name:line.name || (en?'Selected item':'已选商品'),quantity:line.qty,unit:format.unitLabel(line.unit,en),options:format.modifierText(line.modifiers),referenceUnitPrice:valid?amount(cents):checking,referenceLineTotal:valid?amount(cents*line.qty):checking};
    });
    this._setView({quoteDraft:true,membershipApplied:false,items,draftTotal:complete && Number.isSafeInteger(sum)?amount(sum):'—',total:'—',regular:'—',discount:'—'});
    this._loadItemImages();
  },
  async loadQuote() {
    if (!wire.enabled() || this.data.busy || this._record || this.data.quoteBlocked) return;
    const generation=this._generation=(this._generation || 0)+1;
    this._quote=null;this._setView({busy:true,ready:false,takeoverAvailable:false,error:'',notice:''});
    let owner;
    try {
      owner=this._session();
      this._showDraft();
      if(this._sharedDiningRoute){
        const shared=require('../../api/shared-cart');
        await shared.settled();
        await shared.sync();
        if(!this._same(owner,generation))return;
        const original=shared.pendingOrderId();
        if(original){
          this._detailId=original;this._record=null;
          this._setView({receiptView:true,pending:true,ready:false,busy:false});
          return this.recover();
        }
        if(shared.canTakeover()){
          this._setView({takeoverAvailable:true,notice:this.data.lang==='en'?'Someone at your table started checkout. Take over to review prices based on your membership.':'同桌有人发起结账。接手后将按你的会员资格重新核价。'});
          return;
        }
      }
      const {paymentsEnabled}=await api.availability({shared:config.SHARED_CART_CHECKOUT===true && this._cartDiningRoute});
      if(!this._same(owner,generation))return;
      let scope=null,entry=null;
      if(this._sharedDiningRoute) {
        const dining=require('../../api/dining-entry');
        await dining.refreshCurrentTable();
        if(!this._same(owner,generation))return;
        const table=dining.currentTable();
        if(!table || table.tableId!==this._controlledTableId || table.storeId!==config.FORMAL_STORE_ID)throw {userMessage:'当前桌次已变化，请返回点单页核对桌台'};
        entry={entry_id:table.entryId,round_id:table.roundId,table_id:table.tableId,table_number:table.id,store_id:table.storeId};
        this._setView({takeaway:this._packing,table:{id:table.id,label:this.data.lang==='en'?'Table '+table.id:table.id+' 桌'},notice:''});
      } else if(this._controlledRoute || this._cartDiningRoute){
        const gate=await controlled.available(this._controlledScope);
        if(!this._same(owner,generation))return;
        scope=gate.scope;
        if(scope.table_id!==this._controlledTableId)throw {userMessage:'扫码桌台与测试范围不一致'};
        entry=await controlled.entry(gate);
        if(!this._same(owner,generation))return;
        this._controlledScope=scope;
        this._setView({takeaway:this._packing,table:{id:scope.table_number,label:this.data.lang==='en'?'Table '+scope.table_number:scope.table_number+' 桌'},notice:'本次仅核对指定测试商品、1 份及 '+scope.table_number+' 桌。到期后保留原单查询。'});
      }
      // The shared cart was recovered and read above; draft imports own their
      // additional read only when there are actually local items to transfer.
      if(this._sharedDiningRoute)await require('../../api/shared-cart').importDraft();
      else if(cart.prepareShared)await cart.prepareShared();
      if(!this._same(owner,generation))return;
      if(this._sharedDiningRoute && !cart.isShared())throw {userMessage:'共享购物车尚未核对，请返回点单页重试'};
      if(!this._controlledRoute) {
        const walletStore=require('../../utils/reward-wallet-store');
        if(walletStore && typeof walletStore.ensureSynced==='function')await walletStore.ensureSynced();
        if(!this._same(owner,generation))return;
      }
      const sharedVersion=cart.isShared()?require('../../api/shared-cart').version():null;
      const input=this._input();
      const existing=pending.read(owner.id);
      if (existing) { this._record=existing;this._setView({pending:true,error:'有原订单待核对，请先查询原单'});return; }
      const q=await api.quote(input,{shared:!!this._sharedDiningRoute});
      if (!this._same(owner,generation)) return;
      if (JSON.stringify(input)!==JSON.stringify(this._input())) throw {userMessage:'购物车已变化，请重新获取报价'};
      if(scope){controlled.checkQuote(scope,q);if(!controlled.active(scope))throw {userMessage:'测试已到期，请查询原订单'};}
      this._quote={q,input,owner,scope,entry,sharedVersion,paymentsEnabled};this._showQuote(q);this._setView({ready:true,confirmOnly:!paymentsEnabled});
    } catch(e) {
      if(generation!==this._generation || (owner && !this._same(owner,generation)))return;
      const failure=api.quoteError(e);
      this._setView({quoteBlocked:!!failure.quoteBlocked,error:failure.userMessage});
    }
    finally { if (generation===this._generation) this._setView({busy:false}); }
  },
  async takeOverCheckout() {
    if(this.data.busy || !this.data.takeoverAvailable)return;
    const owner=this._session(),generation=this._generation;
    this._setView({busy:true,error:'',paymentStage:'正在核对本桌付款状态'});
    let released=false;
    try {
      const result=await require('../../api/shared-cart').takeOver();
      if(!this._same(owner,generation) || this._visible===false)return;
      if(result.state==='open'){
        const note=result.handover_note || '';
        this._packing=note==='外带' || note.startsWith('外带 ');
        this._setView({note:this._packing?note.slice(2).trim():note,takeoverAvailable:false});
        released=true;
      } else {
        this._setView({takeoverAvailable:false,notice:result.payment_confirmed || result.state==='completed'
          ? '本桌已付款，正在出单，请勿重复付款。':'本桌状态已变化，请重新核价后核对。'});
      }
    } catch(e) {
      if(this._same(owner,generation))this._setView({takeoverAvailable:false,notice:'',error:e.userMessage || '接手结果尚未确认，请重新核价以刷新本桌状态后重试。'});
    } finally {
      if(generation===this._generation)this._setView({busy:false,paymentStage:''});
    }
    if(released && this._same(owner,generation))return this.loadQuote();
  },
  onDine(e) {
    if (this.data.busy || this._record || this._controlledRoute || this.data.fulfillmentChosen) return;
    const takeaway=e.currentTarget.dataset.mode==='takeaway';
    if (!takeaway) { this._setView({error:'桌台轮次尚未核实，暂不能提交堂食订单，请联系服务人员'});return; }
    this._setView({takeaway});
  },
  onNote(e) {
    if (!this.data.busy && !this._record) {
      const patch={note:e.detail.value};
      if (this.data.error && this.data.error.indexOf('备注')!==-1) patch.error='';
      this._setView(patch);
    }
  },
  onChangeFulfillment() {
    if(this.data.busy || this._record || this._controlledRoute)return;
    const pages=typeof getCurrentPages==='function'?getCurrentPages():[];
    if(pages.length>1 && pages[pages.length-2].route==='pages/cart/cart'){
      wx.navigateBack({delta:1});return;
    }
    wx.navigateTo({url:'/pages/cart/cart'});
  },
  async confirm(render=true,{keepBusy=false}={}) {
    if (!wire.enabled() || this.data.busy || !this.data.ready || !this._quote || this._record) return;
    if(cart.presentation && cart.presentation().syncing){this._setView({error:'菜品正在同步，请稍候再确认'});return;}
    if(this._cartDiningRoute && this.data.note.length>(this._packing?19:22)){
      this._setView({error:this._packing?'外带附加备注最多19字，请修改后再下单':'堂食备注最多22字，请修改后再下单'});
      return;
    }
    const generation=this._generation,offer=this._quote;
    this._setView({busy:true,error:'',...(keepBusy?{paymentStage:'正在准备微信支付'}:{})});
    let attempt=null,handoffBusy=false;
    try {
      if (!this._same(offer.owner,generation)) throw {userMessage:'账号已变化，请刷新报价'};
      if (JSON.stringify(offer.input)!==JSON.stringify(this._input())) throw {userMessage:'购物车已变化，请重新获取报价'};
      const shared=!!this._sharedDiningRoute && offer.sharedVersion!=null && !!offer.entry;
      if(shared) {
        const table=require('../../api/dining-entry').currentTable();
        if(!table || table.entryId!==offer.entry.entry_id || table.roundId!==offer.entry.round_id || table.tableId!==offer.entry.table_id || table.storeId!==offer.entry.store_id || table.id!==offer.entry.table_number || require('../../api/shared-cart').version()!==offer.sharedVersion)throw {userMessage:'桌次或菜品已变化，请重新获取报价'};
      }
      if (!this.data.takeaway && !offer.scope && !shared) throw {userMessage:'桌台轮次尚未核实，暂不能提交堂食订单，请联系服务人员'};
      const snapshot=wire.validateSnapshot({...offer.input,...(offer.sharedVersion!=null?{shared_cart_version:offer.sharedVersion}:{}),quote_fingerprint:offer.q.quote_fingerprint,is_takeaway:this._cartDiningRoute?false:this.data.takeaway,table_number:this._cartDiningRoute || !this.data.takeaway?String(this.data.table && this.data.table.id || ''):null,note:this._packing?'外带'+(this.data.note?' '+this.data.note:''):this.data.note,...(offer.scope?{entry_id:offer.entry.entry_id,expected_round_id:offer.scope.expected_round_id}:shared?{entry_id:offer.entry.entry_id,expected_round_id:offer.entry.round_id}:{})});
      const requestId=offer.scope?offer.scope.checkout_request_id:await require('../../utils/pending-checkout').newRequestId();
      if (!this._same(offer.owner,generation)) return;
      if (JSON.stringify(offer.input)!==JSON.stringify(this._input())) throw {userMessage:'购物车已变化，请重新获取报价'};
      const existing=pending.read(offer.owner.id);
      if (existing) { this._record=existing;this._setView({pending:true,ready:false,error:'已有原订单，请查询后继续'});return; }
      const basket=!(this._controlledRoute && !this._cartDiningRoute) && !cart.isShared()
        ? {basketOrigin:'local',cartRevision:cart.revision()}: {};
      const record={version:1,ownerId:offer.owner.id,requestId,phase:'creating',createdAt:Date.now(),snapshot,...basket,...(offer.scope?{controlledScope:offer.scope}:{})};
      attempt=record;
      // A failed storage write sends no order request. Keep the in-memory reference for lookup.
      this._record=record;this._setView({pending:true,ready:false});pending.save(record);
      const result=await api.confirm(record);
      // Preserve recovery before considering navigation, and never mutate another account's UI.
      if(JSON.stringify(pending.read(record.ownerId))!==JSON.stringify(record))
        throw {userMessage:'原订单记录已更新，请重新打开结算页核对'};
      const saved={...record,phase:'created',orderId:result.order_id};pending.save(saved);
      if (!this._same(offer.owner,generation)) return;
      this._record=saved;
      // The pay path validates here and renders only after its prepay request is
      // in flight; the standalone confirm button still renders immediately.
      const shown=render?this._displayResult(result):this._accept(result);
      if(shown!==false){if(keepBusy)handoffBusy=true;return result;}
    } catch(e) {
      let rejected=false;
      if(attempt && (e.orderNotSent || e.quoteChanged && !attempt.controlledScope)) {
        try {
          // A definitive no-order result survives leaving the page. Preserve
          // its evidence and release only the exact intent, never a newer one.
          pending.archiveRejectedAttempt(attempt,e.orderNotSent?'order_not_sent':'quote_changed');
          rejected=true;
        } catch(storageError) {
          if(this._same(offer.owner,generation))this._setView({pending:true,error:storageError.userMessage});
          return;
        }
      }
      if (!this._same(offer.owner,generation)) return;
      if(rejected) {
        this._record=null;this._quote=null;this._setView({pending:false,ready:false,
          ...(e.quoteChanged?{notice:'价格或会员资格已变化。请获取最新报价，查看后再确认。'}:{})});
      }
      this._setView({ready:false,error:e.userMessage || '提交结果待确认，请查询原订单，不要再次下单'});
    } finally { if (generation===this._generation && !handoffBusy) this._setView({busy:false,...(keepBusy?{paymentStage:''}:{})}); }
  },
  async confirmAndPay() {
    // Only the explicit pay tap may open the cashier. A resume, timer or
    // uncertain create response never initiates payment on its own.
    if(this._checkoutAction || this.data.busy || !this.data.ready || this._record || !this._quote)return;
    const owner=this._session(),generation=this._generation,paymentsEnabled=this._quote.paymentsEnabled;
    const isZeroVoucher=!!(this._quote.q && this._quote.q.total_fen===0 && this._quote.q.voucher_discount_fen>0);
    this._checkoutAction=true;
    this._paymentTapAt=timing.now();
    timing.begin();
    try {
      const confirmed=await timing.measure('confirm',()=>this.confirm(false,{keepBusy:paymentsEnabled && !isZeroVoucher}));
      if(!this._same(owner,generation) || this._visible===false || this._unloaded ||
          !this._record || !this._result || this._record.orderId!==this._result.order_id || this.data.error)return;
      if(confirmed && confirmed.payment_status==='paid' && confirmed.need_payment===false){
        this._displayResult(confirmed,true);
        return;
      }
      if(!paymentsEnabled){
        this._setView({canPay:false,paymentBlocked:true,notice:this.data.lang==='en'?'Order confirmed. Payment is not open yet.':'订单已确认，付款暂未开放。'});
        return;
      }
      await this._openCashier(confirmed,{alreadyBusy:true});
    } finally {
      if(generation===this._generation && this.data.busy)this._setView({busy:false,paymentStage:''});
      this._checkoutAction=false;this._paymentTapAt=null;timing.end();
    }
  },
  toggleDetails() {this._setView({detailsExpanded:!this.data.detailsExpanded});},
  viewMenu() {require('../../utils/tab-navigation').switchTab({url:'/pages/menu/menu'});},
  // Accept (validate + normalize) an authenticated server result without touching
  // the view. The pay path must finish this before any irreversible request.
  _accept(result) {
    const owner=this._session();
    if(String(result.quote.membership_basis.member_id)!==owner.id)throw {userMessage:'订单账号已变化，请重新打开订单'};
    const previous=this._result;
    if (previous && this._resultOwner && this._resultOwner.id===owner.id && this._resultOwner.token===owner.token) {
      if(previous.order_id!==result.order_id)throw {userMessage:'订单编号已变化，请重新打开原单'};
      wire.result(result,payment.snapshot(previous),owner.id);
      result=require('../../utils/formal-final-checkout').preserveVerified(previous,result);
      if(payment.regresses(previous,result) ||
          require('../../utils/customer-partial-refund').regresses(previous,result)) {
        this._setView({canPay:false,canCancel:false,error:'收到较早的订单状态，请继续查询原订单'});
        return false;
      }
      // Read-only metadata may be absent from payment responses. Retain only
      // metadata from this same authenticated original order.
      result={...result,display_number:result.display_number || previous.display_number,created_at:result.created_at || previous.created_at,
        payment_time:result.payment_time || previous.payment_time};
    }
    this._resultOwner=owner;this._result=result;
    return result;
  },
  _displayResult(result,queried=false) {
    const accepted=this._accept(result);
    if(accepted===false)return false;
    this._renderResult(accepted,queried);
    return true;
  },
  _renderResult(result,queried=false) {
    const owner=this._resultOwner;
    this._showQuote(result.quote);
    this._setView({takeaway:result.fulfillment.is_takeaway || result.note==='外带' || (result.note || '').startsWith('外带 ')});
    this._clearPaidBasket(result,owner);
    const state=payment.state(result);
    if(state.roundClosed)require('../../api/dining-entry').releaseClosedTable({
      storeId:result.quote.store_id,roundId:result.fulfillment.round_id,entryId:result.fulfillment.entry_id
    });
    const points=pointsDisplay.orderSummary(result.points_summary,result.order_id,owner.id);
    const summary=result.points_summary;
    const matchingPoints=summary && summary.schema_version===1 && summary.order_id===result.order_id && String(summary.member_id)===owner.id;
    // Confirmed server ledger results only; never infer points from the price.
    const ledgerSuccess=p=>p && p.status==='success' && Number.isSafeInteger(p.points) && p.points>0 &&
      Array.isArray(p.transaction_ids) && p.transaction_ids.length>0 && p.transaction_ids.every(id=>Number.isSafeInteger(id)&&id>0) &&
      new Set(p.transaction_ids).size===p.transaction_ids.length;
    const customerPoints=matchingPoints && ledgerSuccess(summary.reversal)?points.reversal:
      matchingPoints && ledgerSuccess(summary.earn)?points.earn:'';
    const refunded=state.payment==='已退款',paid=state.payment==='付款成功',closed=state.payment==='订单已关闭';
    const customer=require('../../utils/customer-order-presentation').present(result,state);
    const time=require('../../utils/order-time');
    if(this.data.receiptView) {
      this._receiptPreview=null;
      this._setView({receiptPreview:false,receipt:require('../../utils/order-receipt').formal(result,state,customer,require('../../utils/i18n').isEn())});
    }
    this._setView({customerPoints:customer.pointsText || customerPoints,customerTitle:customer.title,
      partialRefund:customer.partial?{
        refunded:amount(customer.partial.refunded_fen),remaining:amount(customer.partial.remaining_paid_fen),
        lines:customer.partial.lines.filter(line=>line.refunded_quantity>0).map(line=>({
          id:line.line_id,name:line.name,quantity:line.refunded_quantity,unit:require('../../utils/format').unitLabel(line.unit,this.data.lang==='en'),
          options:line.selected_options.map(option=>option.option_name).join(' / '),
          amount:amount(line.refunded_fen)
        }))
      }:null,
      createdTime:time.display(result.created_at),paidTime:time.display(result.payment_time),
      customerAmountLabel:customer.amountLabel,customerRefunded:customer.refunded,customerClosed:closed,
      customerHint:customer.hint,customerPaid:paid || refunded});
    const started=payment.attempted(owner.id,result.order_id);
    const diningAllowed=!!(result.fulfillment && result.fulfillment.is_takeaway || api.isShared(payment.snapshot(result)) || this._paymentScope && controlled.active(this._paymentScope) && this._paymentScope.order_id===result.order_id);
    const allowed=wire.enabled() && diningAllowed && state.canPay && queried && result.can_retry_payment===true;
    const cancellable=!started || api.isShared(payment.snapshot(result)) && result.trade_state==='NOTPAY' && result.paid===false;
    const retry=payment.retryPresentation(result,queried);
    const paymentWindowExpired=retry.blocked && result.retry_blocker==='ORDER_PAYMENT_WINDOW_EXPIRED';
    this._setView({pending:true,ready:false,orderId:result.order_id,displayOrderNumber:result.display_number || '',paymentStatus:state.payment,refundStatus:state.refund,kitchenStatus:state.kitchen,bookkeepingStatus:state.bookkeeping,settlementReversalStatus:state.settlementReversal,checkoutStatus:state.checkout,finishLabel:state.requiresNewScan?(state.roundClosed?'本轮结束，重新扫码':'保存原单，返回扫码页'):'返回菜单继续点单',pointsEarnStatus:points.earn,pointsReversalStatus:points.reversal,canPay:allowed,canCancel:wire.enabled() && state.canPay && queried && cancellable,paymentAction:started?'继续支付':'微信支付',canFinish:state.terminal && !!this._record,notice:state.paymentTimedOut?'付款超时，请重新扫码下单':state.canPay?(!wire.enabled()?'正式付款暂未开放。':allowed?(started?'原订单仍可付款，请确认后继续支付。':'订单已保存，请核对金额后付款。'):'请查询原订单付款状态；未确认可付款前不会再次唤起收银台。'):state.refundNotice || state.payment+' · '+state.kitchen,error:''});
    this._setView({paymentWindowExpired,paymentBlocked:retry.blocked && state.canPay,paymentRecoveryLabel:retry.label,...(retry.blocked && state.canPay ? {notice:paymentWindowExpired && this.data.canCancel?'本单剩余时间不足，请关闭未付款订单。关闭后可重新结算。':retry.notice} : {})});
    this._schedulePosPoll();
    return true;
  },
  _clearPaidBasket(result,owner) {
    if(result.fulfillment && result.fulfillment.shared_cart_version!=null && cart.syncFromServer)cart.syncFromServer();
    if(result.payment_status==='paid' && result.quote && Array.isArray(result.quote.vouchers) && result.quote.vouchers.length) {
      const ws=require('../../utils/reward-wallet-store');
      if(ws && typeof ws.markOrderVouchersUsed==='function')ws.markOrderVouchersUsed(result.quote.vouchers.map(v=>v.redemption_no));
    }
    // Only a validated server result clears the original local selections.
    // POS acknowledgement and round closure are independent of this UI cleanup.
    if(!['paid','refunded'].includes(result.payment_status))return;
    try {
      const record=this._record || pending.read(owner.id);
      if(!record || record.ownerId!==owner.id || record.orderId!==result.order_id ||
          record.basketOrigin!=='local' || !Number.isSafeInteger(record.cartRevision) ||
          record.cartRevision!==cart.revision() || cart.isShared())return;
      wire.result(result,record.snapshot,owner.id);
      const current=wire.fromCart(record.snapshot.store_id,cart.list());
      if(JSON.stringify(current)!==JSON.stringify({store_id:record.snapshot.store_id,items:record.snapshot.items}))return;
      cart.clear();
    } catch(_) {
      // Preserve the order/payment recovery record on storage failure.
      this._setView({basketNotice:'付款结果已保留，购物车暂未清理，请勿重复提交'});
    }
  },
  _clearPosPoll() {
    if(this._posTimer!==undefined)clearTimeout(this._posTimer);
    this._posTimer=undefined;
  },
  _schedulePosPoll() {
    this._clearPosPoll();
    const r=this._result;
    if(typeof setTimeout!=='function' || this._visible!==true || !r)return;
    const state=payment.state(r);
    const partial=require('../../utils/customer-partial-refund').receipt(r);
    const table=state.paymentTimedOut?require('../../api/dining-entry').currentTable():null;
    const timeoutClosing=table && table.storeId===r.quote.store_id && table.roundId===r.fulfillment.round_id && table.entryId===r.fulfillment.entry_id;
    // A closed dining round does not finish a channel refund. Takeaway refunds
    // use the same original-order GET; no automatic payment/refund submission.
    if(partial ? !partial.needsPolling :
        !timeoutClosing && !state.refundNeedsPolling && !state.settlementNeedsPolling && (r.fulfillment.is_takeaway || !state.paymentTerminal || state.terminal))return;
    const owner=this._resultOwner,generation=this._generation,id=r.order_id;
    const count=this._posPollCount || 0,delay=count<15?2000:count<30?5000:10000;
    this._posTimer=setTimeout(async()=>{
      this._posTimer=undefined;
      if(this._visible!==true || !this._same(owner,generation) || !this._result || this._result.order_id!==id)return;
      if(this.data.busy){this._schedulePosPoll();return;}
      this._posPollCount=(this._posPollCount || 0)+1;
      try {
        const fresh=await api.detail(id,payment.snapshot(r));
        if(this._visible!==true || !this._same(owner,generation))return;
        if(this._displayResult(fresh)===false)this._schedulePosPoll();
      } catch(_) {
        if(this._visible===true && this._same(owner,generation)) {
          this._setView({error:'订单处理进度暂未更新，可继续查询原单；请勿重复付款。'});
          this._schedulePosPoll();
        }
      }
    },delay);
  },
  async _authorizePayment(result) {
    this._paymentScope=null;
    if(result.fulfillment.is_takeaway || api.isShared(payment.snapshot(result)) || !payment.state(result).canPay || result.can_retry_payment!==true)return;
    const s=await controlled.authorizePayment(result.order_id,payment.snapshot(result));
    controlled.checkPayableOrder(s,result);this._paymentScope=s;
  },
  async _readOriginal(owner,generation) {
    let result;
    if (this._detailId) result=await api.detail(this._detailId);
    else {
      const record=this._record || pending.read(owner.id);
      if (!record || record.ownerId!==owner.id) throw {userMessage:'没有可查询的本人原订单'};
      this._record=record;result=await api.lookup(record);
      // An old page's GET cannot revive an archived intent or overwrite a
      // newer checkout after the customer leaves and resumes elsewhere.
      if(!this._same(owner,generation) || this._visible===false || this._unloaded)
        throw {userMessage:'页面已变化，请重新打开结算页核对'};
      if(JSON.stringify(pending.read(owner.id))!==JSON.stringify(record))
        throw {userMessage:'原订单记录已更新，请重新打开结算页核对'};
      if (!result.found) throw {originalMissing:true,userMessage:'暂未查到原订单，结果仍待确认。请稍后查询或联系服务人员，勿重新下单'};
      const saved=result.recoveredOriginalSnapshot?pending.recoverOriginal(record,result):{...record,phase:'created',orderId:result.order_id};
      if(!result.recoveredOriginalSnapshot)pending.save(saved);this._record=saved;
      // Lookup retains the original intent, but the dedicated detail endpoint
      // owns the consistent partial-refund receipt. Never reconstruct it here.
      if(['refunding','partial_refunded'].includes(result.refund_status)) {
        const detail=await api.detail(result.order_id,payment.snapshot(result));
        wire.result(detail,payment.snapshot(result),owner.id);
        result=detail;
      }
    }
    return result;
  },
  _showPaymentUnconfirmed(error) {
    const unresolved = this._result && payment.state(this._result).canPay;
    this._setView({canPay:false,canCancel:false,
      ...(unresolved ? {paymentStatus:'支付结果待确认',notice:'请查询原订单或联系服务人员，不要重复付款。'} : {}),
      error:error.userMessage || '支付结果待确认，请稍后查询原订单，不要重复付款'});
  },
  async recover() {
    if (!wire.canRecover() || this.data.busy || this._invalidId) return;
    const generation=this._generation=(this._generation || 0)+1;
    this._setView({busy:true,error:'',ready:false,canPay:false,canCancel:false,canResumeCheckout:false,canRetryOriginal:false});
    let owner;
    try {
      owner=this._session();const result=await this._readOriginal(owner,generation);
      if (!this._same(owner,generation)) return;
      this._displayResult(result);
      // This authenticated read already proves the channel-confirmed partial
      // ledger. A payment query has no partial receipt and must not erase it or
      // call the provider merely to render a refund. No new action is enabled.
      if(require('../../utils/customer-partial-refund').receipt(result))return;
      // A closed zero-yuan voucher order never opens WeChat Pay; querying the
      // payment channel only yields ORDERNOTEXIST / PAYMENT_STATE_UNKNOWN.
      if(result.quote && result.quote.total_fen===0 && ['cancelled','closed'].includes(result.status) &&
          result.payment_status==='unpaid' && result.refund_status==='none')return;
      // Detail is useful even during provider outages; only the query confirms payment.
      this._setView({canPay:false,canCancel:false});
      const verified=await api.queryPayment(result.order_id,payment.snapshot(result));
      if (!this._same(owner,generation)) return;
      await this._authorizePayment(verified);
      if (!this._same(owner,generation)) return;
      this._displayResult(verified,true);
    } catch(e) {
      if (generation!==this._generation || (owner && !this._same(owner,generation)))return;
      this._showPaymentUnconfirmed(e);
      if(e.originalMissing && this._record && !this._detailId) {
        if(this._record.phase==='creating' && !this._record.orderId && api.isShared(this._record.snapshot)) {
          this._setView({canRetryOriginal:true,error:'原请求未查到订单，可继续提交本次订单；请勿另建订单。'});
          return;
        }
        try {
          const scope=await api.supersededAttempt(this._record);
          if(this._same(owner,generation) && scope)this._setView({canResumeCheckout:true,error:'旧的提交记录未查到订单，当前测试已更新。可保留旧记录并返回购物车继续结算。'});
        } catch(_) { /* Keep the original recovery record on every uncertainty. */ }
      }
    }
    finally { if (generation===this._generation) this._setView({busy:false}); }
  },
  async retryOriginal() {
    if(this.data.busy || !this.data.canRetryOriginal || !this._record || this._detailId)return;
    const owner=this._session(),generation=this._generation,record=this._record;
    if(record.phase!=='creating' || record.orderId || !api.isShared(record.snapshot))return;
    this._setView({busy:true,canRetryOriginal:false,error:''});
    try {
      if(JSON.stringify(pending.read(owner.id))!==JSON.stringify(record))throw {userMessage:'原订单记录已变化，请重新打开结算页'};
      const original=await api.lookup(record);
      if(!this._same(owner,generation))return;
      // Retry the exact durable request; recover an existing original instead.
      // This action never creates another request ID or opens the cashier.
      const result=original.found===false?await api.confirm(record):original;
      if(!this._same(owner,generation))return;
      if(JSON.stringify(pending.read(owner.id))!==JSON.stringify(record))throw {userMessage:'原订单记录已变化，请重新打开结算页'};
      const saved={...record,phase:'created',orderId:result.order_id};pending.save(saved);this._record=saved;
      this._displayResult(result);
      if(!payment.state(result).canPay)return;
      const verified=await api.queryPayment(result.order_id,payment.snapshot(result));
      if(!this._same(owner,generation))return;
      await this._authorizePayment(verified);
      if(this._same(owner,generation))this._displayResult(verified,true);
    } catch(e) {
      if(!this._same(owner,generation))return;
      if(e.orderNotSent || e.quoteChanged) {
        try {pending.archiveRejectedAttempt(record,e.orderNotSent?'order_not_sent':'quote_changed');}
        catch(storageError){this._showPaymentUnconfirmed(storageError);return;}
        this._record=null;this._quote=null;this._setView({pending:false,ready:false,error:e.userMessage});
      } else this._showPaymentUnconfirmed(e);
    } finally {if(generation===this._generation)this._setView({busy:false});}
  },
  async resumeCheckout() {
    if(this.data.busy || !this.data.canResumeCheckout || !this._record || this._detailId)return;
    const owner=this._session(),generation=this._generation,record=this._record;
    this._setView({busy:true,canResumeCheckout:false,error:''});
    try {
      const scope=await api.supersededAttempt(record);
      if(!this._same(owner,generation))return;
      if(!scope)throw {userMessage:'原订单或测试范围已有变化，请重新查询原订单'};
      pending.archiveSupersededAttempt(record,scope);
      this._record=null;this._result=null;this._quote=null;
      this._setView({pending:false,ready:false,canPay:false,canCancel:false});
      if(this.returnToCart)this.returnToCart();else wx.redirectTo({url:'/pages/cart/cart'});
    } catch(e) {if(this._same(owner,generation))this._setView({error:e.userMessage || '旧记录暂时无法核对，请查询原订单'});}
    finally {if(generation===this._generation)this._setView({busy:false});}
  },
  async pay() {
    if (!this.data.canPay) return;
    timing.begin();
    this._paymentTapAt=timing.now();
    try { return await this._openCashier(); }
    finally { this._paymentTapAt=null;timing.end(); }
  },
  async _openCashier(confirmed=null,{alreadyBusy=false}={}) {
    if (!wire.enabled() || (!alreadyBusy && this.data.busy) || !this._result || this._unloaded || this._visible===false) return;
    if(!this._resultOwner || !this._same(this._resultOwner,this._generation))return;
    const owner=this._session(),generation=this._generation,id=this._result.order_id,snapshot=payment.snapshot(this._result);
    const tapAt=this._paymentTapAt!=null?this._paymentTapAt:timing.now();
    let failureMessage='',cashierCancelled=false;
    this._paying=true;this._setView({busy:true,canPay:false,canCancel:false,error:'',paymentStage:'正在准备微信支付'});
    try {
      const prepared=await api.preparePayment(id,snapshot,confirmed),fresh=prepared.fresh;
      if (!this._same(owner,generation)) return;
      this._paymentScope=null;
      const accepted=this._accept(fresh);this._setView({canPay:false,canCancel:false});
      if (accepted===false) return;
      if (!payment.state(fresh).canPay || !prepared.firstPayment && fresh.can_retry_payment!==true) return;
      if (this._visible===false || !wire.enabled()) throw {userMessage:'已离开付款页，请返回后查询原单'};
      // The accepted state is validated above and again inside create before the
      // irreversible prepay POST. Rendering waits until the POST is in flight so
      // the same view work no longer delays opening the cashier.
      const creating=prepared.create(scope=>{
        if(!this._same(owner,generation) || this._visible===false || this._unloaded || !wire.enabled())
          throw {userMessage:'已离开付款页，请返回后查询原单'};
        if(scope)controlled.checkPayableOrder(scope,fresh);
        this._paymentScope=scope;
        this._setView({paymentStage:'正在获取支付信息'});
        // Persist before the prepay POST, even if its response is lost.
        payment.mark(owner.id,id);
      });
      await Promise.resolve();
      this._renderResult(accepted,!prepared.firstPayment);this._setView({canPay:false,canCancel:false});
      const offer=await creating;
      if (!this._same(owner,generation)) return;
      if (offer.need_payment) {
        if (!this._result || this._result.order_id!==id || !payment.state(this._result).canPay) return;
        if (this._visible===false || !wire.enabled()) throw {userMessage:'付款申请已保存，请返回后查询原单'};
        if(offer.controlledScope && !controlled.active(offer.controlledScope))throw {userMessage:'测试已到期，请查询原订单'};
        this._setView({paymentStage:'正在打开微信支付'});
        // `request_payment_call` is only the API invocation moment. The cashier
        // becoming visible is a human observation and is recorded on site; the
        // success/fail callback is `request_payment_settled`, not that moment.
        timing.record('request_payment_call',tapAt);
        await new Promise((resolve,reject)=>wx.requestPayment({...offer.payment,
          success:value=>{timing.record('request_payment_settled',tapAt,true);resolve(value);},
          fail:error=>{timing.record('request_payment_settled',tapAt,false);reject(error);}}));
      }
    } catch(e) {
      cashierCancelled=!!(e && typeof e.errMsg==='string' && /cancel/i.test(e.errMsg) && api.isShared(snapshot));
      failureMessage=api.paymentError(e);
      if (!cashierCancelled && this._same(owner,generation)) this._setView({error:failureMessage});
    } finally {
      // Explicit cashier cancellation on a shared-cart order closes the unpaid
      // channel order silently on the server first, then unlocks the cart for immediate editing.
      // Any paid race or unknown state still reconciles safely without dropping the order.
      let unlockedToCart=false;
      if (this._same(owner,generation)) {
        const reconcileQuery=async()=>{
          this._setView({paymentStage:'正在确认付款结果'});
          try { const r=await api.queryPayment(id,snapshot);if(this._same(owner,generation)){await this._authorizePayment(r);if(this._same(owner,generation))this._displayResult(r,true);} }
          catch(e) { if(this._same(owner,generation))this._showPaymentUnconfirmed(e); }
        };
        if (cashierCancelled) {
          try {
            const cancelled=await api.cancel(id,snapshot);
            if (this._same(owner,generation)) {
              if (['paid','refunded'].includes(cancelled.payment_status)) {
                this._displayResult(cancelled);
              } else if (payment.state(cancelled).terminal && ['cancelled','closed'].includes(cancelled.status)) {
                const record=this._record || pending.read(owner.id);
                if (record && record.orderId===cancelled.order_id) pending.clearResolved(record,cancelled);
                this._record=null;this._detailId=null;this._result=null;this._quote=null;this._clearPosPoll();
                try { await require('../../api/shared-cart').sync(); } catch(_) {}
                if (this._same(owner,generation)) {
                  this._setView({pending:false,ready:false,canPay:false,canCancel:false,canFinish:false,orderId:'',error:'',notice:''});
                  unlockedToCart=true;
                }
              } else {
                await reconcileQuery();
              }
            }
          } catch(_) {
            if (this._same(owner,generation)) await reconcileQuery();
          }
        } else {
          await reconcileQuery();
          // An unpaid refresh must not erase the reason the cashier never opened.
          if(this._same(owner,generation) && failureMessage && this._result && payment.state(this._result).canPay)
            this._setView({error:failureMessage});
        }
        if(this._same(owner,generation))this._setView({busy:false,paymentStage:''});
      }
      this._paying=false;
      // On real iOS/Android devices, opening wx.requestPayment triggers onHide (_visible=false)
      // and the cancel callback can settle before onShow runs. Only skip if unloaded.
      if (unlockedToCart && this._same(owner,generation) && !this._unloaded) {
        if (this.returnToCart) this.returnToCart();
        else {
          const pages=typeof getCurrentPages==='function'?getCurrentPages():[];
          if(pages.length>1 && pages[pages.length-2].route==='pages/cart/cart')wx.navigateBack({delta:1});
          else this.loadQuote();
        }
      }
    }
  },
  async cancelOrder() {
    if (!wire.enabled() || this.data.busy || !this.data.canCancel || !this._result) return;
    if(!this._resultOwner || !this._same(this._resultOwner,this._generation))return;
    const owner=this._session(),generation=this._generation,id=this._result.order_id,snapshot=payment.snapshot(this._result);
    const started=payment.attempted(owner.id,id);
    this._setView({busy:true,canPay:false,canCancel:false,error:''});
    try {
      if(started && !(api.isShared(snapshot) && this._result.trade_state==='NOTPAY' && this._result.paid===false))throw {userMessage:'请先查询原单确认尚未付款'};
      const confirmed=await new Promise(resolve=>require('../../utils/display-language').modal({title:'确认取消这笔未付款订单？',
        content:'取消后将关闭这笔支付，菜品保留，可返回修改或重新结算。',
        confirmText:'确认取消',cancelText:'继续付款',confirmColor:'#600000',
        success:r=>resolve(r.confirm===true),fail:()=>resolve(false)}));
      if(!this._same(owner,generation) || this._visible===false || this._unloaded)return;
      if(!confirmed){this._displayResult(this._result,true);return;}
      // Modal callbacks may arrive after a page/account/payment transition.
      if(!this._result || this._result.order_id!==id || !payment.state(this._result).canPay || payment.attempted(owner.id,id)!==started)
        throw {userMessage:'订单状态已变化，请查询原单，暂不取消'};
      const r=await api.cancel(id,snapshot);
      if(this._same(owner,generation)) {
        if(api.isShared(snapshot) && r.payment_status==='unpaid' && payment.state(r).terminal && ['cancelled','closed'].includes(r.status)) {
          const record=this._record || pending.read(owner.id);
          if(record && record.orderId===r.order_id)pending.clearResolved(record,r);
          this._record=null;this._detailId=null;this._result=null;this._quote=null;this._clearPosPoll();
          try { await require('../../api/shared-cart').sync(); } catch(_) {}
          if(this._same(owner,generation)) {
            this._setView({pending:false,ready:false,canPay:false,canCancel:false,canFinish:false,orderId:'',error:'',notice:''});
            if(this.returnToCart)this.returnToCart();
          }
        } else this._displayResult(r);
      }
    } catch(e) { if(this._same(owner,generation))this._setView({canPay:false,canCancel:false,error:'取消结果待确认，请查询原订单；如已发起付款，请联系服务人员'}); }
    finally { if(this._same(owner,generation))this._setView({busy:false}); }
  },
  finishOrder() {
    if(this.data.busy || !this.data.canFinish || !this._record || !this._result || !payment.state(this._result).terminal) return;
    try {
      if(!this._resultOwner || !this._same(this._resultOwner,this._generation))return;
      const owner=this._session();if(owner.id!==this._record.ownerId)return;
      // Clear only the identical local basket; never discard newer selections.
      let sameBasket=false;
      try {sameBasket=(this._record.basketOrigin==='local'?this._record.cartRevision===cart.revision():!this._record.controlledScope) && wire.enabled() && !cart.isShared() && JSON.stringify(this._input())===JSON.stringify({store_id:this._record.snapshot.store_id,items:this._record.snapshot.items});}catch(_){}
      // Keep recovery until basket persistence succeeds; a crash must not leave
      // the paid basket available for a fresh order without its recovery record.
      if(sameBasket)cart.clear();
      pending.clearResolved(this._record,this._result);
      this._clearPosPoll();this._record=null;this._setView({canFinish:false});
      if(payment.state(this._result).requiresNewScan) {
        require('../../api/dining-entry').releaseClosedTable({storeId:this._result.quote.store_id,
          roundId:this._result.fulfillment.round_id,entryId:this._result.fulfillment.entry_id});
        const table=require('../../api/dining-entry').currentTable();
        getApp().globalData.table=table;getApp().globalData.entry=table?'table':'';
        wx.navigateTo({url:'/pages/scan/scan'});
      } else require('../../utils/tab-navigation').switchTab({url:'/pages/menu/menu'});
    } catch(e) { this._setView({error:e.userMessage || '原订单已保留，请返回菜单'}); }
  }
};
