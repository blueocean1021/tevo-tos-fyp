const { LOGIN_PILOT, PAYMENT_PILOT, FORMAL_CHECKOUT, SHARED_CART_CHECKOUT, READONLY_CATALOG_PREVIEW, CATALOG_STORE_ID } = require('../../config');
const tabNavigation = require('../../utils/tab-navigation');
const app = getApp();
const menuApi = require('../../api/menu');
const cart = require('../../utils/cart');
const { yuan } = require('../../utils/format');
const { isLoggedIn } = require('../../utils/auth');
const getTakeawayCart = () => { try { return require('../../utils/takeaway-cart'); } catch (_) { return null; } };
const { t } = require('../../utils/i18n');

const SHEET_CUTOUT_IDS = {
  '1024': 1, '1025': 1, '1026': 1, '1027': 1, '1028': 1, '1029': 1, '1030': 1,
  '1031': 1, '1032': 1, '1033': 1, '1034': 1, '1035': 1, '1036': 1,
  '1043': 2, '1047': 2, '1048': 2, '1049': 2, '1050': 2, '1051': 2, '1052': 2,
  '1091': 3, '1092': 3, '1093': 3, '1094': 3, '1095': 3, '1096': 3
};
const SHEET_STATIC_UNFRAMED_IDS = {
  '1037': 1, '1038': 1, '1053': 1, '1054': 1, '1090': 1, '1097': 1, '1098': 1
};

function safeWinWidth() {
  if (typeof wx === 'undefined' || !wx) return 390;
  const win = typeof wx.getWindowInfo === 'function' ? wx.getWindowInfo() : null;
  if (win && win.windowWidth > 0) return win.windowWidth;
  const sys = typeof wx.getSystemInfoSync === 'function' ? wx.getSystemInfoSync() : null;
  return (sys && sys.windowWidth > 0) ? sys.windowWidth : 390;
}

module.exports = {
  _setView(patch, done) { this.setData(require('../../utils/display-language').view(patch, this.data.lang, this.data.displayCopy), done); },
  data: { loginPilot: !!LOGIN_PILOT, paymentPilot: !!PAYMENT_PILOT, draftBrowsing: !!FORMAL_CHECKOUT && !LOGIN_PILOT && !PAYMENT_PILOT && !READONLY_CATALOG_PREVIEW && !CATALOG_STORE_ID,
    takeawayMode: false, takeawayNotice: '',
    table: null, fulfillmentNotice:'', scannedTableLabel:'', categories: [], activeCat: '', scrollTo: '', railTo: '', loading: true, loadError: false, refreshError: false, catalogVersion: null, previewReadonly: false, catalogScoped: false,
    cartPanelOpen:false, cartWalletOpen:false, cartWalletMounted:false, grouponPanelOpen:false, grouponPanelMounted:false, grouponEditCode:'', grouponOrigin:'menu', grouponCoupons:[], grouponCount:0, panelItems:[], inlineCheckout:false, takeawayCheckout:false, checkoutQuery:null, checkoutBusy:false, checkoutNavigating:false, showFulfillmentChoice:false, fulfillmentChoice:'', searchFocus:false,
    cartCount: 0, cartTotalNum: 0, cartTotal: '¥0.00', badgePop: false,
    searchOpen:false,searchQuery:'',searchActive:false,searchCategories:[],searchCount:0,
    showLogin: false, showIntro: false, introLabel: '',
    singleOrderOnly: !!(FORMAL_CHECKOUT || PAYMENT_PILOT), roundBar: '',   // 「本桌已点 N 件 · ¥X」，没人点就不显示
    // 规格弹层
    showSheet: false, sheetIn: false, sheetItem: null, sheetImage: '', sheetImageFailed: false, sheetImageAttempt: 0, sheetImageIndex: -1, selected: {}, selectedMap: {}, qty: 1, sheetPrice: 0, sheetUnitPrice: 0, adding:false,
    sheetScrollTop: 0, sheetWinWidth: 390, sheetOpenGen: 0, sheetDescExpanded: false, sheetDescCollapsible: false, sheetHasIngBlock: false, sheetSummaryText: '', sheetHasMoreBelow: false, sheetCompact: false, sheetMorphEnabled: false, sheetScrollAnim: false, sheetSelectedSummary: '', sheetCutoutId: '', sheetCutoutPkg: 0, sheetCutoutFailed: false, sheetCutoutLoaded: false, sheetStaticUnframed: false, sheetImageMode: 'aspectFit',
    // 加购动画：商品弧线飞入购物车
    fly: { show: false }, cartPulse: false, cartHidden: false,
    // 全屏大图
    showBig: false, bigImg: '',
    voucherBubble: { mounted: false, visible: false, src: '', alt: '' },
    menuAnnouncements: [], activeMenuNotice: null, menuNoticeDismissed: false, menuNoticeDetail: null
  },

  onLoad() {
    require('../../utils/i18n').applyI18n(this);
    // 2026-07-30 修:没桌号也能看菜单(从体验版码/分享进来就是没桌号)。
    // 以前这里直接踢回扫码页,体验上像"一点点单就闪退"。桌号到结算时才真正需要。
    const t = this._currentTable();
    this._setView({ table: t || null });
    this._loadMenu(t ? t.id : null);
  },
  refreshLanguage() {
    require('../../utils/i18n').applyI18n(this);
    const table = this._currentTable();
    this._setView({ table });
    return this._loadMenu(table ? table.id : null, true);
  },
  // 顶栏桌号 chip:没选桌时点它 → 扫码或手输
  // 没扫桌码时点桌号 → 去扫码。手动输桌号已去掉（2026-08-03 Jack 定：
  // 输错桌号做好的东西送不到人手上，还不如让他扫，或者结算时选打包）。
  goPickTable() { if (LOGIN_PILOT || PAYMENT_PILOT) return;
    if (this.data.takeawayMode) return;
    if (this.data.table) return;
    wx.navigateTo({ url: '/pages/scan/scan?camera=1' });
  },
  onReady() { setTimeout(() => this._measureSections(), 300); },
  openSearch() { clearTimeout(this._searchFocusTimer);this._setView({searchOpen:true,cartHidden:false});this._searchFocusTimer=setTimeout(()=>{if(this._menuVisible!==false && this.data.searchOpen)this._setView({searchFocus:true});},530); },
  closeSearch() { clearTimeout(this._searchFocusTimer);this._setView({searchOpen:false,searchFocus:false,searchQuery:''});this._applySearch();if(wx.hideKeyboard)wx.hideKeyboard(); },
  clearSearch() { this._setView({searchQuery:''});this._applySearch(); },
  onSearchInput(e) { this._applySearch(true, String(e.detail.value || '').slice(0,64)); },
  onSearchConfirm() { if(wx.hideKeyboard)wx.hideKeyboard(); },
  _applySearch(reset=true, searchQuery=this.data.searchQuery) {
    const generation=this._searchGeneration=(this._searchGeneration || 0)+1;
    const query=searchQuery.trim(),active=!!query;
    const categories=active?require('../../utils/menu-search').filter(this.data.categories,query):[];
    this._catOffsets=[];
    const first=(active?categories:this.data.categories)[0];
    if(reset){clearTimeout(this._spyTimer);this._spyLock=false;this._lastST=0;}
    this._setView({searchQuery,searchActive:active,searchCategories:categories,searchCount:categories.reduce((n,c)=>n+c.items.length,0),
      ...(reset?{scrollTo:'',railTo:'',cartHidden:false,activeCat:first?first.id:''}:{})},()=>{
      // Reset after the filtered nodes render, including repeated searches in
      // the same category after the customer has scrolled down the long menu.
      if(reset && first && generation===this._searchGeneration)this._setView({scrollTo:'cat-'+first.id,railTo:'rail-'+first.id});
    });
  },
  preload() {
    const table=this._currentTable(),scope=table ? String(table.id) : null;
    // The shell preloads every 30 seconds. Keep visible scroll nodes stable;
    // explicit retry and owner/table changes still refresh the catalogue.
    if(this._menuVisible && this._loadedMenuScope===scope && this._loadedMenuOwner===this._menuOwner() && this.data.categories.length)
      return Promise.resolve(true);
    return this._loadMenu(table ? table.id : null, true);
  },
  onShow({ refresh = true } = {}) {
    this._menuVisible=true;
    this._cartVisit=(this._cartVisit || 0)+1;
    // 外带/堂食由入口决定：同一份菜单，但购物车、结算与桌台提示完全隔离。
    const tc = getTakeawayCart();
    const takeawayMode = !!(tc && tc.isTakeaway && tc.isTakeaway());
    if(takeawayMode!==!!this.data.takeawayMode)this._setView({takeawayMode,showFulfillmentChoice:false,fulfillmentChoice:'',roundBar:''});
    // 外带模式下重新扫桌码进店 → 回到堂食点单（进店动画只在扫码链路出现）。
    if(this.data.takeawayMode && app.globalData.playIntro){
      if (tc && tc.exit) tc.exit();
      this._setView({takeawayMode:false});
    }
    // 已入座时切到外带：只轻提示一句，不打断。
    if(this.data.takeawayMode && app.globalData.takeawayAwayNotice){
      app.globalData.takeawayAwayNotice=false;
      this._setView({takeawayNotice:t('takeaway_toast_away')});
      clearTimeout(this._takeawayNoticeTimer);
      this._takeawayNoticeTimer=setTimeout(()=>{if(!this._menuDetached)this._setView({takeawayNotice:''});},5000);
    }
    if (this._notifyTabBar) this._notifyTabBar({ selected: 1, hidden: !!(this.data.cartPanelOpen || this.data.cartWalletOpen || this.data.grouponPanelOpen || this.data.sheetIn || this.data.showLogin) });
    else if (this.getTabBar && this.getTabBar()) this.getTabBar().setData({ selected: 1, hidden: false });
    if(this.data.cartPanelOpen || this.data.cartWalletOpen || this.data.grouponPanelOpen)this._setTabHidden(true);
    const table = this._currentTable();
    if (JSON.stringify(table || null) !== JSON.stringify(this.data.table || null)) {
      this._setView({ table });
    }
    const scope=table ? String(table.id) : null;
    if(refresh || this._loadedMenuScope!==scope || this._loadedMenuOwner!==this._menuOwner() || !this.data.categories.length) {
      const retryImages=this.data.sheetImageFailed || this.data.categories.some(category=>category.items.some(item=>item.imageFailed));
      this._loadMenu(table ? table.id : null, !retryImages);
    }
    if(!refresh)setTimeout(()=>{if(this._menuVisible)this._measureSections();},120);
    if(FORMAL_CHECKOUT){this._refreshTable();this._refreshScannedOpening();}
    // 一起点模式：先启动同步再刷新购物车，避免入桌自动导入预选商品前顶部短暂闪出未同步提示
    if (!this.data.takeawayMode && (SHARED_CART_CHECKOUT || cart.isShared())) {
      if(!this._cartPoller)this._cartPoller=require('../../utils/visible-poller').createVisiblePoller(()=>{
        const key=this._menuOwner()+'|'+JSON.stringify(this.data.table),now=Date.now();
        if(this._cartPoll && this._cartPoll.key===key && now-this._cartPoll.at<1000)return;
        this._cartPoll={key,at:now};
        const visit=this._cartVisit;
        return cart.syncFromServer().then(()=>{
          if(this._menuVisible && visit===this._cartVisit && key===this._menuOwner()+'|'+JSON.stringify(this.data.table)) {
            const hint=require('../../utils/scanned-table').current();
            this._setView({table:this._currentTable(),scannedTableLabel:hint?t('table_label',{n:hint.tableNumber}):''});
            this._refreshCart(false);
          }
        });
      });
      this._cartPoller.start();
    } else if(this._cartPoller)this._cartPoller.stop();
    this._refreshCart(false);
    this._loadRoundBar();      // 同桌别人可能刚点了，每次回菜单都刷一下
    this._loadMenuAnnouncements();
    this._lastST = 0;
    if (this.data.cartHidden) this._setView({ cartHidden: false });
    this._consumeRewardJump();
    const rewardStore = require('../../utils/reward-wallet-store');
    if (rewardStore && typeof rewardStore.ensureSynced === 'function') {
      rewardStore.ensureSynced().then(() => {
        if (this._menuDetached || !this._menuVisible) return;
        if (!rewardStore.getBubbleKind || !rewardStore.getBubbleKind()) this._clearVoucherBubble();
        else if (!this.data.voucherBubble || !this.data.voucherBubble.mounted) this._scheduleVoucherBubble(1200);
      });
    }
    this._scheduleVoucherBubble(1600);

    // 扫码进店 → 播一次进店动画（开关用完即关，盖住菜单加载；动画结束后再弹登录）
    if (app.globalData.playIntro) {
      app.globalData.playIntro = false;
      const label = this.data.table ? this.data.table.label + ' · 欢迎光临' : '欢迎光临';
      this._setView({ showIntro: true, introLabel: label });
      this._setTabHidden(true);
      return;
    }
    this._maybePromptLogin();
    if (this._maybeReopenPendingCheckout) this._maybeReopenPendingCheckout();
  },
  _currentTable() {
    if(PAYMENT_PILOT)return null;
    if(!FORMAL_CHECKOUT)return app.globalData.table || null;
    const table=require('../../api/dining-entry').currentTable();
    if(table)table.label=t('table_label',{n:table.id});
    app.globalData.table=table;app.globalData.entry=table?'table':'';
    return table;
  },
  async _refreshTable() {
    const key=this._menuOwner()+'|'+JSON.stringify(this._currentTable()),now=Date.now();
    if(this._tablePoll && this._tablePoll.key===key && now-this._tablePoll.at<1000)return;
    this._tablePoll={key,at:now};
    const generation=this._tableGeneration=(this._tableGeneration || 0)+1;
    await require('../../api/dining-entry').refreshCurrentTable();
    if(generation!==this._tableGeneration)return;
    const hint=require('../../utils/scanned-table').current();
    this._setView({table:this._currentTable(),scannedTableLabel:hint?t('table_label',{n:hint.tableNumber}):''});
  },
  _refreshScannedOpening() {
    return require('../../utils/scanned-opening-follower').start(this, {
      visible: () => this._menuVisible,
      table: this._currentTable(),
      onTable: () => this._setView({ table: this._currentTable() }),
      onLabel: hint => this._setView({ scannedTableLabel: hint ? t('table_label', { n: hint.tableNumber }) : '' })
    });
  },
  onHide() {
    if (this._rollTimer != null) clearInterval(this._rollTimer);
    if (this._menuNoticeTimer != null) { clearInterval(this._menuNoticeTimer); this._menuNoticeTimer = null; }
    clearTimeout(this._searchFocusTimer);clearTimeout(this._cartIdleTimer);clearTimeout(this._walletCloseTimer);clearTimeout(this._takeawayNoticeTimer);this._clearCutoutWatchdog();this._clearSheetImgRetry();this._clearVoucherBubble();this._setView({searchFocus:false});
    if(this._checkoutNavigationBusy)require('../../utils/dining-checkout-navigation').cancel(this);
    if(this._cartPoller)this._cartPoller.stop();
    this._cartVisit=(this._cartVisit || 0)+1;
    this._menuVisible=false;this._tableGeneration=(this._tableGeneration || 0)+1;
    require('../../utils/scanned-opening-follower').stop(this);
  },
  onIntroDone() {
    this._setView({ showIntro: false });
    this._setTabHidden(false);
    this._maybePromptLogin();
    if (this._maybeReopenPendingCheckout) this._maybeReopenPendingCheckout();
  },
  // 扫桌台码进来 + 未登录 → 弹登录浮层（只弹一次，可关，去结算再要求）
  _maybePromptLogin() {
    if (this.data.takeawayMode) return;
    if (!isLoggedIn() && !app.globalData.guestMode && app.globalData.entry === 'table' && !this._prompted) {
      this._prompted = true;
      this._setView({ showLogin: true });
      this._setTabHidden(true);
    }
  },
  onLoginOk() {
    if(this.triggerEvent)this.triggerEvent('accountready');
    this._setView({ showLogin: false });
    this._setTabHidden(!!this.data.cartPanelOpen);
    if (PAYMENT_PILOT) this._loadMenu(null);
    if (this._resumeGrouponPanel) {
      const opts = this._resumeGrouponPanel;
      this._resumeGrouponPanel = null;
      this.openGrouponPanel(typeof opts === 'object' ? opts : undefined);
      return;
    }
    if(this._resumePanelCheckout){this._resumePanelCheckout=false;const next=this._resumePanelUrl;this._resumePanelUrl=null;if(next)this.openInlineCheckout(next);else this.panelCheckout();}
  },
  onLoginClose() {
    this._resumePanelCheckout=false;this._resumePanelUrl=null;this._resumeGrouponPanel=null;
    app.globalData.guestMode = true;
    this._setView({ showLogin: false });
    this._setTabHidden(false);
  },

  // 显示/隐藏底部导航栏（弹层是普通页面层，盖不住独立的 tabBar 图层，只能临时藏）
  _setTabHidden(h) {
    const hidden = !!(h || this.data.cartPanelOpen || this.data.cartWalletOpen || this.data.grouponPanelOpen || this.data.sheetIn || this.data.showLogin);
    if (this._notifyTabBar) { this._notifyTabBar({ hidden }); return; }
    if (this.triggerEvent) { this.triggerEvent('tabbar', { hidden }); return; }
    const tb = this.getTabBar && this.getTabBar();
    if (tb) tb.setData({ hidden });
  },

  // 把分组选中拍平成 { optionId: true }，给 wxml 高亮查表用（WXML 不能调 .indexOf）
  _mapOf(sel) {
    const m = {};
    Object.keys(sel || {}).forEach(gid => (sel[gid] || []).forEach(oid => { m[oid] = true; }));
    return m;
  },

  _menuOwner() {
    const auth = require('../../utils/auth');
    return auth.getToken ? auth.getToken() : null;
  },

  async _loadMenu(id, background = false) {
    const scope = id == null ? null : String(id);
    const owner = this._menuOwner();
    const lang = this.data.lang;
    if (this._menuLoading && this._menuScope === scope && this._menuOwnerKey === owner && this._menuLanguage === lang) return false;
    this._menuLanguage = lang;
    const generation = this._menuGeneration = (this._menuGeneration || 0) + 1;
    const sameStoreCatalogue = !!(FORMAL_CHECKOUT && !PAYMENT_PILOT);
    const keepMenu = (this._loadedMenuScope === scope || (background && sameStoreCatalogue)) &&
      this._loadedMenuOwner === owner && this.data.categories.length > 0;
    this._menuScope = scope;
    this._menuOwnerKey = owner;
    this._menuLoading = true;
    if (!keepMenu) {
      this._itemMap = {};
      this._sheetGeneration = (this._sheetGeneration || 0) + 1;
      this._setView({ showSheet: false, sheetIn: false, sheetItem: null, showBig: false });
      this._setTabHidden(false);
    }
    this._setView({ loading: !keepMenu, loadError: false, refreshError: false, cartHidden: false });
    try {
      const r = await menuApi.getMenu(id);
      if (generation !== this._menuGeneration || owner !== this._menuOwner()) return false;
      const incoming = (r.categories || []).filter(c => c.items && c.items.length);
      // Periodic preload must not recreate image nodes or reset a search scroll position.
      const catalogueKey = categories => JSON.stringify(categories.map(c => ({ ...c,
        items: c.items.map(it => ({ ...it, imageFailed: false, imageGeneration: 0 })) })));
      if (background && keepMenu && catalogueKey(incoming) === catalogueKey(this.data.categories)) {
        this._loadedMenuScope = scope;
        this._loadedMenuOwner = owner;
        this._setView({ catalogVersion: r.version || null, previewReadonly: !!r.previewReadonly,
          catalogScoped: !!r.storeId, loading: false });
        return true;
      }
      const categories = incoming
        .map(c => ({ ...c, items: c.items.map(it => ({ ...it, imageFailed: false, imageGeneration: this._nextImageAttempt() })) }));
      // An old open sheet must not retain removed or repriced catalogue options.
      const oldItem = this.data.sheetItem;
      const nextItem = oldItem && categories.flatMap(c => c.items).find(it => String(it.id) === String(oldItem.id));
      const comparable = it => it && JSON.stringify({ ...it, imageFailed: false, imageGeneration: 0 });
      if (oldItem && comparable(oldItem) !== comparable(nextItem)) {
        this._sheetGeneration = (this._sheetGeneration || 0) + 1;
        this._setView({ showSheet: false, sheetIn: false, sheetItem: null, showBig: false });
        this._setTabHidden(false);
      }
      if (this.data.showSheet && this.data.sheetImageFailed) {
        this._setView({ sheetImageFailed: false, sheetImageAttempt: this.data.sheetImageAttempt + 1 });
      }
      this._itemMap = {};
      categories.forEach(c => c.items.forEach(it => { this._itemMap[it.id] = it; }));
      this._loadedMenuScope = scope;
      this._loadedMenuOwner = owner;
      this._catOffsets = [];
      const activeCat = categories.some(c => c.id === this.data.activeCat) ? this.data.activeCat : (categories[0] ? categories[0].id : '');
      this._setView({ categories, catalogVersion: r.version || null, previewReadonly: !!r.previewReadonly,
        catalogScoped: !!r.storeId, activeCat, loading: false }, () => {
        setTimeout(() => { if (generation === this._menuGeneration) { this._measureSections(); this._consumeRewardJump(); } }, 120);
      });
      if(this.data.searchOpen)this._applySearch(!background);
      return categories.length > 0;
    } catch (e) {
      if (generation !== this._menuGeneration || owner !== this._menuOwner()) return false;
      if (keepMenu) this._setView({ loading: false, refreshError: true });
      else {
        this._itemMap = {};
        this._catOffsets = [];
        this._setView({ categories: [], activeCat: '', catalogVersion: null, loading: false, loadError: true });
        if(this.data.searchOpen)this._applySearch();
      }
      return false;
    } finally { if (generation === this._menuGeneration) this._menuLoading = false; }
  },

  retryMenu() { return this._loadMenu(this.data.table ? this.data.table.id : null); },

  // 空购物车入口：菜单已加载时定位到商品，失败时重试，加载中给出反馈。
  async onBrowseMenu() {
    if(this.data.searchActive)this.closeSearch();
    if (this.data.loading) {
      require('../../utils/display-language').toast({ title: t('menu_loading'), icon: 'none' });
      return;
    }
    if (this.data.loadError || !this.data.categories.length) {
      const loaded = await this._loadMenu(this.data.table ? this.data.table.id : null);
      if (!loaded) return;
    }
    this.onCatTap({ currentTarget: { dataset: { id: this.data.categories[0].id } } });
    require('../../utils/display-language').toast({ title: t('menu_pick_hint'), icon: 'none' });
  },

  onCatTap(e) {
    const id = e.currentTarget.dataset.id;
    if (!this.data.categories.some(cat => cat.id === id)) return;
    this._spyLock = true;                       // 点分类 → 锁住滚动联动，避免跳动途中乱高亮
    clearTimeout(this._spyTimer);
    const target = 'cat-' + id;
    const navigate = () => {
      this._setView({ activeCat: id, scrollTo: target, railTo: 'rail-' + id });
      // 保留定位目标：长列表里定时清空 scroll-into-view 会打断跳转甚至回到顶部。
      this._spyTimer = setTimeout(() => { this._spyLock = false; }, 450);
    };
    // 手动滑走后再次点同一分类，也要重新触发定位；仅在下一次点击时重置。
    if (this.data.scrollTo === target) this._setView({ scrollTo: '' }, navigate);
    else navigate();
  },

  // 右侧商品区滚动 → 联动左侧分类高亮（scroll-spy）
  onProdsScroll(e) {
    if (this._spyLock) return;
    const st = e.detail.scrollTop;
    this._autoHideCart(st);
    const offs = this._catOffsets;
    if (!offs || !offs.length) { this._measureSections(); return; }
    let active = offs[0].id;
    const sh = e.detail.scrollHeight;
    if (this._prodsHeight > 0 && sh > this._prodsHeight && st + this._prodsHeight >= sh - 20) {
      active = offs[offs.length - 1].id;
    } else {
      // 分类标题进入可视区上 1/3（上限 180px）即切换左侧高亮，避免整屏已是下个分类仍滞留在上个分类。
      const lead = this._prodsHeight > 0 ? Math.min(180, Math.max(30, Math.round(this._prodsHeight * 0.28))) : 30;
      for (let i = 0; i < offs.length; i++) {
        if (st >= offs[i].top - lead) active = offs[i].id; else break;
      }
    }
    if (active && active !== this.data.activeCat) {
      this._setView({ activeCat: active, railTo: 'rail-' + active });
    }
  },

  // 购物车浮条：下滑收起 / 上滑冒出 / 接近顶部常驻
  _autoHideCart(st) {
    const moved=Math.abs(st-(this._lastST || 0))>2;this._lastST=st;
    if(this.data.cartPanelOpen || this.data.cartWalletOpen || !moved)return;
    clearTimeout(this._cartIdleTimer);
    if(!this.data.cartHidden)this._setView({cartHidden:true});
    this._cartIdleTimer=setTimeout(()=>{if(this._menuVisible!==false)this._setView({cartHidden:false});},800);
  },

  // 量一遍每个分类区块距顶位置（图片高度固定，量一次即可；滚动时按需补量）
  _measureSections() {
    const q = this.createSelectorQuery ? this.createSelectorQuery() : wx.createSelectorQuery();
    q.select('.prods').boundingClientRect();
    q.select('.prods').scrollOffset();
    q.selectAll('.catsec').boundingClientRect();
    q.exec(res => {
      const box = res[0], off = res[1], cats = res[2];
      if (!box || !cats || !cats.length) return;
      this._prodsHeight = box.height || 0;
      const base = box.top - off.scrollTop;
      this._catOffsets = cats.map(c => ({ id: (c.id || '').replace('cat-', ''), top: c.top - base }));
    });
  },

  // 打开规格弹层（记录商品位置 + 购物车图标位置，给飞入动画用）
  openSheet(e) {
    // 只从 dataset 拿 id 再查表：124 行每行都塞整个商品对象的话，
    // 光 dataset 就要多传几十 KB，列表首屏会明显卡（2026-07-31 优化）
    const item = this._itemMap && this._itemMap[e.currentTarget.dataset.pid];
    if (!item || (!item.is_available && !item.previewReadonly)) return;
    if (item.soldOut) { require('../../utils/display-language').toast({ title: t('menu_soldout_toast'), icon: 'none' }); return; }
    const generation=this._sheetGeneration=(this._sheetGeneration || 0)+1;
    const selected = {};
    (item.modifiers || []).forEach(g => {
      if (g.type === 'single' && g.options.length) selected[g.id] = [g.options[0].id];
      else selected[g.id] = [];
    });
    this._setTabHidden(true);   // 藏导航栏，弹层下半部分（温度/加入购物车）才点得到
    const cards = item.cardImages || [];
    const meta = this._sheetMeta(item);
    this._clearCutoutWatchdog();
    this._clearSheetImgRetry();
    this._setView({ showSheet: true, sheetItem: item, sheetImage: cards.length ? cards[0].url : item.img,
      sheetImageFailed: false, sheetImageAttempt: this.data.sheetImageAttempt + 1, sheetImageIndex: cards.length ? 0 : -1, selected, selectedMap: this._mapOf(selected), qty: 1, cartHidden: false,
      sheetScrollTop: 0, sheetWinWidth: safeWinWidth(), sheetOpenGen: generation,
      sheetDescExpanded: false, sheetCompact: false, sheetScrollAnim: false, sheetSelectedSummary: '', ...meta }, () => {
      this._calc();
      setTimeout(() => { if(generation===this._sheetGeneration)this._setView({ sheetIn: true }); }, 20);
      if (meta.sheetMorphEnabled && meta.sheetCutoutId && typeof setTimeout === 'function' && typeof wx !== 'undefined' && wx && typeof wx.getSystemInfoSync === 'function') {
        this._cutoutWatchTimer = setTimeout(() => {
          this._cutoutWatchTimer = null;
          if (generation === this._sheetGeneration && this.data.showSheet && !this.data.sheetCutoutLoaded && !this.data.sheetCutoutFailed) {
            this._setView({ sheetCutoutFailed: true });
          }
        }, 1500);
      }
    });
  },
  _clearCutoutWatchdog() {
    if (this._cutoutWatchTimer != null && typeof clearTimeout === 'function') {
      clearTimeout(this._cutoutWatchTimer);
    }
    this._cutoutWatchTimer = null;
  },
  _clearSheetImgRetry() {
    if (this._sheetImgRetryTimer != null && typeof clearTimeout === 'function') {
      clearTimeout(this._sheetImgRetryTimer);
    }
    this._sheetImgRetryTimer = null;
  },
  _sheetMeta(item) {
    if (!item) {
      return { sheetSummaryText: '', sheetHasIngBlock: false, sheetDescCollapsible: false, sheetHasMoreBelow: false, sheetMorphEnabled: false, sheetCutoutId: '', sheetCutoutPkg: 0, sheetCutoutFailed: false, sheetCutoutLoaded: false, sheetStaticUnframed: false, sheetImageMode: 'aspectFit' };
    }
    const notes = Array.isArray(item.tastingNotes) ? item.tastingNotes : [];
    const parts = [];
    if (notes.length) {
      parts.push(notes.map(n => (n.label ? n.label + '：' : '') + (n.value || '')).join(' / '));
    } else if (item.desc) {
      parts.push(String(item.desc).trim());
    }
    if (item.story) parts.push(String(item.story).trim());
    const sheetSummaryText = parts.filter(Boolean).join(' · ') || (item.flavorFamily ? String(item.flavorFamily).trim() : '');
    const sheetHasIngBlock = !!(item.flavorFamily || notes.length || item.desc || item.story);
    const sheetDescCollapsible = sheetSummaryText.length > 36 || notes.length > 1 || !!(item.desc && item.story) || !!(item.flavorFamily && (notes.length || item.desc || item.story));
    const hasOptions = Array.isArray(item.modifiers) && item.modifiers.some(g => g && (g.type === 'multi' || !g.required || (Array.isArray(g.options) && g.options.length > 1)));
    const cards = Array.isArray(item.cardImages) ? item.cardImages : [];
    const baseImg = cards.length ? cards[0].url : (item.img || '');
    const pkg = SHEET_CUTOUT_IDS[String(item.id)] || 0;
    const useCutout = hasOptions && cards.length <= 1 && pkg > 0 && (!baseImg || /^https:\/\/cdn\.example\.invalid\//.test(baseImg));
    const unframed = !hasOptions && (cards.length > 1 || !!SHEET_STATIC_UNFRAMED_IDS[String(item.id)]);
    const sheetImageMode = (!hasOptions && cards.length <= 1 && !!SHEET_STATIC_UNFRAMED_IDS[String(item.id)]) ? 'aspectFill' : 'aspectFit';
    return { sheetSummaryText, sheetHasIngBlock, sheetDescCollapsible, sheetHasMoreBelow: hasOptions, sheetMorphEnabled: hasOptions, sheetCutoutId: useCutout ? String(item.id) : '', sheetCutoutPkg: useCutout ? pkg : 0, sheetCutoutFailed: false, sheetCutoutLoaded: false, sheetStaticUnframed: unframed, sheetImageMode };
  },
  toggleSheetDesc() {
    this._setView({ sheetDescExpanded: !this.data.sheetDescExpanded });
  },
  scrollSheetToSpecs() {
    if (!this.data.sheetMorphEnabled) return;
    const target = Math.round(612 * (this.data.sheetWinWidth || 390) / 750);
    const next = this.data.sheetScrollTop === target ? target + 1 : target;
    this._setView({ sheetScrollAnim: true, sheetScrollTop: next });
  },
  onSheetTouchStart() {
    if (this.data.sheetScrollAnim) this._setView({ sheetScrollAnim: false });
  },
  onSheetCompactChange(detail) {
    const compact = !!(detail && detail.compact);
    if (this.data.sheetCompact !== compact) this._setView({ sheetCompact: compact });
  },
  closeSheet() {
    const generation=this._sheetGeneration=(this._sheetGeneration || 0)+1;
    this._clearCutoutWatchdog();
    this._clearSheetImgRetry();
    this._setView({ sheetIn: false });
    setTimeout(() => { if(generation===this._sheetGeneration)this._setView({ showSheet: false, sheetItem: null }); }, 280);
    this._setTabHidden(false);  // 取消 → 恢复导航栏
    this._scheduleVoucherBubble(1400);
  },
  noop() {},
  _consumeRewardJump() {
    const store = require('../../utils/reward-wallet-store');
    if (!store || typeof store.peekPendingMenuJump !== 'function') return;
    const jump = store.peekPendingMenuJump();
    if (!jump || !this.data.categories || !this.data.categories.length) return;
    store.consumePendingMenuJump();
    let foundItem = this._itemMap && this._itemMap[String(jump.menuId)];
    let foundCat = null;
    for (const cat of this.data.categories) {
      const hit = (cat.items || []).find(it =>
        (foundItem && String(it.id) === String(foundItem.id)) ||
        it.cn === jump.zh || it.name === jump.zh ||
        it.name_en === jump.en || it.en === jump.en
      );
      if (hit) { foundItem = hit; foundCat = cat; break; }
    }
    if (!foundItem) return;
    if (foundCat) {
      this._spyLock = true;
      clearTimeout(this._spyTimer);
      this._setView({ activeCat: foundCat.id, scrollTo: 'pc-' + foundItem.id, railTo: 'rail-' + foundCat.id });
      this._spyTimer = setTimeout(() => { this._spyLock = false; }, 520);
    }
    setTimeout(() => {
      if (this._menuDetached) return;
      this.openSheet({ currentTarget: { dataset: { pid: foundItem.id } } });
    }, 180);
  },
  _clearVoucherBubble() {
    clearTimeout(this._vbWaitTimer);
    clearTimeout(this._vbInTimer);
    clearTimeout(this._vbHoldTimer);
    clearTimeout(this._vbOutTimer);
    if (this.data.voucherBubble && this.data.voucherBubble.mounted) {
      this.setData({ voucherBubble: { mounted: false, visible: false, src: '', alt: '' } });
    }
  },
  _scheduleVoucherBubble(delayMs = 1800) {
    this._clearVoucherBubble();
    const store = require('../../utils/reward-wallet-store');
    if (!store || typeof store.getBubbleKind !== 'function' || !store.getBubbleKind()) return;
    this._vbWaitTimer = setTimeout(() => {
      if (!this._menuVisible || this._menuDetached) return;
      if (this.data.loading || this.data.showSheet || this.data.cartPanelOpen || this.data.cartWalletOpen || this.data.searchOpen || this.data.cartHidden) {
        this._scheduleVoucherBubble(5000);
        return;
      }
      const store = require('../../utils/reward-wallet-store');
      if (!store || typeof store.getBubbleKind !== 'function') return;
      const kind = store.getBubbleKind();
      if (!kind) return;
      const en = this.data.lang === 'en';
      const src = '/packages/rewards/assets/bubble-' + kind + '-' + (en ? 'en' : 'zh') + '.svg';
      const alt = kind === 'drinks' ? (en ? 'Drink voucher!' : '饮品券可用！') : (en ? 'Food voucher!' : '食品券可用！');
      this.setData({ voucherBubble: { mounted: true, visible: false, src, alt } });
      this._vbInTimer = setTimeout(() => {
        if (!this._menuVisible || this._menuDetached) return;
        this.setData({ 'voucherBubble.visible': true });
      }, 32);
      this._vbHoldTimer = setTimeout(() => {
        if (this._menuDetached) return;
        this.setData({ 'voucherBubble.visible': false });
        this._vbOutTimer = setTimeout(() => {
          if (this._menuDetached) return;
          this.setData({ 'voucherBubble.mounted': false });
          if (this._menuVisible) {
            this._scheduleVoucherBubble(24000 + Math.round(Math.random() * 8000));
          }
        }, 380);
      }, 4600);
    }, delayMs);
  },
  onVoucherBubbleTap() {
    this._clearVoucherBubble();
    const hasItems = this.data.takeawayMode
      ? !!(getTakeawayCart() && getTakeawayCart().count())
      : !!cart.count();
    if (!hasItems) { this.goCart(); return; }
    wx.navigateTo({ url: '/packages/rewards/pages/shop/index?scene=wallet' });
  },
  closeCartWallet() {
    if (!this.data.cartWalletOpen) return;
    clearTimeout(this._walletCloseTimer);
    this.setData({ cartWalletOpen: false });
    this._setTabHidden(false);
    this._walletCloseTimer = setTimeout(() => {
      if (!this.data.cartWalletOpen && !this._menuDetached) this.setData({ cartWalletMounted: false });
    }, 340);
  },
  onCartVoucherUse() {
    this.closeCartWallet();
    setTimeout(() => { if (!this._menuDetached) this._consumeRewardJump(); }, 220);
  },

  selectCardImage(e) {
    const index = Number(e.currentTarget.dataset.index);
    const cards = (this.data.sheetItem && this.data.sheetItem.cardImages) || [];
    if (!Number.isInteger(index) || !cards[index]) return;
    this._setView({ sheetImage: cards[index].url, sheetImageIndex: index, sheetImageFailed: false, sheetImageAttempt: this.data.sheetImageAttempt + 1, sheetCutoutId: '', sheetCutoutPkg: 0 });
  },
  onSheetCutoutLoad() {
    this._clearCutoutWatchdog();
    if (!this.data.sheetCutoutLoaded) this._setView({ sheetCutoutLoaded: true });
  },
  onSheetCutoutError() {
    this._clearCutoutWatchdog();
    if (!this.data.sheetCutoutFailed) this._setView({ sheetCutoutFailed: true });
  },
  onCardImageError(e) {
    if (e.currentTarget.dataset.src !== this.data.sheetImage || Number(e.currentTarget.dataset.attempt) !== this.data.sheetImageAttempt) return;
    this._setView({ sheetImageFailed: true });
    const src = this.data.sheetImage;
    if (src && /^https:\/\/cdn\.example\.invalid\//.test(src) && typeof setTimeout === 'function' && typeof wx !== 'undefined' && wx && typeof wx.getSystemInfoSync === 'function') {
      this._autoImgRetries = this._autoImgRetries || Object.create(null);
      if ((this._autoImgRetries[src] || 0) < 1) {
        this._autoImgRetries[src] = (this._autoImgRetries[src] || 0) + 1;
        const gen = this._sheetGeneration;
        this._clearSheetImgRetry();
        this._sheetImgRetryTimer = setTimeout(() => {
          this._sheetImgRetryTimer = null;
          if (gen === this._sheetGeneration && this.data.sheetImage === src && this.data.sheetImageFailed) {
            this.retryCardImage();
          }
        }, 350);
      }
    }
  },

  retryCardImage() {
    if (this.data.sheetImageFailed) this._setView({ sheetImageFailed: false, sheetImageAttempt: this.data.sheetImageAttempt + 1 });
  },

  // 点详情大图 → 自建全屏大图（wx.previewImage 不支持包内本地图，会一直转圈，故自己做）
  previewImg() {
    const hasCutout = !!(this.data.sheetMorphEnabled && this.data.sheetCutoutId && !this.data.sheetCutoutFailed);
    if (!this.data.sheetItem || (!hasCutout && (!this.data.sheetImage || this.data.sheetImageFailed))) return;
    this._setView({ showBig: true, bigImg: this.data.sheetImage });
  },
  closeBig() { this._setView({ showBig: false }); },

  onOptionTap(e) {
    if(this._adding)return;
    const { group, option, type } = e.currentTarget.dataset;
    const sel = { ...this.data.selected };
    if (type === 'single') sel[group] = [option];
    else {
      const arr = sel[group] ? sel[group].slice() : [];
      const i = arr.indexOf(option);
      if (i >= 0) arr.splice(i, 1); else arr.push(option);
      sel[group] = arr;
    }
    this._setView({ selected: sel, selectedMap: this._mapOf(sel) }, this._calc);
  },
  plus() { if (PAYMENT_PILOT || this._adding) return; this._setView({ qty: this.data.qty + 1 }, this._calc); },
  minus() { if (!this._adding && this.data.qty > 1) this._setView({ qty: this.data.qty - 1 }, this._calc); },
  _calc() {
    const item = this.data.sheetItem; if (!item) return;
    let add = 0;
    const pickedNames = [];
    (item.modifiers || []).forEach(g => (this.data.selected[g.id] || []).forEach(oid => {
      const o = g.options.find(x => x.id === oid);
      if (o) {
        add += o.price;
        if (o.name) pickedNames.push(o.name);
      }
    }));
    const unitPrice = (Math.round(item.price * 100) + Math.round(add * 100)) / 100;
    this._setView({
      sheetUnitPrice: unitPrice,
      sheetPrice: Math.round(unitPrice * 100) * this.data.qty / 100,
      sheetSelectedSummary: pickedNames.join(' / ')
    });
  },

  confirmAdd() { if (LOGIN_PILOT || this._adding) return;
    const item = this.data.sheetItem;
    const draft=!!FORMAL_CHECKOUT && !PAYMENT_PILOT && item && item.draftSelectable===true;
    if (!item || (!draft && (item.previewReadonly || item.orderable === false)) || !item.is_available || item.soldOut) {
      require('../../utils/display-language').toast({ title: t('menu_preview_readonly'), icon: 'none' });
      return;
    }
    const modifiers = [];
    for (const g of item.modifiers) {
      const picked = this.data.selected[g.id] || [];
      if (g.required && !picked.length) { wx.showToast({ title: t('sheet_pick') + g.name, icon: 'none' }); return; }
      picked.forEach(oid => {
        const o = g.options.find(x => x.id === oid);
        // groupId 是给下单用的（api/order.js 靠它挑出温度回传后端），group 是显示名会被 i18n 翻译，认不得
        if (o) modifiers.push({ group: g.name, groupId: g.id, optionId: o.id, optionName: o.name, price: o.price });
      });
    }
    const img = item.img, name = item.name;
    const generation=this._sheetGeneration;
    this._adding=true;this._setView({adding:true});
    let optimistic=false;
    const animate=()=>{
      this._setView({ sheetIn:false });
      setTimeout(()=>{if(generation===this._sheetGeneration)this._setView({showSheet:false,sheetItem:null});},260);
      this._flyToCart(img,name,optimistic);
    };
    const finish=value=>{
      if(value===false || generation!==this._sheetGeneration || this._menuVisible===false)return;
      if(!optimistic)animate();
    };
    const release=()=>{this._adding=false;if(!this._menuDetached){this._setView({adding:false});if(optimistic)this._refreshCart(false);}};
    let asynchronous=false;
    try {
      const line={menuItemId:item.id,name,basePrice:item.price,img,modifiers,qty:this.data.qty};
      const tc = this.data.takeawayMode ? getTakeawayCart() : null;
      const added=tc ? tc.add(line) : cart.add(line);
      optimistic=!this.data.takeawayMode && !!(cart.presentation && cart.presentation().syncing);
      if(optimistic){this._refreshCart(false);animate();}
      if(added && typeof added.then==='function'){asynchronous=true;return added.then(finish).finally(release);}
      return finish(added);
    } finally {if(!asynchronous)release();}
  },

  _nextImageAttempt() { return this._imageAttempt = (this._imageAttempt || 0) + 1; },

  onImageError(e) {
    const { pid, src, generation } = e.currentTarget.dataset;
    const item = this._itemMap && this._itemMap[pid];
    if (!item || src !== item.img || Number(generation) !== item.imageGeneration || item.imageFailed) return;
    this._setImageFailed(pid, true);
  },
  retryImage(e) {
    const id = e.currentTarget.dataset.pid;
    const item = this._itemMap && this._itemMap[id];
    if (item && item.imageFailed) this._setImageFailed(id, false);
  },
  _setImageFailed(id, failed) {
    // Remove/recreate the image node, never destroy its canonical URL or add cache-busters.
    // One attempt per explicit tap or successful menu refresh; no error-triggered retry loop.
    this._itemMap[id].imageFailed = failed;
    if (!failed) this._itemMap[id].imageGeneration = this._nextImageAttempt();
    const update = {};
    this.data.categories.forEach((c, ci) => c.items.forEach((it, ii) => {
      if (String(it.id) === String(id)) {
        update[`categories[${ci}].items[${ii}].imageFailed`] = failed;
        update[`categories[${ci}].items[${ii}].imageGeneration`] = this._itemMap[id].imageGeneration;
      }
    }));
    this._setView(update);
    if(this.data.searchActive)this._applySearch(false);
  },

  // 加购：商品图先弹出现，再带弧线飞进购物车图标
  _flyToCart(img, name, syncing=false) {
    const q = this.createSelectorQuery ? this.createSelectorQuery() : wx.createSelectorQuery();
    q.select('#cartIcon').boundingClientRect();
    q.exec(res => {
      if(this._menuDetached)return;
      const ci = res[0];
      const sys = (wx.getWindowInfo ? wx.getWindowInfo() : wx.getSystemInfoSync());
      const W = sys.windowWidth, H = sys.windowHeight;
      const x0 = W / 2 - 45, y0 = H * 0.36;
      if (!ci) { this._afterAdd(name,syncing); return; }
      const ex = ci.left + ci.width / 2 - 12;
      const ey = ci.top + ci.height / 2 - 12;
      this._setView({ fly: { show: true, img, x0, y0, dx: 0, dy: 0, pop: false, move: false } });
      setTimeout(() => {if(!this._menuDetached)this._setView({ 'fly.pop': true });}, 20);                                       // 弹出现
      setTimeout(() => {if(!this._menuDetached)this._setView({ 'fly.move': true, 'fly.dx': ex - x0, 'fly.dy': ey - y0 });}, 270); // 弧线飞入
      setTimeout(() => { if(this._menuDetached)return;this._setView({ fly: { show: false } });if(this._menuVisible!==false)this._afterAdd(name,syncing); }, 930);
    });
  },
  _afterAdd(name,syncing=false) {
    wx.vibrateShort({ type: 'light' });
    if(!this.data.showSheet || !this.data.sheetIn)this._setTabHidden(false);
    this._refreshCart(true);               // 角标跳动 + 金额滚动
    this._setView({ cartPulse: false });
    setTimeout(() => this._setView({ cartPulse: true }), 10);
    setTimeout(() => this._setView({ cartPulse: false }), 520);
    if(!syncing)wx.showToast({ title: name + ' · ' + t('recommend_added'), icon: 'none' });
  },

  _refreshCart(animate) {
    const tc = this.data.takeawayMode ? getTakeawayCart() : null;
    const view=tc ? tc.presentation() : (cart.presentation?cart.presentation():{count:cart.count(),total:cart.total(),syncing:false});
    const grouponApi = require('../../api/groupon');
    const grouponCoupons = this.data.takeawayMode ? grouponApi.takeawayAttachedList() : grouponApi.attachedList();
    const newCount = view.count, newTotal = view.total;
    const patch = {cartCount:newCount, cartTotalNum:newTotal, cartSyncing:view.syncing,
      grouponCoupons, grouponCount: grouponCoupons.length,
      draftPending:view.draftPending, fulfillmentNotice:view.fulfillmentNotice || ''};
    if (animate) {
      patch.badgePop = false;
      setTimeout(() => this._setView({ badgePop: true }), 10);
      setTimeout(() => this._setView({ badgePop: false }), 440);
      this._rollTotal(this.data.cartTotalNum, newTotal);
    } else {
      if (this._rollTimer != null) clearInterval(this._rollTimer);
      patch.cartTotal = yuan(newTotal);
    }
    this._setView(patch);
    this._maybePromptExpiredRecovery();
  },
  _maybePromptExpiredRecovery() {
    if (this.data.takeawayMode || !this._menuVisible || this._menuDetached || this.data.checkoutBusy || this.data.checkoutNavigating) return false;
    if (!cart.promptExpiredRecovery) return false;
    return cart.promptExpiredRecovery(() => {
      if (this.data.cartPanelOpen && this.closeCartPanel) this.closeCartPanel();
      else if (this.data.inlineCheckout && this.onInlineBack) this.onInlineBack({ detail: { force: true } });
    });
  },

  // 数字滚动
  _rollTotal(from, to) {
    clearInterval(this._rollTimer);
    const steps = 16; let i = 0;
    this._rollTimer = setInterval(() => {
      i++;
      const v = i === steps ? to : from + (to - from) * (i / steps);
      this._setView({ cartTotal: yuan(v) });
      if (i >= steps) clearInterval(this._rollTimer);
    }, 25);
  },

  goCart() { if (LOGIN_PILOT) return; if ((cart.presentation?cart.presentation().count:cart.count()) === 0) { require('../../utils/display-language').toast({ title: '购物车是空的', icon: 'none' }); return; } wx.navigateTo({ url: '/pages/cart/cart' }); },
  // 本桌已点汇总（同桌其他人点的也算，所以每次显示都重拉）
  _loadRoundBar() { if (LOGIN_PILOT) return;
    if (this.data.takeawayMode || PAYMENT_PILOT || FORMAL_CHECKOUT) { this._setView({roundBar:''});return; }
    const tb = getApp().globalData.table;
    if (!tb) { this._setView({ roundBar: '' }); return; }
    require('../../api/table').getRound(tb.id).then(r => {
      const { yuan } = require('../../utils/format');
      this._setView({
        roundBar: r.itemCount > 0 ? t('tt_bar', { n: r.itemCount, a: yuan(r.total) }) : ''
      });
    }).catch(() => this._setView({ roundBar: '' }));   // 拉不到就不显示，别打扰点单
  },

  goTableTab() { if (LOGIN_PILOT || PAYMENT_PILOT || FORMAL_CHECKOUT) return; wx.navigateTo({ url: '/pages/tabletab/tabletab' }); },

  // 桌台服务（需登录 + 有桌号；扫桌台码进来天然满足）
  onService() { if (LOGIN_PILOT) return;
    if (!isLoggedIn()) { this._setView({ showLogin: true }); this._setTabHidden(true); return; }
    wx.navigateTo({ url: '/pages/service/service' });
  },
  _loadMenuAnnouncements() {
    let fetchPromise = Promise.resolve(null);
    try {
      const announcementsApi = require('../../api/announcements');
      if (announcementsApi && typeof announcementsApi.getAnnouncements === 'function') {
        fetchPromise = announcementsApi.getAnnouncements();
      }
    } catch (_) {
      return;
    }
    fetchPromise.then(payload => {
      if (this._menuDetached || !this._menuVisible) return;
      if (!payload || !Array.isArray(payload.menu_bars)) return;
      const bars = payload.menu_bars;
      this._menuNoticeIndex = 0;
      if (this._menuNoticeTimer != null) {
        clearInterval(this._menuNoticeTimer);
        this._menuNoticeTimer = null;
      }
      this._setView({
        menuAnnouncements: bars,
        activeMenuNotice: bars[0] || null
      });
      if (bars.length > 1 && !this.data.menuNoticeDismissed) {
        this._menuNoticeTimer = setInterval(() => {
          if (!this._menuVisible || this.data.menuNoticeDismissed || !this.data.menuAnnouncements.length) return;
          this._menuNoticeIndex = ((this._menuNoticeIndex || 0) + 1) % this.data.menuAnnouncements.length;
          this._setView({ activeMenuNotice: this.data.menuAnnouncements[this._menuNoticeIndex] });
        }, 5000);
      }
    });
  },
  onMenuNoticeTap() {
    const notice = this.data.activeMenuNotice;
    if (!notice) return;
    if (notice.body || notice.body_en) {
      this._setView({ menuNoticeDetail: notice });
      return;
    }
    if (notice.action === 'shop' && !this.data.loginPilot) {
      wx.navigateTo({ url: '/packages/rewards/pages/shop/index' });
    }
  },
  onMenuNoticeAction() {
    const notice = this.data.menuNoticeDetail;
    this._setView({ menuNoticeDetail: null });
    if (notice && notice.action === 'shop' && !this.data.loginPilot) {
      wx.navigateTo({ url: '/packages/rewards/pages/shop/index' });
    }
  },
  closeMenuNoticeDetail() {
    this._setView({ menuNoticeDetail: null });
  },
  dismissMenuNotice() {
    if (this._menuNoticeTimer != null) {
      clearInterval(this._menuNoticeTimer);
      this._menuNoticeTimer = null;
    }
    this._setView({ menuNoticeDismissed: true, menuNoticeDetail: null });
  },
  onUnload() { clearTimeout(this._panelCloseTimer);if(this._unsubscribePanelCart)this._unsubscribePanelCart();this._menuDetached=true;this.onHide();this._menuGeneration=(this._menuGeneration || 0)+1; this._menuLoading=false; this._sheetGeneration=(this._sheetGeneration || 0)+1;clearInterval(this._rollTimer);if(this._menuNoticeTimer!=null){clearInterval(this._menuNoticeTimer);this._menuNoticeTimer=null;} clearTimeout(this._spyTimer); },
  ...require('../../utils/menu-cart-panel')
};
