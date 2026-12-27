const config = require('../../config');
const api = require('../../api/takeaway');
const grouponApi = require('../../api/groupon');
const walletStore = require('../../utils/reward-wallet-store');
const cart = require('../../utils/takeaway-cart');
const wire = require('../../utils/formal-checkout');
const presentation = require('../../utils/takeaway-presentation');
const orderReceipt = require('../../utils/order-receipt');
const format = require('../../utils/format');
const i18n = require('../../utils/i18n');

const NOTE_MAX_LEN = 22;
const GROUPON_NOTE_MAX_LEN = 45;
const PAY_POLL_MAX = 15;
const PAY_POLL_INTERVAL_MS = 1500;

function randomHex(length) {
  let out = '';
  for (let i = 0; i < length; i++) out += '0123456789abcdef'[Math.floor(Math.random() * 16)];
  return out;
}

function randomRequestId() {
  return 'tk_' + Date.now() + '_' + randomHex(12);
}

function delay(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

function buildCartPayload(lines) {
  const storeId = config.FORMAL_STORE_ID || 'tevo-lounge';
  if (!api.isMock()) return wire.fromCart(storeId, lines);
  const grouped = new Map();
  (lines || []).forEach(line => {
    const numeric = Number(line.menuItemId);
    const itemId = Number.isSafeInteger(numeric) && numeric > 0 ? numeric : String(line.menuItemId);
    const options = (line.modifiers || []).map(m => ({
      group_id: String(m.groupId),
      option_id: String(m.optionId)
    })).sort((a, b) => a.group_id.localeCompare(b.group_id));
    const key = JSON.stringify([itemId, options.map(o => [o.group_id, o.option_id])]);
    const existing = grouped.get(key);
    if (existing) existing.quantity += Number(line.qty) || 1;
    else grouped.set(key, { item_id: itemId, quantity: Number(line.qty) || 1, options });
  });
  return { store_id: storeId, items: Array.from(grouped.values()) };
}

function attachItemImages(items, lines) {
  const imgById = new Map();
  (lines || []).forEach(line => {
    if (line && line.menuItemId != null && line.img) imgById.set(String(line.menuItemId), line.img);
  });
  return (items || []).map(item => {
    const id = item.id != null ? item.id : item.item_id;
    return item.img ? item : { ...item, img: imgById.get(String(id)) || '' };
  });
}

function buildExtraGrouponItems(lines) {
  return (lines || []).map(line => ({
    product_id: Number(line.menuItemId),
    menu_item_id: Number(line.menuItemId),
    name: line.name || '',
    unit: line.unit || '份',
    quantity: Number(line.qty || 1),
    unit_price_fen: Math.round(Number(line.unitPrice || 0) * 100),
    options: (line.modifiers || []).map(m => ({
      group_id: String(m.groupId),
      option_id: String(m.optionId),
    })),
  }));
}

function buildGrouponReceiptItems(coupons, extraLines) {
  const rows = [];
  (coupons || []).forEach(c => {
    (c.selected_dishes || []).forEach((d, idx) => {
      rows.push({
        key: 'gc_' + c.coupon_code + '_' + idx,
        id: d.menu_item_id || d.product_id || ('gc_' + idx),
        name: d.name || c.title || '团购餐品',
        quantity: Number(d.quantity || 1),
        unit: d.unit || '份',
        selected_options: d.temp_note
          ? [{ group_name: '温度', option_name: d.temp_note }]
          : (d.spec_name ? [{ group_name: '规格', option_name: d.spec_name }] : []),
        unit_price_cents: Number(d.unit_price_fen || 0),
        line_total_cents: 0,
      });
    });
  });
  (extraLines || []).forEach((line, idx) => {
    const unitFen = Math.round(Number(line.unitPrice || 0) * 100);
    const qty = Number(line.qty || 1);
    rows.push({
      key: 'ex_' + idx,
      id: line.menuItemId,
      name: line.name || '加点商品',
      img: line.img || '',
      quantity: qty,
      unit: line.unit || '份',
      selected_options: (line.modifiers || []).map(m => ({
        group_name: m.group || '',
        option_name: m.optionName || '',
      })),
      unit_price_cents: unitFen,
      line_total_cents: unitFen * qty,
    });
  });
  return rows;
}

function isVoucherError(error) {
  const data = error && error.data;
  const code = String((data && (data.detail || data.error || data.error_code)) || '');
  return /^VOUCHER_/.test(code);
}

// 外带结算与堂食一样内嵌在菜单页购物车面板里（同一位置、同一「订单确认」版式），
// 只是数据源换成独立的外带购物车与外带报价 / 锁单 / 支付接口。
Component({
  properties: { collapsed: Boolean },

  data: {
    lang: 'zh', t: i18n.DICT.zh,
    items: [], total: '—', memberDiscount: '', note: '',
    voucherOptions: [], voucherApplied: false, voucherCount: 0, voucherDiscount: '¥0.00', zeroVoucherQuote: false,
    grouponCoupons: [], grouponPoints: 0, grouponDeductText: '¥0.00', zeroGrouponQuote: false,
    loading: true, busy: false, ready: false, error: '', mock: false,
    paid: false, receipt: null, pickupCode: '', pickupCodeEn: '', pickupPoem: ''
  },

  lifetimes: {
    attached() {
      this._detached = false;
      i18n.applyI18n(this);
      this.setData({ mock: api.isMock() });
      this._loadQuote();
    },
    detached() {
      this._detached = true;
    }
  },

  methods: {
    _setBusy(value) {
      if (this._detached) return;
      this.setData({ busy: value });
      this.triggerEvent('busy', { value });
    },

    onNote(e) {
      const limit = this.data.grouponCoupons.length ? GROUPON_NOTE_MAX_LEN : NOTE_MAX_LEN;
      const raw = String((e.detail && e.detail.value) || '').slice(0, limit);
      this.setData({ note: raw });
    },

    retryQuote() { return this._loadQuote(); },

    closeCard() { if (!this.data.busy) this.triggerEvent('close'); },

    async _releasePendingOrder() {
      const pendingOrder = this._order;
      const isGrouponOrder = !!this._orderIsGroupon;
      this._order = null;
      this._orderIsGroupon = false;
      this._requestId = null;
      this._paymentAttempted = false;
      if (pendingOrder && pendingOrder.order_id && !this.data.paid) {
        try {
          if (isGrouponOrder) await grouponApi.cancelGrouponOrder(pendingOrder.order_id);
          else await api.cancelOrder(pendingOrder.order_id);
        } catch (_) {}
      }
    },

    async backToCart() {
      if (this.data.busy) return;
      await this._releasePendingOrder();
      if (!this._detached) this.triggerEvent('back', { force: true });
    },

    async onTapReselectGroupon(e) {
      if (this.data.busy) return;
      const code = e && e.currentTarget && e.currentTarget.dataset && e.currentTarget.dataset.code;
      if (!code) return;
      await this._releasePendingOrder();
      if (!this._detached) this.triggerEvent('reselectgroupon', { code });
    },

    async onTapAddGroupon() {
      if (this.data.busy) return;
      await this._releasePendingOrder();
      if (!this._detached) this.triggerEvent('addgroupon');
    },

    async onToggleVoucherItem(e) {
      if (this.data.busy || this.data.paid || this.data.grouponCoupons.length) return;
      const no = e && e.currentTarget && e.currentTarget.dataset && e.currentTarget.dataset.no;
      if (!no || !walletStore || typeof walletStore.toggleVoucherByNo !== 'function') return;
      await this._releasePendingOrder();
      const lines = cart.list();
      const base = buildCartPayload(lines);
      if (!walletStore.toggleVoucherByNo(no, base.items)) return;
      return this._loadQuote();
    },

    _mapQuoteItems(quote, lines) {
      const en = this.data.lang === 'en';
      const withImages = attachItemImages((quote && quote.items) || [], lines);
      return withImages.map((item, index) => {
        const unitFen = item.unit_fen != null ? item.unit_fen : item.unit_price_cents;
        const lineFen = item.line_total_cents != null ? item.line_total_cents :
          (Number(unitFen) || 0) * Number(item.quantity || 1);
        return {
          key: String(index),
          name: item.name || (en ? 'Selected item' : '已选商品'),
          img: item.img || '',
          options: presentation.optionsText(item.selected_options, en),
          quantity: Number(item.quantity || 1),
          unit: format.unitLabel(item.unit, en),
          lineTotal: presentation.fenText(lineFen)
        };
      });
    },

    _mapExtraCartItems(lines) {
      const en = this.data.lang === 'en';
      return (lines || []).map((line, index) => {
        const unitFen = Math.round(Number(line.unitPrice || 0) * 100);
        const qty = Number(line.qty || 1);
        return {
          key: 'extra_' + index,
          name: line.name || (en ? 'Selected item' : '已选商品'),
          img: line.img || '',
          options: format.modifierText(line.modifiers),
          quantity: qty,
          unit: format.unitLabel(line.unit, en),
          lineTotal: presentation.fenText(unitFen * qty),
        };
      });
    },

    async _loadQuote() {
      if (this._quoting) return;
      const lines = cart.list();
      const gCoupons = grouponApi.takeawayAttachedList();
      if (!lines.length && !gCoupons.length) { this.triggerEvent('back', { force: true }); return; }
      this._quoting = true;
      this.setData({ error: '' });
      this._setBusy(true);
      try {
        this._cartLines = lines;
        if (gCoupons.length > 0) {
          const extraItems = buildExtraGrouponItems(lines);
          const extraSubtotalFen = Math.round(Number(cart.total() || 0) * 100);
          const res = await grouponApi.quoteTakeawayGroupon({
            extraItems,
            extraItemsSubtotalFen: extraSubtotalFen,
          });
          if (this._detached) return;
          const q = res.quote || {};
          const wechatFen = Number(q.wechat_payable_fen || 0);
          this._quote = q;
          this._grouponMode = true;
          this._appliedVoucherNos = [];
          this.setData({
            items: this._mapExtraCartItems(lines),
            grouponCoupons: grouponApi.takeawayAttachedList(),
            grouponPoints: Number(q.estimated_groupon_points || 0),
            grouponDeductText: presentation.fenText(Number(q.groupon_deduct_fen || 0)),
            zeroGrouponQuote: wechatFen === 0,
            voucherOptions: [],
            voucherApplied: false,
            voucherCount: 0,
            voucherDiscount: '¥0.00',
            zeroVoucherQuote: false,
            memberDiscount: '',
            total: presentation.fenText(wechatFen),
            loading: false,
            ready: true,
          });
          return;
        }

        this._grouponMode = false;
        if (!api.isMock() && walletStore && typeof walletStore.ensureSynced === 'function') {
          await walletStore.ensureSynced().catch(() => false);
        }
        const quoteWithVouchers = async () => {
          const basePayload = buildCartPayload(lines);
          const matchedNos = (!api.isMock() && walletStore && typeof walletStore.matchCartVouchers === 'function')
            ? walletStore.matchCartVouchers(basePayload.items)
            : [];
          const payload = matchedNos.length
            ? wire.validateCart({ ...basePayload, voucher_redemption_nos: matchedNos })
            : basePayload;
          return { response: await api.quote(payload, lines), voucherNos: matchedNos };
        };
        let quoted;
        try {
          quoted = await quoteWithVouchers();
        } catch (err) {
          if (!api.isMock() && isVoucherError(err) && walletStore && typeof walletStore.syncFromServer === 'function') {
            await walletStore.syncFromServer({ vouchersOnly: true }).catch(() => false);
            quoted = await quoteWithVouchers();
          } else {
            throw err;
          }
        }
        if (this._detached) return;
        const quote = quoted.response.quote;
        this._quote = quote;
        this._appliedVoucherNos = Array.isArray(quote.vouchers)
          ? quote.vouchers.map(v => v.redemption_no).filter(Boolean)
          : quoted.voucherNos;

        const formalLines = (quote.items || []).map(l => ({
          item_id: l.id,
          quantity: l.quantity,
          options: (l.selected_options || []).map(o => ({ group_id: o.group_id, option_id: o.option_id })),
        }));
        const priceBySlotKey = {};
        for (const l of (quote.items || [])) {
          const key = String(l.id) + '|' + (l.selected_options || []).map(o => o.group_id + ':' + o.option_id).sort().join(',');
          priceBySlotKey[key] = presentation.fenText(l.unit_price_cents);
        }
        const voucherCount = Array.isArray(quote.vouchers) ? quote.vouchers.length : 0;
        const voucherDiscountFen = Number(quote.voucher_discount_fen || 0);
        const voucherApplied = voucherCount > 0 && voucherDiscountFen > 0;
        const voucherOptions = (!api.isMock() && walletStore && typeof walletStore.listCartVoucherOptions === 'function')
          ? walletStore.listCartVoucherOptions(formalLines, priceBySlotKey)
          : [];
        this.setData({
          items: this._mapQuoteItems(quote, lines),
          total: presentation.fenText(quote.total_fen),
          memberDiscount: Number(quote.member_discount_fen) > 0
            ? presentation.fenText(quote.member_discount_fen) : '',
          voucherOptions,
          voucherApplied,
          voucherCount,
          voucherDiscount: presentation.fenText(voucherDiscountFen),
          zeroVoucherQuote: voucherApplied && Number(quote.total_fen) === 0,
          grouponCoupons: [],
          grouponPoints: 0,
          grouponDeductText: '¥0.00',
          zeroGrouponQuote: false,
          loading: false,
          ready: true
        });
      } catch (error) {
        if (this._detached) return;
        this.setData({
          loading: false,
          ready: false,
          error: (error && error.userMessage) || this.data.t.takeaway_quote_fail
        });
      } finally {
        this._quoting = false;
        this._setBusy(false);
      }
    },

    async _pollUntilPaid(orderId) {
      for (let attempt = 0; attempt < PAY_POLL_MAX; attempt++) {
        if (this._detached) return null;
        if (attempt > 0) await delay(PAY_POLL_INTERVAL_MS);
        if (this._detached) return null;
        try {
          const queried = await api.queryPayment(orderId);
          if (queried && (queried.paid === true || queried.payment_status === 'paid')) {
            return queried;
          }
          if (queried && (queried.trade_state === 'CLOSED' || queried.status === 'cancelled')) {
            throw { userMessage: '订单已关闭，请返回购物车重新下单' };
          }
        } catch (error) {
          if (error && error.userMessage && /订单已关闭/.test(error.userMessage)) throw error;
        }
      }
      return null;
    },

    _showPaidReceipt(paidOrder, order) {
      const enriched = {
        ...paidOrder,
        items: attachItemImages(paidOrder.items || (this._quote && this._quote.items) || [], this._cartLines || cart.list())
      };
      cart.clear();
      const receipt = orderReceipt.takeaway(enriched, this.data.lang === 'en');
      this.setData({
        paid: true,
        receipt,
        pickupCode: enriched.pickup_blessing || enriched.pickup_code || (order && (order.pickup_blessing || order.pickup_code)) || '',
        pickupCodeEn: enriched.pickup_code_en || (order && order.pickup_code_en) || '',
        pickupPoem: enriched.pickup_poem || (order && order.pickup_poem) || ''
      });
    },

    async _confirmGrouponPay() {
      const lines = cart.list();
      this._cartLines = lines;
      const couponsSnapshot = grouponApi.takeawayAttachedList();
      const extraItems = buildExtraGrouponItems(lines);
      const extraSubtotalFen = Math.round(Number(cart.total() || 0) * 100);
      const note = String(this.data.note || '').trim().slice(0, GROUPON_NOTE_MAX_LEN);
      this._requestId = this._requestId || ('tgk_' + Date.now() + '_' + randomHex(12));
      let order = this._order;
      if (!order) {
        order = await grouponApi.confirmTakeawayGroupon({
          requestId: this._requestId,
          extraItems,
          extraItemsSubtotalFen: extraSubtotalFen,
          note,
        });
        this._order = order;
        this._orderIsGroupon = true;
      }

      const showGrouponReceipt = (paidMeta) => {
        grouponApi.clearTakeawayLocal();
        const q = (order && order.quote) || this._quote || {};
        const receiptObj = {
          order_id: order.order_id,
          display_number: (paidMeta && paidMeta.display_number) || order.display_number || order.order_id,
          store_id: config.FORMAL_STORE_ID || 'tevo-lounge',
          is_takeaway: true,
          pickup_blessing: (paidMeta && paidMeta.pickup_blessing) || order.pickup_blessing || '',
          pickup_poem: (paidMeta && paidMeta.pickup_poem) || order.pickup_poem || '',
          pickup_status: 'preparing',
          payment_status: 'paid',
          payment_method: (paidMeta && paidMeta.payment_method) || order.payment_method || 'meituan_groupon_zero',
          regular_total_fen: Number(q.items_subtotal_fen || 0),
          groupon_deduct_fen: Number(q.groupon_deduct_fen || 0),
          total_fen: Number(q.wechat_payable_fen || 0),
          note,
          created_at: new Date().toISOString(),
          payment_time: new Date().toISOString(),
          items: buildGrouponReceiptItems(order.groupon_coupons || couponsSnapshot, lines),
        };
        this._showPaidReceipt(receiptObj, order);
      };

      if (order.need_payment === false || order.payment_status === 'paid') {
        if (!this._detached) showGrouponReceipt(order);
        return;
      }

      let offer;
      try {
        offer = await grouponApi.createGrouponPayment(order.order_id);
      } catch (payErr) {
        await this._releasePendingOrder();
        throw payErr;
      }
      if (offer && offer.need_payment && offer.payment) {
        this._paymentAttempted = true;
        await new Promise((resolve, reject) => {
          wx.requestPayment({ ...offer.payment, success: resolve, fail: reject });
        });
      }
      let queried = null;
      for (let attempt = 0; attempt < PAY_POLL_MAX; attempt++) {
        if (this._detached) return;
        if (attempt > 0) await delay(PAY_POLL_INTERVAL_MS);
        if (this._detached) return;
        try {
          const res = await grouponApi.queryGrouponPayment(order.order_id);
          if (res && res.payment_status === 'paid') {
            queried = res;
            break;
          }
        } catch (_) {}
      }
      if (this._detached) return;
      if (!queried) {
        this.setData({
          error: this.data.lang === 'en'
            ? 'Payment confirmation is taking longer than usual. Tap Pay now again to re-check or open Orders; do not place a duplicate order.'
            : '支付结果确认中，请再次点击核对或前往「我的-订单」查看，请勿重复下单'
        });
        return;
      }
      showGrouponReceipt(queried);
    },

    async confirmPay() {
      if (this._paying || this.data.busy || !this.data.ready || !this._quote || this.data.paid) return;
      this._paying = true;
      this.setData({ error: '' });
      this._setBusy(true);
      try {
        if (this._grouponMode || grouponApi.takeawayAttachedCount() > 0) {
          await this._confirmGrouponPay();
          return;
        }
        const lines = cart.list();
        this._cartLines = lines;
        const cartPayload = buildCartPayload(lines);
        const appliedNos = Array.isArray(this._appliedVoucherNos) ? this._appliedVoucherNos.slice() : [];
        const note = String(this.data.note || '').trim().slice(0, NOTE_MAX_LEN);
        // 同一面板复用下单编号与已建订单：重试先查单，避免重复建单与重复拉起收银台。
        this._requestId = this._requestId || randomRequestId();
        let order = this._order;
        if (!order) {
          const confirmPayload = {
            store_id: cartPayload.store_id,
            request_id: this._requestId,
            quote_fingerprint: this._quote.quote_fingerprint,
            items: cartPayload.items,
            note
          };
          if (appliedNos.length) confirmPayload.voucher_redemption_nos = appliedNos;
          order = await api.confirm(confirmPayload, lines);
          this._order = order;
          this._orderIsGroupon = false;
        }
        if (api.isMock()) {
          await delay(650);
          const paidOrder = await api.payMockOrder(order.order_id);
          if (!this._detached) this._showPaidReceipt(paidOrder, order);
          return;
        }
        // 已存在挂单时先向服务端核对是否已支付（如上一次回调延迟或 0 元积分券直通出单）。
        let paidResult = null;
        if (order.payment_status === 'paid' || order.need_payment === false) {
          paidResult = await this._pollUntilPaid(order.order_id);
        } else {
          const preCheck = this._paymentAttempted ? await api.queryPayment(order.order_id).catch(() => null) : null;
          if (preCheck && (preCheck.paid === true || preCheck.payment_status === 'paid')) {
            paidResult = preCheck;
          } else {
            const offer = await api.createPayment(order.order_id);
            if (offer && offer.need_payment === false) {
              paidResult = await this._pollUntilPaid(order.order_id);
            } else {
              const parameters = offer.payment || offer;
              this._paymentAttempted = true;
              await new Promise((resolve, reject) => {
                wx.requestPayment({ ...parameters, success: resolve, fail: reject });
              });
              paidResult = await this._pollUntilPaid(order.order_id);
            }
          }
        }
        if (this._detached) return;
        if (!paidResult) {
          this.setData({
            error: this.data.lang === 'en'
              ? 'Payment confirmation is taking longer than usual. Tap Pay now again to re-check or open Orders; do not place a duplicate order.'
              : '支付结果确认中，请再次点击核对或前往「我的-订单」查看，请勿重复下单'
          });
          return;
        }
        if (appliedNos.length && walletStore) {
          if (typeof walletStore.markOrderVouchersUsed === 'function') walletStore.markOrderVouchersUsed(appliedNos);
          if (typeof walletStore.syncFromServer === 'function') walletStore.syncFromServer({ vouchersOnly: true }).catch(() => false);
        }
        const paidOrder = api.normalizeRealOrder(paidResult);
        this._showPaidReceipt(paidOrder, order);
      } catch (error) {
        if (this._detached) return;
        const cancelled = !!(error && typeof error.errMsg === 'string' && /cancel/i.test(error.errMsg));
        if (cancelled) {
          // 用户主动取消微信支付：释放未付外带挂单与商品券/团购券占用，重置幂等编号便于改菜或改备注后重下。
          await this._releasePendingOrder();
          wx.showToast({ title: this.data.t.takeaway_pay_cancel, icon: 'none' });
          this._setBusy(false);
          this.triggerEvent('back', { force: true });
          return;
        }
        this.setData({ error: (error && error.userMessage) || this.data.t.takeaway_pay_fail });
      } finally {
        this._paying = false;
        this._setBusy(false);
      }
    }
  }
});
