const api = require('../../api/legacy-membership');
const auth = require('../../api/auth');
const { getToken, getUser } = require('../../utils/auth');
const { getLang } = require('../../utils/i18n');
const COPY = {
  zh: {
    title: '找回老会员', loading: '正在核对旧会员档案…',
    phone_required: '验证原登记手机号，查找您的旧积分和充值余额。',
    eligible: '已找到与您的已验证手机号对应的旧会员。请确认这是您本人的原有账户。',
    claimed: '原会员账户已关联', not_found: '暂未找到对应旧会员。换过号码或原登记座机，请联系店员核验。',
    review_required: '旧会员账户需要店员核验，请联系服务人员。',
    unavailable: '旧会员资料暂不可查询，请稍后重试或联系店员。',
    unknown: '认领结果待确认，请先刷新查看；旧积分和余额不会在此重复入账。',
    error: '查询未完成，请刷新重试。', phoneError: '手机号验证未完成，请重新授权；换号或号码已绑定其他账号请联系店员。',
    claim: '确认本人账户并认领', bind: '验证原手机号', retry: '刷新查询',
    points: '原积分', balance: '原储值余额', snapshot: '资料快照时间',
    pending: '已关联的是历史资产记录。积分和储值正在核对，尚未计入可用资产。'
  },
  en: {
    title: 'Find your existing membership', loading: 'Checking your previous account…',
    phone_required: 'Verify the phone registered with your previous membership.',
    eligible: 'A previous account matches your verified phone. Confirm that it belongs to you.',
    claimed: 'Previous account linked', not_found: 'No matching account found. Ask staff if your phone has changed or was a landline.',
    review_required: 'Please ask staff to verify ownership of your previous account.',
    unavailable: 'Previous membership data is temporarily unavailable. Retry or ask staff.',
    unknown: 'Claim result is unconfirmed. Refresh first; this will not credit assets twice.',
    error: 'Unable to check. Please refresh.', phoneError: 'Phone verification was not completed. Retry authorization or ask staff about account conflicts.',
    claim: 'Confirm this is my account', bind: 'Verify original phone', retry: 'Refresh',
    points: 'Previous points', balance: 'Previous stored balance', snapshot: 'Snapshot date',
    pending: 'These are linked historical records. Assets are being reconciled and are not yet available to spend.'
  }
};
Component({
  properties: { memberId: { type: String, value: '' }, refreshing: { type: Boolean, value: false } },
  data: { state: 'loading', detected: false, busy: false, copy: COPY.zh, points: '—', balance: '—', snapshot: '', error: '' },
  observers: {
    'memberId, refreshing'() {
      if (!this._alive) return;
      this._invalidate();
      if (this.data.memberId && !this.data.refreshing) this.refresh();
    }
  },
  lifetimes: {
    attached() { this._alive = true; this.refresh(); },
    detached() { this._alive = false; this._invalidate(); }
  },
  pageLifetimes: {
    show() { this.refresh(); },
    hide() { this._invalidate(); }
  },
  methods: {
    _invalidate() {
      this._version = (this._version || 0) + 1;
      this._offer = null;
      this.setData({ state: 'loading', detected: false, busy: false, points: '—', balance: '—', snapshot: '', error: '' });
    },
    _owner() {
      return this._alive && getToken() && this.data.memberId &&
        String((getUser() || {}).id) === this.data.memberId && !this.data.refreshing ? getToken() : null;
    },
    _current(token, version) { return this._owner() === token && this._version === version; },
    _show(result) {
      this._offer = result;
      this.setData({ state: result.state, detected: ['eligible', 'review_required'].includes(result.state), points: result.assets ? result.assets.points : '—',
        balance: result.assets ? '¥' + Math.trunc(result.assets.balanceFen / 100) + '.' + String(result.assets.balanceFen % 100).padStart(2, '0') : '—',
        snapshot: result.assets ? result.assets.snapshotAt.slice(0, 10) : '', error: '' });
    },
    async refresh() {
      const token = this._owner();
      if (!token || this.data.busy) return;
      const version = this._version = (this._version || 0) + 1;
      this._offer = null;
      this.setData({ busy: true, copy: COPY[getLang() === 'en' ? 'en' : 'zh'], error: '' });
      try {
        const result = await api.read();
        if (this._current(token, version)) this._show(result);
      } catch (e) {
        if (this._current(token, version)) this.setData({ state: e.statusCode === 503 ? 'unavailable' : 'error', points: '—', balance: '—', snapshot: '' });
      } finally {
        if (this._current(token, version)) this.setData({ busy: false });
      }
    },
    async claim() {
      const token = this._owner(), offer = this._offer;
      if (!token || this.data.busy || !offer || offer.state !== 'eligible') return;
      const version = this._version = (this._version || 0) + 1;
      this._offer = null;
      this.setData({ busy: true, error: '' });
      try {
        const result = await api.claim(offer);
        if (this._current(token, version)) {
          this._show(result);
          if (result.state === 'claimed') wx.showToast({ title: this.data.copy.claimed, icon: 'success' });
        }
      } catch (_) {
        if (this._current(token, version)) this.setData({ state: 'unknown', points: '—', balance: '—', snapshot: '' });
      } finally {
        if (this._current(token, version)) this.setData({ busy: false });
      }
    },
    async bindPhone(e) {
      const token = this._owner(), code = e && e.detail && e.detail.code;
      if (!token || this.data.busy || this.data.state !== 'phone_required') return;
      if (!code) { this.setData({ error: this.data.copy.phoneError }); return; }
      if (code === this._lastCode) return;
      this._lastCode = code;
      const version = this._version = (this._version || 0) + 1;
      this.setData({ busy: true, error: '' });
      try {
        await auth.bind('phone', { code });
        if (!this._current(token, version)) return;
        const result = await api.read();
        if (this._current(token, version)) { this._show(result); this.triggerEvent('updated'); }
      } catch (_) {
        if (this._current(token, version)) this.setData({ state: 'error', error: this.data.copy.phoneError });
      } finally {
        if (this._current(token, version)) this.setData({ busy: false });
      }
    }
  }
});
