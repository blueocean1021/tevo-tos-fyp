const { LOGIN_PILOT } = require('../../config');
const tabNavigation = require('../../utils/tab-navigation');
const authApi = require('../../api/auth');
const { setToken, setUser, getUser, setJoinHinted, isJoinHinted } = require('../../utils/auth');
// 原来漏了这一行，手机号那几个方法里的 t() 一调就 ReferenceError（2026-08-03 补）
const { t } = require('../../utils/i18n');

function returnRoute(raw) {
  if(typeof raw!=='string' || raw.length>2048)return '';
  let route=raw;
  // Decode the outer next parameter once. Leave the destination's query encoded.
  if(!route.startsWith('/') && route!=='checkout') {
    try { route=decodeURIComponent(route); } catch(_) { return ''; }
  }
  if(route==='checkout')return route;
  return /^\/pages\/[a-z0-9-]+\/[a-z0-9-]+(?:\?[^\s#]*)?$/.test(route)?route:'';
}

Page(require('../../utils/page-motion').withMotion({
  _setView(patch, done) { this.setData(require('../../utils/display-language').view(patch, this.data.lang, this.data.displayCopy), done); },
  data: { agreed: false, phoneLogin: !LOGIN_PILOT && require('../../config').PHONE_LOGIN,
    loginAvailable: !require('../../config').READONLY_CATALOG_PREVIEW,
    errorText: '', showMemberJoin: false, navigationPending: false,
    mode: 'entry',      // entry=两个入口 | phone=手机号登录
    phone: '',
    code: '',
    sending: false,
    countdown: 0,
    loading: false,
    logoError: false    // logo 图片还没放进 images/ 时，显示文字兜底
  },

  // logo 图片加载失败（还没放 images/logo.png）→ 用文字 Tévo 兜底
  onLogoError() { this._setView({ logoError: true }); },

  onLoad(query) {
    this.setData({ agreed: false });
    require('../../utils/i18n').applyI18n(this);
    this._next = returnRoute(query && query.next);
    this._invalidNext=!!(query && query.next) && !this._next;
  },

  onAgreementChange(e) { this.setData({ agreed: e.detail.agreed }); },
  _hasAgreement() {
    if (this.data.agreed) return true;
    require('../../utils/display-language').toast({ title: '请先阅读并勾选同意协议', icon: 'none' });
    return false;
  },

  // —— 微信一键登录 ——
  async onWxLogin() {
    if (this.data.loading || !this.data.loginAvailable || !this._hasAgreement()) return;
    this._setView({ loading: true, errorText: '' });
    try {
      const res = await authApi.loginWithWeChat();
      this._afterLogin(res);
    } catch (e) {
      this._setView({ errorText: t(authApi.loginErrorKey(e)) });
      if(/^\/pages\/scan\/scan(?:\?|$)/.test(this._next || '')) {
        require('../../utils/scan-failure').home(this.data.errorText);
      }
    } finally {
      this._setView({ loading: false });
    }
  },

  // —— 先不登录，直接去点餐 ——
  // 逛菜单、加购物车都不用登录；到结算那一步才会弹登录（购物车页已有登录弹层）。
  onGuest() {
    // “先不登录，直接点餐”不能继续使用 next 参数。
    // 否则从订单页进来时会形成：订单页 → 登录页 → 订单页 → 登录页的死循环。
    const app = getApp();
    app.globalData.guestMode = true;
    tabNavigation.switchTab({
      url: '/pages/menu/menu',
      fail: () => wx.reLaunch({ url: '/pages/menu/menu' })
    });
  },

  // —— 切换到手机号登录 ——
  toPhone() {
      if (LOGIN_PILOT) return; this._setView({ mode: 'phone' }); },
  toEntry() { this._setView({ mode: 'entry' }); },

  onPhoneInput(e) { this._setView({ phone: e.detail.value }); },
  onCodeInput(e) { this._setView({ code: e.detail.value }); },

  async onSendCode() {
      if (!this._hasAgreement()) return;
      if (LOGIN_PILOT) return;
    const phone = this.data.phone.trim();
    if (!/^1\d{10}$/.test(phone)) {
      require('../../utils/display-language').toast({ title: t('login_phone_bad'), icon: 'none' });
      return;
    }
    if (this.data.countdown > 0) return;
    this._setView({ sending: true });
    try {
      const res = await authApi.sendCode(phone);
      const tip = res.demo_code ? `验证码已发送（demo：${res.demo_code}）` : '验证码已发送';
      require('../../utils/display-language').toast({ title: tip, icon: 'none' });
      this._startCountdown();
    } catch (e) {
      require('../../utils/display-language').toast({ title: '发送失败', icon: 'none' });
    } finally {
      this._setView({ sending: false });
    }
  },

  _startCountdown() {
    this._setView({ countdown: 60 });
    this._timer = setInterval(() => {
      const c = this.data.countdown - 1;
      if (c <= 0) { clearInterval(this._timer); this._setView({ countdown: 0 }); }
      else this._setView({ countdown: c });
    }, 1000);
  },

  async onPhoneLogin() {
      if (!this._hasAgreement()) return;
      if (LOGIN_PILOT) return;
    const phone = this.data.phone.trim();
    const code = this.data.code.trim();
    if (!/^1\d{10}$/.test(phone)) { require('../../utils/display-language').toast({ title: t('login_phone_bad'), icon: 'none' }); return; }
    if (!code) { require('../../utils/display-language').toast({ title: t('login_code_bad'), icon: 'none' }); return; }
    this._setView({ loading: true });
    try {
      const res = await authApi.verifyPhone(phone, code);
      if (res.error) { require('../../utils/display-language').toast({ title: res.error, icon: 'none' }); return; }
      this._afterLogin(res);
    } catch (e) {
      require('../../utils/display-language').toast({ title: '登录失败', icon: 'none' });
    } finally {
      this._setView({ loading: false });
    }
  },

  // —— 登录成功：存 JWT，按入口决定是否引导注册 ——
  _afterLogin(res) {
    getApp().globalData.guestMode = false;
    setToken(res.token);
    setUser(res.user || null);
    require('../../utils/display-language').toast({ title: '登录成功', icon: 'success' });
    const userId = res && res.user && res.user.id != null ? String(res.user.id) : '';
    const orderingFlow = this._invalidNext || this._next === 'checkout' ||
      /^\/pages\/(?:scan|menu|cart|checkout-formal|checkout)(?:\/|\?|$)/.test(this._next || '');
    // 扫码点餐/结账流或已跳过过的账号，登录完直接回原流程，不插队弹会员注册。
    if (orderingFlow || (userId && isJoinHinted(userId))) {
      this._go();
      return;
    }
    this._setView({ showMemberJoin: true });
  },

  onMembershipDone() {
    // 登录页已弹过入会引导（无论入会成功还是「暂不加入」），
    // 跳转到「我的」页后不得重复自动弹出。
    const user = getUser();
    if (user && user.id != null) setJoinHinted(String(user.id));
    this._setView({ showMemberJoin: false });
    this._go();
  },
  onRetryNavigation() { if(this.data.navigationPending)this._go(); },

  // 跳走。带 fail 兜底：redirectTo 失败过就会停在原地，页面没画出来看着像"黑屏"。
  _go() {
    if (LOGIN_PILOT) { tabNavigation.switchTab({ url: '/pages/member/member' }); return; }
    this._setView({navigationPending:false});
    const fallback = () => {
      if(this._invalidNext || /^\/pages\/scan\/scan(?:\?|$)/.test(this._next || '')) {
        this._setView({mode:'entry',navigationPending:true,errorText:'登录已完成，暂未返回桌台核对页。请重试返回，尚未确认开台。'});
        return;
      }
      tabNavigation.switchTab({ url: '/pages/menu/menu' });
    };
    if(this._invalidNext) {
      this._next='/pages/scan/scan';this._invalidNext=false;
    }
    if (this._next === 'checkout') {
      wx.redirectTo({ url: '/pages/checkout/checkout', fail: fallback });
      return;
    }
    // 支持从任意页跳过来登录后返回
    if (this._next) {
      if (['/pages/home/home', '/pages/menu/menu', '/pages/shop/shop', '/pages/member/member'].includes(this._next)) {
        tabNavigation.switchTab({ url: this._next, fail: fallback });
      } else {
        wx.redirectTo({ url: this._next, fail: fallback });
      }
      return;
    }
    // 已经选过桌台/打包的，直接进菜单，别再让人扫一次
    const app = getApp();
    if (app.globalData.table || app.globalData.entry === 'takeaway') {
      tabNavigation.switchTab({ url: '/pages/menu/menu', fail: fallback });
      return;
    }
    wx.redirectTo({ url: '/pages/scan/scan', fail: fallback });
  },

  onUnload() { if (this._timer) clearInterval(this._timer); }
}));
