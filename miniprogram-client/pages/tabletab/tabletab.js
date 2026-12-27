const { FORMAL_CHECKOUT, PAYMENT_PILOT } = require('../../config');
const singleOrderOnly = !!(FORMAL_CHECKOUT || PAYMENT_PILOT);
const tabNavigation = require('../../utils/tab-navigation');
// 本桌已点 · 2026-07-31
// 同桌任何人都能看到这张桌点了什么、谁点的、付没付；一个人可以一次买单全桌。
const app = getApp();
const tableApi = require('../../api/table');
const { t, applyI18n } = require('../../utils/i18n');
const { yuan } = require('../../utils/format');

Page(require('../../utils/page-motion').withMotion({
  data: {
    singleOrderOnly, table: null, items: [], loading: true,
    total: '¥0.00', unpaid: '¥0.00', unpaidNum: 0,
    itemCount: 0, paying: false, hint: '',
    headText: '', payText: ''
  },

  onLoad() { applyI18n(this);if(singleOrderOnly){this._blockTableBill();return;}this.setData({ table: app.globalData.table }); },
  onShow() { this._load(); },
  onPullDownRefresh() { this._load().then(() => wx.stopPullDownRefresh()); },

  _blockTableBill() {
    this.setData({table:null,items:[],loading:false,unpaidNum:0,paying:false,hint:this.data.lang==='en'?'Only this order can be paid here. Whole-table checkout is unavailable.':'当前仅支持本次订单付款，不支持整桌一起结账。'});
  },

  async _load() {
    if(singleOrderOnly){this._blockTableBill();return;}
    const tb = app.globalData.table;
    if (!tb) { this.setData({ loading: false, hint: t('tt_no_table') }); return; }
    try {
      const r = await tableApi.getRound(tb.id);
      this.setData({
        items: r.items,
        itemCount: r.itemCount,
        total: yuan(r.total),
        unpaid: yuan(r.unpaid),
        unpaidNum: r.unpaid,
        loading: false,
        hint: r.items.length ? '' : t('tt_empty'),
        headText: t('tt_head', { n: r.itemCount, a: yuan(r.total) }),
        payText: t('tt_pay', { a: yuan(r.unpaid) })
      });
    } catch (e) {
      const detail = e && e.data && e.data.detail;
      this.setData({ loading: false, hint: detail ? require('../../utils/display-language').text(detail,this.data.lang) : t('net_fail') });
    }
  },

  goMenu() { tabNavigation.switchTab({ url: '/pages/menu/menu' }); },

  // 一起结账：把本桌所有没付的单一次付掉
  async onPayAll() {
    if(singleOrderOnly){this._blockTableBill();return;}
    if (this.data.paying || this.data.unpaidNum <= 0) return;
    const { isLoggedIn } = require('../../utils/auth');
    if (!isLoggedIn()) { require('../../utils/display-language').toast({ title: t('login_first'), icon: 'none' }); return; }

    try {
      await new Promise((res, rej) => require('../../utils/display-language').modal({
        title: t('tt_confirm_title'),
        content: t('tt_confirm_body', { a: this.data.unpaid }),
        confirmText: t('tt_confirm_ok'), cancelText: t('cancel'),
        success: (m) => (m.confirm ? res() : rej()), fail: rej
      }));
    } catch (e) { return; }

    this.setData({ paying: true });
    require('../../utils/display-language').loading({ title: t('paying') });
    try {
      const r = await tableApi.payAll(this.data.table.id);
      if (!r || !r.payment) throw new Error('支付参数缺失');
      await this._wxPay(r.payment);

      // 钱扣了，到账靠回调；回调偶尔慢，主动确认几次
      require('../../utils/display-language').loading({ title: t('pay_confirming') });
      let ok = false;
      for (let i = 0; i < 5; i++) {
        try {
          const q = await tableApi.queryPayAll(r.payment_id);
          if (q && q.paid) { ok = true; break; }
        } catch (e) { /* 下一轮再试 */ }
        await new Promise(res => setTimeout(res, 1200));
      }
      wx.hideLoading();
      await this._load();
      if (ok) require('../../utils/display-language').toast({ title: t('tt_paid_ok'), icon: 'success' });
      else require('../../utils/display-language').modal({ title: t('rc_pending_title'), content: t('tt_pending_body'), showCancel: false, confirmText: t('ok') });
    } catch (e) {
      wx.hideLoading();
      const detail = e && e.data && (e.data.detail || e.data.error);
      const cancelled = e && e.errMsg && e.errMsg.indexOf('cancel') >= 0;
      require('../../utils/display-language').toast({
        title: cancelled ? t('pay_cancelled') : (detail ? String(detail).slice(0, 30) : t('tt_pay_fail')),
        icon: 'none', duration: 2200
      });
    } finally {
      this.setData({ paying: false });
    }
  },

  _wxPay(p) {
    if(singleOrderOnly)return Promise.reject({userMessage:'当前不支持整桌一起结账'});
    return new Promise((resolve, reject) => {
      wx.requestPayment({
        timeStamp: p.timeStamp, nonceStr: p.nonceStr, package: p.package,
        signType: p.signType, paySign: p.paySign,
        success: resolve, fail: reject
      });
    });
  }
}, true));
