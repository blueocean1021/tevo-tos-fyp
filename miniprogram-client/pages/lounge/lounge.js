const { LOGIN_PILOT } = require('../../config');
const { TABS, TAB_BAR_KEYS = TABS } = require('../../utils/tab-navigation');
const { isLoggedIn, getToken } = require('../../utils/auth');

const NAVIGATION_COLORS = {
  home: { backgroundColor: '#902826', frontColor: '#ffffff' },
  menu: { backgroundColor: '#F1EBDE', frontColor: '#000000' },
  shop: { backgroundColor: '#F4F1EA', frontColor: '#000000' },
  member: { backgroundColor: '#F0E7D5', frontColor: '#000000' }
};

Page({
  data: { activeTab: 'home', mounted: {}, foreground: false, showMemberLogin: false, tabHidden: false, contentTop: 0 },
  onLoad(options = {}) {
    this._readyTabs = {};
    this._openPointsOnMember = false;
    this._startupReady = false;
    this._unsubscribeData = require('../../utils/request').subscribeDisplayChanges(() => {
      if (this._startupReady && this.data.foreground) this._preloadTabs();
    });
    this._updateSafeTop();
    const requested = LOGIN_PILOT && ['orders', 'shop'].includes(options.tab) ? 'menu' : TABS.includes(options.tab) ? options.tab : 'home';
    const tab = requested === 'member' && !isLoggedIn() ? 'menu' : requested;
    this._pendingTab = tab;
    this.setData({ activeTab: tab, mounted: { [tab]: true } });
    if (requested !== tab) this.selectTab(requested);
  },
  onShow() {
    if (this.data.activeTab === 'member' && !isLoggedIn()) this.selectTab('member');
    this.setData({ foreground: true });
    this._navigationTab = null;
    this._syncNavigationBar(0);
    if (this._startupReady) this._preloadTabs();
    clearInterval(this._preloadTimer);
    this._preloadTimer = setInterval(() => this._preloadTabs(), 30000);
    const recovery = getApp().globalData.sessionRecovery;
    const token = getToken();
    if (recovery) recovery.then(() => {
      if (this._startupReady && this.data.foreground && token !== getToken()) this._preloadTabs();
    });
  },
  _updateSafeTop() {
    const { statusBarHeight } = wx.getWindowInfo();
    const capsule = wx.getMenuButtonBoundingClientRect();
    // Only reserve the system controls, not a second title bar.
    this.setData({ contentTop: Math.max(statusBarHeight, capsule.bottom) + 8 });
  },
  onResize() { this._updateSafeTop(); },
  onHide() { clearInterval(this._preloadTimer); this.setData({ foreground: false }); },
  onUnload() { this.onHide(); this._unsubscribeData(); },
  onReady() {
    this._syncTabBar();
    this._startupReady = true;
    this._preloadTabs();
  },
  _preloadPanel(tab) {
    if (!this._readyTabs[tab] || !this.data.mounted[tab]) return;
    const panel = this.selectComponent('#' + tab + '-panel');
    return panel && panel.preload ? panel.preload() : undefined;
  },
  _preloadTabs() {
    if (!this.data.foreground) return;
    const loggedIn = isLoggedIn();
    if (!loggedIn && this.data.activeTab === 'member') this.selectTab('member');
    // Prepare the other panes after the first page is visible; keep animations
    // and cart/table polling tied to the pane the customer is actually viewing.
    this.setData({ 'mounted.home': true, 'mounted.menu': true,
      'mounted.shop': !LOGIN_PILOT, 'mounted.member': loggedIn });
    return Promise.allSettled(TABS.map(tab => this._preloadPanel(tab)));
  },
  onAccountReady() { this._preloadTabs(); },
  playLanguageTransition() {
    return this.selectComponent('#language-parade')?.play() || null;
  },
  refreshLanguage() {
    const bar = this.selectComponent('#main-tabs');
    if (bar) bar.refreshLanguage();
    return Promise.all(TABS.map(tab => {
      const panel = this.selectComponent('#' + tab + '-panel');
      return panel && panel.refreshLanguage();
    }));
  },
  onHomePoints() {
    if (this.data.activeTab !== 'home') return;
    this._openPointsOnMember = true;
    this.selectTab('member');
  },
  selectTab(tab) {
    if (LOGIN_PILOT && ['orders', 'shop'].includes(tab)) return;
    if (!TABS.includes(tab)) return;
    if (tab !== 'member') this._openPointsOnMember = false;
    if (tab === 'member' && !isLoggedIn()) {
      // Do not mount the account pane until login completes, including deep links.
      const previous = this.data.activeTab === 'member' ? 'menu' : this.data.activeTab;
      this._pendingTab = previous;
      delete this._readyTabs.member;
      this._tabHidden = false;
      this.setData({ activeTab: previous, ['mounted.' + previous]: true,
        'mounted.member': false, showMemberLogin: true }, () => this._syncTabBar());
      return;
    }
    this.setData({ showMemberLogin: false });
    this._pendingTab = tab;
    if (!this.data.mounted[tab]) {
      // Keep the previous pane visible until the new component has rendered.
      this.setData({ ['mounted.' + tab]: true });
    } else if (this._readyTabs[tab]) this._commitTab(tab);
  },
  onPanelReady(event) {
    const tab = event.currentTarget.dataset.tab;
    this._readyTabs[tab] = true;
    if (tab === this._pendingTab) this._commitTab(tab);
    if (this._startupReady && this.data.foreground) this._preloadPanel(tab);
  },
  _commitTab(tab) {
    if (tab === 'member' && !isLoggedIn()) { this.selectTab(tab); return; }
    if (tab === this.data.activeTab) { this._syncTabBar(); return; }
    if (tab !== this.data.activeTab) this._tabHidden = false;
    this.setData({ activeTab: tab }, () => {
      this._syncTabBar();
      if (tab === 'member' && this._openPointsOnMember && this.data.activeTab === 'member') {
        this._openPointsOnMember = false;
        const panel = this.selectComponent('#member-panel');
        if (panel) panel.goPointsHistory();
      }
    });
  },
  _syncNavigationBar(duration = 220) {
    const tab = this.data.activeTab;
    if (this._navigationTab === tab) return;
    this._navigationTab = tab;
    wx.setNavigationBarColor({
      ...NAVIGATION_COLORS[tab],
      animation: { duration, timingFunc: 'easeInOut' }
    });
  },
  _syncTabBar() {
    this._syncNavigationBar();
    const hidden = !!this._tabHidden || this.data.showMemberLogin;
    if (this.data.tabHidden !== hidden) this.setData({ tabHidden: hidden });
    const bar = this.selectComponent('#main-tabs');
    if (bar) bar.setData({ selected: TAB_BAR_KEYS.indexOf(this.data.activeTab), hidden });
  },
  onMemberLoginClose() {
    this._openPointsOnMember = false;
    this.setData({ showMemberLogin: false }, () => this._syncTabBar());
  },
  onMemberLoginSuccess() {
    if (!this.data.showMemberLogin || !isLoggedIn()) return;
    this.selectTab('member');
    this._preloadTabs();
    this._syncTabBar();
  },
  onTabBar(event) {
    if (event.currentTarget.dataset.tab !== this.data.activeTab) return;
    const update = event.detail;
    if (typeof update.hidden === 'boolean') this._tabHidden = update.hidden;
    this._syncTabBar();
  },
  onShareAppMessage(options) {
    const dataset = options && options.from === 'button' && options.target && options.target.dataset;
    if (dataset && dataset.shareTitle) {
      return {
        title: String(dataset.shareTitle) + ' · Tévo 汀梵茶集',
        path: '/pages/lounge/lounge',
        ...(dataset.shareImg ? { imageUrl: dataset.shareImg } : {})
      };
    }
    return { title: 'Tévo 汀梵茶集', path: '/pages/lounge/lounge' };
  },
  onShareTimeline() {
    return { title: 'Tévo 汀梵茶集' };
  }
});
