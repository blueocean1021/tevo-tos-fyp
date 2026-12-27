const i18n = require('../../../utils/i18n');
const DURATION = 2440;
const random = n => { const x = Math.sin(n * 94.317 + 23.87) * 43758.5453; return x - Math.floor(x); };

Component({
  properties: { active: { type: Boolean, value: false } },
  data: { running: false, turtle: false, reverse: false, pets: [], width: 375 },
  lifetimes: {
    attached() { this._attached = true; this._timers = []; },
    ready() {
      this.createSelectorQuery().select('.motion-preference').fields({ computedStyle: ['opacity'] })
        .exec(values => { if (this._attached) this._reducedMotion = values[0]?.opacity === '0'; });
    },
    detached() { this._attached = false; this._cancel(); }
  },
  observers: { active(value) { if (!value && this._attached) this._cancel(); } },
  pageLifetimes: { hide() { this._cancel(); } },
  methods: {
    onAtlasLoad() { this._atlasReady = true; },
    onTurtleLoad() { this._turtleReady = true; },
    onAtlasError() { this._atlasReady = false; this._cancel(); },
    onTurtleError() { this._turtleReady = false; this.setData({ turtle: false }); },
    noop() {},
    _later(fn, delay, generation) {
      this._timers.push(setTimeout(() => {
        if (this._attached && generation === this._generation) fn();
      }, delay));
    },
    _cancel() {
      this._generation = (this._generation || 0) + 1;
      (this._timers || []).forEach(clearTimeout);
      this._timers = [];
      if (this._attached) this.setData({ running: false, turtle: false, pets: [] });
      if (this._resolve) this._resolve();
      this._resolve = null;
      this._performance = null;
    },
    play() {
      if (!this.data.active || !this._atlasReady) return null;
      if (this._performance) return this._performance;
      this._cancel();
      const generation = this._generation;
      const from = i18n.getLang(), to = from === 'zh' ? 'en' : 'zh';
      const reverse = to === 'zh';
      const info = wx.getWindowInfo ? wx.getWindowInfo() : wx.getSystemInfoSync();
      const width = info.windowWidth, height = info.windowHeight;
      const pets = Array.from({ length: 64 }, (_, index) => {
        const row = Math.floor(index / 5), col = index % 5, r = random(index + 4);
        const species = (index * 7 + row * 3) % 16;
        const size = width * (.285 + random(index + 8) * .065);
        const x = (col + .10 + row % 2 * .22) * width / 5 - size * .21;
        const y = row * height / 12 - size * .38 + (r - .5) * 17;
        const delay = col * 29 + row * 9 + r * 65;
        const direction = reverse ? -1 : 1;
        return { id: index, column: species % 4, row: Math.floor(species / 4),
          style: `width:${size}px;height:${size}px;z-index:${row + 1};animation-delay:${delay}ms;animation-duration:${2400 - delay}ms;--sx:${reverse ? width + size + r * width * .2 : -size - r * width * .2}px;--sy:${y + 20}px;--ax:${x - direction * 13}px;--ay:${y + 5}px;--mx:${x}px;--my:${y}px;--bx:${x + direction * 13}px;--by:${y - 5}px;--ex:${reverse ? -size * 1.4 : width + size * 1.2}px;--ey:${y - 12}px;`,
          bounce: `animation-duration:${380 + r * 110}ms;animation-delay:${-r * 200}ms;` };
      });
      this._performance = new Promise(resolve => { this._resolve = resolve; });
      const performance = this._performance;
      this.setData({ reverse, width, pets: this._reducedMotion ? [] : pets, running: !this._reducedMotion, turtle: false });
      this._later(async () => {
        const result = await i18n.setLang(to);
        if (!this._attached || generation !== this._generation) return;
        this._result = result;
        if (!result.ok) {
          this._cancel();
          wx.showToast({ title: from === 'en' ? 'Could not change language. Try again.' : '语言切换未完成，请重试', icon: 'none' });
        } else if (this._reducedMotion || this._elapsed) this._finish(generation);
      }, this._reducedMotion ? 0 : 1200, generation);
      this._result = null;
      this._elapsed = false;
      if (!this._reducedMotion) this._later(() => {
        this._elapsed = true;
        if (this._result?.ok) this._finish(generation);
      }, DURATION, generation);
      return performance;
    },
    _finish(generation) {
      // The tortoise is decoration: release the language lock and all pointer
      // blocking before its independent, slow walk starts.
      const turtle = !!this._turtleReady && !this._reducedMotion;
      this.setData({ running: false, pets: [], turtle });
      const resolve = this._resolve;
      this._resolve = null;
      this._performance = null;
      if (resolve) resolve();
      if (turtle) this._later(() => this.setData({ turtle: false }), 5960, generation);
    }
  }
});
