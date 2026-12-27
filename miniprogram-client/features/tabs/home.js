const { LOGIN_PILOT, MEMBER_POINTS_PREVIEW } = require('../../config');
const tabNavigation = require('../../utils/tab-navigation');
const app = getApp();
const menuApi = require('../../api/menu');
const { isLoggedIn } = require('../../utils/auth');

module.exports = {
  data: { pointsPreview: !!MEMBER_POINTS_PREVIEW, loginPilot: !!LOGIN_PILOT,
    table: null,
    recommends: [],
    recommendItem: null,
    showLogin: false,
    showTeamNotice: false,
    noticePosters: null,
    showWallet:false,
    showWifiSheet: false,
    posterErr: false   // 海报还没放时显示文字兜底
  },

  onPosterError() { this.setData({ posterErr: true }); },
  refreshLanguage() {
    const i18n = require('../../utils/i18n');
    const en = i18n.isEn();
    const recommends = this.data.recommends.map(item => ({ ...item, ...(item.localizedCopy || {})[en ? 'en' : 'zh'],
      name: en ? (item.name_en || item.name_cn || item.name) : (item.name_cn || item.cn || item.name),
      en: en ? (item.name_cn || item.cn || '') : (item.name_en || ''),
      unitLabel: require('../../utils/format').unitLabel(item.unit, en),
      portionOptions: (item.portionOptions || []).map(option => ({ ...option,
        label: en ? (option.id === 'half' ? 'Half' : 'Full') : (option.id === 'half' ? '半份' : '一份') }))
    }));
    return new Promise(resolve => this.setData({ lang: i18n.getLang(), t: i18n.DICT[i18n.getLang()],
      table: app.globalData.table, recommends }, resolve));
  },

  preload() { return this._load(); },
  onShow({ refresh = true } = {}) {
    this._visible = true;
    require('../../utils/i18n').applyI18n(this);
    if (this._notifyTabBar) this._notifyTabBar({ selected: 0, hidden: false });
    else if (this.getTabBar && this.getTabBar()) this.getTabBar().setData({ selected: 0, hidden: false });
    this.setData({ table: app.globalData.table });
    require('../../utils/scanned-opening-follower').start(this, {
      visible: () => this._visible,
      table: app.globalData.table,
      onTable: () => this.setData({ table: app.globalData.table })
    });
    if (refresh || !this._hasMenu) this._load();
    if(app.globalData.teamNoticePending){
      app.globalData.teamNoticePending=false;
      this._openPendingTeamNotice();
      return;
    }
    if(this.data.showTeamNotice){this._tab(true);return;}
    this._promptJoin();
  },
  _openPendingTeamNotice(){
    const seq = this._noticeSeq = (this._noticeSeq || 0) + 1;
    let fetchPromise = Promise.resolve(null);
    try {
      const announcementsApi = require('../../api/announcements');
      if (announcementsApi && typeof announcementsApi.getAnnouncements === 'function') {
        fetchPromise = announcementsApi.getAnnouncements();
      }
    } catch (_) {
      fetchPromise = Promise.resolve(null);
    }
    fetchPromise.then(payload => {
      if (seq !== this._noticeSeq || this._visible === false) return;
      if (payload && Array.isArray(payload.popups)) {
        if (!payload.popups.length) {
          this.setData({ showTeamNotice: false, noticePosters: [] });
          this._tab(false);
          this._promptJoin();
          return;
        }
        this.setData({ noticePosters: payload.popups, showTeamNotice: true });
        this._tab(true);
        return;
      }
      this.setData({ noticePosters: null, showTeamNotice: true });
      this._tab(true);
    });
  },
  closeTeamNotice(){
    this.setData({showTeamNotice:false});
    this._tab(false);
    this._promptJoin();
  },
  openShopFromNotice(){
    this.setData({showTeamNotice:false});
    this._tab(false);
    if(!this.data.loginPilot)this.openShop();
  },
  openMenuFromNotice(){
    this.setData({showTeamNotice:false});
    this._tab(false);
    this.goMenu();
  },
  _promptJoin(){
    // 扫品牌码进来 + 未登录 → 弹注册浮层（只弹一次，可关）
    if (!isLoggedIn() && app.globalData.entry === 'brand' && !this._prompted) {
      this._prompted = true;
      this.setData({ showLogin: true });
      this._tab(true);
    }
  },
  _tab(hidden) {
    if (this._notifyTabBar) { this._notifyTabBar({ hidden }); return; }
    if (this.triggerEvent) { this.triggerEvent('tabbar', { hidden }); return; }
    const tb = this.getTabBar && this.getTabBar();
    if (tb) tb.setData({ hidden });
  },
  onLoginOk() { this.setData({ showLogin: false }); this._tab(false); this._load(); if(this.triggerEvent)this.triggerEvent('accountready'); },
  onLoginClose() { this.setData({ showLogin: false }); this._tab(false); },
  onHide() {
    this._visible = false;
    require('../../utils/scanned-opening-follower').stop(this);
    this._loadGeneration = (this._loadGeneration || 0) + 1;
    this.setData({ recommendItem:null, showWallet:false, showWifiSheet:false });
    this._tab(false);
  },
  onUnload() { require('../../utils/scanned-opening-follower').stop(this); this._loadGeneration = (this._loadGeneration || 0) + 1; },

  async _load() {
    const generation = this._loadGeneration = (this._loadGeneration || 0) + 1;
    try {
      const tableId = app.globalData.table ? app.globalData.table.id : '';
      const menu = await menuApi.getMenu(tableId);
      if (generation !== this._loadGeneration) return;
      this._hasMenu = true;
      const items = [];
      (menu.categories || []).forEach(c => (c.items || []).forEach(it => {
        if (it.is_available) items.push(it);
      }));
      this.setData({ featured: items[0] || null, recommends: items.slice(1, 5) });
    } catch (e) {
      if (generation !== this._loadGeneration) return;
      if (require('../../config').CATALOG_STORE_ID) this.setData({ featured: null, recommends: [] });
    }
  },

  openRecommend(e) {
    const item = this.data.recommends.find(it => String(it.id) === String(e.currentTarget.dataset.pid));
    if (!item || this.data.recommendItem || this.data.showLogin || this.data.showTeamNotice || this._visible === false) return;
    this.setData({ recommendItem: item });
    this._tab(true);
  },
  closeRecommend() { this.setData({ recommendItem: null }); this._tab(!!this.data.showLogin); },

  // 堂食入口：回到堂食模式（外带购物车原样保留，两套车互不干扰）。
  goMenu() { const tc = require('../../utils/takeaway-cart'); if (tc && tc.exit) tc.exit(); tabNavigation.switchTab({ url: '/pages/menu/menu' }); },
  // 外带自提入口：不扫码、独立购物车。已入座时只轻提示一句，不打断点单。
  openTakeaway() {
    if (this.data.loginPilot) return;
    if (app.globalData.table || this.data.table) app.globalData.takeawayAwayNotice = true;
    const tc = require('../../utils/takeaway-cart');
    if (tc && tc.enter) tc.enter();
    tabNavigation.switchTab({ url: '/pages/menu/menu' });
  },
  openShop() { if(this.data.showWallet)this.closeWallet(); wx.navigateTo({url:'/packages/rewards/pages/shop/index'}); },
  openWallet() { this.setData({showWallet:true}); this._tab(true); },
  onWalletClosing() { this._tab(false); },
  closeWallet() { this.setData({showWallet:false}); this._tab(false); },
  onWifiSheetChange(e) {
    const open = !!(e && e.detail && e.detail.open);
    this.setData({ showWifiSheet: open });
    this._tab(open || !!this.data.showLogin || !!this.data.showTeamNotice || !!this.data.showWallet || !!this.data.recommendItem);
  },
  goPoints() { if (LOGIN_PILOT && !MEMBER_POINTS_PREVIEW) return; this.triggerEvent('pointshistory'); },
  goScan() { if (LOGIN_PILOT) return; wx.navigateTo({ url: '/pages/scan/scan' }); }
};
