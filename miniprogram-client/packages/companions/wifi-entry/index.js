const i18n = require('../../../utils/i18n');
const { STORE_WIFI_NETWORKS } = require('./config');
const {
  detectPlatform,
  checkConnectedStoreWifi,
  connectStoreWifi,
  openSystemWifiSettings
} = require('./connector');

const MIN_CONNECTING_MS = 960;

const COPY = {
  zh: {
    labels: {
      idle: 'Wi-Fi，点击连接门店无线网',
      connecting: 'Wi-Fi，连接中',
      success: 'Wi-Fi，已连接，点击可重新连接',
      failed: 'Wi-Fi，连接失败，点击重试或查看密码'
    },
    title: '连接门店 Wi-Fi',
    ssidLabel: '选择无线网络名称（轻触复制名称）',
    passLabel: 'Wi-Fi 密码',
    bandPrimary: '门店主网 · 推荐',
    band24g: '2.4G 频段 · 穿墙备用',
    copyName: '复制名称',
    copyPass: '复制密码',
    copied: '已复制',
    copiedHintBtn: '密码已复制，去系统设置粘贴',
    openSettings: '打开系统 Wi-Fi 设置',
    retry: '重新尝试连接',
    close: '关闭',
    toastConnected: ssid => `已连接 ${ssid}`,
    toastAlready: ssid => `已连接 ${ssid}`,
    toastCancelled: '已取消连接，可随时再试',
    toastCopied: '已复制 Wi-Fi 密码',
    toastCopiedSsid: '已复制 Wi-Fi 名称',
    toastSettingsFallback: '请前往系统设置选择门店 Wi-Fi 并粘贴密码',
    hints: {
      wifi_off: '请先打开手机 Wi-Fi 开关。密码已自动复制，可直接前往系统设置连接。',
      gps_off: '安卓自动连网需要开启手机定位；密码已自动复制，也可以直接去系统设置粘贴连接。',
      privacy: '当前未开启无线网络直连权限。密码已为你复制，可在系统设置中选择下方网络粘贴连接。',
      unsupported: '当前环境不支持直接拉起连网，请使用下方名称与密码连接门店 Wi-Fi。',
      default: '未能自动完成连接。密码已自动复制，请打开系统 Wi-Fi 选择下方网络粘贴连接。'
    }
  },
  en: {
    labels: {
      idle: 'Wi-Fi, tap to connect',
      connecting: 'Wi-Fi, connecting',
      success: 'Wi-Fi connected, tap to reconnect',
      failed: 'Wi-Fi failed, tap to retry or view password'
    },
    title: 'Join Store Wi-Fi',
    ssidLabel: 'Network name (tap to copy)',
    passLabel: 'Wi-Fi Password',
    bandPrimary: 'Primary · Recommended',
    band24g: '2.4 GHz · Backup',
    copyName: 'Copy',
    copyPass: 'Copy password',
    copied: 'Copied',
    copiedHintBtn: 'Password copied · Paste in Settings',
    openSettings: 'Open Wi-Fi Settings',
    retry: 'Try Connecting Again',
    close: 'Close',
    toastConnected: ssid => `Connected to ${ssid}`,
    toastAlready: ssid => `Connected to ${ssid}`,
    toastCancelled: 'Connection cancelled',
    toastCopied: 'Wi-Fi password copied',
    toastCopiedSsid: 'Wi-Fi name copied',
    toastSettingsFallback: 'Open system Wi-Fi settings and paste the password',
    hints: {
      wifi_off: 'Turn on Wi-Fi first. The password is copied so you can join in system Settings.',
      gps_off: 'Android auto-join requires Location, or join in Settings with the copied password below.',
      privacy: 'Direct Wi-Fi join is unavailable. The password is copied for joining in system Settings.',
      unsupported: 'Direct Wi-Fi join is unavailable here. Use the network name and password below.',
      default: 'Could not join automatically. The password is copied so you can paste it in Settings.'
    }
  }
};

let nextAttemptId = 0;

function localeOf(lang) {
  return lang === 'en' ? COPY.en : COPY.zh;
}

function buildSheetCopy(lang, reason) {
  const dict = localeOf(lang);
  return {
    title: dict.title,
    hint: dict.hints[reason] || dict.hints.default,
    ssidLabel: dict.ssidLabel,
    passLabel: dict.passLabel,
    bandPrimary: dict.bandPrimary,
    band24g: dict.band24g,
    copyName: dict.copyName,
    copyPass: dict.copyPass,
    copied: dict.copied,
    copiedHintBtn: dict.copiedHintBtn,
    openSettings: dict.openSettings,
    retry: dict.retry,
    close: dict.close
  };
}

Component({
  properties: {
    active: { type: Boolean, value: true },
    lang: { type: String, value: '' },
    autoConnect: { type: Boolean, value: true },
    result: {
      type: Object,
      value: null,
      observer(result) {
        if (!result || this.data.state !== 'connecting' || result.attemptId !== this._attemptId) return;
        if (result.state === 'success' || result.state === 'failed') this.play(result.state);
      }
    }
  },

  data: {
    state: 'idle',
    label: COPY.zh.labels.idle,
    paused: false,
    showMark: false,
    assetRoot: '',
    showSheet: false,
    isAndroid: false,
    networks: STORE_WIFI_NETWORKS,
    selectedIndex: 0,
    activePassword: STORE_WIFI_NETWORKS[0].password,
    passwordCopied: false,
    sheetCopy: buildSheetCopy('zh', 'default')
  },

  lifetimes: {
    attached() {
      this._attached = true;
      this._pageVisible = true;
      this._reason = 'default';
      const lang = this._currentLang();
      const device = detectPlatform(wx);
      const componentPath = '/' + String(this.is || 'packages/companions/wifi-entry/index').replace(/^\//, '');
      const assetRoot = componentPath.slice(0, componentPath.lastIndexOf('/')) + '/assets/';
      this.setData({
        assetRoot,
        isAndroid: device.platform === 'android',
        paused: !this.data.active,
        label: localeOf(lang).labels[this.data.state],
        sheetCopy: buildSheetCopy(lang, this._reason)
      });
    },
    detached() {
      this._attached = false;
      this._clearFinishTimer();
      this._abortInFlight();
      if (this.data.showSheet) this.triggerEvent('sheetchange', { open: false });
    }
  },

  pageLifetimes: {
    hide() {
      this._pageVisible = false;
      // Pause CSS wave while obscured, without aborting an active OS join dialog.
      if (this._attached && !this.data.paused) this.setData({ paused: true });
    },
    show() {
      this._pageVisible = true;
      if (!this._attached) return;
      const shouldPause = !this.data.active;
      if (this.data.paused !== shouldPause) this.setData({ paused: shouldPause });
      if (this.data.showSheet) this._recheckAfterSettingsReturn();
    }
  },

  observers: {
    active(value) {
      if (!this._attached) return;
      const paused = !value || !this._pageVisible;
      if (this.data.paused !== paused) this.setData({ paused });
    },
    lang() {
      if (!this._attached) return;
      const lang = this._currentLang();
      this.setData({
        label: localeOf(lang).labels[this.data.state],
        sheetCopy: buildSheetCopy(lang, this._reason)
      });
    }
  },

  methods: {
    _currentLang() {
      return this.data.lang || i18n.getLang();
    },

    _clearFinishTimer() {
      if (this._finishTimer) {
        clearTimeout(this._finishTimer);
        this._finishTimer = null;
      }
    },

    _abortInFlight() {
      if (this._signal && !this._signal.aborted) {
        this._signal.aborted = true;
        this._signal.listeners.forEach(fn => fn());
        this._signal.listeners = [];
      }
      this._signal = null;
    },

    play(state) {
      const lang = this._currentLang();
      this.setData({
        state,
        label: localeOf(lang).labels[state],
        showMark: state === 'success' || state === 'failed'
      });
    },

    connect() {
      if (this.data.state === 'connecting') return;
      this._clearFinishTimer();
      this._abortInFlight();
      const attemptId = ++nextAttemptId;
      this._attemptId = attemptId;
      this._startedAt = Date.now();
      this.play('connecting');
      this.triggerEvent('connect', { attemptId });
      if (this.data.autoConnect) this._runStoreConnect(attemptId);
    },

    _runStoreConnect(attemptId) {
      const signal = {
        aborted: false,
        listeners: [],
        onAbort(fn) {
          if (this.aborted) fn();
          else this.listeners.push(fn);
        }
      };
      this._signal = signal;

      connectStoreWifi({ wxApi: wx, networks: STORE_WIFI_NETWORKS, signal }).then(outcome => {
        if (!this._attached || attemptId !== this._attemptId || outcome.reason === 'aborted') return;
        const elapsed = Date.now() - (this._startedAt || 0);
        const waitMs = Math.max(0, MIN_CONNECTING_MS - elapsed);
        const apply = () => {
          if (!this._attached || attemptId !== this._attemptId) return;
          this._applyOutcome(outcome);
        };
        if (waitMs > 0) this._finishTimer = setTimeout(apply, waitMs);
        else apply();
      });
    },

    _applyOutcome(outcome) {
      const lang = this._currentLang();
      const dict = localeOf(lang);
      this.play(outcome.state);
      this.triggerEvent('result', outcome);

      if (outcome.ok) {
        if (this.data.showSheet) this.closeSheet();
        const title = outcome.alreadyConnected
          ? dict.toastAlready(outcome.ssid)
          : dict.toastConnected(outcome.ssid);
        wx.showToast({ title, icon: 'none', duration: 2200 });
        return;
      }

      if (outcome.reason === 'cancelled') {
        wx.showToast({ title: dict.toastCancelled, icon: 'none', duration: 1800 });
        return;
      }

      if (outcome.showFallback) {
        this._openFallbackSheet(outcome.reason, !!outcome.autoCopy);
      }
    },

    _openFallbackSheet(reason, autoCopy) {
      this._reason = reason || 'default';
      const lang = this._currentLang();
      const selected = STORE_WIFI_NETWORKS[this.data.selectedIndex] || STORE_WIFI_NETWORKS[0];
      const wasOpen = this.data.showSheet;
      this.setData({
        showSheet: true,
        activePassword: selected.password,
        passwordCopied: false,
        sheetCopy: buildSheetCopy(lang, this._reason)
      });
      if (!wasOpen) this.triggerEvent('sheetchange', { open: true });
      if (autoCopy) this._copyToClipboard(selected.password, true);
    },

    closeSheet() {
      if (!this.data.showSheet) return;
      this.setData({ showSheet: false });
      this.triggerEvent('sheetchange', { open: false });
    },

    selectNetwork(e) {
      const index = Number(e.currentTarget.dataset.index);
      const network = STORE_WIFI_NETWORKS[index];
      if (!network) return;
      this.setData({ selectedIndex: index, activePassword: network.password });
      this._copyToClipboard(network.ssid, false);
    },

    copyPassword() {
      const network = STORE_WIFI_NETWORKS[this.data.selectedIndex] || STORE_WIFI_NETWORKS[0];
      this._copyToClipboard(network.password, true);
    },

    _copyToClipboard(value, isPassword) {
      if (typeof wx.setClipboardData !== 'function') return;
      const dict = localeOf(this._currentLang());
      wx.setClipboardData({
        data: value,
        success: () => {
          if (!this._attached) return;
          if (isPassword) this.setData({ passwordCopied: true });
          wx.showToast({
            title: isPassword ? dict.toastCopied : dict.toastCopiedSsid,
            icon: 'none',
            duration: 1800
          });
        }
      });
    },

    openSettings() {
      const network = STORE_WIFI_NETWORKS[this.data.selectedIndex] || STORE_WIFI_NETWORKS[0];
      const dict = localeOf(this._currentLang());
      openSystemWifiSettings({ wxApi: wx, network }).then(res => {
        if (!this._attached || res.ok) return;
        wx.showToast({ title: dict.toastSettingsFallback, icon: 'none', duration: 2400 });
      });
    },

    retryFromSheet() {
      this.closeSheet();
      this.connect();
    },

    _recheckAfterSettingsReturn() {
      checkConnectedStoreWifi({ wxApi: wx, networks: STORE_WIFI_NETWORKS }).then(matched => {
        if (!this._attached || !matched || !this.data.showSheet) return;
        const dict = localeOf(this._currentLang());
        this.closeSheet();
        this.play('success');
        wx.showToast({ title: dict.toastConnected(matched.ssid), icon: 'none', duration: 2200 });
      });
    },

    stop() {}
  }
});
