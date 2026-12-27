const app = getApp();
const serviceApi = require('../../api/service');
const { t } = require('../../utils/i18n');
const { createVisiblePoller } = require('../../utils/visible-poller');

const POLL_MS = 3000;   // 跟订单状态轮询同一节奏

Page(require('../../utils/page-motion').withMotion({
  data: {
    table: null,
    services: [
      { key: 'charcoal', name: '加碳 / 换碳', en: 'Charcoal', icon: 'fire', state: 'idle' },
      { key: 'water', name: '续杯热水', en: 'Hot Water Refill', icon: 'water', state: 'idle' },
      { key: 'hose', name: '换烟嘴 / 胶管', en: 'Mouthpiece', icon: 'hose', state: 'idle' },
      { key: 'tissue', name: '拿纸巾', en: 'Napkins', icon: 'tissue', state: 'idle' },
      { key: 'refill', name: '加水 / 续杯', en: 'Refill', icon: 'cup', state: 'idle' },
      { key: 'ice', name: '加冰', en: 'Ice', icon: 'ice', state: 'idle' },
      { key: 'clear', name: '收桌', en: 'Clear Table', icon: 'tray', state: 'idle' },
      { key: 'staff', name: '叫服务员', en: 'Call Staff', icon: 'bell', state: 'idle' }
    ]
  },

  onLoad() {
    this._pollers = {};
    this._calls = {};
    this._visible = false;
    this._disposed = false;
    this._viewVersion = 0;
    require('../../utils/i18n').applyI18n(this);
    const tb = app.globalData.table;
    if (!tb) {
      require('../../utils/display-language').toast({ title: t('table_pick_title'), icon: 'none' });
      setTimeout(() => { if (!this._disposed) wx.navigateBack(); }, 800);
      return;
    }
    this.setData({ table: tb });
  },

  onShow() {
    this._visible = true;
    this._viewVersion++;
    Object.keys(this._calls || {}).forEach(key => this._pollAck(key, this._calls[key]));
  },

  async onCall(e) {
    if (this._disposed || !this._visible || !this.data.table) return;
    const key = e.currentTarget.dataset.key;
    const i = this.data.services.findIndex(s => s.key === key);
    if (i < 0) return;
    const svc = this.data.services[i];
    if (svc.state !== 'idle') { require('../../utils/display-language').toast({ title: t('svc_received'), icon: 'none' }); return; }

    this.setData({ ['services[' + i + '].state']: 'called' });
    wx.vibrateShort({ type: 'light' });

    try {
      const r = await serviceApi.callService({ table_id: this.data.table.id, type: key });
      if (this._disposed) return;
      this._calls[key] = r.id;
      if (this._visible) {
        wx.showToast({ title: (this.data.lang === 'en' ? svc.en : svc.name) + ' · ' + t('svc_received'), icon: 'none' });
        this._pollAck(key, r.id);
      }
    } catch (err) {
      if (this._disposed) return;
      this.setData({ ['services[' + i + '].state']: 'idle' });
      if (this._visible) require('../../utils/display-language').toast({ title: t('svc_fail'), icon: 'none' });
    }
  },

  // 轮询这次呼叫是否已被店员看到/处理（真后端：GET /api/service/call/:id）
  _pollAck(key, callId) {
    if (!callId || !this._visible || this._disposed) return;
    const i = this.data.services.findIndex(s => s.key === key);
    if (!this._pollers[key]) this._pollers[key] = createVisiblePoller(async () => {
      const version = this._viewVersion;
      try {
        const r = await serviceApi.getServiceCall(callId);
        if (this._disposed || !this._visible || version !== this._viewVersion) return;
        if (r.status === 'read' || r.status === 'done') {
          this.setData({ ['services[' + i + '].state']: 'read' });
          this._pollers[key].stop();
          delete this._pollers[key];
          delete this._calls[key];
        }
      } catch (err) { /* 网络抖动，下一轮再试 */ }
    }, POLL_MS);
    this._pollers[key].start();
  },

  onHide() {
    this._visible = false;
    this._viewVersion++;
    Object.values(this._pollers || {}).forEach(poller => poller.stop());
  },

  onUnload() { this._disposed = true; this.onHide(); }
}, true));
