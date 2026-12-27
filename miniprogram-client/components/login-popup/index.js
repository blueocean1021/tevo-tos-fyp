const { LOGIN_PILOT } = require('../../config');
const authApi = require('../../api/auth');
const { t } = require('../../utils/i18n');
const { setToken, setUser, getUser, setJoinHinted } = require('../../utils/auth');

Component({
  lifetimes: {
    attached() { require('../../utils/i18n').applyI18n(this); },
    detached() { clearInterval(this._timer); }
  },
  properties: {
    show: { type: Boolean, value: false },
    title: { type: String, value: '' },
    subtitle: { type: String, value: '' },
    closable: { type: Boolean, value: true }   // 是否允许关闭
  },
  data: { agreed: false, phoneLogin: !LOGIN_PILOT && require('../../config').PHONE_LOGIN,
    loginAvailable: !require('../../config').READONLY_CATALOG_PREVIEW, errorText: '',
    showMemberJoin: false, anim: false, mode: 'entry', phone: '', code: '', countdown: 0, loading: false },
  observers: {
    show(v) {
      if (v) {
        require('../../utils/i18n').applyI18n(this);
        setTimeout(() => this.setData({ anim: true }), 20);
      }
      else this.setData({ agreed: false, showMemberJoin: false, anim: false, mode: 'entry' });
    }
  },
  methods: {
    close() { if (!this.data.showMemberJoin && this.data.closable) this.triggerEvent('close'); },
    noop() {},
    toPhone() {
      if (LOGIN_PILOT) return; this.setData({ mode: 'phone' }); },
    toEntry() { this.setData({ mode: 'entry' }); },
    onPhone(e) { this.setData({ phone: e.detail.value }); },
    onCode(e) { this.setData({ code: e.detail.value }); },

    onAgreementChange(e) { this.setData({ agreed: e.detail.agreed }); },
    _hasAgreement() {
      if (this.data.agreed) return true;
      require('../../utils/display-language').toast({ title: '请先阅读并勾选同意协议', icon: 'none' });
      return false;
    },

    async onWxLogin() {
      if (this.data.loading || !this.data.loginAvailable || !this._hasAgreement()) return;
      this.setData({ loading: true, errorText: '' });
      try { const res = await authApi.loginWithWeChat(); this._ok(res); }
      catch (e) { this.setData({ errorText: t(authApi.loginErrorKey(e)) }); }
      finally { this.setData({ loading: false }); }
    },
    async sendCode() {
      if (!this._hasAgreement()) return;
      if (LOGIN_PILOT) return;
      const p = this.data.phone.trim();
      if (!/^1\d{10}$/.test(p)) { require('../../utils/display-language').toast({ title: t('login_phone_bad'), icon: 'none' }); return; }
      if (this.data.countdown > 0) return;
      try {
        const res = await authApi.sendCode(p);
        require('../../utils/display-language').toast({ title: res.demo_code ? '验证码：' + res.demo_code : '已发送', icon: 'none' });
        this.setData({ countdown: 60 });
        this._timer = setInterval(() => {
          const c = this.data.countdown - 1;
          if (c <= 0) { clearInterval(this._timer); this.setData({ countdown: 0 }); }
          else this.setData({ countdown: c });
        }, 1000);
      } catch (e) {
        require('../../utils/display-language').toast({ title: '发送失败', icon: 'none' });
      }
    },
    async onPhoneLogin() {
      if (!this._hasAgreement()) return;
      if (LOGIN_PILOT) return;
      const p = this.data.phone.trim(), c = this.data.code.trim();
      if (!/^1\d{10}$/.test(p)) { require('../../utils/display-language').toast({ title: t('login_phone_bad'), icon: 'none' }); return; }
      if (!c) { require('../../utils/display-language').toast({ title: t('login_code_bad'), icon: 'none' }); return; }
      this.setData({ loading: true });
      try {
        const res = await authApi.verifyPhone(p, c);
        if (res.error) { require('../../utils/display-language').toast({ title: res.error, icon: 'none' }); return; }
        this._ok(res);
      } catch (e) {
        require('../../utils/display-language').toast({ title: t('login_fail'), icon: 'none' });
      } finally {
        this.setData({ loading: false });
      }
    },
    _ok(res) {
      getApp().globalData.guestMode = false;
      setToken(res.token); setUser(res.user || null);
      require('../../utils/display-language').toast({ title: t('login_ok'), icon: 'success' });
      // 点餐/结算/首页浮层登录成功后直接继续原业务流，不再强插会员注册弹窗。
      // 用户主动进入「我的」页时由会员页按 isJoinHinted 控制是否提示一次。
      this.triggerEvent('success');
    },
    onMembershipDone() {
      // 结算等场景的登录弹层完成后同样打「已提示」标记，
      // 避免随后进入「我的」页又自动弹出一次入会资料界面。
      const user = getUser();
      if (user && user.id != null) setJoinHinted(String(user.id));
      // The parent closes the whole sheet. Resetting this first briefly paints
      // the login form again between membership completion and parent closure.
      this.triggerEvent('success');
    }
  }
});
