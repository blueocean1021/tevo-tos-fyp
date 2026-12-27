const { PAYMENT_PILOT, FORMAL_CHECKOUT, SHARED_CART_CHECKOUT } = require('../../config');
const app = getApp();
const cart = require('../../utils/cart');
const { yuan, modifierText } = require('../../utils/format');
const { isLoggedIn } = require('../../utils/auth');
const { t } = require('../../utils/i18n');
const t3 = t;

Page(require('../../utils/page-motion').withMotion({
  _setView(patch, done) { this.setData(require('../../utils/display-language').view(patch, this.data.lang, this.data.displayCopy), done); },
  data: { table: null, items: [], total: '¥0.00', totalNum: 0, count: 0, showLogin: false,
          showFulfillmentChoice:false,fulfillmentChoice:'',hasVerifiedTable:false,hasScannedTable:false,choiceTableNumber:'',checkoutNavigating:false,
          mode: 'separate', singleOrderOnly: !!(FORMAL_CHECKOUT || PAYMENT_PILOT) },

  onShow() {
    this._cartVisible=true;
    require('../../utils/i18n').applyI18n(this);
    this._setView({ mode: cart.getMode() });
    this._imageVisit=(this._imageVisit || 0)+1;
    if(this._unsubscribeCart)this._unsubscribeCart();
    if(cart.subscribe)this._unsubscribeCart=cart.subscribe(()=>this._render(false));
    this._render(false);
    this._startSync();
    this._loadImages();
  },

  _loadImages() {
    const visit=this._imageVisit;
    const stores=[...new Set(cart.list().map(i=>i.imageStoreId).filter(Boolean))];
    Promise.all(stores.map(store=>require('../../utils/product-images').ensure(store))).then(()=>{if(visit===this._imageVisit)this._render(false);});
  },

  onHide() { this._cartVisible=false;if(this._unsubscribeCart){this._unsubscribeCart();this._unsubscribeCart=null;}this._imageVisit=(this._imageVisit || 0)+1;this._stopSync();if(this._checkoutNavigationBusy)require('../../utils/dining-checkout-navigation').cancel(this); },
  onUnload() { this.onHide(); },

  // 一起点模式下，同桌别人加的菜要自己冒出来，所以开着页面就轮询
  _startSync() {
    this._stopSync();
    if (this._cartVisible===false || PAYMENT_PILOT || (FORMAL_CHECKOUT && !SHARED_CART_CHECKOUT) || (!FORMAL_CHECKOUT && !cart.isShared())) return;
    // 拉完一律重画。本来只在「有变化」时才画，结果偶发不刷新（2026-08-01 实测），
    // 这点 setData 开销可以忽略，不值得为了省它冒不同步的风险。
    if(!this._cartPoller)this._cartPoller=require('../../utils/visible-poller').createVisiblePoller(()=>{
      const visit=this._imageVisit,generation=this._cartSyncGeneration;
      return cart.syncFromServer().then(() => {
        if(visit===this._imageVisit && generation===this._cartSyncGeneration){this._render(false);this._loadImages();}
      });
    });
    this._cartPoller.start();
  },
  _stopSync() { this._cartSyncGeneration=(this._cartSyncGeneration || 0)+1;if(this._cartPoller)this._cartPoller.stop(); },

  onMode(e) {
    if (PAYMENT_PILOT || FORMAL_CHECKOUT) return;
    const m = e.currentTarget.dataset.m;
    if (m === this.data.mode) return;
    // 从「一起点」切回「各点各的」会把共享车清掉，先说清楚
    if (this.data.mode === 'together' && cart.count() > 0) {
      require('../../utils/display-language').modal({
        title: t3('cart_mode_switch_title'),
        content: t3('cart_mode_switch_body'),
        confirmText: t3('confirm'), cancelText: t3('cancel'),
        success: (r) => { if (r.confirm) this._doMode(m); }
      });
      return;
    }
    this._doMode(m);
  },

  _doMode(m) {
    if (PAYMENT_PILOT || FORMAL_CHECKOUT) return;
    this._setView({ mode: m });
    const visit=this._imageVisit;
    cart.setMode(m).then(() => { if(visit===this._imageVisit && this._cartVisible!==false){this._render(false);this._startSync();} });
    require('../../utils/display-language').toast({ title: m === 'together' ? t3('cart_mode_tgt_on') : t3('cart_mode_sep_on'), icon: 'none' });
  },

  _render(animate) {
    const view=cart.presentation?cart.presentation():{items:cart.list(),count:cart.count(),total:cart.total(),syncing:false};
    const items = view.items.map(c => ({
      ...c,
      modText: modifierText(c.modifiers),
      lineTotal: yuan(c.unitPrice * c.qty)
    }));
    const newTotal = view.total;
    this._setView({ table: PAYMENT_PILOT ? null : app.globalData.table, items, count:view.count,cartSyncing:view.syncing,draftPending:view.draftPending,fulfillmentNotice:view.fulfillmentNotice || '' });
    this._setView({ total: yuan(newTotal) });
    this._setView({ totalNum: newTotal });
    if (this._cartVisible && !this.data.checkoutNavigating && cart.promptExpiredRecovery) {
      cart.promptExpiredRecovery();
    }
  },

  _afterCart(result,animate=false) {
    if(result && typeof result.then==='function'){this._render(animate);const visit=this._imageVisit;return result.then(()=>{if(visit===this._imageVisit)this._render(false);});}
    this._render(animate);
  },
  async onDraftAction(e) {
    if(this.data.cartSyncing || this.data.checkoutNavigating)return;
    const discard=e.currentTarget.dataset.action==='discard';
    try {await (discard?cart.discardDraft():cart.prepareShared());}
    catch(error){require('../../utils/display-language').toast({title:error.userMessage || '同步结果尚未确认，请联网后重试',icon:'none'});}
    finally {this._render(false);}
  },
  onPlus(e) { if(this.data.cartSyncing)return;return this._afterCart(cart.changeQty(e.currentTarget.dataset.key,1),true); },
  onMinus(e) { if(this.data.cartSyncing)return;return this._afterCart(cart.changeQty(e.currentTarget.dataset.key,-1),true); },
  onRemove(e) {
    if(this.data.cartSyncing)return;
    const key = e.currentTarget.dataset.key;
    require('../../utils/display-language').modal({
      title: t3('cart_del_title'), content: t3('cart_del_body'),
      confirmText: t3('confirm'), cancelText: t3('cancel'),
      success: (r) => { if (r.confirm && !this.data.cartSyncing) { this._afterCart(cart.remove(key)); } }
    });
  },

  onClear() {
    if(this.data.cartSyncing)return;
    require('../../utils/display-language').modal({
      title: t3('cart_clear_title'), content: t3('cart_clear_confirm'),
      confirmText: t3('confirm'), cancelText: t3('cancel'),
      success: (r) => { if (r.confirm && !this.data.cartSyncing) { this._afterCart(cart.clear()); } }
    });
  },

  goCheckout() {
    if(cart.presentation && cart.presentation().syncing){require('../../utils/display-language').toast({title:'菜品正在同步，请稍候',icon:'none'});return;}
    if (cart.count() === 0) return;
    // 堂食可先选菜，但结算前必须核对真实桌码，不再默认转成打包。
    if(FORMAL_CHECKOUT && !PAYMENT_PILOT)return require('../../utils/dining-checkout-navigation').begin(this);
    // 去结算时若未登录 → 弹登录浮层，登录后再进结算
    if (!isLoggedIn()) { this._setView({ showLogin: true }); return; }
    wx.navigateTo({ url: '/pages/checkout/checkout' });
  },
  onLoginOk() { this._setView({ showLogin: false }); this.goCheckout(); },
  onLoginClose() { this._setView({ showLogin: false }); },
  onFulfillmentChoice(e) {
    const mode=e.currentTarget.dataset.mode;
    if(['dine','takeaway'].includes(mode))this._setView({fulfillmentChoice:mode});
  },
  onFulfillmentClose() { this._setView({showFulfillmentChoice:false,fulfillmentChoice:''}); },
  onFulfillmentContinue() {
    if(!this.data.showFulfillmentChoice || !['dine','takeaway'].includes(this.data.fulfillmentChoice))return;
    if(cart.count()===0){this.onFulfillmentClose();this._render(false);return;}
    return require('../../utils/dining-checkout-navigation').begin(this,this.data.fulfillmentChoice);
  },
  onFulfillmentBackdrop() {},
  goBack() { wx.navigateBack(); }
}, true));
