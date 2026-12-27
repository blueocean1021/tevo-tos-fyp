const app = getApp();
const config = require('../../config');
const MOCK_PAYMENT = config.MOCK_PAYMENT && !config.PAYMENT_PILOT;
const orderApi = require('../../api/order');
const cart = require('../../utils/cart');
const pendingCheckout = require('../../utils/pending-checkout');
const auth = require('../../utils/auth');
const { yuan, modifierText } = require('../../utils/format');
const { t } = require('../../utils/i18n');

Page(require('../../utils/page-motion').withMotion({
  _setView(patch, done) { this.setData(require('../../utils/display-language').view(patch, this.data.lang, this.data.displayCopy), done); },
  data: {
    paymentPilot: !!config.PAYMENT_PILOT,
    pendingRecovery: false, recoveryMessage: '',
    table: null, items: [], total: '¥0.00', totalNum: 0, paying: false, note: '',
    // 堂食 / 打包：没扫桌码的只能打包（2026-08-03）
    takeaway: false,
    // 积分抵现（阶段二）：100 分 = 1 元，默认一键全抵（整百）
    pointsBalance: 0, maxDeduct: 0, usePoints: false, payable: '¥0.00', ptsHintOff: '',
  },

  // WXML 里的拼接文案（中英不同语序，统一在这里算）
  _refreshTexts() {
    const d = this.data;
    this._setView({
      ptsUsedText: t('pts_used', { p: d.maxDeduct * 100, y: d.maxDeduct }),
      ptsAvailText: t('pts_avail', { p: d.pointsBalance, y: d.maxDeduct }),
      itemsText: t('checkout_items', { n: d.items.length }),
      deductedText: t('checkout_deducted', { n: d.maxDeduct })
    });
  },

  // 应付金额 = 商品合计 − 积分抵扣（余额是付款方式，不参与减价）
  _payableNum() {
    return this.data.totalNum - (this.data.usePoints ? this.data.maxDeduct : 0);
  },

  // 拉会员积分，算出本单最多能抵多少元（整百分 → 整元，不超过订单金额）
  _loadPoints() {
    if (config.PAYMENT_PILOT) return;
    const { isLoggedIn } = require('../../utils/auth');
    if (!isLoggedIn()) return;
    const memberApi = require('../../api/member');
    memberApi.getProfile().then(p => {
      // toFixed 先掐掉浮点累加误差(如 47.999999...)再取整,别让整数总价少抵 1 元
      const totalYuan = Math.floor(Number(this.data.totalNum.toFixed(2)));
      const balance = p.points || 0;
      const maxDeduct = Math.max(0, Math.min(Math.floor(balance / 100), totalYuan));
      let ptsHintOff = '';
      if (maxDeduct <= 0) {
        if (balance >= 100) ptsHintOff = t('pts_min_order');
        else if (balance > 0) ptsHintOff = t('pts_min_100');
        else ptsHintOff = t('pts_none');
      }
      this._setView({
        pointsBalance: balance, maxDeduct, ptsHintOff,
      });
      this._refreshTexts();
    }).catch(() => {
      this._setView({ ptsHintOff: t('pts_fail') });   // 拉不到别谎报"暂无"
    });
  },

  togglePoints() {
    if (config.PAYMENT_PILOT) return;
    if (this.data.paying || this.data.pendingRecovery) return;
    if (this.data.maxDeduct <= 0) {
      if (this.data.ptsHintOff && this.data.ptsHintOff !== t('pts_none')) {
        require('../../utils/display-language').toast({ title: this.data.ptsHintOff, icon: 'none' });
      } else {
        require('../../utils/display-language').toast({ title: t('pts_none'), icon: 'none' });
      }
      return;
    }
    const usePoints = !this.data.usePoints;
    const payableNum = this.data.totalNum - (usePoints ? this.data.maxDeduct : 0);
    this._setView({ usePoints, payable: yuan(payableNum) });
    this._refreshTexts();
  },

  // 选堂食 / 打包。没扫桌码就点不了堂食——后厨得知道往哪送。
  onDine(e) {
    if (config.PAYMENT_PILOT) return;
    if (this.data.paying || this.data.pendingRecovery) return;
    const wantTakeaway = e.currentTarget.dataset.t === '1';
    if (!wantTakeaway && !this.data.table) {
      require('../../utils/display-language').toast({ title: t('dine_need_table'), icon: 'none', duration: 2200 });
      return;
    }
    this._setView({ takeaway: wantTakeaway });
  },

  // 订单备注：弹出可编辑输入框
  onNote() {
    if (this.data.paying || this.data.pendingRecovery) return;
    require('../../utils/display-language').modal({
      title: t('checkout_note_title'), editable: true, placeholderText: t('checkout_note_ph2'),
      content: this.data.note,
      success: (r) => { if (r.confirm) this._setView({ note: (r.content || '').trim() }); }
    });
  },

  onLoad() {
    if (config.FORMAL_CHECKOUT && require('../../utils/formal-checkout').enabled()) { wx.redirectTo({url:'/pages/checkout-formal/checkout-formal'}); return; }
    require('../../utils/i18n').applyI18n(this);
    const items = cart.list().map(c => ({
      ...c, modText: modifierText(c.modifiers), lineTotal: yuan(c.unitPrice * c.qty)
    }));
    this._setView({
      table: config.PAYMENT_PILOT ? null : app.globalData.table,
      takeaway: config.PAYMENT_PILOT || !app.globalData.table,      // 没桌号 → 只能打包
      items,
      totalNum: cart.total(),
      total: yuan(cart.total()),
      payable: yuan(cart.total())
    });
    this._refreshTexts();
    this._loadPoints();
  },

  _cartFingerprint() {
    return pendingCheckout.fingerprint(cart.list(), app.globalData.table, cart.isShared && cart.isShared());
  },

  onShow() {
    if (config.FORMAL_CHECKOUT && require('../../utils/formal-checkout').enabled()) return;
    if (MOCK_PAYMENT || this.data.paying) return;
    try { this._restorePending(); }
    catch (error) { this._setView({ pendingRecovery: true, recoveryMessage: error.userMessage || '无法读取原订单，请稍后重试' }); }
  },

  _restorePending() {
    const user = auth.getUser();
    const ownerId = auth.isLoggedIn() && user && user.id != null ? String(user.id) : null;
    if (this._pendingRecord && this._pendingRecord.ownerId !== ownerId) {
      this._pendingRecord = null;
      this._pendingOrderId = null;
      this._paymentBlocked = false;
    }
    const saved = ownerId == null ? null : pendingCheckout.read(ownerId);
    // Retain an in-memory reference if a storage write failed after order creation.
    this._pendingRecord = this._pendingRecord || saved;
    if (this._pendingRecord) this._pendingOrderId = this._pendingRecord.orderId;
    this._setView({
      pendingRecovery: !!this._pendingRecord,
      recoveryMessage: this._pendingRecord
        ? (this._pendingOrderId ? '有一笔原订单待核对。请先查询支付结果，避免重复下单。'
          : '上次下单结果待确认，请在订单列表中核对或联系店员，暂不重复提交。') : ''
    });
  },

  onUnload() { this._gone = true; },

  _assertSession() {
    if (this._gone) throw { userMessage: '请重新打开结算页核对原订单' };
    if (this._payToken && auth.getToken() !== this._payToken) {
      throw { userMessage: '登录状态已变化，请重新打开结算页' };
    }
  },

  _forgetPending() {
    if (this._pendingRecord) pendingCheckout.clear(this._pendingRecord);
    this._pendingRecord = null;
    this._pendingOrderId = null;
    this._setView({ pendingRecovery: false, recoveryMessage: '' });
  },

  onViewPending() {
    if (this.data.paying) return;
    wx.navigateTo({ url: '/pages/orders/orders' });
  },

  async _recoverPending() {
    let record = this._pendingRecord;
    if (!record.orderId) {
      // Legacy unresolved records have no server lookup key. Never invent a new one.
      if (!record.requestId) throw { userMessage: '下单结果待确认，请查看订单或联系店员' };
      const result = await orderApi.getOrderCreation(record.requestId);
      this._assertSession();
      if (!result || result.success === false || result.found !== true || typeof result.order_id !== 'string' || !result.order_id ||
          (result.request_id != null && result.request_id !== record.requestId)) {
        // found:false can race an in-flight confirm. Keep the same key and never rebuild the cart here.
        throw { userMessage: '暂未查到原订单，请稍后查询或联系店员，勿重复提交' };
      }
      record = { ...record, phase: 'payment', orderId: result.order_id };
      this._pendingRecord = record;
      this._pendingOrderId = record.orderId;
      pendingCheckout.save(record);
      this._assertNoRefund(result);
    }
    // Detail is needed as well: a refund must not be mistaken for an old paid result.
    const order = await orderApi.getOrder(record.orderId);
    this._assertSession();
    if (!order || String(order.id) !== String(record.orderId)) throw { userMessage: '原订单待确认，请联系店员' };
    this._assertNoRefund(order);
    const state = await orderApi.queryPayment(record.orderId);
    this._assertSession();
    this._assertPaymentIdentity(state, record.orderId);
    this._assertNoRefund(state);
    if (state.payment_status === 'paid' && order.rawStatus !== 'cancelled') {
      this._finishOk(record.orderId);
      return;
    }
    if (state.trade_state === 'CLOSED' && state.payment_status === 'unpaid' && order.rawStatus === 'cancelled') {
      this._forgetPending();
      throw { userMessage: '原订单已取消且支付已关闭，可重新提交' };
    }
    if (state.payment_status !== 'unpaid' || state.trade_state !== 'NOTPAY' || order.rawStatus !== 'pending') {
      throw { userMessage: '原订单支付结果待确认，请勿重复下单' };
    }
    const amount = order.total_amount == null ? NaN : Number(order.total_amount);
    if (!Number.isFinite(amount) || amount <= 0) throw { userMessage: '原订单金额待确认，请联系店员' };
    const en=this.data.lang==='en';
    // Localize the surrounding copy, never the original item names/amount/ID.
    const confirmed = await new Promise(resolve => wx.showModal({
      title: en ? 'Continue payment' : '继续支付原订单',
      content: en ? 'Original order ' + record.orderId + ' · ' + (order.table ? 'Table ' + order.table.label : 'Takeaway') +
        ' · Amount due ' + yuan(amount) + '\n' + (order.items || []).map(item => item.name + ' ×' + item.qty).join(', ') +
        '\nPayment: ' + (record.method === 'balance' ? 'Account balance' : 'WeChat Pay') + '. Changes to your current cart will not be added to this order.'
        : '原订单 ' + record.orderId + '，' + (order.table ? '桌号 ' + order.table.label : '打包') +
        '，待支付 ' + yuan(amount) + '。\n' + (order.items || []).map(item => item.name + ' ×' + item.qty).join('、') +
        '\n付款方式：' + (record.method === 'balance' ? '余额' : '微信') + '。当前购物车的修改不会加入原订单。',
      confirmText: en ? 'Continue' : '继续支付', cancelText: en ? 'Not now' : '暂不支付',
      success: result => resolve(!!result.confirm), fail: () => resolve(false)
    }));
    this._assertSession();
    if (!confirmed) { wx.hideLoading(); return; }
    // A failed reference write must be repaired before opening any cashier.
    pendingCheckout.save(record);
    await this._realPay(record.orderId, record.method === 'balance');
    this._finishOk(record.orderId);
  },

  async onPay() {
    if (config.FORMAL_CHECKOUT && require('../../utils/formal-checkout').enabled()) { wx.redirectTo({url:'/pages/checkout-formal/checkout-formal'}); return; }
    if (this.data.paying) return;
    if (config.PAYMENT_PILOT && (this.data.useBalance || this.data.usePoints)) {
      require('../../utils/display-language').toast({ title: '支付内测仅支持微信付款，不支持余额或积分抵扣', icon: 'none' });
      return;
    }
    if (!MOCK_PAYMENT) {
      try { this._restorePending(); }
      catch (error) { require('../../utils/display-language').toast({ title: error.userMessage || '无法读取原订单', icon: 'none' }); return; }
    }
    if (this._paymentBlocked) {
      require('../../utils/display-language').toast({ title: '订单已退款，请联系店员处理', icon: 'none', duration: 2500 });
      return;
    }
    if (!this._pendingRecord && cart.count() === 0) { require('../../utils/display-language').toast({ title: t('cart_empty_toast'), icon: 'none' }); return; }
    // 真下单需要登录（正常从购物车进来已登录，这里兜底）
    const { isLoggedIn, getUser } = require('../../utils/auth');
    if (!isLoggedIn()) { require('../../utils/display-language').toast({ title: t('login_from_cart'), icon: 'none' }); return; }
    // 手机验证码注册的账号没有 openid，微信收银台唤不起来。提前拦住，别先建了单再报错。
    // （不管本单要不要真付钱都拦：0 元单也是这条路，但 0 元单不碰微信，所以放行）
    const _u = getUser();
    const _payableNum = this._payableNum();
    if (!MOCK_PAYMENT && !this._pendingRecord && _u && _u.wx_bound === false && _payableNum > 0) {
      require('../../utils/display-language').modal({
        title: t('no_wx_title'),
        content: t('no_wx_body'),
        showCancel: false, confirmText: t('ok')
      });
      return;
    }
    this._payToken = auth.getToken();
    this._setView({ paying: true });
    require('../../utils/display-language').loading({ title: t('submitting') });

    try {
      if (!MOCK_PAYMENT && this._pendingRecord) {
        await this._recoverPending();
        return;
      }
      // 0) 上次唤起微信被取消/失败时留下的单：直接重付，别再建一张新单
      if (!MOCK_PAYMENT && this._pendingOrderId) {
        await this._realPay(this._pendingOrderId);
        this._finishOk(this._pendingOrderId);
        return;
      }

      // 1) 建订单（待支付）。金额以服务端返回为准。
      const payload = {
        table: config.PAYMENT_PILOT ? null : app.globalData.table,
        table_id: config.PAYMENT_PILOT ? null : app.globalData.table ? app.globalData.table.id : null,
        items: cart.list().map(c => ({
          menu_item_id: c.menuItemId, name: c.name, qty: c.qty,
          unit_price: c.unitPrice, modifiers: c.modifiers, note: c.note
        })),
        total_amount: this.data.totalNum,
        note: this.data.note,
        // 积分抵现：开关打开就把整百积分传给后端（金额以服务端算的为准）
        use_points: this.data.usePoints ? this.data.maxDeduct * 100 : 0,
        is_takeaway: config.PAYMENT_PILOT || this.data.takeaway
      };
      const method = 'wechat';
      if (!MOCK_PAYMENT) {
        if (!_u || _u.id == null) throw { userMessage: '登录信息不完整，请重新登录' };
        const snapshot = require('../../utils/checkout-snapshot').build(payload);
        const cartFingerprint = this._cartFingerprint();
        const requestId = await pendingCheckout.newRequestId();
        this._assertSession();
        // Another checkout page can save an intent while secure random generation is in flight.
        const existing = pendingCheckout.read(String(_u.id));
        if (existing) {
          this._pendingRecord = existing;
          this._pendingOrderId = existing.orderId;
          await this._recoverPending();
          return;
        }
        this._pendingRecord = {
          version: 1, ownerId: String(_u.id), phase: 'creating', orderId: null,
          requestId, snapshot,
          createdAt: Date.now(), method, cartFingerprint
        };
        // Persist before sending confirm. A lost response cannot lead to automatic resubmission.
        try { pendingCheckout.save(this._pendingRecord); }
        catch (error) { error.orderNotCreated = true; throw error; }
        this._setView({ pendingRecovery: true, recoveryMessage: '正在核对本次订单，请勿重复提交。' });
        payload.request_id = requestId;
        payload.snapshot = snapshot;
      }
      const rememberOrder = id => {
        if (MOCK_PAYMENT) return;
        this._pendingRecord = { ...this._pendingRecord, phase: 'payment', orderId: id };
        this._pendingOrderId = id;
        pendingCheckout.save(this._pendingRecord);
        this._assertSession();
      };
      const created = await orderApi.createOrder(payload, rememberOrder);
      this._assertSession();
      if (!MOCK_PAYMENT && !this._pendingOrderId) rememberOrder(created.order_id);
      const orderId = created.order_id;
      if (!MOCK_PAYMENT) this._assertNoRefund(created);
      if (!MOCK_PAYMENT && (created.total_amount == null || !Number.isFinite(Number(created.total_amount)) || Number(created.total_amount) <= 0)) {
        throw { userMessage: '原订单金额待确认，请查询原单后再支付' };
      }

      // 2) 支付
      if (MOCK_PAYMENT) {
        // 本地演示：不动钱，单子保持待支付，店员 POS 收款
        await orderApi.mockPay(orderId);
      } else {
        // 真微信支付。这一步失败/取消时，单已建好，记下来供重付
        this._pendingOrderId = orderId;
        await this._realPay(orderId, method === 'balance');
      }

      // 3) 成功：清空购物车，进订单状态页
      // 想抵但后端没抵成（积分不足等）：老实告诉人，单还是按原价成的
      if (payload.use_points > 0 && !created.points_used && created.points_message) {
        require('../../utils/display-language').toast({ title: String(created.points_message).slice(0, 30), icon: 'none', duration: 2500 });
      }
      this._finishOk(orderId);
    } catch (e) {
      if (e && e.orderNotCreated && this._pendingRecord && this._pendingRecord.phase === 'creating') {
        try { this._forgetPending(); } catch (_) { /* Keep recovery blocked on storage errors. */ }
      }
      wx.hideLoading();
      // 尽量把后端的具体原因说给人听（如"桌号不存在"），别只会喊失败
      const detail = e && e.data && (e.data.detail || e.data.error);
      const cancelled = e && e.errMsg && e.errMsg.indexOf('cancel') >= 0;
      const msg = detail === 'IDEMPOTENCY_CONFLICT' ? '原下单内容不一致，请联系店员核对，勿重复提交' : e && e.userMessage ? e.userMessage : cancelled
        ? (this._pendingOrderId ? t('pay_cancelled_keep') : t('pay_cancelled'))
        : (detail ? String(detail).slice(0, 30) : t('order_fail'));
      if (this._pendingRecord) this._setView({ pendingRecovery: true, recoveryMessage: this._pendingRecord.orderId
        ? '原订单结果尚未确认，请查询原单后继续，勿重复下单。'
        : '上次下单结果待确认，请在订单列表中核对或联系店员。' });
      require('../../utils/display-language').toast({ title: msg, icon: 'none', duration: cancelled ? 2500 : 1500 });
    } finally {
      this._setView({ paying: false });
    }
  },

  // 支付成功收尾：清车 → 进订单状态页
  _finishOk(orderId) {
    this._assertSession();
    const record = this._pendingRecord;
    const canClear = !record || (record.cartFingerprint === this._cartFingerprint() && !(cart.isShared && cart.isShared()));
    if (canClear) cart.clear();
    this._forgetPending();
    app.globalData.lastOrderId = orderId;
    wx.hideLoading();
    wx.redirectTo({ url: '/pages/order/order?id=' + orderId });
  },

  // 真微信支付：服务端下预支付单 → 唤起微信 → 确认服务端已入账
  _assertPaymentIdentity(state, orderId) {
    if (!state || state.success === false || (state.order_id != null && String(state.order_id) !== String(orderId))) {
      throw { userMessage: '支付结果与原订单不符，请联系店员' };
    }
  },

  _assertNoRefund(state) {
    const raw = String(state.rawStatus || state.order_status || '').toLowerCase();
    const refund = String(state.refund_status || 'none').toLowerCase();
    if (this._paymentBlocked || raw === 'refunded' || state.payment_status === 'refunded' || ['success', 'refunded'].includes(refund)) {
      this._paymentBlocked = true;
      throw { userMessage: '原订单已退款，请联系店员处理' };
    }
    if (!['none', 'failed'].includes(refund)) {
      throw { userMessage: '原订单退款状态待确认，请勿再次支付' };
    }
  },

  async _realPay(orderId, useBalance = false) {
    this._assertSession();
    if (config.PAYMENT_PILOT && useBalance) throw { userMessage: '支付内测不支持余额付款，请联系店员核对原单' };
    // 余额扣款后端路由下一轮才接入；本版不发起任何钱包扣款，避免误扣资金。
    if (useBalance) throw { userMessage: '余额支付暂未开放，请使用微信支付' };

    require('../../utils/display-language').loading({ title: t('paying') });
    let r;
    try {
      r = await orderApi.createPayment(orderId);
    } catch (e) {
      this._assertSession();
      const body = e && e.data || {};
      const data = body.detail && typeof body.detail === 'object' ? { ...body, ...body.detail } : body;
      if (data.error_code === 'PAYMENT_SESSION_EXPIRED' && data.retry_action === 'cancel_and_recreate') {
        try {
          await orderApi.cancelOrder(orderId);
        } catch (_) {
          throw { userMessage: '取消原订单失败，请稍后重试或联系店员' };
        }
        this._assertSession();
        this._forgetPending();
        throw { userMessage: '支付会话已过期，原订单已取消，请重新提交' };
      }
      if (data.retry_action === 'retain_and_retry' &&
          (data.error_code === 'PAYMENT_STATE_UNKNOWN' || data.error_code === 'PAYMENT_IN_PROGRESS')) {
        throw { userMessage: '支付状态待确认，请稍后重试' };
      }
      if (data.error_code === 'PAYMENT_REFUNDED' && data.retry_action === 'contact_support') {
        this._paymentBlocked = true;
        throw { userMessage: '订单已退款，请联系店员处理' };
      }
      if (data.retry_action === 'contact_support') throw { userMessage: data.message || '原订单不可支付，请联系店员' };
      // 只以服务端支付状态确认成功，不能根据中文错误文案清空购物车。
      try {
        const state = await orderApi.queryPayment(orderId);
        this._assertSession();
        this._assertPaymentIdentity(state, orderId);
        this._assertNoRefund(state);
        if (state && state.payment_status === 'paid') return;
      } catch (_) { /* 状态未确认，保留原订单供重试 */ }
      throw e;
    }

    // Reconciled paid order: verify again instead of treating no cashier as proof of payment.
    this._assertSession();
    this._assertPaymentIdentity(r, orderId);
    this._assertNoRefund(r);
    if (r && r.need_payment === false) {
      const state = await orderApi.queryPayment(orderId);
      this._assertSession();
      this._assertPaymentIdentity(state, orderId);
      this._assertNoRefund(state);
      if (state.payment_status === 'paid') return;
      throw { userMessage: '原订单支付结果待确认，请稍后查询' };
    }

    if (!r || !r.payment) throw new Error('支付参数缺失');
    this._assertSession();
    await this._wxPay(r.payment);

    // 客户端收银台成功不等于后端核实入账；未确认时保留原订单和购物车。
    require('../../utils/display-language').loading({ title: t('pay_confirming') });
    for (let i = 0; i < 3; i++) {
      try {
        const q = await orderApi.queryPayment(orderId);
        this._assertSession();
        this._assertPaymentIdentity(q, orderId);
        this._assertNoRefund(q);
        if (q && q.payment_status === 'paid') return;
      } catch (e) { /* 查询失败不代表付款失败，也不能据此重新建单。 */ }
      if (i < 2) await new Promise(res => setTimeout(res, 1000));
    }
    throw { userMessage: '支付结果待确认，请勿重复下单，稍后重试' };
  },

  // 唤起微信收银台
  _wxPay(p) {
    return new Promise((resolve, reject) => {
      wx.requestPayment({
        timeStamp: p.timeStamp, nonceStr: p.nonceStr, package: p.package,
        signType: p.signType, paySign: p.paySign,
        success: resolve, fail: reject
      });
    });
  }
}, true));
