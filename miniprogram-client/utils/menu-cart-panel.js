const cart = require('./cart');
const getTakeawayCart = () => require('./takeaway-cart');
const format = require('./format');
const navigation = require('./dining-checkout-navigation');
const grouponApi = require('../api/groupon');
module.exports = {
  refreshPanelCart(extraPatch) {
    const view = this.data.takeawayMode
      ? getTakeawayCart().presentation()
      : (cart.presentation ? cart.presentation() : { items: cart.list(), count: cart.count(), total: cart.total() });
    const isEn = require('./i18n').isEn();
    if (this._rollTimer != null) clearInterval(this._rollTimer);
    const grouponCoupons = this.data.takeawayMode ? grouponApi.takeawayAttachedList() : grouponApi.attachedList();
    const patch = {
      panelItems: (view.items || cart.list()).map(item => ({ ...item,
        unitText: format.unitLabel(item.unit || (this._itemMap && this._itemMap[item.menuItemId] || {}).unit, isEn),
        modText: format.modifierText(item.modifiers), priceText: format.yuan(item.unitPrice)
      })),
      grouponCoupons,
      grouponCount: grouponCoupons.length,
      cartCount: view.count,
      cartTotalNum: view.total,
      cartTotal: format.yuan(view.total),
      cartSyncing: !!view.syncing,
      draftPending: view.draftPending,
      fulfillmentNotice: view.fulfillmentNotice || ''
    };
    if (extraPatch) Object.assign(patch, extraPatch);
    this.setData(patch);
    if (this._maybePromptExpiredRecovery) this._maybePromptExpiredRecovery();
  },
  dismissCartDock() {
    if (this.data.grouponPanelOpen) this.closeGrouponPanel();
    else if (this.data.cartWalletOpen) this.closeCartWallet();
    else this.closeCartPanel();
  },
  toggleCartPanel() {
    if (this.data.grouponPanelOpen) this.closeGrouponPanel();
    else if (this.data.cartPanelOpen) this.closeCartPanel();
    else if (this.data.cartWalletOpen) this.closeCartWallet();
    else this.goCart();
  },
  openGrouponPanel(opts) {
    if (this.data.loginPilot || this.data.checkoutBusy || this.data.checkoutNavigating) return;
    if (this.data.takeawayMode && !require('./auth').isLoggedIn()) {
      this._resumeGrouponPanel = opts || true;
      this.setData({ showLogin: true });
      this._setTabHidden(true);
      return;
    }
    clearTimeout(this._cartIdleTimer); clearTimeout(this._panelCloseTimer); clearTimeout(this._walletCloseTimer); clearTimeout(this._grouponCloseTimer);
    if (this._clearVoucherBubble) this._clearVoucherBubble();
    const editCode = (opts && typeof opts === 'object' && opts.editCode) ? String(opts.editCode) : '';
    const origin = (opts && typeof opts === 'object' && opts.origin)
      ? String(opts.origin)
      : ((this.data.inlineCheckout || this.data.takeawayCheckout) ? 'checkout' : 'menu');
    const currentCoupons = this.data.takeawayMode ? grouponApi.takeawayAttachedList() : grouponApi.attachedList();
    this._setTabHidden(true);
    const openNow = () => { if (!this._menuDetached) this.setData({ grouponPanelOpen: true }); };
    this.setData({
      grouponPanelMounted: true,
      grouponPanelOpen: false,
      grouponEditCode: editCode,
      grouponOrigin: origin,
      grouponCoupons: currentCoupons,
      grouponCount: currentCoupons.length,
      cartPanelOpen: false,
      cartWalletOpen: false,
      cartWalletMounted: false,
      inlineCheckout: false,
      takeawayCheckout: false,
      cartHidden: false,
    }, () => {
      if (typeof wx !== 'undefined' && typeof wx.nextTick === 'function') wx.nextTick(openNow);
      else setTimeout(openNow, 16);
    });
  },
  closeGrouponPanel() {
    if (!this.data.grouponPanelOpen && !this.data.grouponPanelMounted) return;
    clearTimeout(this._grouponCloseTimer);
    this.setData({ grouponPanelOpen: false, grouponEditCode: '' });
    this._setTabHidden(false);
    this._grouponCloseTimer = setTimeout(() => {
      if (!this.data.grouponPanelOpen && !this._menuDetached) this.setData({ grouponPanelMounted: false });
    }, 340);
  },
  onGrouponAttached(e) {
    const goCheckout = !!(e && e.detail && e.detail.goCheckout);
    const editing = !!(e && e.detail && e.detail.editing);
    this.closeGrouponPanel();
    this.refreshPanelCart();
    if (goCheckout) {
      setTimeout(() => {
        if (this._menuDetached) return;
        if (this.data.takeawayMode) this.panelCheckout();
        else navigation.begin(this, 'dine');
      }, 120);
    } else if (!editing && typeof wx !== 'undefined' && typeof wx.showToast === 'function') {
      wx.showToast({ title: this.data.takeawayMode ? '已加入外带购物车' : '已加入本桌购物车', icon: 'success', duration: 1500 });
    }
  },
  onReselectGroupon(e) {
    const code = e && e.currentTarget && e.currentTarget.dataset && e.currentTarget.dataset.code;
    if (code) this.openGrouponPanel({ editCode: code, origin: 'menu' });
  },
  onReselectGrouponFromCheckout(e) {
    const code = e && e.detail && e.detail.code;
    if (code) this.openGrouponPanel({ editCode: code, origin: 'checkout' });
  },
  async onDetachGroupon(e) {
    if (this.data.cartSyncing || this.data.inlineCheckout || this.data.takeawayCheckout || this.data.checkoutNavigating) return;
    const code = e && e.currentTarget && e.currentTarget.dataset && e.currentTarget.dataset.code;
    if (!code) return;
    try {
      if (this.data.takeawayMode) {
        await grouponApi.detachTakeawayCoupon({ couponCode: code });
      } else {
        await grouponApi.detachCoupon({ couponCode: code });
      }
      this.refreshPanelCart();
    } catch (err) {
      require('./display-language').toast({ title: (err && err.userMessage) || '移除团购券失败，请重试', icon: 'none' });
    }
  },
  _pendingCheckoutRecord() {
    if (this.data.takeawayMode) return null;
    const cfg = require('../config');
    if (!cfg.FORMAL_CHECKOUT || cfg.PAYMENT_PILOT) return null;
    const auth = require('./auth');
    if (!auth.isLoggedIn()) return null;
    const user = auth.getUser();
    if (!user || !user.id) return null;
    const rec = require('./formal-pending').read(String(user.id));
    if (!rec || !rec.snapshot) return null;
    if (rec.snapshot.is_takeaway) return rec;
    const table = (this._currentTable && this._currentTable()) || this.data.table;
    if (!table) return rec;
    if (rec.snapshot.expected_round_id != null && table.roundId != null &&
        String(rec.snapshot.expected_round_id) !== String(table.roundId)) return null;
    if (rec.snapshot.table_number && table.tableNumber &&
        rec.snapshot.table_number !== table.tableNumber) return null;
    return rec;
  },
  _maybeReopenPendingCheckout() {
    if (this.data.takeawayMode || this.data.takeawayCheckout || this.data.loginPilot ||
        this.data.inlineCheckout || this.data.cartPanelOpen ||
        this.data.cartWalletOpen || this.data.grouponPanelOpen || this.data.showIntro ||
        this.data.showLogin) return false;
    const rec = this._pendingCheckoutRecord();
    if (!rec) { this._dismissedPendingReqId = null; return false; }
    if (this._dismissedPendingReqId && this._dismissedPendingReqId === rec.requestId) return false;
    this.openInlineCheckout('/pages/checkout-formal/checkout-formal');
    return true;
  },
  goCart() {
    if (this.data.loginPilot) return;
    clearTimeout(this._cartIdleTimer);clearTimeout(this._panelCloseTimer);clearTimeout(this._walletCloseTimer);clearTimeout(this._grouponCloseTimer);
    if (this.data.takeawayMode) {
      const tc = getTakeawayCart();
      if (!tc.count() && !grouponApi.takeawayAttachedCount()) {
        if (this._clearVoucherBubble) this._clearVoucherBubble();
        this._setTabHidden(true);
        const openNow = () => { if (!this._menuDetached) this.setData({ cartWalletOpen: true }); };
        this.setData({ cartWalletMounted: true, cartWalletOpen: false, grouponPanelOpen: false, grouponPanelMounted: false, cartHidden: false }, () => {
          if (typeof wx !== 'undefined' && typeof wx.nextTick === 'function') wx.nextTick(openNow);
          else setTimeout(openNow, 16);
        });
        return;
      }
      this.refreshPanelCart({ cartPanelOpen: true, cartWalletOpen: false, cartWalletMounted: false, grouponPanelOpen: false, grouponPanelMounted: false, cartHidden: false });
      this._setTabHidden(true);
      if (!this._unsubscribePanelCart) {
        const unsubCart = tc.subscribe ? tc.subscribe(() => this.refreshPanelCart()) : () => {};
        const unsubGroupon = grouponApi.subscribe ? grouponApi.subscribe(() => this.refreshPanelCart()) : () => {};
        this._unsubscribePanelCart = () => { unsubCart(); unsubGroupon(); };
      }
      return;
    }
    if (this._pendingCheckoutRecord()) {
      this._dismissedPendingReqId = null;
      this.openInlineCheckout('/pages/checkout-formal/checkout-formal');
      return;
    }
    if (!cart.count() && !grouponApi.attachedCount()) {
      if (this._clearVoucherBubble) this._clearVoucherBubble();
      this._setTabHidden(true);
      const openNow = () => { if (!this._menuDetached) this.setData({ cartWalletOpen: true }); };
      this.setData({ cartWalletMounted: true, cartWalletOpen: false, grouponPanelOpen: false, grouponPanelMounted: false, cartHidden: false }, () => {
        if (typeof wx !== 'undefined' && typeof wx.nextTick === 'function') wx.nextTick(openNow);
        else setTimeout(openNow, 16);
      });
      return;
    }
    this.refreshPanelCart({ cartPanelOpen: true, cartWalletOpen: false, cartWalletMounted: false, grouponPanelOpen: false, grouponPanelMounted: false, cartHidden: false });
    this._setTabHidden(true);
    if (!this._unsubscribePanelCart && cart.subscribe) this._unsubscribePanelCart = cart.subscribe(() => this.refreshPanelCart());
  },
  closeCartPanel() {
    if (this.data.checkoutBusy || this.data.checkoutNavigating) return;
    if (this.data.inlineCheckout) {
      const rec = this._pendingCheckoutRecord();
      if (rec) this._dismissedPendingReqId = rec.requestId;
    }
    this.setData({ cartPanelOpen: false, showFulfillmentChoice: false });
    clearTimeout(this._panelCloseTimer);
    if(this.data.inlineCheckout || this.data.takeawayCheckout)this._panelCloseTimer=setTimeout(()=>{if(!this.data.cartPanelOpen && !this._menuDetached)this.setData({inlineCheckout:false,checkoutQuery:null,takeawayCheckout:false});},450);
    if (this._unsubscribePanelCart) { this._unsubscribePanelCart(); this._unsubscribePanelCart = null; }
    if (this._scheduleVoucherBubble) this._scheduleVoucherBubble(1400);
    this._setTabHidden(false);
  },
  onInlineBusy(e) { this.setData({ checkoutBusy: !!e.detail.value }); },
  onInlineBack(e) {
    if (this.data.checkoutBusy && !(e && e.detail && e.detail.force)) return;
    this.setData({ checkoutBusy: false, inlineCheckout: false, checkoutQuery: null, showFulfillmentChoice: false });
    this.refreshPanelCart();
  },
  // 外带结算返回：留在同一个面板里继续改外带购物车。
  onTakeawayBack(e) {
    if (this.data.checkoutBusy && !(e && e.detail && e.detail.force)) return;
    this.setData({ checkoutBusy: false, takeawayCheckout: false });
    this.refreshPanelCart();
  },
  async onPanelQuantity(e) {
    if (this.data.cartSyncing || this.data.inlineCheckout || this.data.checkoutNavigating) return;
    const { key, delta } = e.currentTarget.dataset;
    if (this.data.takeawayMode) {
      getTakeawayCart().changeQty(key, Number(delta));
      this.refreshPanelCart();
      return;
    }
    try { const result = cart.changeQty(key, Number(delta)); this.refreshPanelCart(); await result; }
    catch (error) { require('./display-language').toast({ title: error.userMessage || '暂时无法修改，请重试', icon: 'none' }); }
    finally { this.refreshPanelCart(); }
  },
  onPanelClear() {
    if (this.data.cartSyncing || this.data.inlineCheckout || this.data.checkoutNavigating) return;
    const t = require('./i18n').t;
    require('./display-language').modal({ title: t('cart_clear_title'), content: t('cart_clear_confirm'), confirmText: t('confirm'), cancelText: t('cancel'),
      success: async result => {
        if (!result.confirm || this.data.cartSyncing || this.data.inlineCheckout || !this.data.cartPanelOpen) return;
        if (this.data.takeawayMode) {
          getTakeawayCart().clear();
          grouponApi.clearTakeawayLocal();
          this.refreshPanelCart();
          return;
        }
        try {
          const coupons = grouponApi.attachedList();
          for (const item of coupons) {
            await grouponApi.detachCoupon({ couponCode: item.coupon_code });
          }
          if (cart.count() > 0) {
            const operation = cart.clear();
            this.refreshPanelCart();
            await operation;
          }
          this.refreshPanelCart();
        }
        catch (error) { require('./display-language').toast({ title: error.userMessage || '暂时无法清空，请重试', icon: 'none' }); }
        finally { this.refreshPanelCart(); }
      }
    });
  },
  async onDraftAction(e) {
    if(this.data.cartSyncing || this.data.checkoutNavigating || this.data.inlineCheckout)return;
    const discard=e.currentTarget.dataset.action==='discard';
    try { await (discard?cart.discardDraft():cart.prepareShared()); }
    catch(error){require('./display-language').toast({title:error.userMessage || '同步结果尚未确认，请联网后重试',icon:'none'});}
    finally {this.refreshPanelCart();}
  },
  panelCheckout() {
    if (this.data.takeawayMode) {
      if ((!getTakeawayCart().count() && !grouponApi.takeawayAttachedCount()) || this.data.checkoutNavigating) return;
      // 外带结算留在菜单页这个面板里完成（与堂食内嵌结算同一位置），不跳独立页面。
      if (!require('../api/takeaway').isMock() && !require('./auth').isLoggedIn()) {
        this._resumePanelCheckout = true; this._resumePanelUrl = null;
        this.setData({ showLogin: true });
        return;
      }
      this.setData({ cartPanelOpen: true, cartHidden: false, showFulfillmentChoice: false, takeawayCheckout: true });
      this._setTabHidden(true);
      return;
    }
    if ((!cart.count() && !grouponApi.attachedCount()) || this.data.cartSyncing || this.data.checkoutNavigating) return;
    if (!require('../config').FORMAL_CHECKOUT || require('../config').PAYMENT_PILOT) {
      wx.navigateTo({ url: '/pages/cart/cart' }); return;
    }
    // 堂食只有堂食：外带已拆成独立链路，这里不再弹「堂食 / 打包」二选一。
    return navigation.begin(this, 'dine');
  },
  onFulfillmentChoice(e) {
    const mode = e.currentTarget.dataset.mode;
    if (['dine', 'takeaway'].includes(mode) && !this.data.checkoutNavigating) this.setData({ fulfillmentChoice: mode });
  },
  onFulfillmentClose() { if (!this.data.checkoutNavigating) this.setData({ showFulfillmentChoice: false, fulfillmentChoice: '' }); },
  onFulfillmentContinue() {
    if ((!cart.count() && !grouponApi.attachedCount()) || this.data.cartSyncing || !this.data.showFulfillmentChoice || !['dine', 'takeaway'].includes(this.data.fulfillmentChoice)) return;
    return navigation.begin(this, this.data.fulfillmentChoice);
  },
  openInlineCheckout(url) {
    if (!require('./auth').isLoggedIn()) { this._resumePanelCheckout = true; this._resumePanelUrl=url; this.setData({ showLogin: true }); return; }
    const query = {};
    (url.split('?')[1] || '').split('&').filter(Boolean).forEach(part => {
      const [key, value] = part.split('='); query[decodeURIComponent(key)] = decodeURIComponent(value || '');
    });
    this.setData({ cartPanelOpen: true, cartHidden: false, showFulfillmentChoice: false, checkoutQuery: query, inlineCheckout: true });
    this._setTabHidden(true);
  }
};
