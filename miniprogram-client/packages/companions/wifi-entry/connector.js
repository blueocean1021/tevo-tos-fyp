const { STORE_WIFI_NETWORKS } = require('./config');

const STOP_FALLBACK_REASONS = new Set([
  'cancelled',
  'wifi_off',
  'gps_off',
  'background',
  'privacy',
  'unsupported'
]);

function normalizeSsid(value) {
  const raw = String(value || '').trim();
  if (raw.length >= 2 && raw.startsWith('"') && raw.endsWith('"')) {
    return raw.slice(1, -1).trim();
  }
  return raw;
}

function parseMajorVersion(system) {
  const match = String(system || '').match(/(\d+)/);
  return match ? Number(match[1]) : 0;
}

function detectPlatform(wxApi) {
  let info = null;
  if (wxApi && typeof wxApi.getDeviceInfo === 'function') {
    info = wxApi.getDeviceInfo();
  } else if (wxApi && typeof wxApi.getSystemInfoSync === 'function') {
    info = wxApi.getSystemInfoSync();
  }
  const platform = String((info && info.platform) || '').toLowerCase();
  const major = parseMajorVersion(info && info.system);
  return {
    platform: platform || 'unknown',
    iosMajor: platform === 'ios' ? major : 0,
    androidMajor: platform === 'android' ? major : 0
  };
}

function classifyError(err) {
  const errCode = Number(err && err.errCode);
  const errno = Number(err && err.errno);
  const msg = String((err && err.errMsg) || '');
  if (errno === 112 || /privacy|scope is not declared/i.test(msg)) return 'privacy';
  if (errCode === 12007 || /cancel|denied|refuse/i.test(msg)) return 'cancelled';
  if (errCode === 12005) return 'wifi_off';
  if (errCode === 12006) return 'gps_off';
  if (errCode === 12011) return 'background';
  if (errCode === 12001) return 'unsupported';
  if (errCode === 12002 || errCode === 12014) return 'bad_password';
  if (errCode === 12003) return 'timeout';
  return 'connect_failed';
}

function startWifi(wxApi) {
  return new Promise(resolve => {
    wxApi.startWifi({
      success: () => resolve({ ok: true }),
      fail: err => resolve({ ok: false, reason: classifyError(err), errCode: err && err.errCode })
    });
  });
}

function findConnectedNetwork(wxApi, networks = STORE_WIFI_NETWORKS) {
  if (!wxApi || typeof wxApi.getConnectedWifi !== 'function') return Promise.resolve(null);
  return new Promise(resolve => {
    wxApi.getConnectedWifi({
      partialInfo: true,
      success: res => {
        const ssid = normalizeSsid(res && res.wifi && res.wifi.SSID);
        const matched = networks.find(net => net.ssid === ssid) || null;
        resolve(matched);
      },
      fail: () => resolve(null)
    });
  });
}

function checkConnectedStoreWifi({ wxApi, networks = STORE_WIFI_NETWORKS } = {}) {
  const device = detectPlatform(wxApi);
  if (!wxApi || typeof wxApi.startWifi !== 'function' || device.platform === 'devtools') {
    return Promise.resolve(null);
  }
  return startWifi(wxApi).then(init => {
    if (!init.ok) return null;
    return findConnectedNetwork(wxApi, networks);
  });
}

function connectSingleNetwork({
  wxApi,
  network,
  device,
  timeoutMs = 10000,
  iosPollDelays = [900, 2400, 4800],
  setTimer = setTimeout,
  clearTimer = clearTimeout,
  signal
}) {
  return new Promise(resolve => {
    let settled = false;
    const timers = [];

    const onConnected = res => {
      const ssid = normalizeSsid(res && res.wifi && res.wifi.SSID);
      if (ssid === network.ssid) {
        finish({
          ok: true,
          ssid: network.ssid,
          androidProcessScoped: device.platform === 'android' && device.androidMajor >= 10
        });
      }
    };

    const cleanup = () => {
      while (timers.length) clearTimer(timers.pop());
      if (typeof wxApi.offWifiConnected === 'function') wxApi.offWifiConnected(onConnected);
      if (typeof wxApi.offWifiConnectedWithPartialInfo === 'function') {
        wxApi.offWifiConnectedWithPartialInfo(onConnected);
      }
    };

    const finish = outcome => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve(outcome);
    };

    if (signal && signal.aborted) {
      finish({ ok: false, reason: 'aborted' });
      return;
    }
    if (signal && typeof signal.onAbort === 'function') {
      signal.onAbort(() => finish({ ok: false, reason: 'aborted' }));
    }

    if (typeof wxApi.onWifiConnected === 'function') wxApi.onWifiConnected(onConnected);
    if (typeof wxApi.onWifiConnectedWithPartialInfo === 'function') {
      wxApi.onWifiConnectedWithPartialInfo(onConnected);
    }

    timers.push(setTimer(() => finish({ ok: false, reason: 'timeout' }), timeoutMs));

    const connectOpts = {
      SSID: network.ssid,
      password: network.password,
      partialInfo: false,
      success: () => {
        if (settled) return;
        if (device.platform !== 'ios') {
          finish({
            ok: true,
            ssid: network.ssid,
            androidProcessScoped: device.platform === 'android' && device.androidMajor >= 10
          });
          return;
        }
        // On iOS 11+, connectWifi success fires before association finishes and
        // does not report wrong-password errors; confirm via event or polling.
        iosPollDelays.forEach(delay => {
          timers.push(setTimer(() => {
            if (settled) return;
            findConnectedNetwork(wxApi, [network]).then(matched => {
              if (matched) finish({ ok: true, ssid: matched.ssid });
            });
          }, delay));
        });
      },
      fail: err => {
        finish({
          ok: false,
          reason: classifyError(err),
          errCode: err && err.errCode
        });
      }
    };
    if (device.platform === 'android' && device.androidMajor >= 10) {
      connectOpts.forceNewApi = true;
    }
    wxApi.connectWifi(connectOpts);
  });
}

async function connectStoreWifi({
  wxApi,
  networks = STORE_WIFI_NETWORKS,
  timeoutMs = 10000,
  iosPollDelays = [900, 2400, 4800],
  setTimer = setTimeout,
  clearTimer = clearTimeout,
  signal
} = {}) {
  const device = detectPlatform(wxApi);
  const primary = networks[0];
  if (
    !primary ||
    !wxApi ||
    typeof wxApi.startWifi !== 'function' ||
    typeof wxApi.connectWifi !== 'function' ||
    device.platform === 'devtools'
  ) {
    return {
      ok: false,
      state: 'failed',
      reason: 'unsupported',
      ssid: primary ? primary.ssid : '',
      showFallback: true,
      autoCopy: true,
      platform: device.platform
    };
  }

  const init = await startWifi(wxApi);
  if (signal && signal.aborted) {
    return { ok: false, state: 'failed', reason: 'aborted', ssid: primary.ssid, showFallback: false, autoCopy: false, platform: device.platform };
  }
  if (!init.ok) {
    const showFallback = init.reason !== 'cancelled' && init.reason !== 'background';
    return {
      ok: false,
      state: 'failed',
      reason: init.reason,
      errCode: init.errCode,
      ssid: primary.ssid,
      showFallback,
      autoCopy: showFallback,
      platform: device.platform
    };
  }

  const already = await findConnectedNetwork(wxApi, networks);
  if (signal && signal.aborted) {
    return { ok: false, state: 'failed', reason: 'aborted', ssid: primary.ssid, showFallback: false, autoCopy: false, platform: device.platform };
  }
  if (already) {
    return {
      ok: true,
      state: 'success',
      reason: 'already_connected',
      ssid: already.ssid,
      alreadyConnected: true,
      platform: device.platform
    };
  }

  let lastReason = 'connect_failed';
  let lastErrCode;

  for (const network of networks) {
    if (signal && signal.aborted) {
      return { ok: false, state: 'failed', reason: 'aborted', ssid: primary.ssid, showFallback: false, autoCopy: false, platform: device.platform };
    }
    const attempt = await connectSingleNetwork({
      wxApi,
      network,
      device,
      timeoutMs,
      iosPollDelays,
      setTimer,
      clearTimer,
      signal
    });
    if (attempt.ok) {
      return {
        ok: true,
        state: 'success',
        reason: 'connected',
        ssid: attempt.ssid,
        androidProcessScoped: !!attempt.androidProcessScoped,
        platform: device.platform
      };
    }
    if (attempt.reason === 'aborted') {
      return { ok: false, state: 'failed', reason: 'aborted', ssid: network.ssid, showFallback: false, autoCopy: false, platform: device.platform };
    }
    lastReason = attempt.reason;
    lastErrCode = attempt.errCode;
    if (STOP_FALLBACK_REASONS.has(attempt.reason)) break;
  }

  const showFallback = lastReason !== 'cancelled' && lastReason !== 'background';
  return {
    ok: false,
    state: 'failed',
    reason: lastReason,
    errCode: lastErrCode,
    ssid: primary.ssid,
    showFallback,
    autoCopy: showFallback,
    platform: device.platform
  };
}

async function openSystemWifiSettings({ wxApi, network = STORE_WIFI_NETWORKS[0] } = {}) {
  if (!wxApi || typeof wxApi.startWifi !== 'function' || typeof wxApi.connectWifi !== 'function' || !network) {
    return { ok: false, reason: 'unsupported' };
  }
  const init = await startWifi(wxApi);
  if (!init.ok) return init;
  return new Promise(resolve => {
    wxApi.connectWifi({
      SSID: network.ssid,
      password: network.password,
      // WeChat's official parameter spelling for Android system Wi-Fi settings redirect.
      maunal: true,
      success: () => resolve({ ok: true }),
      fail: err => resolve({ ok: false, reason: classifyError(err), errCode: err && err.errCode })
    });
  });
}

module.exports = {
  normalizeSsid,
  detectPlatform,
  classifyError,
  findConnectedNetwork,
  checkConnectedStoreWifi,
  connectStoreWifi,
  openSystemWifiSettings
};
