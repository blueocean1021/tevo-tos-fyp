const { LOGIN_PILOT } = require('../config');
const tabNavigation = require('../utils/tab-navigation');
const { createAnimator } = require('../utils/liquid-navigation');
// tabBar 文案随语言切换。⚠️ 不能算成模块常量：reLaunch 不重启 JS 引擎，
// 常量只会在首次加载时求值一次，切了语言也不变（2026-07-30 实测踩过）。
const _i18n = require('../utils/i18n');
const ACTIVE_WEIGHT = 1.6;
function tabTexts() {
  return _i18n.getLang() === 'en'
    ? { home: 'Home', shop: 'Points shop', member: 'Profile' }
    : { home: '首页', shop: '积分商城', member: '我的' };
}

Component({
  properties: {
    selected: { type: Number, value: 0 },
    hiddenBar: { type: Boolean, value: false }
  },
  observers: {
    'selected, list'() { this._syncIndicator(); },
    hidden(h) { this._syncHidden(h, this.data.hiddenBar); },
    hiddenBar(hb) { this._syncHidden(this.data.hidden, hb); },
    'hidden, hiddenBar'(h, hb) { this._syncHidden(h, hb); }
  },
  lifetimes: {
    attached() {
      this._alive = true;
      this._layoutEpoch = 0;
      this._wasHidden = this.data.hidden;
      this.setData({ list: this.data.list.map(i => ({ ...i, text: tabTexts()[i.key] })) });
      this._syncIndicator();
    },
    ready() { this._measureLiquid(); },
    detached() { this._alive = false; this._liquid?.destroy(); }
  },
  pageLifetimes: {
    hide() { this._suspended = true; this._layoutEpoch++; this._liquid?.pause(); },
    show() { this._suspended = false; if (this._alive) this._measureLiquid(); },
    resize() { this._measureLiquid(); }
  },
  data: { loginPilot: !!LOGIN_PILOT,
    selectedSlot: 0,
    activeWeight: ACTIVE_WEIGHT,
    slotWidth: 100 / ((LOGIN_PILOT ? 2 : 3) - 1 + ACTIVE_WEIGHT),
    hidden: false,
    motionReady: false,
    noSelection: false,
    list: [
      { key: 'home', text: tabTexts().home, path: '/pages/home/home' },
      { key: 'shop', text: tabTexts().shop, path: '/pages/shop/shop' },
      { key: 'member', text: tabTexts().member, path: '/pages/member/member' }
    ]
  },
  methods: {
    _syncHidden(h, hb) {
      const value = !!(h || hb);
      if (value === this._wasHidden) return;
      this._wasHidden = value;
      if (value) { this._layoutEpoch++; this._liquid?.pause(); }
      else if (this._alive) this._measureLiquid();
    },
    refreshLanguage() {
      this.setData({ list: this.data.list.map(item => ({ ...item, text: tabTexts()[item.key] })) });
    },
    _syncIndicator() {
      const selected = this.data.list[this.data.selected];
      const visible = this.data.list.filter(item => !this.data.loginPilot || item.key !== 'shop');
      const selectedSlot = visible.findIndex(item => selected && item.key === selected.key);
      if (selectedSlot >= 0 && selectedSlot !== this.data.selectedSlot) this.setData({ selectedSlot });
      if (this.data.noSelection !== (selectedSlot < 0)) this.setData({ noSelection: selectedSlot < 0 });
      if (selectedSlot >= 0) this._liquid?.moveTo(selectedSlot, this.data.hidden || this.data.hiddenBar || this._suspended);
    },
    _measureLiquid() {
      if (!this._alive || this.data.hidden || this.data.hiddenBar || this._suspended) return;
      const epoch = ++this._layoutEpoch;
      wx.nextTick(() => {
        if (!this._alive || this._suspended || this.data.hidden || this.data.hiddenBar || epoch !== this._layoutEpoch) return;
        this.createSelectorQuery()
          .select('.liquid-canvas').fields({ node: true, size: true })
          .select('.tabbar-track').boundingClientRect()
          .select('.tab-indicator').boundingClientRect()
          .select('.motion-preference').fields({ computedStyle: ['opacity'] })
          .exec(([surface, track, bubble, preference]) => {
            if (!this._alive || this._suspended || this.data.hidden || this.data.hiddenBar || epoch !== this._layoutEpoch) return;
            this._liquid?.destroy(); this._liquid = null;
            const canvas = surface && surface.node;
            if (!canvas || !surface.width || !surface.height || !track || !bubble?.width || !bubble?.height
              || typeof canvas.requestAnimationFrame !== 'function' || typeof canvas.cancelAnimationFrame !== 'function') {
              this.setData({ motionReady: false }); return;
            }
            const context = canvas.getContext('2d');
            if (!context) { this.setData({ motionReady: false }); return; }
            const info = wx.getWindowInfo ? wx.getWindowInfo() : wx.getSystemInfoSync();
            const ratio = Math.min(info.pixelRatio || 1, 2);
            canvas.width = Math.round(surface.width * ratio); canvas.height = Math.round(surface.height * ratio);
            context.scale(ratio, ratio);
            const count = this.data.list.filter(item => !this.data.loginPilot || item.key !== 'shop').length;
            const unit = track.width / (count - 1 + this.data.activeWeight);
            const gutter = (surface.width - track.width) / 2;
            this._liquid = createAnimator({ canvas, context, reduced: Number(preference?.opacity) === 1,
              layout: { width: surface.width, height: surface.height,
                centers: Array.from({ length: count }, (_, slot) => gutter + unit * (slot + this.data.activeWeight / 2)),
                y: track.height / 2,
                radius: bubble.height / 2, halfWidth: bubble.width / 2, selected: Math.max(0, this.data.selectedSlot) }
            });
            this.setData({ motionReady: true });
          });
      });
    },
    onTap(e) {
      const i = e.currentTarget.dataset.i;
      if (!this.data.list[i] || (this.data.loginPilot && this.data.list[i].key === 'shop')) return;
      // The shell commits the selection only when the destination pane is ready.
      // Re-tapping the current page must still cancel an earlier pending switch.
      tabNavigation.switchTab({ url: this.data.list[i].path });
    }
  }
});
