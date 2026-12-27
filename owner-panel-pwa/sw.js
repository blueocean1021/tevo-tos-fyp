// TOS 老板端 Service Worker：只缓存应用壳（页面 HTML + 静态资源）。
// 业务数据 /owner/v1/*、/api/* 一律直连网络，不落缓存、不返回旧数据。
// 每次发版前端静态资源，把这里 +1，旧壳缓存才会被清掉。
const CACHE_VERSION = 'v102';
const SHELL_CACHE = `tos-owner-shell-${CACHE_VERSION}`;
const ASSET_CACHE = `tos-owner-assets-${CACHE_VERSION}`;
const ENTRY = '01-经营数据-手机.html';
const OFFLINE = 'offline.html';
const scopeUrl = (p) => new URL(p, self.registration.scope).href;

function fetchWithTimeout(req, timeoutMs) {
  if (typeof AbortController === 'undefined') return fetch(req);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  return fetch(req, { signal: controller.signal }).finally(() => clearTimeout(timer));
}

self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(SHELL_CACHE);
    const entryUrl = scopeUrl(ENTRY);
    try {
      const res = await fetchWithTimeout(entryUrl, 5000);
      if (res.ok && !res.redirected) await cache.put(entryUrl, res);
    } catch {}
    try {
      const off = await fetchWithTimeout(scopeUrl(OFFLINE), 5000);
      if (off.ok && !off.redirected) await cache.put(scopeUrl(OFFLINE), off);
    } catch {}
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const keep = new Set([SHELL_CACHE, ASSET_CACHE]);
    const stale = (await caches.keys()).filter((key) => key.startsWith('tos-owner-') && !keep.has(key));
    await Promise.all(stale.map((key) => caches.delete(key)));
    await self.clients.claim();
  })());
});

const isDataRequest = (url) => url.pathname.includes('/v1/') || url.pathname.includes('/api/');

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin || isDataRequest(url)) return;
  // 登录 / 登出页永远走网络：未登录时可能被 302 过来，缓存会让人看到过期的登录状态。
  if (/\/login$|\/logout$/.test(url.pathname)) return;

  if (req.mode === 'navigate') {
    event.respondWith(navigationResponse(event, req));
    return;
  }
  if (url.pathname.includes('/assets/')) {
    // 服务端已对 HTML 引用自动附加内容哈希 ?v=<hash>：带版本戳的资源安全走 cacheFirst（同时清掉同路径旧版本），
    // 无版本戳的核心脚本与样式仍走 networkFirst 确保发版后及时生效。
    if (url.searchParams.has('v')) {
      event.respondWith(cacheFirstVersioned(req, url));
      return;
    }
    event.respondWith(/\/(?:owner-data|owner-calendar|calendar-plan|owner-reviews|activity-create|i18n|pwa|veno-voice)\.js$|\/owner-ui\.css$/.test(url.pathname) ? networkFirst(req) : cacheFirst(req));
  }
});

async function navigationResponse(event, req) {
  const cache = await caches.open(SHELL_CACHE);
  const cached = await cache.match(req, { ignoreSearch: true });
  // 导航网络优先 + 3s 超时兜底：iOS 挂起后半开连接不再卡死 30-60 秒，有缓存时 3s 内立刻出壳。
  try {
    const res = await fetchWithTimeout(req, cached ? 3000 : 10000);
    if (res.ok && !res.redirected) {
      await cache.put(req, res.clone());
      return res;
    }
    // 登录态失效会被 302 到登录页，直接交给浏览器跳转，不能拿缓存壳顶替。
    if (res.redirected) return res;
    return cached || res;
  } catch {
    if (cached) return cached;
    return (await caches.match(scopeUrl(OFFLINE)))
      || new Response('<meta charset="utf-8"><p style="font:16px/1.6 sans-serif;padding:24px">当前无网络，请恢复网络后重试。</p>', {
        headers: { 'Content-Type': 'text/html; charset=utf-8' },
      });
  }
}

async function networkFirst(req) {
  const cache = await caches.open(ASSET_CACHE);
  const cached = await cache.match(req);
  try {
    const res = await fetchWithTimeout(req, cached ? 3500 : 10000);
    if (res.ok && !res.redirected) await cache.put(req, res.clone());
    return res;
  } catch {
    return cached || Response.error();
  }
}

async function cacheFirst(req) {
  const cache = await caches.open(ASSET_CACHE);
  const cached = await cache.match(req);
  if (cached) return cached;
  try {
    const res = await fetch(req);
    if (res.ok && !res.redirected) await cache.put(req, res.clone());
    return res;
  } catch {
    return Response.error();
  }
}

async function cacheFirstVersioned(req, url) {
  const cache = await caches.open(ASSET_CACHE);
  const cached = await cache.match(req);
  if (cached) return cached;
  try {
    const res = await fetch(req);
    if (res.ok && !res.redirected) {
      await cache.put(req, res.clone());
      // 清理同一 pathname 的过期 ?v= 条目，避免 ASSET_CACHE 无限膨胀
      const keys = await cache.keys();
      await Promise.all(keys.map((keyReq) => {
        try {
          const keyUrl = new URL(keyReq.url);
          if (keyUrl.origin === url.origin && keyUrl.pathname === url.pathname && keyUrl.search !== url.search) {
            return cache.delete(keyReq);
          }
        } catch {}
        return null;
      }));
    }
    return res;
  } catch {
    return Response.error();
  }
}

// Web Push 推送接收：Safari 16.4+ 严格要求每次 push 事件都必须调用 showNotification，否则会吊销订阅。
self.addEventListener('push', (event) => {
  event.waitUntil((async () => {
    let data = {};
    try {
      data = event.data ? event.data.json() : {};
    } catch {
      const text = event.data ? event.data.text() : '';
      data = { title: 'Tévo 老板端', body: text };
    }
    const title = String(data.title || 'Tévo 老板端提醒');
    const body = String(data.body || '有新的经营动态，点击查看');
    const url = String(data.url || '/owner/01-经营数据-手机.html');
    const tag = String(data.tag || data.category || 'tos-owner');
    const icon = scopeUrl('assets/icons/icon-192-20261202.png');

    await self.registration.showNotification(title, {
      body,
      icon,
      badge: icon,
      tag,
      renotify: true,
      data: { url, category: data.category || 'general', ts: data.ts || Date.now() },
    });

    if (self.navigator && typeof self.navigator.setAppBadge === 'function') {
      const count = Number(data.badgeCount);
      try {
        await self.navigator.setAppBadge(Number.isFinite(count) && count > 0 ? count : 1);
      } catch {}
    }
  })());
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const targetRel = (event.notification.data && event.notification.data.url) || '/owner/01-经营数据-手机.html';
  const targetUrl = new URL(targetRel, self.location.origin).href;

  event.waitUntil((async () => {
    if (self.navigator && typeof self.navigator.clearAppBadge === 'function') {
      try { await self.navigator.clearAppBadge(); } catch {}
    }
    const targetParsed = new URL(targetUrl);
    const list = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    for (const client of list) {
      if (client.url.startsWith(self.registration.scope) && 'focus' in client) {
        try {
          if ('navigate' in client) {
            await client.navigate(targetUrl);
          } else {
            client.postMessage({ type: 'tos:push-click', url: targetUrl });
          }
          await client.focus();
          return;
        } catch {}
      }
    }
    if (self.clients.openWindow) {
      await self.clients.openWindow(targetUrl);
    }
  })());
});
