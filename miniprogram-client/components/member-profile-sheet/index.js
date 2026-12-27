const { setSheetVisibility, clearSheetVisibility } = require('../../utils/member-sheet-visibility');
const copy = {
  zh: { title:'个人信息', close:'关闭', nickname:'名字', placeholder:'填写你的名字', gender:'性别', optional:'选填', male:'男', female:'女', private:'不公开', birthday:'生日', birthdayPlaceholder:'年 / 月 / 日', clearBirthday:'清空生日', birthdayInvalid:'请选择有效的生日，不能晚于今天', phone:'手机号', bindPhone:'绑定手机号', bindingPhone:'正在绑定…', joinMembership:'加入会员', member:'会员编号', save:'保存信息', saving:'正在保存…', required:'请填写名字', invalid:'名字不能包含换行或控制字符', tooLong:'名字最多 20 个字', services:'账户与服务', logout:'退出登录' },
  en: { title:'Personal details', close:'Close', nickname:'Name', placeholder:'Your name', gender:'Gender', optional:'Optional', male:'Male', female:'Female', private:'Private', birthday:'Birthday', birthdayPlaceholder:'Year / Month / Day', clearBirthday:'Clear birthday', birthdayInvalid:'Choose a valid birthday no later than today', phone:'Phone', bindPhone:'Link phone', bindingPhone:'Linking…', joinMembership:'Join membership', member:'Member number', save:'Save details', saving:'Saving…', required:'Enter your name', invalid:'Names cannot contain line breaks or control characters', tooLong:'Use up to 20 characters', services:'Account & services', logout:'Log out' }
};

// Emit changed fields only. The parent owns authenticated persistence and closes
// after server confirmation; cancelling never changes saved profile values.
Component({
  properties: { show:Boolean, nickname:String, gender:{type:Number,value:0}, birthday:String, phoneMasked:String, bindingPhone:Boolean, phoneError:String, canJoinMembership:Boolean, canLogout:Boolean, memberId:String, busy:Boolean, lang:{type:String,value:'zh'} },
  data: { mounted:false, entered:false, copy:copy.zh, draft:'', genderDraft:0, birthdayDraft:'', today:'', birthdayValid:true, count:0, valid:false, changed:false, validation:'', submitting:false },
  observers: {
    show(show) {
      if (show === this._wasShown) return;
      this._wasShown = show;
      setSheetVisibility(this, show);
      if (show) {
        this.setData({draft:this.data.nickname || '',genderDraft:this.data.gender,birthdayDraft:this.data.birthday || '',
          today:new Date(Date.now() + 8 * 3600000).toISOString().slice(0,10),submitting:false,validation:''});
        this._validate();
      }
    },
    busy(busy) { if (!busy) this.setData({submitting:false}); },
    lang(lang) { this.setData({copy:copy[lang === 'en' ? 'en' : 'zh']}); this._validate(); }
  },
  lifetimes: { detached() { clearSheetVisibility(this); } },
  methods: {
    stop() {},
    _validate() {
      const name = this.data.draft.trim(), count = Array.from(name).length;
      const invalid = /[\u0000-\u001f\u007f-\u009f]/.test(name);
      const birthday = this.data.birthdayDraft;
      const parsed = new Date(birthday + 'T00:00:00Z');
      const birthdayValid = !birthday || (/^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(birthday) &&
        Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0,10) === birthday && birthday >= '0001-01-01' && birthday <= this.data.today);
      this.setData({count,birthdayValid,valid:count > 0 && count <= 20 && !invalid && birthdayValid,
        changed:name !== this.data.nickname || this.data.genderDraft !== this.data.gender || birthday !== (this.data.birthday || '')});
    },
    input(event) {
      if (this.data.busy || this.data.submitting) return;
      const draft = event.detail.value;
      this.setData({draft,validation:''});
      this._validate();
    },
    chooseGender(event) {
      if (!this.data.show || this.data.busy || this.data.submitting) return;
      const gender = Number(event.currentTarget.dataset.gender);
      if (![0,1,2].includes(gender)) return;
      this.setData({genderDraft:gender,validation:''});this._validate();
    },
    chooseBirthday(event) {
      if (!this.data.show || this.data.busy || this.data.submitting) return;
      this.setData({birthdayDraft:event.detail.value,validation:''});this._validate();
      if (!this.data.birthdayValid) this.setData({validation:this.data.copy.birthdayInvalid});
    },
    clearBirthday() {
      if (!this.data.show || this.data.busy || this.data.submitting) return;
      this.setData({birthdayDraft:'',validation:''});this._validate();
    },
    submit() {
      if (!this.data.show || this.data.busy || this.data.submitting) return;
      this._validate();
      if (!this.data.valid) {
        const c = this.data.copy;
        this.setData({validation:!this.data.count ? c.required : this.data.count > 20 ? c.tooLong : !this.data.birthdayValid ? c.birthdayInvalid : c.invalid});
        return;
      }
      if (!this.data.changed) return;
      const changes = {};
      if (this.data.draft.trim() !== this.data.nickname) changes.nickname = this.data.draft.trim();
      if (this.data.genderDraft !== this.data.gender) changes.gender = this.data.genderDraft;
      if (this.data.birthdayDraft !== (this.data.birthday || '')) changes.birthday = this.data.birthdayDraft || null;
      this.setData({submitting:true,validation:''});
      this.triggerEvent('save',changes);
    },
    bindPhone(event) {
      if (!this.data.show || this.data.busy || this.data.submitting || this.data.bindingPhone) return;
      const detail = event && event.detail || {};
      this.triggerEvent('bindphone', { code: detail.code || '', errMsg: detail.errMsg || '' });
    },
    joinMembership() {
      if (!this.data.show || this.data.busy || this.data.submitting || this.data.bindingPhone) return;
      this.triggerEvent('joinmembership');
    },
    close() { if (!this.data.busy && !this.data.submitting && !this.data.bindingPhone) this.triggerEvent('close'); },
    services() { if (!this.data.busy && !this.data.submitting && !this.data.bindingPhone) this.triggerEvent('services'); },
    logout() { if (this.data.canLogout && !this.data.busy && !this.data.submitting && !this.data.bindingPhone) this.triggerEvent('logout'); }
  }
});
