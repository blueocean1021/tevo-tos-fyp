const { setSheetVisibility, clearSheetVisibility } = require('../../utils/member-sheet-visibility');
const api = require('../../api/points');
const display = require('../../utils/points-display');
const auth = require('../../utils/auth');
const copy = {
  zh: { title:'积分明细', close:'关闭', history:'小程序积分记录', rules:'积分规则', back:'返回明细', unit:'POINTS', loading:'正在读取积分账本…', guest:'登录后查看本人的积分余额与记录', unavailable:'积分服务暂未开放', failed:'暂时无法读取积分，请稍后重试', empty:'暂无积分记录', scope:'当年所得积分次年 12 月 31 日 24:00 统一清零。', rulesBody:'1. 获取：小程序微信实付及美团团购核销按实付价每满 1 元积 1 分，零头按单舍去，用券抵扣部分不计分。\n2. 换券：兑换即锁定积分，到店出单结台后正式扣分；未用可随时取消退分，单笔订单叠券不限张数。\n3. 清零：当年所得积分统一于次年 12 月 31 日 24:00 清零，保底满 1 年；换出商品券与所用积分最早清零日同步到期。\n4. 退单：退菜按累计净实付重算积分；已用积分退单产生待补扣欠分，新消费积分优先自动抵扣。', more:'加载更多', retry:'重新读取', moreFailed:'后续记录加载失败，请重试' },
  en: { title:'Points journal', close:'Close', history:'Mini program activity', rules:'Rules', back:'Activity', unit:'POINTS', loading:'Reading your points ledger…', guest:'Sign in to view your points and activity', unavailable:'Points are not available yet', failed:'Unable to read your points. Please retry.', empty:'No points activity yet', scope:'Points earned each year clear Dec 31 24:00 next year.', rulesBody:'1. Earn: 1 pt per whole ¥1 paid via WeChat or Meituan groupon buy price. Voucher discounts earn 0 pts.\n2. Vouchers: Redeeming holds points; deduction posts once POS completes. Cancel unused vouchers anytime; no stacking cap.\n3. Clearing: Points earned in a year clear at 24:00 on Dec 31 of the next year. Voucher expiry matches the earliest clearing date of its points.\n4. Refunds: Reversed by net paid amount. Post-redemption shortfalls become refund debt auto-offset by future earns.', more:'Load more', retry:'Refresh', moreFailed:'More records could not be loaded. Please retry.' }
};

function formatHeldNote(lang, held, total) {
  if (!(held > 0)) return '';
  return lang === 'en'
    ? held + ' pts held in active vouchers · Ledger ' + total
    : '另有 ' + held + ' 积分待使用券锁定 · 账本总额 ' + total;
}
function formatExpiryNote(lang, ne) {
  if (!ne || !(ne.points > 0) || !ne.expires_date_bj) return '';
  const d = Number.isInteger(ne.days_left) ? ne.days_left : 0;
  return lang === 'en'
    ? ne.points + ' pts clear ' + ne.expires_date_bj + ' (' + d + 'd left)'
    : ne.points + ' 积分将于 ' + ne.expires_date_bj + ' 清零 · 剩 ' + d + ' 天';
}
function formatDebtNote(lang, debt) {
  if (!(debt > 0)) return '';
  return lang === 'en'
    ? debt + ' pts refund debt · auto-offset by future earns'
    : '当前待补扣 ' + debt + ' 积分 · 新消费积分优先自动抵扣';
}

function walletStoreApi() {
  const mod = require('../../utils/reward-wallet-store');
  return mod && typeof mod.getPointsSummary === 'function' ? mod : null;
}

Component({
  properties: { show:Boolean, lang:{type:String,value:'zh'} },
  data: { mounted:false, entered:false, copy:copy.zh, state:'guest',balance:'—', heldPoints:0, ledgerBalance:0, heldText:'', expiryText:'', debtText:'', showRules:false, rulesBody:'', transactions:[], hasMore:false, busy:false, error:'' },
  observers: {
    show(show) { if (!this._attached || show === this._wasShown) return; this._wasShown = show; setSheetVisibility(this, show); if (show) this._open(); else this._suspend(); },
    lang(lang) {
      const nextCopy = copy[lang === 'en' ? 'en' : 'zh'];
      const ws = walletStoreApi(), s = ws ? ws.getPointsSummary() : null;
      const patch = { copy: nextCopy, expiryText: formatExpiryNote(lang, s && s.nextExpiry), debtText: formatDebtNote(lang, s && s.debtPoints) };
      if (this.data.heldPoints > 0) patch.heldText = formatHeldNote(lang, this.data.heldPoints, this.data.ledgerBalance);
      if (this.data.transactions.length) patch.transactions = this.data.transactions.map(display.transaction);
      this.setData(patch);
    }
  },
  lifetimes: {
    attached() { this._attached = true; this._wasShown = this.data.show; if (this.data.show) { setSheetVisibility(this, true); this._open(); } },
    detached() { clearSheetVisibility(this); this._suspend(); this._attached = false; }
  },
  pageLifetimes: {
    hide() { setSheetVisibility(this, false); this._suspend(); },
    show() { if (this.data.show) { setSheetVisibility(this, true); this._open(); } }
  },
  methods: {
    stop() {},
    close() { this._suspend(); this.triggerEvent('close'); },
    toggleRules() { this.setData({ showRules: !this.data.showRules }); },
    _open() {
      if (this._visible) return;
      this._visible = true;
      this._unsubscribe = api.subscribe(result => {
        if (!this._current(this._version, this._ownerToken, this._ownerId)
            || JSON.stringify(result) === JSON.stringify(this._snapshot)) return;
        this._version++;
        this._refreshing = null;
        this._accept(result);
        this.setData({busy:false});
      });
      const walletStore = walletStoreApi();
      if (walletStore && typeof walletStore.subscribePoints === 'function') {
        this._unsubscribeWallet = walletStore.subscribePoints(() => {
          if (this._snapshot && this._current(this._version, this._ownerToken, this._ownerId)) {
            this._accept(this._snapshot);
          }
        });
      }
      return this.refresh(false);
    },
    _accept(result) {
      this._snapshot = result;
      const walletStore = walletStoreApi();
      const summary = walletStore ? walletStore.getPointsSummary() : null;
      const hasAvailable = summary && Number.isSafeInteger(summary.availablePoints) && summary.availablePoints >= 0;
      const displayBalance = hasAvailable ? summary.availablePoints : result.balance;
      const heldPoints = hasAvailable && Number.isSafeInteger(summary.heldPoints) && summary.heldPoints > 0 ? summary.heldPoints : 0;
      const heldText = formatHeldNote(this.data.lang, heldPoints, result.balance);
      const expiryText = formatExpiryNote(this.data.lang, summary && summary.nextExpiry);
      const debtText = formatDebtNote(this.data.lang, summary && summary.debtPoints);
      this.setData({
        state:'ready',
        balance:displayBalance,
        heldPoints,
        ledgerBalance:result.balance,
        heldText,
        expiryText,
        debtText,
        transactions:result.transactions.map(display.transaction),
        hasMore:result.hasMore,
        error:''
      });
    },
    _suspend() {
      this._visible = false;
      if (this._unsubscribe) { this._unsubscribe(); this._unsubscribe = null; }
      if (this._unsubscribeWallet) { this._unsubscribeWallet(); this._unsubscribeWallet = null; }
      this._version = (this._version || 0) + 1;
      this._snapshot = null;
      this._ownerToken = null;
      this._ownerId = null;
      this.setData({state:'guest',balance:'—',heldPoints:0,ledgerBalance:0,heldText:'',expiryText:'',debtText:'',showRules:false,transactions:[],hasMore:false,busy:false,error:''});
    },
    _current(version, token, id) {
      const user = auth.getUser();
      return this._visible && version === this._version && token === auth.getToken() && id === String(user && user.id);
    },
    async refresh(force = true) {
      if (!this._visible) return;
      const version = this._version = (this._version || 0) + 1;
      const token = auth.getToken(), user = auth.getUser(), id = String(user && user.id);
      this._ownerToken = token;
      this._ownerId = id;
      const cached = api.peek();
      if (cached) this._accept(cached.value);
      else {
        this._snapshot = null;
        this.setData({balance:'—',transactions:[],hasMore:false,error:'',busy:false});
      }
      if (!auth.isLoggedIn()) { this.setData({state:'guest'}); return; }
      if (!api.available()) { this.setData({state:'unavailable'}); return; }
      const walletStore = walletStoreApi();
      const shouldSyncWallet = walletStore && typeof walletStore.syncPointsSummary === 'function' && (force || !walletStore.getPointsSummary());
      if (!force && cached && Date.now() - cached.updatedAt < 30000) {
        if (shouldSyncWallet) walletStore.syncPointsSummary().catch(() => null);
        return;
      }
      this.setData(cached ? {error:''} : {state:'loading',busy:true});
      this._refreshing = version;
      try {
        const [result] = await Promise.all([
          api.refresh(),
          shouldSyncWallet ? walletStore.syncPointsSummary().catch(() => null) : Promise.resolve(null)
        ]);
        if (!this._current(version, token, id)) return;
        this._accept(result);
      } catch (_) {
        if (this._current(version, token, id)) this.setData(cached ? {error:this.data.copy.failed} : {state:'error'});
      } finally {
        if (this._refreshing === version) this._refreshing = null;
        if (this._visible && version === this._version) {
          if (!this._current(version, token, id)) {
            this._snapshot = null;
            this.setData({state:'guest',balance:'—',transactions:[],hasMore:false});
          }
          this.setData({busy:false});
        }
      }
    },
    async loadMore() {
      if (!this._visible || this.data.busy || this._refreshing || !this.data.hasMore || !this._snapshot) return;
      const version = this._version, token = this._ownerToken, id = this._ownerId, first = this._snapshot;
      if (!this._current(version, token, id)) { await this.refresh(); return; }
      this.setData({busy:true,error:''});
      try {
        const next = await api.read({offset:this.data.transactions.length});
        if (!this._current(version, token, id)) return;
        const last = this.data.transactions[this.data.transactions.length - 1];
        // Offset pages belong to one balance snapshot. A new credit or reversal
        // can shift a page: reread the head instead of dropping or doubling rows.
        if (next.total !== first.total || next.balance !== first.balance ||
            (next.transactions.length && (!last || last.id <= next.transactions[0].id ||
            last.balance_after - last.change !== next.transactions[0].balance_after))) {
          await this.refresh(); return;
        }
        this.setData({transactions:this.data.transactions.concat(next.transactions.map(display.transaction)),hasMore:next.hasMore});
      } catch (_) {
        if (this._current(version, token, id)) this.setData({error:this.data.copy.moreFailed});
      } finally {
        if (this._visible && version === this._version) {
          if (!this._current(version, token, id)) {
            this._snapshot = null;
            this.setData({state:'guest',balance:'—',transactions:[],hasMore:false});
          }
          this.setData({busy:false});
        }
      }
    }
  }
});
