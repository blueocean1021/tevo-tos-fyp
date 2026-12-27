// 注册老板端 Service Worker + PWA Web Push 消息提醒面板。
// 延迟注册且不在交互中强刷，避免发版更新时打断点击或 Veno 对话；从后台长时间切回时按需刷新旧首页。
(function () {
  var swRegPromise = null;

  function clearBadge() {
    if (navigator && typeof navigator.clearAppBadge === 'function') {
      try { navigator.clearAppBadge().catch(function () {}); } catch (e) {}
    }
  }

  if ('serviceWorker' in navigator) {
    function pageToken() {
      var meta = document.querySelector('meta[name="tos-page-version"]');
      var mv = meta && meta.getAttribute('content');
      if (mv) return mv;
      var s = document.querySelector('script[src*="owner-data.js"]');
      var m = s && /[?&]v=([a-z0-9]+)/.exec(s.getAttribute('src') || '');
      return m ? m[1] : null;
    }
    function latestToken(html) {
      var mm = /<meta\s+name="tos-page-version"\s+content="([a-z0-9]+)"/i.exec(html || '');
      if (mm) return mm[1];
      var m = /assets\/owner-data\.js\?v=([a-z0-9]+)/.exec(html || '');
      return m ? m[1] : null;
    }
    function isUserBusy() {
      var active = document.activeElement;
      if (active && /^(INPUT|TEXTAREA)$/.test(active.tagName)) return true;
      if (document.querySelector('#sendBtn[disabled], #composer[disabled]')) return true;
      var comp = document.getElementById('composer');
      if (comp && String(comp.value || '').trim()) return true;
      if (document.body && document.body.classList.contains('veno-in-thread')) return true;
      var thread = document.getElementById('thread');
      if (thread && thread.children && thread.children.length > 0) return true;
      if (document.querySelector('.is-open')) return true;
      return false;
    }
    var checkingFresh = false;
    function checkFresh() {
      if (checkingFresh || !navigator.onLine || isUserBusy()) return;
      var mine = pageToken();
      checkingFresh = true;
      var ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
      var timer = ctrl ? setTimeout(function () { ctrl.abort(); }, 4000) : null;
      fetch(window.location.href, {
        cache: 'no-store',
        headers: { Accept: 'text/html' },
        signal: ctrl ? ctrl.signal : undefined,
      })
        .then(function (r) { return r.ok && !r.redirected ? r.text() : null; })
        .then(function (html) {
          var latest = latestToken(html);
          if (latest && latest !== mine && !isUserBusy()) window.location.reload();
        })
        .catch(function () {})
        .then(function () {
          if (timer) clearTimeout(timer);
          checkingFresh = false;
        });
    }
    window.addEventListener('load', function () {
      clearBadge();
      var hiddenAt = 0;
      setTimeout(function () {
        swRegPromise = navigator.serviceWorker.register('sw.js', { scope: './', updateViaCache: 'none' }).then(function (reg) {
          var check = function () { reg.update().catch(function () {}); };
          // 从后台切回前台（>= 60s）或新 Service Worker 接管时再查一次，避免每次页面跳转都触发整页 HTML 强拉。
          document.addEventListener('visibilitychange', function () {
            if (document.visibilityState === 'hidden') {
              hiddenAt = Date.now();
              return;
            }
            if (document.visibilityState !== 'visible') return;
            clearBadge();
            var awayMs = hiddenAt > 0 ? (Date.now() - hiddenAt) : 0;
            hiddenAt = 0;
            if (awayMs >= 60000) {
              check();
              checkFresh();
            }
          });
          navigator.serviceWorker.addEventListener('controllerchange', function () {
            if (!document.getElementById('venoApp')) checkFresh();
          });
          return reg;
        }).catch(function () { return null; });
      }, 1200);
    });
  }

  // ===== PWA Web Push 消息提醒 =====
  var pwaNode = (document.currentScript && document.currentScript.src) ? document.currentScript : document.querySelector('script[src*="pwa.js"]');
  var ROOT_PREFIX = window.OWNER4_API_BASE || (pwaNode && pwaNode.src ? new URL('.', pwaNode.src).pathname.replace(/\/?assets\/$/, '') : '');
  var API_BASE = ROOT_PREFIX + '/owner/v1/owner/push';
  var DEFAULT_PREFS = { reviews: true, anomalies: true, reports: true, venoReply: true };
  var state = {
    publicKey: '',
    subscribed: false,
    endpoint: '',
    prefs: Object.assign({}, DEFAULT_PREFS),
    busy: false,
    statusText: '',
    statusTone: 'muted',
  };

  function isEn() {
    return window.TOS_LANG === 'en'
      || (document.documentElement.lang || '').toLowerCase().indexOf('en') === 0
      || (window.localStorage && (localStorage.getItem('tos-lang') === 'en' || localStorage.getItem('tos40.lang') === 'en'));
  }

  function isIos() {
    return /iphone|ipad|ipod/i.test(navigator.userAgent || '')
      || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  }

  function isStandalone() {
    return (window.matchMedia && window.matchMedia('(display-mode: standalone)').matches)
      || window.navigator.standalone === true;
  }

  function supportsPush() {
    return ('serviceWorker' in navigator) && ('PushManager' in window) && ('Notification' in window);
  }

  function urlBase64ToUint8Array(base64String) {
    var padding = '='.repeat((4 - (base64String.length % 4)) % 4);
    var base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
    var raw = window.atob(base64);
    var arr = new Uint8Array(raw.length);
    for (var i = 0; i < raw.length; i += 1) arr[i] = raw.charCodeAt(i);
    return arr;
  }

  function detectDeviceLabel() {
    var ua = navigator.userAgent || '';
    if (/iphone/i.test(ua)) return isStandalone() ? 'iPhone 主屏应用' : 'iPhone Safari';
    if (/ipad/i.test(ua)) return 'iPad';
    if (/macintosh/i.test(ua)) return 'Mac 浏览器';
    if (/android/i.test(ua)) return 'Android 设备';
    return '当前设备';
  }

  function getRegistration() {
    if (!('serviceWorker' in navigator)) return Promise.resolve(null);
    if (swRegPromise) {
      return swRegPromise.then(function (r) { return r || navigator.serviceWorker.ready; });
    }
    return navigator.serviceWorker.getRegistration('./')
      .then(function (r) { return r || navigator.serviceWorker.register('sw.js', { scope: './', updateViaCache: 'none' }); })
      .catch(function () { return null; });
  }

  function apiJson(path, opts) {
    return fetch(API_BASE + path, Object.assign({
      credentials: 'same-origin',
      headers: {
        'Content-Type': 'application/json',
        'X-TOS-Lang': isEn() ? 'en' : 'zh',
      },
    }, opts || {})).then(function (r) {
      return r.json().catch(function () { return {}; }).then(function (body) {
        if (!r.ok || body.code !== 0) {
          throw new Error(body.message || (body.errors && body.errors[0]) || ('HTTP_' + r.status));
        }
        return body.data;
      });
    });
  }

  function syncPushState() {
    if (!supportsPush()) return Promise.resolve();
    return getRegistration().then(function (reg) {
      if (!reg || !reg.pushManager) return null;
      return reg.pushManager.getSubscription().catch(function () { return null; });
    }).then(function (sub) {
      state.endpoint = sub ? sub.endpoint : '';
      var qs = state.endpoint ? ('?endpoint=' + encodeURIComponent(state.endpoint)) : '';
      return apiJson('/config' + qs, { method: 'GET' }).then(function (cfg) {
        state.publicKey = cfg.publicKey || '';
        state.subscribed = Boolean(sub && cfg.subscribed);
        if (cfg.prefs) state.prefs = Object.assign({}, DEFAULT_PREFS, cfg.prefs);
        updateBellDot();
        renderSheetBody();
      });
    }).catch(function () {});
  }

  function subscribeNow() {
    if (state.busy) return;
    if (!supportsPush()) {
      state.statusText = isIos() && !isStandalone()
        ? '请先在 Safari 点底部分享 →「添加到主屏幕」，再从主屏图标打开开启。'
        : '当前浏览器不支持系统通知推送。';
      state.statusTone = 'warn';
      renderSheetBody();
      return;
    }
    state.busy = true;
    state.statusText = isEn() ? 'Requesting permission…' : '正在请求系统通知权限…';
    state.statusTone = 'muted';
    renderSheetBody();

    // iOS 要求 requestPermission 必须在用户点击手势的同步调用链内触发
    Promise.resolve(Notification.requestPermission()).then(function (perm) {
      if (perm !== 'granted') {
        throw new Error(perm === 'denied'
          ? (isEn() ? 'Notifications are blocked in system settings.' : '通知权限已被拒绝，请在手机「设置 → 通知」中允许。')
          : (isEn() ? 'Permission not granted.' : '未授予通知权限。'));
      }
      return Promise.all([
        getRegistration(),
        state.publicKey ? Promise.resolve({ publicKey: state.publicKey }) : apiJson('/config', { method: 'GET' }),
      ]);
    }).then(function (pair) {
      var reg = pair[0];
      var cfg = pair[1];
      if (!reg || !reg.pushManager) throw new Error('Service Worker 未就绪，请稍后重试');
      state.publicKey = cfg.publicKey || state.publicKey;
      if (!state.publicKey) throw new Error('服务端未配置推送密钥');
      return reg.pushManager.getSubscription().then(function (existing) {
        if (existing) return existing;
        return reg.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: urlBase64ToUint8Array(state.publicKey),
        });
      });
    }).then(function (sub) {
      var json = sub.toJSON();
      state.endpoint = sub.endpoint;
      return apiJson('/subscribe', {
        method: 'POST',
        body: JSON.stringify({
          endpoint: json.endpoint,
          keys: json.keys,
          prefs: state.prefs,
          deviceLabel: detectDeviceLabel(),
        }),
      });
    }).then(function (saved) {
      state.subscribed = true;
      if (saved && saved.prefs) state.prefs = Object.assign({}, DEFAULT_PREFS, saved.prefs);
      state.statusText = isEn() ? 'Enabled' : '已开启';
      state.statusTone = 'ok';
      updateBellDot();
    }).catch(function (err) {
      state.statusText = (err && err.message) || '开启失败，请稍后重试';
      state.statusTone = 'warn';
    }).then(function () {
      state.busy = false;
      renderSheetBody();
    });
  }

  function savePrefs(nextPrefs) {
    state.prefs = Object.assign({}, DEFAULT_PREFS, nextPrefs);
    renderSheetBody();
    if (!state.subscribed || !state.endpoint) return;
    getRegistration().then(function (reg) {
      return reg && reg.pushManager ? reg.pushManager.getSubscription() : null;
    }).then(function (sub) {
      if (!sub) return;
      var json = sub.toJSON();
      return apiJson('/subscribe', {
        method: 'POST',
        body: JSON.stringify({
          endpoint: json.endpoint,
          keys: json.keys,
          prefs: state.prefs,
          deviceLabel: detectDeviceLabel(),
        }),
      });
    }).then(function () {
      state.statusText = isEn() ? 'Preferences saved.' : '提醒偏好已保存';
      state.statusTone = 'ok';
      renderSheetBody();
    }).catch(function () {});
  }

  function sendTestPush() {
    if (state.busy) return;
    state.busy = true;
    state.statusText = isEn() ? 'Sending test notification…' : '正在发送测试提醒…';
    state.statusTone = 'muted';
    renderSheetBody();
    apiJson('/test', {
      method: 'POST',
      body: JSON.stringify({ endpoint: state.endpoint || null }),
    }).then(function (res) {
      if (res && res.sent > 0) {
        state.statusText = isEn() ? 'Test sent' : '测试推送已发送';
        state.statusTone = 'ok';
      } else {
        state.statusText = isEn() ? 'Delivery failed' : '发送失败，请重新开启';
        state.statusTone = 'warn';
      }
    }).catch(function (err) {
      state.statusText = (err && err.message) || '发送失败';
      state.statusTone = 'warn';
    }).then(function () {
      state.busy = false;
      renderSheetBody();
    });
  }

  function unsubscribeNow() {
    if (state.busy) return;
    state.busy = true;
    renderSheetBody();
    getRegistration().then(function (reg) {
      return reg && reg.pushManager ? reg.pushManager.getSubscription() : null;
    }).then(function (sub) {
      var ep = (sub && sub.endpoint) || state.endpoint;
      return Promise.all([
        sub ? sub.unsubscribe().catch(function () {}) : Promise.resolve(),
        ep ? apiJson('/unsubscribe', { method: 'POST', body: JSON.stringify({ endpoint: ep }) }).catch(function () {}) : Promise.resolve(),
      ]);
    }).then(function () {
      state.subscribed = false;
      state.endpoint = '';
      state.statusText = isEn() ? 'Notifications turned off on this device.' : '已关闭本机消息提醒';
      state.statusTone = 'muted';
      updateBellDot();
    }).then(function () {
      state.busy = false;
      renderSheetBody();
    });
  }

  // ===== Stitch Cream / Gold 底部面板 UI =====
  var sheetMask = null;
  var sheetEl = null;
  var bellBtn = null;

  function ensureSheet() {
    if (sheetEl) return;
    sheetMask = document.createElement('div');
    sheetMask.id = 'tosPushMask';
    sheetMask.setAttribute('data-i18n-skip', '');
    sheetMask.style.cssText = 'position:fixed;inset:0;z-index:150;display:none;background:rgba(26,34,56,.32);backdrop-filter:blur(4px);-webkit-backdrop-filter:blur(4px);';
    sheetEl = document.createElement('div');
    sheetEl.id = 'tosPushSheet';
    sheetEl.setAttribute('data-i18n-skip', '');
    sheetEl.style.cssText = 'position:fixed;left:0;right:0;bottom:0;z-index:151;display:none;max-width:460px;margin:0 auto;border-radius:24px 24px 0 0;background:#fcfbf8;color:#1a2238;padding:18px 20px calc(20px + env(safe-area-inset-bottom,0px));box-shadow:0 -12px 40px rgba(26,34,56,.22);font-family:"PingFang SC","Microsoft YaHei",sans-serif;';
    sheetMask.addEventListener('click', closeSheet);
    document.body.appendChild(sheetMask);
    document.body.appendChild(sheetEl);
  }

  function renderSheetBody() {
    if (!sheetEl) return;
    var en = isEn();
    var iosBrowser = isIos() && !isStandalone();
    var canPush = supportsPush();
    var items = [
      { key: 'reviews', title: en ? 'New reviews' : '新评价 / 差评' },
      { key: 'venoReply', title: en ? 'Veno replies' : 'Veno 后台回答完成' },
      { key: 'anomalies', title: en ? 'Store alerts' : '门店执行异常' },
      { key: 'reports', title: en ? 'Weekly recap' : '每周经营复盘' },
    ];

    var statusColor = state.statusTone === 'ok' ? '#2c6b4f' : state.statusTone === 'warn' ? '#9b4b38' : '#626777';
    var html = ''
      + '<div style="width:36px;height:4px;border-radius:99px;background:#dddcd5;margin:0 auto 14px;"></div>'
      + '<div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:14px;">'
      + '  <div style="font-size:16px;font-weight:700;letter-spacing:-0.01em;color:#1a2238;">' + (en ? 'Notifications' : '消息提醒') + '</div>'
      + '  <button type="button" data-push-act="close" style="width:32px;height:32px;border-radius:99px;border:0;background:#f3f1ea;color:#626777;display:flex;align-items:center;justify-content:center;cursor:pointer;"><span class="material-symbols-outlined" style="font-size:18px;">close</span></button>'
      + '</div>';

    if (iosBrowser) {
      html += ''
        + '<div style="border-radius:14px;padding:11px 13px;background:#f6f1e3;color:#8a6523;font-size:12.5px;margin-bottom:12px;">'
        + (en ? 'Add to Home Screen in Safari to enable push.' : '请先在 Safari 分享 →「添加到主屏幕」后打开')
        + '</div>';
    } else if (!canPush) {
      html += ''
        + '<div style="border-radius:14px;padding:11px 13px;background:#f7ece8;color:#9b4b38;font-size:12.5px;margin-bottom:12px;">'
        + (en ? 'Push not supported in this browser.' : '当前浏览器不支持消息推送')
        + '</div>';
    }

    html += '<div style="display:flex;flex-direction:column;gap:8px;margin-bottom:14px;">';
    for (var i = 0; i < items.length; i += 1) {
      var it = items[i];
      var checked = state.prefs[it.key] !== false;
      html += ''
        + '<label style="display:flex;align-items:center;justify-content:space-between;gap:12px;padding:12px 14px;border-radius:14px;background:#ffffff;box-shadow:0 0 0 1px #ebe9e1;cursor:pointer;">'
        + '  <span style="font-size:14px;font-weight:500;color:#1a2238;">' + it.title + '</span>'
        + '  <input type="checkbox" data-push-pref="' + it.key + '" ' + (checked ? 'checked' : '') + ' style="width:18px;height:18px;accent-color:#b68f48;flex-shrink:0;cursor:pointer;" />'
        + '</label>';
    }
    html += '</div>';

    if (state.statusText) {
      html += '<div style="font-size:12px;line-height:1.5;color:' + statusColor + ';margin-bottom:12px;padding:0 2px;">' + state.statusText + '</div>';
    }

    if (!state.subscribed) {
      html += '<button type="button" data-push-act="subscribe" ' + (state.busy || iosBrowser || !canPush ? 'disabled' : '') + ' style="width:100%;height:44px;border-radius:14px;border:0;background:#1a2238;color:#fcfbf8;font-size:14px;font-weight:600;cursor:pointer;opacity:' + (state.busy || iosBrowser || !canPush ? '0.45' : '1') + ';">'
        + (state.busy ? (en ? 'Enabling…' : '正在开启…') : (en ? 'Enable' : '开启消息提醒'))
        + '</button>';
    } else {
      html += ''
        + '<div style="display:flex;gap:10px;">'
        + '  <button type="button" data-push-act="test" ' + (state.busy ? 'disabled' : '') + ' style="flex:1;height:42px;border-radius:14px;border:0;background:#b68f48;color:#ffffff;font-size:13.5px;font-weight:600;cursor:pointer;opacity:' + (state.busy ? '0.6' : '1') + ';">' + (en ? 'Test Push' : '测试推送') + '</button>'
        + '  <button type="button" data-push-act="unsubscribe" ' + (state.busy ? 'disabled' : '') + ' style="height:42px;padding:0 16px;border-radius:14px;border:1px solid #dddcd5;background:#ffffff;color:#9b4b38;font-size:13px;font-weight:500;cursor:pointer;">' + (en ? 'Turn Off' : '关闭提醒') + '</button>'
        + '</div>';
    }

    sheetEl.innerHTML = html;
    sheetEl.querySelectorAll('[data-push-act]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        var act = btn.getAttribute('data-push-act');
        if (act === 'close') closeSheet();
        else if (act === 'subscribe') subscribeNow();
        else if (act === 'test') sendTestPush();
        else if (act === 'unsubscribe') unsubscribeNow();
      });
    });
    sheetEl.querySelectorAll('[data-push-pref]').forEach(function (cb) {
      cb.addEventListener('change', function () {
        var k = cb.getAttribute('data-push-pref');
        var next = Object.assign({}, state.prefs);
        next[k] = cb.checked;
        savePrefs(next);
      });
    });
  }

  function openSheet() {
    ensureSheet();
    state.statusText = '';
    sheetMask.style.display = 'block';
    sheetEl.style.display = 'block';
    renderSheetBody();
    syncPushState();
  }

  function closeSheet() {
    if (sheetMask) sheetMask.style.display = 'none';
    if (sheetEl) sheetEl.style.display = 'none';
  }

  function updateBellDot() {
    if (!bellBtn) return;
    var dot = bellBtn.querySelector('[data-push-dot]');
    if (dot) dot.style.display = state.subscribed ? 'block' : 'none';
    bellBtn.title = state.subscribed ? '消息提醒已开启' : '开启消息提醒';
  }

  function mountBellButton() {
    if (document.getElementById('tosPushBell')) return;
    var header = document.querySelector('header');
    if (!header) return;

    var acct = header.querySelector('[data-acct-wired="1"], a[aria-label*="账户"], a[aria-label*="Account"], button[aria-label*="账"], button[aria-label*="Account"]');
    var venoAnchor = !acct ? header.querySelector('#openHist, [data-lang-slot]') : null;
    var anchor = acct || venoAnchor;
    var parent = anchor ? anchor.parentElement : null;
    if (!parent) return;

    bellBtn = document.createElement('button');
    bellBtn.id = 'tosPushBell';
    bellBtn.type = 'button';
    bellBtn.setAttribute('data-i18n-skip', '');
    bellBtn.setAttribute('aria-label', '消息提醒设置');
    bellBtn.style.cssText = 'position:relative;width:34px;height:34px;border-radius:999px;border:1px solid rgba(26,34,56,.10);background:rgba(255,255,255,.78);color:#1a2238;display:inline-flex;align-items:center;justify-content:center;cursor:pointer;flex-shrink:0;';
    if (acct && acct.classList && acct.classList.contains('ml-auto')) {
      acct.classList.remove('ml-auto');
      bellBtn.style.marginLeft = 'auto';
      bellBtn.style.marginRight = '6px';
    }
    bellBtn.innerHTML = '<span class="material-symbols-outlined" style="font-size:18px;">notifications</span><span data-push-dot style="display:none;position:absolute;top:6px;right:6px;width:7px;height:7px;border-radius:99px;background:#b68f48;box-shadow:0 0 0 1.5px #fcfbf8;"></span>';
    bellBtn.addEventListener('click', function (e) {
      e.preventDefault();
      e.stopPropagation();
      openSheet();
    });
    parent.insertBefore(bellBtn, anchor);
    updateBellDot();
  }

  window.TosPush = {
    openSheet: openSheet,
    closeSheet: closeSheet,
    sync: syncPushState,
  };

  function bootPushUi() {
    // 稍微延后挂载，确保 i18n.js 已给顶栏头像打上 data-acct-wired="1"
    setTimeout(function () {
      mountBellButton();
      syncPushState();
    }, 350);
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', bootPushUi);
  } else {
    bootPushUi();
  }
})();
