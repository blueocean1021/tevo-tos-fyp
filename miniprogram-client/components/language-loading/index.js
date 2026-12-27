const { getLang } = require('../../utils/i18n');
Component({
  data: { lang: 'zh', retrying: false },
  lifetimes: {
    attached() { this._attached = true; this.setData({ lang: getLang() }); },
    detached() { this._attached = false; }
  },
  methods: {
    retry() {
      if (this.data.retrying) return;
      this.setData({ retrying: true });
      // This loads artwork only. It never changes the language preference.
      wx.loadSubpackage({ name: 'language', complete: () => {
        if (this._attached) this.setData({ retrying: false });
      } });
    }
  }
});
