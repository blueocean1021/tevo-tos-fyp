const { LOGIN_PILOT, PAYMENT_PILOT, MEMBER_POINTS_PREVIEW } = require('../../config');
const tabNavigation = require('../../utils/tab-navigation');
const memberApi = require('../../api/member');
const membershipApi = require('../../api/membership');
const authApi = require('../../api/auth');
const { isLoggedIn, getToken, getUser, setJoinHinted, isJoinHinted } = require('../../utils/auth');
const { t, getLang, setLang } = require('../../utils/i18n');
const cardPreference = require('../../utils/member-card-preference');


// Display only: never add an honorific to the saved nickname or edit field.
function cardDisplayName(profile) {
  return profile.nickname ? (profile.gender === 1 ? 'Mr. ' : profile.gender === 2 ? 'Mrs. ' : '') + profile.nickname : '';
}

module.exports = {
  data: { pointsPreview: !!MEMBER_POINTS_PREVIEW, pointsBalance: '—', loginPilot: !!LOGIN_PILOT, paymentPilot: !!PAYMENT_PILOT, limitedAccount: !!LOGIN_PILOT || !!PAYMENT_PILOT, memberId: '',
    pickerTarget: null, starterPending: false, savingStarter: false, memberNumber: '', showMemberJoin: false, joinSkipProfile: false, showProfile: false, showAccountServices: false, showPoints: false, showPointsShop: false, savingProfile: false, bindingPhone: false, phoneBindError: '', cardActive: false, cardTheme: 'silver', ownedThemes: [], cardFlipped: false, profile: {}, sessionErrorText: '', loadErrorText: '',
    membershipState: 'guest', membershipErrorText: '', membershipNeedsPhone: true,
    loggedIn: false, loading: false, refreshing: false, loadError: false, pointsErrorText: '',
    editingNick: false, uploadingAvatar: false, avatarErrorText: ''
  },

  preload() {
    if (!this._panelVisible && !this._accountVisible) this._accountVisible = false;
    return isLoggedIn() ? this._load() : this._syncAccount();
  },
  onShow({ refresh = true } = {}) {
    this._accountVisible = true;
    require('../../utils/i18n').applyI18n(this);
    if (this.getTabBar && this.getTabBar()) this.getTabBar().setData({ selected: 3 });
    this._syncAccount();
    const loggedIn = isLoggedIn();
    this.setData({ loggedIn, cardActive: true, lang: getLang(), langLabel: getLang() === 'en' ? 'English' : '中文' });
    if (!loggedIn) {
      this._hasProfile = false;
      this._loadVersion = (this._loadVersion || 0) + 1;
      this.setData({ memberId: '', memberNumber: '', pointsBalance: '—', profile: {}, cardTheme: 'silver', ownedThemes: [], cardFlipped: false, showMemberJoin: false, joinSkipProfile: false, showProfile: false, showAccountServices: false, showPoints: false, showPointsShop: false, bindingPhone: false, phoneBindError: '', editingNick: false, loading: false, refreshing: false, loadError: false, pointsErrorText: '', membershipState: 'guest', membershipErrorText: '' });
      return;
    }
    if (this.data.starterPending) this._openStarter();
    this._bindWalletPoints();
    if (this._hasProfile && !this.data.pointsErrorText && !this.data.limitedAccount) {
      const walletStore = require('../../utils/reward-wallet-store');
      const summary = walletStore && typeof walletStore.getPointsSummary === 'function' ? walletStore.getPointsSummary() : null;
      if (summary && Number.isSafeInteger(summary.availablePoints) && summary.availablePoints >= 0) {
        const nextBalance = String(summary.availablePoints);
        if (nextBalance !== this.data.pointsBalance) this.setData({ pointsBalance: nextBalance });
      }
    }
    if (refresh || this.data.membershipState !== 'enrolled' || !this._hasProfile || this.data.loadError || this.data.pointsErrorText || this.data.membershipState === 'error') return this._load();
  },

  _bindWalletPoints() {
    if (this._unsubscribeWalletPoints || this.data.limitedAccount) return;
    const walletStore = require('../../utils/reward-wallet-store');
    if (!walletStore || typeof walletStore.subscribePoints !== 'function') return;
    this._unsubscribeWalletPoints = walletStore.subscribePoints(summary => {
      if (!isLoggedIn() || !this._hasProfile || this.data.pointsErrorText) return;
      if (summary && Number.isSafeInteger(summary.availablePoints) && summary.availablePoints >= 0) {
        const nextBalance = String(summary.availablePoints);
        if (nextBalance !== this.data.pointsBalance) this.setData({ pointsBalance: nextBalance });
      }
    });
  },

  _syncAccount() {
    const token = getToken();
    if (this._dataToken === token) return;
    // Tab panels stay mounted. Retain only this panel's current-session data;
    // a different token must never inherit another account's displayed values.
    this._dataToken = token;
    this.onStarterLanded();
    this.setData({starterPending:false});
    this._hasProfile = false;
    this._profileToken = null;
    this._accountViewVersion = (this._accountViewVersion || 0) + 1;
    this._loadVersion = (this._loadVersion || 0) + 1;
    this.setData({ memberId: '', memberNumber: '', pointsBalance: '—', profile: {}, cardTheme: 'silver', ownedThemes: [], cardFlipped: false, editingNick: false, avatarErrorText: '', uploadingAvatar: false,
      loggedIn: isLoggedIn(), loading: false, refreshing: false, loadError: false,
      loadErrorText: '', pointsErrorText: '', sessionErrorText: '', showMemberJoin: false, joinSkipProfile: false, showProfile: false, showAccountServices: false, showPoints: false, showPointsShop: false, bindingPhone: false, phoneBindError: '',
      membershipState: token ? 'loading' : 'guest', membershipNeedsPhone: true, membershipErrorText: '' });
  },

  async _load() {
    if (!isLoggedIn()) { this.onShow(); return; }
    this._syncAccount();
    const token = getToken();
    const version = this._loadVersion = (this._loadVersion || 0) + 1;
    const avatarVersion = this._avatarVersion || 0;
    this.setData({ loading: !this._hasProfile, refreshing: true, sessionErrorText: '' });
    try {
      const [profileResult, pointsResult, membershipResult] = await Promise.all([
        memberApi.getProfile().then(value => ({ value }), error => ({ error })),
        memberApi.getTotalPoints().then(value => ({ value }), error => ({ error })),
        membershipApi.getEnrollment().then(value => ({ value }), error => ({ error }))
      ]);
      if (version !== this._loadVersion) return;
      if (getToken() && getToken() !== token) { this._syncAccount(); return; }
      const sessionError = [profileResult.error, pointsResult.error, membershipResult.error]
        .find(error => error && (error.needLogin || error.accountDisabled));
      if (sessionError || !isLoggedIn()) {
        if (sessionError && getToken() === token) require('../../utils/auth').logout();
        this.onShow();
        if (sessionError) this.setData({ sessionErrorText: t(authApi.loginErrorKey(sessionError)) });
        return;
      }
      if (profileResult.value) this._hasProfile = true;
      this._profileToken = profileResult.value ? token : null;
      const profile = { ...(profileResult.value || this.data.profile) };
      // A profile GET started during an upload can return the previous avatar.
      if ((this._savingAvatar && this._savingAvatar.token === token) || avatarVersion !== (this._avatarVersion || 0)) profile.avatar = this.data.profile.avatar || '';
      profile.card_name = cardDisplayName(profile);
      const points = pointsResult.value?.available ? pointsResult.value.points : null;
      const enrollment = membershipResult.value;
      const ownedThemes = enrollment && enrollment.state === 'enrolled' ? enrollment.ownedThemes || [] : [];
      const preference = enrollment && enrollment.state === 'enrolled' ? cardPreference.read(profile.member_id) : null;
      this.setData({
        pointsBalance: points == null ? '—' : String(points),
        pointsErrorText: points == null ? t('me_points_load_fail') : '',
        memberId: profileResult.value ? profileResult.value.member_id || '' : this.data.memberId,
        starterPending: !!enrollment?.starterChoicePending,
        ownedThemes,
        cardTheme: enrollment && enrollment.state === 'enrolled'
          ? (ownedThemes.includes(preference) ? preference : enrollment.starterCardTheme || ownedThemes[0] || preference)
          : membershipResult.error ? this.data.cardTheme : 'silver',
        memberNumber: profileResult.value ? profileResult.value.member_number ?? profileResult.value.member_id ?? '' : this.data.memberNumber,
        profile, loading: false, refreshing: false,
        loadError: !!profileResult.error,
        loadErrorText: profileResult.error ? t(this._hasProfile ? 'me_profile_refresh_fail' : authApi.loginErrorKey(profileResult.error, 'me_load_fail')) : '',
        membershipState: membershipResult.value ? membershipResult.value.state : 'error',
        membershipNeedsPhone: !membershipResult.value || membershipResult.value.needsPhone !== false,
        membershipErrorText: membershipResult.error ? t('member_status_error') : '',
        langLabel: getLang() === 'en' ? 'English' : '中文'
      });
      if (this.data.starterPending) this._openStarter();
      else if (enrollment && this.data.pickerTarget && !this.data.savingStarter) this.onStarterLanded();
      this._maybeAutoShowJoin();
    } catch (e) {
      if (version !== this._loadVersion) return;
      if (getToken() !== token) { this._syncAccount(); return; }
      this._profileToken = null;
      this.setData({ loading: false, refreshing: false, loadError: true,
        loadErrorText: t(this._hasProfile ? 'me_profile_refresh_fail' : 'me_load_fail'),
        // 整段读取异常：卡面和积分条一起清成「—」，不残留旧总分。
        pointsBalance: '—', pointsErrorText: t('me_points_load_fail'),
        membershipState: 'error', membershipErrorText: t('member_status_error') });
    }
  },

  _openStarter() {
    if (!this._accountVisible || this.data.showMemberJoin || !this.data.starterPending || this.data.pickerTarget) return;
    const token = getToken(), version = this._accountViewVersion;
    wx.nextTick(() => this.createSelectorQuery().select('#memberCard').boundingClientRect(rect => {
      if (this.data.pickerTarget || !rect?.width || getToken() !== token || version !== this._accountViewVersion ||
          !this._accountVisible || this.data.showMemberJoin || !this.data.starterPending) return;
      this.setData({ pickerTarget: rect });
      if (this._notifyTabBar) this._notifyTabBar({ hidden: true });
      else this.getTabBar()?.setData({ hidden: true });
    }).exec());
  },
  async onStarterPick({ detail: { theme } }) {
    const token = getToken();
    if (!this.data.starterPending || !token || this.data.savingStarter) return;
    this.setData({ savingStarter: true });
    try {
      const result = await membershipApi.pickStarter(theme);
      if (getToken() !== token) return;
      if (result.starterCardTheme !== theme || !result.ownedThemes.includes(theme)) throw new Error('STARTER_NOT_CONFIRMED');
      this._loadVersion = (this._loadVersion || 0) + 1;
      cardPreference.write(getUser().id, theme);
      this.setData({ starterPending:false, cardTheme:theme, ownedThemes:result.ownedThemes, refreshing:false });
      const picker = this.selectComponent('#starterPicker');
      if (picker) this.createSelectorQuery().select('#memberCard').boundingClientRect(rect => picker.land(rect)).exec();
      else this.onStarterLanded();
    } catch (error) {
      if (getToken() !== token) return;
      this.setData({savingStarter:false});
      wx.showToast({title:getLang() === 'en' ? 'Checking your card selection' : '正在核对选卡结果',icon:'none'});
      await this._load();
      if (getToken() !== token || !this.data.pickerTarget) return;
      if (this.data.starterPending) this.selectComponent('#starterPicker')?.render('review');
      else this.onStarterLanded();
    }
  },
  onStarterLanded() {
    if (this.data.pickerTarget) {
      if (this._notifyTabBar) this._notifyTabBar({ hidden: false });
      else if (this.getTabBar) this.getTabBar()?.setData({hidden:false});
    }
    this.setData({pickerTarget:null,savingStarter:false});
  },

  copyMemberId() {
    const id = this.data.memberNumber;
    if (!isLoggedIn() || getToken() !== this._profileToken || this.data.refreshing || this.data.loadError || !/^[1-9][0-9]*$/.test(id || '')) return;
    wx.setClipboardData({ data: id });
  },

  onCardThemeChange({ detail: { theme } }) {
    const { memberId, ownedThemes } = this.data;
    if (!memberId || this._profileToken !== getToken() || !ownedThemes.includes(theme)) return;
    cardPreference.write(memberId, theme);
    this.setData({ cardTheme: theme });
  },

  flipCard() {
    this.setData({ cardFlipped: !this.data.cardFlipped });
  },

  goRecords() {
    if (LOGIN_PILOT || PAYMENT_PILOT) return;
    if (!isLoggedIn()) { this.goLogin(); return; }
    this.goOrders();
  },
  goLogin() { wx.navigateTo({ url: '/pages/login/login?next=/pages/member/member' }); },
  // 新会员引导提前：进入会员页时若尚未入会，直接把资料界面弹出来
  // （含微信一键昵称、生日、手机号授权），不用再手动点按钮。每个账号只自动弹一次
  // （按账号本地标记），已入会的不打扰。
  _maybeAutoShowJoin() {
    if (this._accountVisible === false) return;
    if (!isLoggedIn() || this.data.showMemberJoin || this.data.loading || this.data.loadError) return;
    if (this.data.showProfile || this.data.showAccountServices || this.data.showPointsShop || this.data.showPoints) return;
    if (!['not_enrolled', 'phone_required'].includes(this.data.membershipState)) return;
    const user = getUser();
    const id = user && user.id != null ? String(user.id) : '';
    if (!id || isJoinHinted(id)) return;
    setJoinHinted(id);
    this.setData({ showMemberJoin: true, joinSkipProfile: !this.data.membershipNeedsPhone, showProfile: false, showAccountServices: false, phoneBindError: '' });
  },
  openMembership(options) {
    if (!isLoggedIn()) { this.goLogin(); return; }
    if (!['not_enrolled', 'phone_required'].includes(this.data.membershipState)) return;
    const skipProfile = !!(options && options.skipProfile === true) || !this.data.membershipNeedsPhone;
    this.setData({ showMemberJoin: true, joinSkipProfile: skipProfile, showProfile: false, showAccountServices: false, phoneBindError: '' });
  },
  onMembershipDone() {
    // 本页弹过的入会引导（无论自动弹出还是手动点开）都算已提示，
    // 关闭后再刷新不得因状态未入会而再次自动弹出。
    const user = getUser();
    if (user && user.id != null) setJoinHinted(String(user.id));
    this.setData({ showMemberJoin: false, joinSkipProfile: false }); this._load();
  },
  onHide() {
    this._accountVisible = false;
    this.onStarterLanded();
    this._accountViewVersion = (this._accountViewVersion || 0) + 1;
    this._loadVersion = (this._loadVersion || 0) + 1;
    this.setData({ showMemberJoin: false, joinSkipProfile: false, showProfile: false, showAccountServices: false, showPoints: false, showPointsShop: false, bindingPhone: false, phoneBindError: '', cardActive: false, cardFlipped: false, loading: false, refreshing: false });
  },
  onUnload() {
    this._accountVisible = false;
    if (this._unsubscribeWalletPoints) {
      this._unsubscribeWalletPoints();
      this._unsubscribeWalletPoints = null;
    }
    this.onStarterLanded();
    this._accountViewVersion = (this._accountViewVersion || 0) + 1;
    this._loadVersion = (this._loadVersion || 0) + 1;
  },
  goOrders() {
    if (LOGIN_PILOT) return; wx.navigateTo({ url: '/pages/orders/orders' }); },
  goPoints() { this.setData({ showAccountServices: false }); this.goPointsHistory(); },
  goPointsHistory() {
    if ((LOGIN_PILOT && !MEMBER_POINTS_PREVIEW) || PAYMENT_PILOT) { this.lockedTip(); return; }
    if (!isLoggedIn()) { this.goLogin(); return; }
    this._syncAccount();
    this.setData({ showPoints: true, showMemberJoin: false });
  },
  closePoints() { this.setData({ showPoints: false }); },

  // 换头像:微信给的是临时文件,传到我们服务器换成永久 URL
  async onChooseAvatar(e) {
    if (LOGIN_PILOT || PAYMENT_PILOT || !isLoggedIn() || this._savingAvatar) return;
    const path = e.detail && e.detail.avatarUrl;
    if (!path) return;
    const token = getToken(), viewVersion = this._accountViewVersion || 0;
    const current = () => getToken() === token && (this._accountViewVersion || 0) === viewVersion;
    const operation = this._savingAvatar = { token };
    this.setData({ uploadingAvatar: true, avatarErrorText: '' });
    try {
      const r = await memberApi.uploadAvatar(path);
      if (!current()) return;
      this._avatarVersion = (this._avatarVersion || 0) + 1;
      this.setData({ 'profile.avatar': r.avatar });
      wx.showToast({ title: t('me_avatar_ok'), icon: 'success' });
    } catch (err) {
      if (!current()) return;
      const key = memberApi.avatarErrorKey(err);
      this.setData({ avatarErrorText: t(key) });
      wx.showToast({ title: t(key === 'me_avatar_domain_error' ? 'me_avatar_domain_toast' : 'me_save_fail'), icon: 'none' });
    } finally {
      if (this._savingAvatar === operation) {
        this._savingAvatar = null;
        this.setData({ uploadingAvatar: false });
        // Returning to this account during the upload may have read the old
        // avatar. Reconcile the visible view once the write has settled.
        if (getToken() === token && this._accountVisible && !current()) await this._load();
      }
    }
  },

  startEditNick() {
    if (isLoggedIn() && !this._savingNick) this.setData({ editingNick: true }); },
  onNickDone(e) {
    const v = (e && e.detail && e.detail.value || '').trim();
    this.setData({ editingNick: false });
    if (!isLoggedIn() || !v || Array.from(v).length > 20 || this._savingNick) return;
    if (v === this.data.profile.nickname) { this.closeProfile(); return; }
    return this.onProfileSave({ detail: { nickname: v } });
  },
  async onProfileSave(e) {
    if (!isLoggedIn() || this._savingNick) return;
    const changes = e.detail;
    const token = getToken(), viewVersion = this._accountViewVersion || 0;
    const current = () => getToken() === token && (this._accountViewVersion || 0) === viewVersion;
    const operation = this._savingNick = {};
    this.setData({ savingProfile: true });
    try {
      const saved = await memberApi.updateProfile(changes);
      if (!current()) return;
      const update = { showProfile: false };
      Object.keys(changes).forEach(key => { update['profile.' + key] = saved[key]; });
      update['profile.card_name'] = cardDisplayName({ ...this.data.profile, ...saved });
      this.setData(update);
      await this._load();
      if (current()) wx.showToast({ title: t(Object.keys(changes).length === 1 && 'nickname' in changes ? 'me_nick_ok' : 'me_profile_ok'), icon: 'success' });
    } catch (err) {
      if (current()) wx.showToast({ title: t('me_save_fail'), icon: 'none' });
    } finally { if (this._savingNick === operation) { this._savingNick = null; this.setData({ savingProfile: false }); } }
  },

  openProfile() {
    if (!isLoggedIn()) { this.openAccountServices(); return; }
    this.setData({ showProfile: true, phoneBindError: '' });
  },
  openAccountServices() { this.setData({ showProfile: false, showAccountServices: true, phoneBindError: '' }); },
  closeAccountServices() { this.setData({ showAccountServices: false, phoneBindError: '' }); },
  onCardFlipChange(e) { this.setData({ cardFlipped: e.detail.flipped }); },
  closeProfile() { this.setData({ showProfile: false, editingNick: false, phoneBindError: '' }); },
  stopProfileEvent() {},

  async onBindPhone(e) {
    if (!isLoggedIn() || this._bindingPhone) return;
    const code = e && e.detail && e.detail.code || '';
    if (!code) {
      const msg = t('phone_bind_not_completed');
      this.setData({ phoneBindError: msg });
      wx.showToast({ title: msg, icon: 'none' });
      return;
    }
    if (code === this._lastPhoneCode) return;
    const token = getToken(), owner = getUser();
    const ownerId = owner && owner.id != null ? String(owner.id) : '';
    if (!token || !ownerId) return;
    const viewVersion = this._accountViewVersion || 0;
    const current = () => getToken() === token && (this._accountViewVersion || 0) === viewVersion;
    const operation = this._bindingPhone = {};
    this._lastPhoneCode = code;
    this.setData({ bindingPhone: true, phoneBindError: '' });
    try {
      const result = await authApi.bind('phone', { code });
      if (!current()) return;
      const user = result && result.user;
      if (!result || result.success !== true || !user || String(user.id) !== ownerId ||
          user.phone_bound !== true || user.phone_verified !== true) throw { code: 'PHONE_BIND_RESULT_UNKNOWN' };
      const update = { 'profile.phone_bound': true, 'profile.phone_verified': true, phoneBindError: '' };
      if (user.phone_masked) update['profile.phone_masked'] = user.phone_masked;
      this.setData(update);
      await this._load();
      if (!current()) return;
      wx.showToast({ title: t('phone_bind_ok'), icon: 'success' });
      if (['not_enrolled', 'phone_required'].includes(this.data.membershipState)) {
        this.openMembership({ skipProfile: true });
      } else if (this.data.starterPending) {
        this.setData({ showProfile: false, showAccountServices: false });
        this._openStarter();
      }
    } catch (err) {
      if (!current()) return;
      const errCode = membershipApi.errorCode(err);
      const known = ['PHONE_ALREADY_BOUND', 'PHONE_REBIND_REQUIRES_SUPPORT', 'WECHAT_PHONE_CODE_INVALID', 'WECHAT_PHONE_FORMAT_INVALID', 'WECHAT_PHONE_UNAVAILABLE'].includes(errCode);
      const key = errCode === 'PHONE_ALREADY_BOUND' ? 'phone_bound_elsewhere'
        : errCode === 'PHONE_REBIND_REQUIRES_SUPPORT' ? 'phone_rebind_support'
        : errCode === 'WECHAT_PHONE_FORMAT_INVALID' ? 'phone_format_invalid'
        : errCode === 'WECHAT_PHONE_UNAVAILABLE' ? 'phone_service_unavailable'
        : errCode === 'PHONE_BIND_RESULT_UNKNOWN' ? 'phone_bind_unknown'
        : known ? 'phone_bind_fail' : 'phone_bind_unknown';
      const msg = t(key);
      this.setData({ phoneBindError: msg });
      wx.showToast({ title: msg, icon: 'none' });
      if (!known) await this._load();
    } finally {
      if (this._bindingPhone === operation) {
        this._bindingPhone = null;
        this.setData({ bindingPhone: false });
      }
    }
  },

  managePhone() {
    wx.showModal({ title: t('phone_manage_title'),
      content: t('phone_manage_copy', { phone: this.data.profile.phone_masked || '' }),
      showCancel: false, confirmText: t('confirm') });
  },

  openPointsShop() { wx.navigateTo({url:'/packages/rewards/pages/shop/index'}); },
  // 订单已从 shell 面板撤走，改为独立页面：点击「订单」跳转进入。
  openOrders() { if (LOGIN_PILOT) return; wx.navigateTo({ url: '/pages/orders/orders' }); },
  closePointsShop() { this.setData({ showPointsShop: false }); },
  lockedTip() { wx.showToast({ title: t('me_soon'), icon: 'none' }); },

  // 切语言：中 ⇄ 英（会重启小程序让所有页面换掉）
  onSwitchLang() {
    const next = getLang() === 'en' ? 'zh' : 'en';
    setLang(next);
  },

  // 退出登录：清 JWT 和用户信息，回登录页（换账号用）
  onLogout() {
    wx.showModal({
      title: t('me_logout_title'),
      content: t('me_logout_body'),
      confirmText: t('me_logout'),
      cancelText: t('cancel'),
      success: (r) => {
        if (!r.confirm) return;
        const { logout } = require('../../utils/auth');
        logout();
        this.setData({ showProfile: false, showAccountServices: false });
        this.onShow();
        wx.reLaunch({ url: '/pages/login/login' });
      }
    });
  }
};
