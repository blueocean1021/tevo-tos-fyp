Component({
  properties: {
    checked: { type: Boolean, value: false },
    lang: { type: String, value: 'zh' }
  },
  methods: {
    onChange(e) { this.triggerEvent('change', { agreed: e.detail.value.includes('agree') }); },
    openService() { wx.navigateTo({ url: '/pages/agreement/agreement' }); },
    openPrivacy() {
      const fail = () => require('../../utils/display-language').toast({ title: '隐私政策暂未打开，请稍后重试', icon: 'none' });
      if (!wx.openPrivacyContract) { fail(); return; }
      wx.openPrivacyContract({ fail });
    }
  }
});
