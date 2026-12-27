const { LOGIN_PILOT, PAYMENT_PILOT, FORMAL_CHECKOUT } = require('../../config');
const tabNavigation = require('../../utils/tab-navigation');
const orderApi = require('../../api/order');
const { historyError } = require('../../utils/order-history-error');
const { yuan } = require('../../utils/format');
const { isLoggedIn, getToken } = require('../../utils/auth');

function displayOrder(order) {
  return {
    ...order,
    _receiptReady: false,
    totalText: yuan(order.total_amount),
    active: !!(order.business && order.business.needsPolling) ||
      !['done', 'completed', 'closed', 'cancelled', 'canceled', 'refunded'].includes(String(order.rawStatus || '').toLowerCase())
  };
}

function refundRegresses(previous,next) {
  return !!previous && (previous.business && previous.business.refunded && !(next.business && next.business.refunded) ||
    previous.refund_status && previous.refund_status!=='none' && next.refund_status==='none' ||
    previous.payment_status==='paid' && next.payment_status==='unpaid');
}

// 本地 Mock 外带订单：后端接口就绪前也能在「订单」里以原版 ORDER RECEIPT 形式展示。
function takeawayRows(query = '') {
  let api;
  try { api = require('../../api/takeaway'); } catch (_) { return []; }
  if (!api || !api.isMock || !api.isMock()) return [];
  const i18n = require('../../utils/i18n');
  const orderReceipt = require('../../utils/order-receipt');
  const keyword = String(query || '').trim().toLowerCase();
  return api.localOrderRows().filter(order => {
    if (!keyword) return true;
    const hay = [
      order.order_id,
      order.pickup_blessing,
      order.pickup_code,
      order.pickup_code_en,
      order.pickup_poem,
      order.note,
      '外带',
      'takeaway',
      ...(order.items || []).map(item => (item.name || '') + ' ' + (item.name_en || ''))
    ].join(' ').toLowerCase();
    return hay.includes(keyword);
  }).map(order => {
    const receipt = orderReceipt.takeaway(order, i18n.isEn());
    const row = displayOrder({
      id: order.order_id,
      isTakeaway: true,
      pickupCode: order.pickup_blessing || order.pickup_code || '',
      pickupPoem: order.pickup_poem || '',
      pickupStatus: order.pickup_status,
      takeawayOrder: order,
      total_amount: Number(order.total_fen || 0) / 100,
      status: receipt ? receipt.status : '',
      rawStatus: order.pickup_status,
      payment_status: order.payment_status,
      time: receipt ? receipt.date : '',
      receipt
    });
    return { ...row, _receiptReady: true };
  });
}

module.exports = {
  data: { loginPilot: !!LOGIN_PILOT, orders: [], loading: true, loggedIn: false, loadError: false, nextCursor: null, loadingMore: false, moreError: false, loadErrorKey: '', moreErrorKey: '', sessionErrorKey: '', accountDisabled: false, localTakeawayOnly: false, takeawayDetail: null, searchEnabled:!!FORMAL_CHECKOUT && !PAYMENT_PILOT && !LOGIN_PILOT, searchInput:'', searchQuery:'' },

  onSearchInput(e) { this.setData({searchInput:String(e.detail.value || '').slice(0,80)}); },
  searchOrders() {
    if(!this.data.searchEnabled)return;
    this.setData({searchQuery:this.data.searchInput.trim(),orders:[]});
    this._hasOrders=false;
    return this._load().then(()=>this._preloadDetails());
  },
  clearSearch() {
    this.setData({searchInput:'',searchQuery:''});
    this._hasOrders=false;
    return this._load().then(()=>this._preloadDetails());
  },

  _clearOrders(loggedIn) {
    this._clearRefundPoll();
    this._loadVersion = (this._loadVersion || 0) + 1;
    this._hasOrders = false;
    this._receiptSummaries = new Map();
    this._listToken = undefined;
    this._cursor = null;
    this.setData({ orders: [], loading: false, loggedIn, loadError: false, nextCursor: null, loadingMore: false, moreError: false, loadErrorKey: '', moreErrorKey: '', sessionErrorKey: '', accountDisabled: false, localTakeawayOnly: false, takeawayDetail: null, searchInput:'',searchQuery:'' });
  },

  _showLocalTakeaway() {
    const local = takeawayRows();
    this._clearOrders(false);
    if (local.length) this.setData({ orders: local, localTakeawayOnly: true, loading: false });
  },

  _handleReadError(error, token, more = false) {
    const e = historyError(error), current = getToken();
    // A response for a previous login must never disable the new account.
    if (current !== token && current) { this._clearOrders(isLoggedIn()); return; }
    if (e.needLogin || e.accountDisabled) {
      this._clearOrders(false);
      this.setData({ sessionErrorKey: e.errorKey, accountDisabled: !!e.accountDisabled });
      return;
    }
    if (current !== token || !isLoggedIn()) { this._clearOrders(isLoggedIn()); return; }
    if (e.historyErrorKind === 'permission') {
      this._clearOrders(true);
      this.setData({ loadError: true, loadErrorKey: e.errorKey });
      return;
    }
    this.setData(more ? { moreError: true, moreErrorKey: e.errorKey } :
      { loading: false, loadError: true, loadErrorKey: e.errorKey });
  },

  refreshLanguage() {
    require('../../utils/i18n').applyI18n(this);
    // Receipts contain localized status, dates and line labels; discard only
    // the presentation cache. Search and account scope survive the switch.
    this._loadVersion = (this._loadVersion || 0) + 1;
    this._hasOrders = false;
    this._cursor = null;
    this.setData({ orders: [], nextCursor: null, loadingMore: false });
    this.preload();
  },
  async preload() {
    await this._load({retainPages:true});
    return this._preloadDetails();
  },
  async _preloadDetails(rows=this.data.orders.slice(0,20)) {
    if (!FORMAL_CHECKOUT || PAYMENT_PILOT || LOGIN_PILOT || this.data.loadError) return;
    const token=this._listToken,version=this._loadVersion;
    const current=()=>isLoggedIn() && token===getToken() && version===this._loadVersion;
    const queue=rows.filter(order=>order.receipt && !order._receiptReady && !order.takeawayOrder);
    // Prepare display receipts without payment-provider queries; three workers
    // leave room for the menu and member reads during startup.
    const worker=async()=>{
      while(queue.length && current()) {
        const row=queue.shift();
        await orderApi.getFormalOrderSummary(row.id).then(fresh=>{
          if (!current() || fresh.id !== row.id) return;
          const index = this.data.orders.findIndex(order => order.id === row.id);
          if (index < 0 || refundRegresses(this.data.orders[index], fresh)) return;
          this._receiptSummaries.set(row.id, JSON.stringify(row.receipt));
          this.setData({[`orders[${index}]`]: {...displayOrder(fresh), _receiptReady:true}});
        },error=>{
          const failure=historyError(error);
          if(current() && (failure.needLogin || failure.accountDisabled || failure.historyErrorKind==='permission'))this._handleReadError(failure,token);
        });
      }
    };
    await Promise.all(Array.from({length:Math.min(3,queue.length)},()=>worker()));
  },
  onShow({ refresh = true } = {}) {
    this._visible=true;this._refundPollCount=0;this._refundPollIndex=0;
    require('../../utils/i18n').applyI18n(this);
    if (this.getTabBar && this.getTabBar()) this.getTabBar().setData({ selected: 2 });
    if (LOGIN_PILOT || !isLoggedIn()) { this._showLocalTakeaway(); return; }
    if (refresh || !this._hasOrders || this._listToken !== getToken()) return this._load();
    this._scheduleRefundPoll();
  },

  onHide() {
    this._visible=false;this._clearRefundPoll();
    this._loadVersion=(this._loadVersion || 0)+1;
    if (this.data.takeawayDetail) this.closeTakeawayDetail();
  },
  onUnload() { this.onHide(); },

  _clearRefundPoll() {
    if(this._refundTimer!==undefined)clearTimeout(this._refundTimer);
    this._refundTimer=undefined;
  },

  _scheduleRefundPoll() {
    this._clearRefundPoll();
    if(!FORMAL_CHECKOUT || PAYMENT_PILOT || LOGIN_PILOT || typeof setTimeout!=='function' ||
       this._visible!==true || this._refundPolling || this.data.loadError || (this._refundPollCount || 0)>=15 ||
       !isLoggedIn() || this._listToken!==getToken())return;
    const targets=this.data.orders.filter(o=>o.business && o.business.refundNeedsPolling);
    if(!targets.length)return;
    // At most 15 original-order GETs per visible session, rotating across the
    // already loaded rows without resetting pagination or fetching new orders.
    const id=targets[(this._refundPollIndex || 0)%targets.length].id;
    const token=this._listToken,version=this._loadVersion;
    this._refundTimer=setTimeout(async()=>{
      this._refundTimer=undefined;
      if(this._visible!==true || version!==this._loadVersion)return;
      if(token!==getToken() || !isLoggedIn()){this._clearOrders(isLoggedIn());return;}
      const flight=this._refundPolling={};
      this._refundPollCount=(this._refundPollCount || 0)+1;
      this._refundPollIndex=(this._refundPollIndex || 0)+1;
      try {
        const fresh=await orderApi.getFormalOrderSummary(id);
        if(this._visible!==true || version!==this._loadVersion)return;
        if(token!==getToken() || !isLoggedIn()){this._clearOrders(isLoggedIn());return;}
        const index=this.data.orders.findIndex(o=>o.id===id);
        if(index<0 || fresh.id!==id)return;
        const previous=this.data.orders[index];
        // A late read cannot undo an observed refund or resume a paid order.
        if(refundRegresses(previous,fresh))return;
        this._receiptSummaries.delete(id);
        this.setData({[`orders[${index}]`]:displayOrder(fresh)});
      } catch(e) {
        const failure = historyError(e);
        if(this._visible===true && version===this._loadVersion &&
           (token!==getToken() || !isLoggedIn() || failure.needLogin || failure.accountDisabled || failure.historyErrorKind==='permission'))
          this._handleReadError(failure, token);
        // Read failures retain the last result; the bounded loop may try again.
      } finally {
        if(this._refundPolling===flight){this._refundPolling=null;this._scheduleRefundPoll();}
      }
    },2000);
  },

  _load({retainPages=false}={}) {
    const token=getToken(),query=this.data.searchQuery || '',pending=this._historyFlight;
    if(pending && pending.token===token && pending.query===query && pending.version===this._loadVersion)
      return pending.promise;
    const flight={token,query};
    const result=this._loadOnce(retainPages);
    flight.version=this._loadVersion;
    flight.promise=result.finally(()=>{if(this._historyFlight===flight)this._historyFlight=null;});
    this._historyFlight=flight;
    return flight.promise;
  },

  async _loadOnce(retainPages=false) {
    this._clearRefundPoll();
    if (LOGIN_PILOT || !isLoggedIn()) { this._showLocalTakeaway(); return; }
    const token = getToken();
    if (this._listToken !== undefined && this._listToken !== token) this._clearOrders(true);
    this._listToken = token;
    const retained=retainPages && this.data.orders.length>20?this.data.orders:[];
    const retainedCursor=this._cursor;
    const version = this._loadVersion = (this._loadVersion || 0) + 1;
    this._cursor = retained.length?retainedCursor:null;
    this.setData({ loggedIn: true, loading: !this._hasOrders, loadError: false, nextCursor: this._cursor, loadingMore: false, moreError: false, loadErrorKey: '', moreErrorKey: '', sessionErrorKey: '', accountDisabled: false });
    try {
      const page = FORMAL_CHECKOUT && !PAYMENT_PILOT ? await orderApi.getFormalOrdersPage({q:this.data.searchQuery || ''}) : null;
      const list = page ? page.orders : await orderApi.getOrders();
      if (version !== this._loadVersion) return;
      if (token !== getToken() || !isLoggedIn()) { this._clearOrders(isLoggedIn()); return; }
      this._hasOrders = true;
      this._cursor = retained.length?retainedCursor:page && page.next_cursor || null;
      if (!this._receiptSummaries) this._receiptSummaries = new Map();
      const previous=new Map(this.data.orders.map(o=>[o.id,o]));
      const localRows=takeawayRows(this.data.searchQuery || '');
      const seen=new Set();
      const head=[...localRows,...(list || [])].map(o=>{
        if(seen.has(o.id))return null;
        seen.add(o.id);
        if(o.takeawayOrder)return o;
        const old=previous.get(o.id);
        if(refundRegresses(old,o))return old;
        const row=displayOrder(o);
        return old && old._receiptReady && this._receiptSummaries.get(o.id)===JSON.stringify(o.receipt)?
          {...row,receipt:old.receipt,_receiptReady:true}:row;
      }).filter(Boolean);
      const orders = [...head,...retained.filter(order=>!seen.has(order.id))];
      const readyIds = new Set(orders.filter(order=>order._receiptReady).map(order=>order.id));
      for (const id of this._receiptSummaries.keys()) {
        if (!readyIds.has(id)) this._receiptSummaries.delete(id);
      }
      this.setData({ orders, loading: false, nextCursor: this._cursor });
      this._scheduleRefundPoll();
    } catch (e) {
      if (version !== this._loadVersion) return;
      this._handleReadError(e, token);
    }
  },

  async loadMore() {
    if (!FORMAL_CHECKOUT || PAYMENT_PILOT || LOGIN_PILOT) return;
    if (!isLoggedIn()) { this._clearOrders(false); return; }
    // A cursor belongs to the account that fetched the list, not the current login.
    if (this._listToken !== getToken()) { this._clearOrders(true); return this._load(); }
    if (!this._cursor || this.data.loadingMore) return;
    const version = this._loadVersion, cursor = this._cursor, token = getToken();
    this.setData({ loadingMore: true, moreError: false, moreErrorKey: '' });
    try {
      const page = await orderApi.getFormalOrdersPage({ cursor, limit: 20,q:this.data.searchQuery || '' });
      if (version !== this._loadVersion) return;
      if (token !== getToken() || !isLoggedIn()) { this._clearOrders(isLoggedIn()); return; }
      const seen = new Set(this.data.orders.map(o => o.id));
      const added = page.orders.filter(o => {
        if (seen.has(o.id)) return false;
        seen.add(o.id);
        return true;
      }).map(displayOrder);
      this._cursor = page.next_cursor || null;
      this.setData({ orders: [...this.data.orders, ...added], nextCursor: this._cursor });
      this._preloadDetails(added);
      this._scheduleRefundPoll();
    } catch (e) {
      if (version !== this._loadVersion) return;
      this._handleReadError(e, token, true);
    } finally {
      if (version === this._loadVersion) this.setData({ loadingMore: false });
    }
  },

  openOrder(e) {
    const id = e.currentTarget.dataset.id;
    const order=this.data.orders.find(order => order.id === id);
    if (!order) return;
    // 外带自提：在当前页以原版 ORDER RECEIPT 详情层展示完整凭证；真实外带单同步拉取最新详情。
    if ((order.takeawayOrder || order.isTakeaway) && order.receipt) {
      this.setData({ takeawayDetail: order.receipt });
      if (this.getTabBar && this.getTabBar()) this.getTabBar().setData({ hidden: true });
      if (order.isTakeaway && !order.takeawayOrder && isLoggedIn() && this._listToken === getToken() && orderApi.getFormalOrderSummary) {
        const token = getToken(), version = this._loadVersion;
        orderApi.getFormalOrderSummary(id).then(fresh => {
          if (token !== getToken() || version !== this._loadVersion || !fresh || fresh.id !== id) return;
          const index = this.data.orders.findIndex(row => row.id === id);
          if (index >= 0 && !refundRegresses(this.data.orders[index], fresh)) {
            this.setData({ [`orders[${index}]`]: { ...displayOrder(fresh), _receiptReady: true } });
          }
          if (this.data.takeawayDetail && this.data.takeawayDetail.id === id && fresh.receipt) {
            this.setData({ takeawayDetail: fresh.receipt });
          }
        }).catch(() => {});
      }
      return;
    }
    if (!isLoggedIn() || this._listToken !== getToken()) { this.onShow(); return; }
    const formal=require('../../utils/formal-checkout').canRecover();
    const token=getToken();
    wx.navigateTo({
      url: (formal?'/pages/checkout-formal/checkout-formal?id=':'/pages/order/order?id=') + encodeURIComponent(id),
      success: ({eventChannel}) => {
        if(formal && order.receipt && token===getToken())eventChannel.emit('orderReceiptPreview',order.receipt);
      }
    });
  },

  closeTakeawayDetail() {
    this.setData({ takeawayDetail: null });
    if (this.getTabBar && this.getTabBar()) this.getTabBar().setData({ hidden: false });
  },

  goLogin() { wx.navigateTo({ url: '/pages/login/login?next=/pages/orders/orders' }); },
  goMenu() { tabNavigation.switchTab({ url: '/pages/menu/menu' }); }
};
