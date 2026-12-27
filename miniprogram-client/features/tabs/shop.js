const { getLang, applyI18n } = require('../../utils/i18n');

// 积分商城作为 shell 面板常驻（任务栏中间项），不再跳转到独立页面。
module.exports = {
  data: { lang: getLang() },
  onShow() {
    applyI18n(this);
    const panel = this.selectComponent && this.selectComponent('#shop-reward-panel');
    if (panel && panel.refreshBalance) panel.refreshBalance();
  }
};
