// One controller shared by the standalone recovery page and the menu card.
const controller = require('./controller');
Page(require('../../utils/page-motion').withMotion({
  ...controller,
  onLoad(query = {}) {
    // A native scan/login may have returned through the original checkout URL.
    // Rejoin the mounted menu card when available; order-history/recovery links
    // and cold standalone entries keep the original page and controller.
    if (!query.id && !query.controlled && (query.from_cart === '1' || query.fulfillment === 'takeaway')) {
      const pages = getCurrentPages();
      const index = pages.findIndex(page => page.route === 'pages/lounge/lounge');
      const shell = pages[index];
      const panel = shell && shell.selectComponent && shell.selectComponent('#menu-panel');
      if (panel && panel.openInlineCheckout && index < pages.length - 1) {
        this._inlineHandoff = true;
        const url = '/pages/checkout-formal/checkout-formal?' + Object.keys(query).map(key => encodeURIComponent(key) + '=' + encodeURIComponent(query[key])).join('&');
        shell.selectTab('menu');
        panel.openInlineCheckout(url);
        wx.navigateBack({ delta: pages.length - 1 - index, fail: () => {
          this._inlineHandoff = false;
          panel.closeCartPanel();
          controller.onLoad.call(this, query);
          controller.onShow.call(this);
        } });
        return;
      }
    }
    controller.onLoad.call(this, query);
  },
  onShow() { if (!this._inlineHandoff) return controller.onShow.call(this); }
}));
