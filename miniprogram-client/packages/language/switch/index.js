const i18n = require('../../../utils/i18n');

Component({
  properties: { active: { type: Boolean, value: true } },
  data: { lang: 'zh', busy: false, ready: false, animal: 'cat', frame: 0, column: 0, row: 0, phase: '', reverse: false, turning: false, failed: false },
  lifetimes: {
    attached() {
      this._attached = true;
      this._pageVisible = true;
      this._loaded = {};
      this._timers = [];
      this._sync();
    },
    detached() { this._attached = false; this._cancel(); }
  },
  pageLifetimes: {
    hide() { this._pageVisible = false; this._cancel(); },
    show() { this._pageVisible = true; if (this._attached && !this._committing) this._sync(); }
  },
  observers: {
    active(value) {
      if (!this._attached) return;
      if (!value) this._cancel(); else this._sync();
    }
  },
  methods: {
    _sync() {
      const lang = i18n.getLang();
      this.setData({ lang, animal: lang === 'en' ? 'dog' : 'cat', frame: 0, column: 0, row: 0, phase: '', busy: false, reverse: false, turning: false });
    },
    onImageLoad(e) {
      this._loaded[e.currentTarget.dataset.animal] = true;
      if (this._loaded.cat && this._loaded.dog && this._loaded.catTurn) this.setData({ ready: true, failed: false });
    },
    onImageError() { this._cancel(); this.setData({ failed: true, ready: false }); },
    _cancel() {
      this._generation = (this._generation || 0) + 1;
      (this._timers || []).forEach(clearTimeout);
      this._timers = [];
      if (this._attached && !this._committing) this._sync();
    },
    switchLanguage() {
      if (this.data.busy || !this.data.active || !this.data.ready || this._committing) return;
      const pages = typeof getCurrentPages === 'function' ? getCurrentPages() : [];
      const shell = pages[pages.length - 1];
      const performance = shell && shell.playLanguageTransition && shell.playLanguageTransition();
      if (performance) {
        this.setData({ busy: true });
        performance.then(() => { if (this._attached) this._sync(); });
        return;
      }
      const generation = this._generation = (this._generation || 0) + 1;
      const from = i18n.getLang(), to = from === 'zh' ? 'en' : 'zh';
      const next = to === 'en' ? 'dog' : 'cat';
      const returning = from === 'en';
      this.setData({ busy: true, phase: 'anticipate', reverse: returning, turning: false, frame: 1, column: 1, row: 0 });
      // Each pose is drawn separately. Timers select the artwork; CSS only
      // carries its jump arc. There is no animation or timer while resting.
      const poses = [
        [140, 2, 'rise'], [260, 3, 'leave'], [360, 4, 'leave'],
        [560, 4, 'enter', next], [720, 5, 'enter', next],
        [860, 6, 'land', next]
      ];
      if (returning) {
        // The first drawn turn pose faces right, matching the mirrored landing.
        // Remove the travel mirror at that handoff, then DRAW the turn to the
        // left. The final original rest frame is already in place before commit.
        for (let frame = 0; frame < 8; frame++) {
          poses.push([980 + frame * 45, frame, 'turn', 'cat', { reverse: false, turning: true }]);
        }
        poses.push([1340, 0, 'settle', 'cat', { reverse: false, turning: false }]);
      } else poses.push([1040, 7, 'settle', next]);
      this._timers = poses.map(([delay, frame, phase, animal, orientation]) => setTimeout(() => {
        if (!this._attached || !this.data.active || generation !== this._generation) return;
        this.setData({ frame, column: frame % 4, row: Math.floor(frame / 4), phase, ...(animal ? { animal } : {}), ...orientation });
      }, delay));
      this._timers.push(setTimeout(async () => {
        if (!this._attached || !this.data.active || generation !== this._generation) return;
        this._committing = true;
        const result = await i18n.setLang(to);
        this._committing = false;
        if (!this._attached) return;
        const current = generation === this._generation && this.data.active;
        if (!current) { if (this._pageVisible && this.data.active) this._sync(); return; }
        this._cancel();
        if (current && !result.ok) wx.showToast({ title: from === 'en' ? 'Could not change language. Try again.' : '语言切换未完成，请重试', icon: 'none' });
      }, returning ? 1400 : 1200));
    }
  }
});
