const { sceneFrames } = require('./draw');
Component({
  properties: { active: { type: Boolean, value: true }, reducedMotion: { type: Boolean, value: false } },
  data: { ready: false, veno: 0, nono: 0 },
  lifetimes: {
    attached() { this._alive = true; this._visible = true; this._elapsed = 0; this._loaded = new Set(); },
    detached() { this._alive = false; this._stop(); }
  },
  pageLifetimes: {
    hide() { this._visible = false; this._stop(); },
    show() { this._visible = true; this._sync(); }
  },
  observers: { 'active, reducedMotion'() { this._sync(); } },
  methods: {
    onAssetLoad(event) {
      if (!this._alive || this._failed) return;
      this._loaded.add(event.currentTarget.dataset.name);
      if (this._loaded.size === 4 && !this._ready) {
        this._ready = true;
        this.setData({ ready: true });
        this._sync();
      }
    },
    onAssetError() { this._failed = true; this._ready = false; this._stop(); },
    _stop() { if (this._timer != null) clearTimeout(this._timer); this._timer = null; },
    _sync() {
      this._stop();
      if (!this._alive || !this._ready) return;
      const { veno, nono } = sceneFrames(this._elapsed);
      if (veno !== this.data.veno || nono !== this.data.nono) this.setData({ veno, nono });
      if (!this.data.active || !this._visible || this.data.reducedMotion) return;
      this._timer = setTimeout(() => { this._timer = null; this._elapsed += 100; this._sync(); }, 100);
    }
  }
});
