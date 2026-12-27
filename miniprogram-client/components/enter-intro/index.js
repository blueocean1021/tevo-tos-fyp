// 进店动画：logo 浮现 + 店名 + 酒红线展开 + 欢迎语，最后整屏上滑化入页面
Component({
  properties: {
    show: { type: Boolean, value: false, observer(v) { if (v) this._run(); } },
    label: { type: String, value: '' }   // 例：「8 号桌 · 欢迎光临」
  },
  data: { vis: false, anim: false, out: false },
  methods: {
    _run() {
      this.setData({ vis: true, anim: false, out: false });
      // 下一帧触发入场（各元素按 transition-delay 依次浮现）
      this._t0 = setTimeout(() => this.setData({ anim: true }), 30);
      // 停留后自动上滑退出
      this._t1 = setTimeout(() => this._exit(), 1750);
    },
    skip() { clearTimeout(this._t1); this._exit(); },   // 轻触跳过
    _exit() {
      if (this.data.out) return;
      this.setData({ out: true });
      this._t2 = setTimeout(() => {
        this.setData({ vis: false });
        this.triggerEvent('done');
      }, 620);   // 与上滑动画时长一致
    }
  },
  detached() { clearTimeout(this._t0); clearTimeout(this._t1); clearTimeout(this._t2); }
});
