const { LOGIN_PILOT } = require('../config');
// The four main tabs share one native page and navigation bar.
const SHELL = 'pages/lounge/lounge';
const TABS = ['home', 'menu', 'shop', 'member'];
// 底部任务栏条目：点单改为首页「堂食点单」进入，订单改为独立页面，栏内为积分商城。
const TAB_BAR_KEYS = ['home', 'shop', 'member'];

function switchTab(options) {
  const match = /^\/pages\/(home|menu|shop|member)\/\1(?:\?.*)?$/.exec(options.url || '');
  if (!match) {
    const error = { errMsg: 'switchTab:fail invalid tab route' };
    if (options.fail) options.fail(error);
    if (options.complete) options.complete(error);
    return;
  }
  const tab = LOGIN_PILOT && match[1] === 'orders' ? 'menu' : match[1];
  const pages = getCurrentPages();
  const index = pages.findIndex(page => page.route === SHELL);
  if (index >= 0) {
    const shell = pages[index];
    shell.selectTab(tab);
    if (index !== pages.length - 1) {
      wx.navigateBack({ delta: pages.length - 1 - index, success: options.success, fail: options.fail, complete: options.complete });
    } else {
      const result = { errMsg: 'switchTab:ok' };
      if (options.success) options.success(result);
      if (options.complete) options.complete(result);
    }
    return;
  }
  wx.reLaunch({ url: '/' + SHELL + '?tab=' + tab, success: options.success, fail: options.fail, complete: options.complete });
}

module.exports = { switchTab, SHELL, TABS, TAB_BAR_KEYS };
