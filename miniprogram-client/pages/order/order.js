const { PAYMENT_PILOT, LOGIN_PILOT, READONLY_CATALOG_PREVIEW } = require('../../config');
const tabNavigation = require('../../utils/tab-navigation');
const orderApi = require('../../api/order');
const { yuan, modifierText } = require('../../utils/format');

// 支付与制作分开显示；只有后端返回制作状态，才推进到「制作中」。
const { t: _t } = require('../../utils/i18n');
function steps() { return [_t('step_placed'), _t('st_paid'), _t('step_making'), _t('step_serving'), _t('step_done')]; }

Page(require('../../utils/page-motion').withMotion({
  data: {
    orderId: '',
    order: null,
    steps: steps(),
    activeIndex: 0,
    items: [],
    total: '¥0.00',
    done: false,
    canInvoice: false, invStatus: ''
  },

  onLoad(query) {
    if (/^F[0-9a-f]{31}$/.test(query.id || '')) {
      this._formalRedirect=true;
      wx.redirectTo({url:'/pages/checkout-formal/checkout-formal?id='+query.id});return;
    }
    require('../../utils/i18n').applyI18n(this);
    this.setData({ orderId: query.id || '' });
  },

  onShow() {
    if(this._formalRedirect || this._unloaded)return;
    this._orderVisible=true;
    this._orderVisit=(this._orderVisit || 0)+1;
    this.setData({canInvoice:false});
    if(!this._orderPoller)this._orderPoller=require('../../utils/visible-poller').createVisiblePoller(()=>this._poll());
    this._orderPoller.start();
  },

  onHide() {
    this._orderVisible=false;
    this._orderVisit=(this._orderVisit || 0)+1;
    this._invChecked=false;
    if(this._orderPoller)this._orderPoller.stop();
  },

  async _poll() {
    if (this._unloaded || this._orderVisible===false) return;
    const visit=this._orderVisit;
    const version = this._pollVersion = (this._pollVersion || 0) + 1;
    try {
      const o = await orderApi.getOrder(this.data.orderId);
      // Compare completed reads, so a slow connection still makes progress.
      if (!o || this._unloaded || this._orderVisible===false || visit!==this._orderVisit || version < (this._appliedPollVersion || 0)) return;
      this._appliedPollVersion = version;
      const business = o.business || {};
      const idx = Math.max(0, steps().indexOf(o.status));
      const items = (o.items || []).map(it => ({
        ...it,
        modText: modifierText(it.modifiers),
        lineTotal: yuan((it.unit_price || 0) * (it.qty || 1))
      }));
      // 退款时隐藏预计积分；门店账务尚未确认时继续读取进度。
      const raw = String(o.rawStatus || '').toLowerCase();
      const dead = raw === 'cancelled' || raw === 'refunded' || !!business.refunded;
      const done = (raw === 'done' || dead) && !business.needsPolling;
      const paid = o.payment_status === 'paid';
      this.setData({
        order: o, receipt:o.receipt || null, activeIndex: idx, items, paid,
        total: yuan(o.total_amount || 0), done, dead,
        // 用了积分才显示抵扣行；攒分按实付(抵扣后)算，和后端一致
        discountText: (o.points_used > 0 && o.discount > 0) ? yuan(o.discount) : '',
        pointsEarned: 0 // No verified per-order points award is exposed yet; do not infer it from payment.
      });
      if (done && this._orderPoller) this._orderPoller.stop();
      this._checkInvoice(o);
    } catch (e) { /* 轮询失败静默重试 */ }
  },

  // 已付款且没开过票才给「开发票」；开过的显示状态，不给第二次入口（防重复开）
  _checkInvoice(o) {
    if (PAYMENT_PILOT || LOGIN_PILOT || READONLY_CATALOG_PREVIEW) {
      this._invChecked = false;
      this.setData({ canInvoice: false, invStatus: '' });
      return;
    }
    const raw = String(o.rawStatus || '').toLowerCase();
    const paid = o.payment_status === 'paid';
    if (!paid || raw === 'cancelled' || raw === 'refunded' || (o.business && o.business.refundActive)) {
      this._invChecked = false;
      this.setData({ canInvoice: false, invStatus: '' });
      return;
    }
    if (this._invChecked) return;
    this._invChecked = true;
    const visit=this._orderVisit;
    const version=this._invoiceReadVersion=(this._invoiceReadVersion || 0)+1;
    const current=()=>this._invChecked && !this._unloaded && this._orderVisible!==false && visit===this._orderVisit && version===this._invoiceReadVersion;
    require('../../api/invoice').ofOrder(this.data.orderId).then(r => {
      if (!current()) return;
      const req = r && r.request;
      if (!req) { this.setData({ canInvoice: true, invStatus: '' }); return; }
      this.setData({
        canInvoice: false,
        invStatus: req.status === 'done' ? _t('inv_done') : _t('inv_pending')
      });
    }).catch(() => { if (current()) this.setData({ canInvoice: false, invStatus: '' }); });
  },

  // 抬头顾客自己填 —— 店员听写公司名和税号是出错重灾区
  onInvoice() {
    if (PAYMENT_PILOT || LOGIN_PILOT || READONLY_CATALOG_PREVIEW || !this.data.canInvoice) return;
    const saved = wx.getStorageSync('tevo_invoice_title') || {};
    wx.showActionSheet({
      itemList: [_t('inv_personal'), _t('inv_company')],
      success: (r) => {
        const type = r.tapIndex === 1 ? 'company' : 'personal';
        this._askTitle(type, saved);
      }
    });
  },

  _askTitle(type, saved) {
    require('../../utils/display-language').modal({
      title: type === 'company' ? _t('inv_company_title') : _t('inv_personal_title'),
      editable: true,
      placeholderText: type === 'company' ? _t('inv_company_ph') : _t('inv_personal_ph'),
      content: type === 'company' ? (saved.title || '') : '',
      confirmText: _t('confirm'), cancelText: _t('cancel'),
      success: (m) => {
        if (!m.confirm) return;
        const title = (m.content || '').trim();
        if (!title) { require('../../utils/display-language').toast({ title: _t('inv_need_title'), icon: 'none' }); return; }
        if (type === 'company') this._askTaxNo(title, saved);
        else this._submit({ title_type: 'personal', title });
      }
    });
  },

  _askTaxNo(title, saved) {
    require('../../utils/display-language').modal({
      title: _t('inv_taxno_title'), editable: true, placeholderText: _t('inv_taxno_ph'),
      content: saved.tax_no || '',
      confirmText: _t('confirm'), cancelText: _t('cancel'),
      success: (m) => {
        if (!m.confirm) return;
        const tax = (m.content || '').trim();
        if (tax.length < 15 || tax.length > 20) {
          require('../../utils/display-language').toast({ title: _t('inv_taxno_bad'), icon: 'none', duration: 2200 });
          return;
        }
        // 公司抬头记住，下次直接带出来
        wx.setStorageSync('tevo_invoice_title', { title, tax_no: tax });
        this._submit({ title_type: 'company', title, tax_no: tax });
      }
    });
  },

  _submit(payload) {
    if (PAYMENT_PILOT || LOGIN_PILOT || READONLY_CATALOG_PREVIEW || !this.data.canInvoice) return;
    require('../../utils/display-language').loading({ title: _t('submitting') });
    require('../../api/invoice').apply({
      order_id: this.data.orderId, invoice_type: 'normal', ...payload
    }).then(() => {
      wx.hideLoading();
      // A read begun before this receipt must not offer another application.
      this._invoiceReadVersion=(this._invoiceReadVersion || 0)+1;
      this.setData({ canInvoice: false, invStatus: _t('inv_pending') });
      require('../../utils/display-language').modal({
        title: _t('inv_ok_title'), content: _t('inv_ok_body'),
        showCancel: false, confirmText: _t('ok')
      });
    }).catch(e => {
      wx.hideLoading();
      const d = e && e.data && e.data.detail;
      require('../../utils/display-language').toast({ title: d ? String(d).slice(0, 30) : _t('inv_fail'), icon: 'none', duration: 2500 });
    });
  },

  goHome() { tabNavigation.switchTab({ url: '/pages/home/home' }); },
  goMenu() { tabNavigation.switchTab({ url: '/pages/menu/menu' }); },
  goMember() { tabNavigation.switchTab({ url: '/pages/member/member' }); },

  onUnload() {
    this._unloaded = true;
    this.onHide();
  }
}, true));
