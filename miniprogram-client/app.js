// 默认支持右上角菜单转发小程序到首页（不携带桌号或个人订单参数）
const DEFAULT_SHARE_TITLE = 'Tévo 汀梵茶集';
const DEFAULT_SHARE_PATH = '/pages/lounge/lounge';

if (typeof Page === 'function' && !Page.__tevoShareWrapped) {
  const OriginalPage = Page;
  const WrappedPage = function (config) {
    const next = Object.assign({}, config);
    if (typeof next.onShareAppMessage !== 'function') {
      next.onShareAppMessage = function () {
        return { title: DEFAULT_SHARE_TITLE, path: DEFAULT_SHARE_PATH };
      };
    }
    if (typeof next.onShareTimeline !== 'function') {
      next.onShareTimeline = function () {
        return { title: DEFAULT_SHARE_TITLE };
      };
    }
    return OriginalPage(next);
  };
  WrappedPage.__tevoShareWrapped = true;
  Page = WrappedPage;
}

// 全局 App：保存桌台、购物车、最近订单，并在启动时从本地存储恢复
App({
  globalData: {
    table: null,        // 当前桌台 { id, label }
    cart: [],           // 购物车（同时持久化到 storage）
    lastOrderId: null,  // 最近一次下单 id
    entry: '',          // 入口来源：'table' 扫桌码 / 'brand' 扫品牌码
    playIntro: false,   // 扫码进店时播一次进店动画（落地页消费后置 false）
    guestMode: false,   // 用户明确选择“先不登录”后，本次运行不再重复弹登录
    teamNoticePending: true // 首次冷启动进入首页展示一次海报弹窗（消费后置 false）
  },
  onShow() {
    const check = this._sessionCheck = (this._sessionCheck || 0) + 1;
    this.globalData.sessionRecovery = require('./utils/session').restoreSession().then(result => {
      if (check !== this._sessionCheck) return result;
      const previous = this.globalData.sessionStatus;
      this.globalData.sessionStatus = result.status;
      if (result.messageKey && previous !== result.status) {
        wx.showToast({ title: require('./utils/i18n').t(result.messageKey), icon: 'none', duration: 2500 });
      }
      return result;
    });
  },
  onLaunch() {
    // 品牌字体（Cinzel 拉丁 + 思源宋体中文）。异步下载，失败静默回落系统字体。
    require('./utils/fonts').loadAll();

    if (require('./config').PAYMENT_PILOT) return; // Separate pilot cart, no inherited table or normal-cart migration.

    // 菜单结构升级时，自动清掉旧购物车（避免残留已删除的规格/价格）
    const MENU_VER = '2026.06-real-menu';
    if (wx.getStorageSync('tevo_menu_ver') !== MENU_VER) {
      wx.removeStorageSync('tevo_cart');
      wx.setStorageSync('tevo_menu_ver', MENU_VER);
    }
    const cart = wx.getStorageSync('tevo_cart');
    if (Array.isArray(cart)) this.globalData.cart = cart;
    // 桌号文案按当前语言重算：label 是扫码那一刻按当时语言存死的，
    // 之后切成英文就会剩个「101 桌」。切语言会 reLaunch，这里刚好统一兜住。
    // Legacy storage has no owner, store, expiry or dining-round evidence.
    if (require('./config').FORMAL_CHECKOUT) {
      this.globalData.table=null;this.globalData.entry='';
      return;
    }
    const table = wx.getStorageSync('tevo_table');
    if (table) {
      if (table.id) {
        const { t } = require('./utils/i18n');
        table.label = t('table_label', { n: table.id });
      }
      this.globalData.table = table;
    }
  }
});
