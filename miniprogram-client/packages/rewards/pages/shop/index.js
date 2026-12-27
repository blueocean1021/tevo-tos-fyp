const {getLang}=require('../../../../utils/i18n');
Page({
  data: {
    lang: getLang(),
    initialScene: 'shop'
  },
  onLoad(options = {}) {
    if (options.scene === 'wallet') {
      this.setData({ initialScene: 'wallet' });
    }
  },
  onShow() {
    const lang = getLang();
    if (lang !== this.data.lang) this.setData({ lang });
    const panel = this.selectComponent && this.selectComponent('#rewardPanel');
    if (panel && typeof panel.onHostShow === 'function') panel.onHostShow();
  }
});
