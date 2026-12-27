const controller = require('../../pages/checkout-formal/controller');
const grouponApi = require('../../api/groupon');
const cart = require('../../utils/cart');
const format = require('../../utils/format');
const { data, onLoad, onShow, onHide, onUnload, ...methods } = controller;

function makeGrouponRequestId() {
  return 'grp-' + Date.now() + '-' + Math.random().toString(16).slice(2, 10);
}

Component({
  properties: { query: Object, foreground: Boolean, collapsed: Boolean },
  data: {
    ...data,
    lang: 'zh',
    grouponCoupons: [],
    grouponPoints: 0,
    grouponDeductText: '¥0.00',
    zeroGrouponQuote: false,
    grouponReceipt: null,
  },
  lifetimes: {
    attached() {
      this._checkoutAttached = true;
      this.setData({ lang: require('../../utils/i18n').isEn() ? 'en' : 'zh' });
      onLoad.call(this, this.data.query || {});
      if (this.data.foreground) this._enterForeground();
    },
    detached() { this._checkoutAttached = false; onUnload.call(this); }
  },
  observers: {
    foreground(visible) {
      if (!this._checkoutAttached) return;
      if (visible) {
        require('../../utils/i18n').applyI18n(this);
        this._enterForeground();
      } else onHide.call(this);
    },
    busy(value) { this.triggerEvent('busy', { value: !!value }); }
  },
  methods: {
    ...methods,
    async _enterForeground() {
      const coupons = grouponApi.attachedList();
      if (coupons.length && !cart.count()) {
        const table = require('../../api/dining-entry').currentTable();
        this.setData({
          loading: false,
          enabled: true,
          items: [],
          table: table || this.data.table || {},
          error: '',
          displayCopy: { ...(this.data.displayCopy || {}), error: '' },
          quoteBlocked: false,
          quoteDraft: false,
        });
        await this._refreshGrouponQuote();
        return;
      }
      await Promise.resolve(onShow.call(this));
      await this._refreshGrouponQuote();
    },
    async _refreshGrouponQuote() {
      const coupons = grouponApi.attachedList();
      if (!coupons.length) {
        if (this.data.grouponCoupons.length || this.data.zeroGrouponQuote) {
          this.setData({ grouponCoupons: [], grouponPoints: 0, grouponDeductText: '¥0.00', zeroGrouponQuote: false });
        }
        return;
      }
      const extraSubtotalFen = Math.round(Number(cart.total() || 0) * 100);
      try {
        const res = await grouponApi.quoteGroupon({ extraItemsSubtotalFen: extraSubtotalFen });
        const q = res.quote || {};
        const wechatFen = Number(q.wechat_payable_fen || 0);
        this.setData({
          grouponCoupons: grouponApi.attachedList(),
          grouponPoints: Number(q.estimated_groupon_points || 0),
          grouponDeductText: format.yuan(Number(q.groupon_deduct_fen || 0) / 100),
          zeroGrouponQuote: wechatFen === 0,
          total: format.yuan(wechatFen / 100),
          ready: true,
          quoteDraft: false,
          quoteBlocked: false,
          error: '',
        });
      } catch (err) {
        const msg = (err && err.userMessage) || '团购试算失败，请重试';
        this.setData({
          grouponCoupons: coupons,
          error: msg,
          displayCopy: { ...(this.data.displayCopy || {}), error: msg },
        });
      }
    },
    async confirmAndPay() {
      const coupons = grouponApi.attachedList();
      if (!coupons.length) {
        return controller.confirmAndPay.call(this);
      }
      if (this.data.busy || !this.data.ready) return;
      this.setData({ busy: true, error: '' });
      try {
        const extraItems = cart.list().map(item => ({
          menu_item_id: item.menuItemId,
          name: item.name,
          quantity: item.qty,
          unit_price_fen: Math.round(Number(item.unitPrice || 0) * 100),
        }));
        const extraSubtotalFen = Math.round(Number(cart.total() || 0) * 100);
        const res = await grouponApi.confirmGroupon({
          requestId: makeGrouponRequestId(),
          extraItems,
          extraItemsSubtotalFen: extraSubtotalFen,
          note: this.data.note || '',
        });
        if (res.need_payment === false) {
          grouponApi.clearLocal();
          this._clearClosedGrouponTable();
          if (cart.syncFromServer) {
            try { await cart.syncFromServer(); } catch (_) { /* Keep paid order UI */ }
          } else if (cart.clearDraft) {
            cart.clearDraft();
          }
          let receipt = null;
          try { receipt = await grouponApi.getOrderReceipt(res.order_id); } catch (_) { /* Optional enrichment */ }
          this.setData({
            busy: false,
            customerPaid: true,
            customerRefunded: false,
            partialRefund: null,
            pending: false,
            orderId: res.order_id,
            displayOrderNumber: res.order_id,
            total: '¥0.00',
            zeroGrouponQuote: true,
            grouponReceipt: receipt,
            grouponCoupons: [],
            canFinish: true,
          });
          return;
        }
        // Mixed WeChat difference payment: create WeChat prepay directly for the groupon order.
        let offer;
        try {
          offer = await grouponApi.createGrouponPayment(res.order_id);
        } catch (payErr) {
          try { await grouponApi.cancelGrouponOrder(res.order_id); } catch (_) { /* Best effort unlock */ }
          throw payErr;
        }
        if (offer.need_payment && offer.payment) {
          let cancelled = false;
          await new Promise((resolve, reject) => {
            wx.requestPayment({
              ...offer.payment,
              success: resolve,
              fail(err) {
                const msg = String((err && err.errMsg) || '');
                if (/cancel/i.test(msg)) {
                  cancelled = true;
                  resolve();
                } else {
                  reject({ userMessage: '微信支付未完成，请重试' });
                }
              },
            });
          });
          if (cancelled) {
            try { await grouponApi.cancelGrouponOrder(res.order_id); } catch (_) { /* Keep best effort unlock */ }
            const cancelMsg = '已取消支付，团购券与菜品已保留';
            this.setData({
              busy: false,
              error: cancelMsg,
              displayCopy: { ...(this.data.displayCopy || {}), error: cancelMsg },
            });
            return;
          }
        }
        let queried = null;
        for (let i = 0; i < 6; i++) {
          queried = await grouponApi.queryGrouponPayment(res.order_id);
          if (queried && queried.payment_status === 'paid') break;
          await new Promise(r => setTimeout(r, 800));
        }
        if (!queried || queried.payment_status !== 'paid') {
          const waitMsg = '支付结果确认中，请稍后刷新查看订单';
          this.setData({
            busy: false,
            pending: true,
            orderId: res.order_id,
            displayOrderNumber: res.order_id,
            error: waitMsg,
            displayCopy: { ...(this.data.displayCopy || {}), error: waitMsg },
          });
          return;
        }
        grouponApi.clearLocal();
        this._clearClosedGrouponTable();
        if (cart.syncFromServer) {
          try { await cart.syncFromServer(); } catch (_) { /* Keep paid order UI */ }
        } else if (cart.clearDraft) {
          cart.clearDraft();
        }
        const paidYuan = format.yuan(Number(res.wechat_payable_fen || extraSubtotalFen) / 100);
        this.setData({
          busy: false,
          customerPaid: true,
          customerRefunded: false,
          partialRefund: null,
          pending: false,
          orderId: res.order_id,
          displayOrderNumber: res.order_id,
          total: paidYuan,
          zeroGrouponQuote: false,
          grouponReceipt: queried.receipt || null,
          grouponCoupons: [],
          canFinish: true,
          error: '',
          displayCopy: { ...(this.data.displayCopy || {}), error: '' },
        });
        return;
      } catch (err) {
        const msg = (err && err.userMessage) || '团购核销下单失败，请重试';
        this.setData({
          busy: false,
          error: msg,
          displayCopy: { ...(this.data.displayCopy || {}), error: msg },
        });
      }
    },
    _clearClosedGrouponTable() {
      try {
        const diningEntry = require('../../api/dining-entry');
        const activeTable = diningEntry && diningEntry.currentTable ? diningEntry.currentTable() : null;
        if (activeTable && diningEntry.releaseClosedTable) diningEntry.releaseClosedTable(activeTable);
        else require('../../utils/scanned-table').clear();
      } catch (_) { /* Best effort table hint clear */ }
    },
    onTapReselectGroupon(e) {
      const code = e && e.currentTarget && e.currentTarget.dataset && e.currentTarget.dataset.code;
      if (code && !this.data.busy) this.triggerEvent('reselectgroupon', { code });
    },
    onTapAddGroupon() {
      if (!this.data.busy) this.triggerEvent('addgroupon');
    },
    closeCard() { if (!this.data.busy) this.triggerEvent('close'); },
    onChangeFulfillment() {
      if (!this.data.busy && !this._record && !this._controlledRoute) this.triggerEvent('back');
    },
    returnToCart() { this.triggerEvent('back', { force: true }); },
    finishOrder() {
      controller.finishOrder.call(this);
      if (!this._record && !this.data.busy) this.triggerEvent('close');
    },
    copyReceiptOrderId() {
      if (this.data.customerPaid && !this.data.customerRefunded && !this.data.partialRefund && this.data.orderId) {
        wx.setClipboardData({ data: this.data.displayOrderNumber || this.data.orderId });
      }
    },
    viewMenu() { this.closeCard(); }
  }
});
