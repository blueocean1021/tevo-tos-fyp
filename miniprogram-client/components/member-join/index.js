const membership = require('../../api/membership');
const memberApi = require('../../api/member');
const authApi = require('../../api/auth');
const { getToken, getUser } = require('../../utils/auth');

Component({
  properties: { show: { type: Boolean, value: false }, automatic: { type: Boolean, value: false }, skipProfile: { type: Boolean, value: false } },
  data: {
    dialogVisible: false, state: 'loading', busy: false, submitting: false, error: '', consentText: '',
    joined: false, phoneLinked: false, restoring: false, termsExpanded: false,
    // 新用户引导：phase='profile' 先完善资料（昵称/生日/手机号，可跳过），再确认入会。
    phase: 'join', needsPhone: true, nicknameSet: false, hasProfile: false,
    nickname: '', nicknameDraft: '', birthday: '', birthdayDraft: '', today: '',
    savingProfile: false, profileError: ''
  },
  observers: {
    show(visible) {
      if (visible) {
        require('../../utils/i18n').applyI18n(this);
        this._owner = getToken();
        this._uncertain = false;
        // Automatic login checks stay silent until an action is needed. Once
        // shown, keep the dialog mounted during refreshes and phone binding.
        this.setData({ dialogVisible: !this.data.automatic, state: 'loading', busy: false, submitting: false, error: '', consentText: '', joined: false, phoneLinked: false, restoring: false, termsExpanded: false,
          phase: 'join', needsPhone: true, nicknameSet: false, hasProfile: false,
          nickname: '', nicknameDraft: '', birthday: '', birthdayDraft: '',
          profileError: '', savingProfile: false });
        this.refresh();
      } else {
        this._generation = (this._generation || 0) + 1;
        this.setData({ dialogVisible: false });
      }
    }
  },
  lifetimes: {
    detached() { this._generation = (this._generation || 0) + 1; this._owner = null; }
  },
  methods: {
    noop() {},
    toggleTerms() {
      if (!this.data.restoring || this.data.state !== 'phone_required' || !this.data.consentText || this.data.submitting) return;
      this.setData({ termsExpanded: !this.data.termsExpanded });
    },
    _current(generation) {
      return this.data.show && this._owner && getToken() === this._owner && generation === this._generation;
    },
    _encourageProfile(offer) {
      // 全新邀请（not_enrolled）默认先展示资料步；已绑手机后自动引导（skipProfile）或昵称与手机均就绪时直接进入确认步。
      const complete = (this.data.skipProfile === true || this.data.nicknameSet === true) && offer.phoneVerified === true;
      this.setData({ phase: complete ? 'join' : 'profile' });
    },
    _applyEnrollment(result) {
      // A fresh canonical read may confirm no enrollment. Offer a new explicit
      // consent action then; never replay the previous POST or phone code.
      if (this._uncertain && result.state === 'not_enrolled') {
        this._uncertain = false;
        this.setData({ error: 'join_retry' });
      }
      this._offer = result;
      this.setData({ consentText: result.consent ? result.consent.text : '',
        joined: false, phoneLinked: typeof result.phoneVerified === 'boolean' ? result.phoneVerified : this.data.phoneLinked,
        restoring: result.state === 'phone_required',
        needsPhone: result.needsPhone === true });
      if (result.state === 'enrolled' && result.phoneVerified === true) {
        this.setData({ state: 'enrolled', joined: true, phase: 'join' });
        if (this.data.automatic && !this.data.dialogVisible) this.later();
        else this.setData({ dialogVisible: true });
      } else if (result.state === 'revoked') {
        this.setData({ state: 'revoked', phase: 'join' });
      } else if (result.state === 'not_enrolled') {
        this._encourageProfile(result);
        this._applyJoinState(result);
      } else if (result.state === 'phone_required') {
        // 老会员补绑：不重查资料，沿用原恢复流程。
        this.setData({ phase: 'join' });
        this._applyJoinState(result);
      } else {
        this.setData({ state: this._uncertain ? 'unknown' : 'unavailable', phase: 'join' });
      }
      if (result.state !== 'enrolled' || result.phoneVerified !== true) this.setData({ dialogVisible: true });
    },
    _applyJoinState(result) {
      if (['not_enrolled', 'phone_required'].includes(result.state) && !this._uncertain) {
        this.setData({ state: result.needsPhone === true ? 'phone_required' : 'invited' });
      } else {
        this.setData({ state: this._uncertain ? 'unknown' : 'unavailable' });
      }
    },
    _applyProfile(profile, generation) {
      if (!this._current(generation)) return;
      if (!profile) { this.setData({ hasProfile: false }); return; }
      const set = profile.nickname_set === true;
      this.setData({
        hasProfile: true, nicknameSet: set,
        nickname: set ? profile.nickname : '', birthday: profile.birthday || '',
        nicknameDraft: set ? profile.nickname : '', birthdayDraft: profile.birthday || '',
        today: new Date(Date.now() + 8 * 3600000).toISOString().slice(0, 10)
      });
    },
    async refresh() {
      if (this.data.busy) return;
      const generation = this._generation = (this._generation || 0) + 1;
      if (!this._owner || getToken() !== this._owner) { this.setData({ state: 'session', dialogVisible: true }); return; }
      if (!this.data.automatic) this.setData({ dialogVisible: true });
      this.setData({ state: 'loading', busy: true, error: '' });
      try {
        const [result, profile] = await Promise.all([
          membership.getEnrollment(),
          memberApi.getProfile().then(value => ({ value }), error => ({ error }))
        ]);
        if (!this._current(generation)) return;
        this._applyProfile(profile.value || null, generation);
        this._applyEnrollment(result);
      } catch (error) {
        if (this._current(generation)) this.setData({ state: this._uncertain ? 'unknown' : 'error', dialogVisible: true });
      } finally {
        if (this._current(generation)) this.setData({ busy: false, submitting: false });
        else if (this.data.show && generation === this._generation) this.setData({ busy: false, submitting: false, state: 'session', joined: false, dialogVisible: true });
      }
    },
    // —— 资料步：昵称（微信一键填入）、生日（日历选择）、手机号（微信一键授权）——
    onNicknameInput(e) {
      if (this.data.savingProfile || this.data.phase !== 'profile') return;
      this.setData({ nicknameDraft: e.detail.value || '', profileError: '' });
    },
    onBirthdayChange(e) {
      if (this.data.savingProfile || this.data.phase !== 'profile') return;
      this.setData({ birthdayDraft: e.detail.value || '', profileError: '' });
    },
    _continueToJoin() {
      const offer = this._offer || {};
      let state = this.data.state;
      if (offer.state === 'not_enrolled') {
        state = offer.needsPhone === true && !this.data.phoneLinked ? 'phone_required' : 'invited';
      }
      this.setData({ phase: 'join', state, profileError: '' });
    },
    async saveProfile() {
      if (this.data.savingProfile || this.data.busy || this.data.phase !== 'profile') return;
      if (!this._owner || getToken() !== this._owner) { this.setData({ state: 'session' }); return; }
      const changes = {};
      const nick = (this.data.nicknameDraft || '').trim();
      if (nick && nick !== this.data.nickname) {
        if (Array.from(nick).length > 20) { this.setData({ profileError: 'join_profile_nick_long' }); return; }
        changes.nickname = nick;
      }
      const birth = this.data.birthdayDraft || '';
      if (birth && birth !== this.data.birthday) changes.birthday = birth;
      if (!Object.keys(changes).length) { this._continueToJoin(); return; }
      const generation = this._generation || 0;
      this.setData({ savingProfile: true, profileError: '' });
      try {
        await memberApi.updateProfile(changes);
        if (!this._current(generation)) return;
        if (changes.nickname != null) this.setData({ nickname: changes.nickname, nicknameDraft: changes.nickname, nicknameSet: true });
        if (changes.birthday != null) this.setData({ birthday: changes.birthday, birthdayDraft: changes.birthday });
        // 资料保存后按最新邀请状态推进：已验手机号直接确认，未验则进手机号步骤。
        if (this._offer && this._offer.state === 'not_enrolled') this._applyEnrollment(this._offer);
        this._continueToJoin();
      } catch (error) {
        if (this._current(generation)) this.setData({ profileError: 'join_profile_save_fail' });
      } finally {
        if (this._current(generation)) this.setData({ savingProfile: false });
      }
    },
    skipProfile() {
      if (this.data.savingProfile || this.data.phase !== 'profile') return;
      // 跳过完善资料即视为本次暂不注册，一步关闭弹窗，不再切到第二步让用户点两次。
      this.later();
    },
    async onBindPhone(e) {
      if (this.data.busy || this._phoneInFlight) return;
      if (!this._owner || getToken() !== this._owner) { this.setData({ state: 'session', joined: false }); return; }
      const detail = e && e.detail || {}, code = detail.code;
      if (!code) { this.setData({ error: 'phone_bind_not_completed', joined: false }); return; }
      if (code === this._lastPhoneCode) return;
      const owner = getUser();
      if (!owner || owner.id == null) { this.setData({ state: 'session', joined: false }); return; }
      // The button explicitly accepts the server terms displayed BEFORE WeChat
      // authorization. Keep that exact consent across the asynchronous binding.
      const offered = this._offer;
      const consent = offered && offered.state === 'not_enrolled' && offered.consent;
      const accepted = consent && typeof consent.version === 'string' && consent.version && consent.text && consent.locale
        ? { version: consent.version, text: consent.text, locale: consent.locale } : null;
      const ownerId = String(owner.id);
      const generation = this._generation = (this._generation || 0) + 1;
      const operation = this._phoneInFlight = {};
      this._lastPhoneCode = code;
      this.setData({ busy: true, submitting: true, error: '', joined: false });
      try {
        // Exchange each WeChat authorization code once. Binding is not enrollment.
        const result = await authApi.bind('phone', { code });
        if (!this._current(generation)) return;
        const user = result && result.user;
        if (!result || result.success !== true || !user || String(user.id) !== ownerId ||
            user.phone_bound !== true || user.phone_verified !== true) throw { code: 'PHONE_BIND_RESULT_UNKNOWN' };
        this.setData({ phoneLinked: true });
        // A fresh server offer must match the accepted version, text and language
        // before the single enrollment POST — which now only happens on agree().
        const enrollment = await membership.getEnrollment();
        if (!this._current(generation)) return;
        const fresh = enrollment.consent;
        const ready = accepted && enrollment.state === 'not_enrolled' && enrollment.phoneVerified === true;
        if (ready && fresh && ['version', 'text', 'locale'].every(key => fresh[key] === accepted[key])) {
          this._offer = enrollment;
          // 手机号已绑定 ≠ 已入会：停留到明确确认，绝不替用户自动入会。
          this.setData({ consentText: fresh.text, restoring: false, phoneLinked: true });
          this._applyEnrollment(enrollment);
          if (this.data.phase === 'join') this.setData({ state: 'invited' });
        } else {
          this._applyEnrollment(enrollment);
          if (ready) this.setData({ error: 'join_changed' });
        }
      } catch (error) {
        if (this._current(generation)) {
          const code = membership.errorCode(error);
          // Provider rejection happens before persistence. Show the actual failure;
          // only uncertain network/commit results need a membership status read.
          const known = ['PHONE_ALREADY_BOUND', 'PHONE_REBIND_REQUIRES_SUPPORT', 'WECHAT_PHONE_CODE_INVALID', 'WECHAT_PHONE_FORMAT_INVALID', 'WECHAT_PHONE_UNAVAILABLE'].includes(code);
          this.setData({ state: known ? 'phone_required' : 'phone_unknown', joined: false,
            error: code === 'PHONE_ALREADY_BOUND' ? 'phone_bound_elsewhere' : code === 'PHONE_REBIND_REQUIRES_SUPPORT' ? 'phone_rebind_support' : code === 'WECHAT_PHONE_FORMAT_INVALID' ? 'phone_format_invalid' : code === 'WECHAT_PHONE_UNAVAILABLE' ? 'phone_service_unavailable' : known ? 'phone_bind_fail' : '' });
        }
      } finally {
        if (this._phoneInFlight === operation) this._phoneInFlight = null;
        if (this._current(generation)) this.setData({ busy: false, submitting: false });
        else if (this.data.show && generation === this._generation) this.setData({ busy: false, submitting: false, state: 'session', joined: false });
      }
    },
    async agree() {
      if (this.data.busy || this.data.state !== 'invited' || this._uncertain || !this._offer || this._offer.phoneVerified !== true) return;
      if (!this._owner || getToken() !== this._owner) { this.setData({ state: 'session' }); return; }
      const generation = this._generation = (this._generation || 0) + 1;
      this.setData({ busy: true, submitting: true, error: '' });
      try {
        await this._submitEnrollment(this._offer, generation);
      } finally {
        if (this._current(generation)) this.setData({ busy: false, submitting: false });
        else if (this.data.show && generation === this._generation) this.setData({ busy: false, submitting: false, state: 'session', joined: false });
      }
    },
    async _submitEnrollment(offer, generation) {
      if (!this._current(generation) || this._uncertain) return;
      // A timeout may have persisted consent: keep the result unknown and query only.
      this._uncertain = true;
      this.setData({ state: 'joining', joined: false, error: '' });
      try {
        const result = await membership.join(offer);
        if (!this._current(generation)) return;
        const enrolled = result.state === 'enrolled' && result.phoneVerified === true;
        this.setData({ state: enrolled ? 'enrolled' : 'unknown', joined: enrolled });
      } catch (error) {
        if (this._current(generation)) {
          if (['MEMBERSHIP_CONSENT_VERSION_CHANGED', 'PHONE_VERIFICATION_REQUIRED'].includes(membership.errorCode(error))) {
            this._uncertain = false;
            this.setData({ state: 'changed', consentText: '' });
          } else this.setData({ state: 'unknown' });
        }
      }
    },
    later() {
      if (this.data.submitting) return;
      const enrolled = this.data.state === 'enrolled' && getToken() === this._owner;
      this._generation = (this._generation || 0) + 1;
      // This event is presentation only. It must never set local price eligibility.
      this.triggerEvent('done', { enrolled });
    }
  }
});