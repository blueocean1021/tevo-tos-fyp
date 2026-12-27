// 老板端 4.0 真实数据回填层（本地联调版）。
// 由 owner4-server 同源提供 /owner/v1/*；页面打开时按当前业务日拉取并回填。
// 规则：有值才写入，无值统一显示 —；不保留任何演示数字。
(function () {
  // 接口地址跟着本脚本所在目录走（脚本在 /assets/ 下，取上一级）：线上整站挂在 /owner/veno/ 子路径时，
  // 数据请求和页面落在同一个目录，共用同一个登录；本地根路径部署时为空，和原来一样。
  // 本脚本以 defer 方式加载，执行时 document.currentScript 为空，所以按 script 标签取地址。
  var node = (document.currentScript && document.currentScript.src) ? document.currentScript : document.querySelector('script[src*="owner-data.js"]');
  var API = window.OWNER4_API_BASE || (node && node.src ? new URL('.', node.src).pathname.replace(/\/?assets\/$/, '') : '');
  var q = function (name) { return document.querySelector('[data-od="' + name + '"]'); };
  if (typeof document !== 'undefined' && document.head && !document.getElementById('od-kv-style')) {
    var kvStyle = document.createElement('style');
    kvStyle.id = 'od-kv-style';
    kvStyle.textContent = '.od-kv-row+.od-kv-row{box-shadow:inset 0 1px 0 #dddcd5}details.od-st-group>summary::-webkit-details-marker{display:none}details.od-st-group[open] .od-st-chev{transform:rotate(180deg)}'
      + '.num-roll,.od-num-swap{animation:odNumRoll 220ms cubic-bezier(0.22,1,0.36,1)}'
      + '@keyframes odNumRoll{0%{opacity:.45;transform:translateY(3px)}100%{opacity:1;transform:translateY(0)}}'
      + '@media (prefers-reduced-motion:reduce){.num-roll,.od-num-swap{animation:none!important}}';
    document.head.appendChild(kvStyle);
  }

  var SWR_PREFIX = 'tos40.swr.v2:';
  var SWR_TTL_MS = 12 * 60 * 60 * 1000;
  var SWR_MAX_ENTRIES = 80;
  var SWR_MAX_BYTES = 512 * 1024;
  var MEM_SWR = typeof Map === 'function' ? new Map() : null;
  function swrStore() {
    try { if (window.localStorage) return window.localStorage; } catch (e) {}
    try { if (window.sessionStorage) return window.sessionStorage; } catch (e) {}
    return null;
  }
  function swrReadMeta(key, ttlMs) {
    var limit = ttlMs || SWR_TTL_MS;
    if (MEM_SWR && MEM_SWR.has(key)) {
      var hit = MEM_SWR.get(key);
      if (hit && typeof hit.ts === 'number' && Date.now() - hit.ts <= limit) return hit;
      MEM_SWR.delete(key);
    }
    try {
      var store = swrStore();
      if (!store) return null;
      var raw = store.getItem(SWR_PREFIX + key);
      if (!raw) return null;
      var rec = JSON.parse(raw);
      if (!rec || typeof rec.ts !== 'number') return null;
      if (Date.now() - rec.ts > limit) return null;
      if (MEM_SWR) MEM_SWR.set(key, rec);
      return rec;
    } catch (e) { return null; }
  }
  function swrRead(key, ttlMs) {
    var rec = swrReadMeta(key, ttlMs);
    return rec ? rec.data : null;
  }
  function swrAgeMs(key) {
    var rec = swrReadMeta(key, SWR_TTL_MS);
    return rec ? Math.max(0, Date.now() - rec.ts) : Infinity;
  }
  function swrRemove(key) {
    if (MEM_SWR) MEM_SWR.delete(key);
    try {
      var store = swrStore();
      if (store) store.removeItem(SWR_PREFIX + key);
    } catch (e) {}
  }
  function swrPrune(store, incomingBytes) {
    var items = [];
    var total = incomingBytes || 0;
    for (var i = 0; i < store.length; i += 1) {
      var k = store.key(i);
      if (!k || k.indexOf(SWR_PREFIX) !== 0) continue;
      var raw = store.getItem(k) || '';
      var ts = 0;
      try { ts = (JSON.parse(raw) || {}).ts || 0; } catch (e) {}
      items.push({ k: k, ts: ts, len: raw.length });
      total += raw.length;
    }
    items.sort(function (a, b) { return a.ts - b.ts; });
    while (items.length && (items.length >= SWR_MAX_ENTRIES || total > SWR_MAX_BYTES)) {
      var old = items.shift();
      store.removeItem(old.k);
      total -= old.len;
    }
  }
  function swrWrite(key, data) {
    var rec = { ts: Date.now(), data: data };
    if (MEM_SWR) {
      if (MEM_SWR.size >= SWR_MAX_ENTRIES) {
        var firstKey = MEM_SWR.keys().next().value;
        if (firstKey !== undefined) MEM_SWR.delete(firstKey);
      }
      MEM_SWR.set(key, rec);
    }
    try {
      var store = swrStore();
      if (!store) return;
      var payload = JSON.stringify(rec);
      if (payload.length > SWR_MAX_BYTES) return;
      swrPrune(store, payload.length);
      store.setItem(SWR_PREFIX + key, payload);
    } catch (e) {
      try {
        var store2 = swrStore();
        if (!store2) return;
        swrPrune(store2, SWR_MAX_BYTES / 2);
        store2.setItem(SWR_PREFIX + key, JSON.stringify(rec));
      } catch (e2) {}
    }
  }

  // 上游 POS 暂时取不到时 daily 会返回 code 0 但 revenue/gross 全为 null：这种降级结果不能顶掉已缓存的真实营业额。
  function isDegradedNullDaily(b) {
    return Boolean(b && b.data && b.data.kpis && b.data.kpis.revenue == null && b.data.kpis.gross == null);
  }
  function shouldKeepCachedDaily(url, body) {
    if (url.indexOf('/dashboard/daily') < 0 || !isDegradedNullDaily(body)) return false;
    var prev = swrRead(url);
    return Boolean(prev && prev.data && prev.data.kpis && prev.data.kpis.revenue != null);
  }

  function fetchJsonWithTimeout(url, ms, extraHeaders) {
    var timeoutMs = ms || 12000;
    var ctrl = typeof AbortController === 'function' ? new AbortController() : null;
    var timer = ctrl ? setTimeout(function () { ctrl.abort(); }, timeoutMs) : null;
    var headers = Object.assign({ Accept: 'application/json' }, extraHeaders || {});
    return fetch(url, { headers: headers, signal: ctrl ? ctrl.signal : undefined })
      .then(function (r) { return r.ok ? r.json() : null; })
      .then(function (body) {
        if (body && body.code === 0 && !shouldKeepCachedDaily(url, body)) swrWrite(url, body);
        return body;
      })
      .catch(function () { return null; })
      .then(function (out) {
        if (timer) clearTimeout(timer);
        return out;
      });
  }

  function swrFetchJson(url, onData, onError, opts) {
    opts = opts || {};
    var isValid = opts.isValid || function (b) { return Boolean(b && b.code === 0); };
    var isActive = opts.isActive || function () { return true; };
    var cached = swrRead(url);
    var hadCached = isValid(cached);
    if (hadCached) onData(cached, true);
    return fetchJsonWithTimeout(url, opts.timeoutMs || 12000).then(function (fresh) {
      if (!isActive()) return fresh;
      if (isValid(fresh)) {
        onData(fresh, false);
      } else if (!hadCached && typeof onError === 'function') {
        onError();
      }
      return fresh;
    });
  }

  function swrFetchUrls(urls, onData, onError, opts) {
    opts = opts || {};
    var isActive = opts.isActive || function () { return true; };
    var cachedArr = urls.map(function (u) { return swrRead(u); });
    var canPaintCached = opts.canPaintCached
      ? opts.canPaintCached(cachedArr)
      : cachedArr.every(function (x) { return Boolean(x && x.code === 0); });
    if (canPaintCached) onData(cachedArr, true);
    return Promise.all(urls.map(function (u) {
      return fetchJsonWithTimeout(u, opts.timeoutMs || 12000);
    })).then(function (freshArr) {
      if (!isActive()) return freshArr;
      var merged = freshArr.map(function (v, idx) { return (v && v.code === 0) ? v : cachedArr[idx]; });
      var canPaintFresh = opts.canPaintFresh
        ? opts.canPaintFresh(merged, freshArr)
        : merged.some(function (x) { return Boolean(x && x.code === 0); });
      if (canPaintFresh) {
        onData(merged, false);
      } else if (!canPaintCached && typeof onError === 'function') {
        onError();
      }
      return merged;
    });
  }

  function fen(v) {
    if (typeof v !== 'number' || !isFinite(v)) return '—';
    return '¥' + (v / 100).toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  }
  function int(v) { return typeof v === 'number' && isFinite(v) ? String(v) : '—'; }
  function pct(v) { return typeof v === 'number' && isFinite(v) ? v + '%' : '—'; }
  function signed(v, unit) {
    if (typeof v !== 'number' || !isFinite(v)) return '—';
    return (v >= 0 ? '+' : '') + v + (unit || '');
  }
  function set(name, text) {
    var el = q(name);
    if (el) el.textContent = text;
  }
  function setNum(name, text) {
    var el = q(name);
    if (!el) return;
    el.style.fontVariantNumeric = 'tabular-nums';
    var prev = el.textContent;
    if (prev === text) return;
    el.textContent = text;
    if (prev && prev !== '—' && text && text !== '—') {
      el.classList.remove('num-roll');
      void el.offsetWidth;
      el.classList.add('num-roll');
    }
  }
  function setDot(name, state) {
    var el = q(name);
    if (!el) return;
    el.className = state === 'risk'
      ? 'status-dot is-risk'
      : (state === 'gold' ? 'status-ring is-gold' : 'status-dot is-green');
  }
  function tone(el, positive) {
    if (!el) return;
    var box = el.closest('div');
    if (!box) return;
    box.classList.remove('text-green', 'text-risk', 'text-muted');
    box.classList.add(positive ? 'text-green' : 'text-risk');
    var icon = box.querySelector('.material-symbols-outlined');
    if (icon) icon.textContent = positive ? 'trending_up' : 'trending_down';
  }
  function toneNeutral(el, iconName) {
    if (!el) return;
    var box = el.closest('div');
    if (!box) return;
    box.classList.remove('text-green', 'text-risk');
    box.classList.add('text-muted');
    var icon = box.querySelector('.material-symbols-outlined');
    if (icon) icon.textContent = iconName || 'remove';
  }
  function selectedMonthOf(map) {
    if (map && map.month && /^\d{4}-\d{2}$/.test(map.month)) return map.month;
    if (map && map.date && /^\d{4}-\d{2}/.test(map.date)) return map.date.slice(0, 7);
    var state = window.__owner4 && window.__owner4.state;
    if (state && state.month) {
      return state.month.getFullYear() + '-' + String(state.month.getMonth() + 1).padStart(2, '0');
    }
    return todayStoreDate().slice(0, 7);
  }
  function currentDate(map) {
    if (map && map.date) return map.date;
    var state = window.__owner4 && window.__owner4.state;
    if (state && state.day && window.__owner4.fmt) return window.__owner4.fmt(state.day);
    return todayStoreDate();
  }
  function viewOf(map) {
    if (map && map.view) return map.view;
    return (window.__owner4 && window.__owner4.state && window.__owner4.state.view) || 'day';
  }

  function paintDateLabels(date) {
    if (!date) return;
    var WEEK = ['日', '一', '二', '三', '四', '五', '六'];
    var d = parseDate(date);
    var long = (d.getMonth() + 1) + '月' + d.getDate() + '日 周' + WEEK[d.getDay()];
    var labels = document.querySelectorAll('[data-date-label]');
    for (var i = 0; i < labels.length; i += 1) labels[i].textContent = long;
    var m = /^(\d{4})-(\d{2})/.exec(String(date));
    var months = document.querySelectorAll('[data-date-month]');
    for (var j = 0; j < months.length; j += 1) months[j].textContent = m ? m[1] + '年' + Number(m[2]) + '月' : '—';
    var shorts = document.querySelectorAll('[data-date-short]');
    for (var k = 0; k < shorts.length; k += 1) shorts[k].textContent = String(date).slice(5);
  }

  function syncDateLinks(date) {
    if (!date) return;
    paintDateLabels(date);
    var links = document.querySelectorAll('a[href^="01-经营数据"],a[href^="01a-"],a[href^="01a1-"],a[href^="01b-"],a[href^="01b1-"],a[href^="01c-"],a[href^="01c1-"],a[href^="01d-"],a[href^="01d1-"],a[href^="01e-"],a[href^="01e1-"],a[href^="01f1-"],a[href^="02-店铺管理"],a[href^="02a-"],a[href^="02a1-"],a[href^="02b-"],a[href^="02b1-"],a[href^="02c-"],a[href^="02c1-"],a[href^="02g-"],a[href^="02d-"],a[href^="02e-"],a[href^="03-运营"]');
    for (var i = 0; i < links.length; i += 1) {
      var url = new URL(links[i].getAttribute('href'), location.href);
      url.searchParams.set('date', date);
      links[i].setAttribute('href', url.pathname.split('/').pop() + url.search);
    }
  }

  function resetHomeStore() {
    ['h-onduty', 'h-inspection', 'h-att-badge', 'h-att-names', 'h-inv-badge', 'h-stock-value', 'h-pending-purchase', 'h-shortage', 'h-inv-note', 'h-todo-badge'].forEach(function (name) { set(name, '—'); });
    set('h-att-names', '加载中…');
    var box = q('h-todo-list');
    if (box) box.innerHTML = '<div class="py-2 font-body-sm text-[12.5px] text-muted">加载中…</div>';
  }

  function paintHomeStore(store, daily) {
    var s = (store && store.data) || {};
    var staff = s.staff || {};
    var ins = s.inspection || {};
    var inv = s.inventory || {};
    var todos = s.todos || [];
    var hasStaff = staff.onDuty != null && staff.headcount != null;
    var hasInspection = ins.done != null && ins.total != null;
    set('h-onduty', hasStaff ? staff.onDuty + '/' + staff.headcount : '—');
    set('h-inspection', hasInspection ? ins.done + '/' + ins.total : '—');
    var late = staff.late || [];
    var missing = staff.missingClock || [];
    var notYet = staff.notYetDue || [];
    // 缺员 = 排班人数 − 已打卡 − 还没到上班时间的人。
    var absent = hasStaff ? Math.max(0, staff.headcount - staff.onDuty - notYet.length) : null;
    if (!hasStaff) {
      // PA 读失败时接口仍是 200，不能把空值写成「无异常」。
      set('h-att-badge', '重试');
      set('h-att-names', '人力数据暂不可用 · 点击重试');
    } else {
      set('h-att-badge', absent != null ? '缺员 ' + absent : '—');
      var attNames = (late.map(function (x) { return x.name + ' ' + x.minutes + '′ 迟到'; })
        .concat(missing.map(function (x) { return x.name + ' 缺卡'; }))
        .concat(notYet.map(function (x) { return x.name + ' 未到点'; }))).join(' · ');
      if (!attNames) attNames = hasInspection ? '无异常' : '';
      if (!hasInspection) attNames = attNames ? attNames + ' · 巡检数据暂不可用' : '巡检数据暂不可用';
      set('h-att-names', attNames || '无异常');
    }

    // 库存与采购：老板真正会看的是「货值多少、有没有要确认的报货、缺什么」，不再放没有数据源的安全库存/临期。
    var st = inv.stocktake || {};
    set('h-stock-value', inv.stockValue != null ? fen(inv.stockValue) : '—');
    set('h-pending-purchase', inv.pendingPurchase != null ? inv.pendingPurchase + ' 单' : '—');
    set('h-shortage', inv.shortagePending != null ? inv.shortagePending + ' 项' : '—');
    var soHome = inv.stockOverview || null;
    // 有待核验流水时先提示核验；核验后没有期初/期末成对，仍算不出耗用，标成「首月盘点」而不是「盘点不全」。
    var stockBadge = soHome
      ? (soHome.urgentCount > 0 ? '急缺 ' + soHome.urgentCount + ' 项' : '已盘 ' + soHome.countedItems + '/' + soHome.totalItems)
      : (inv.stockStatus == null
        ? '库存未接入'
        : (inv.stockPendingFlow > 0
          ? '待核验 ' + inv.stockPendingFlow + ' 条'
          : (inv.stockStatus === 'ok' ? '已盘点' : '首月盘点')));
    set('h-inv-badge', inv.shortageUrgent ? '紧急缺货 ' + inv.shortageUrgent : stockBadge);
    var invNotes = ['本周采购 ' + (inv.weeklyPurchase != null ? yuan0(inv.weeklyPurchase) : '—')];
    if (inv.shortageNames && inv.shortageNames.length) invNotes.push('缺货 ' + inv.shortageNames.slice(0, 2).join('、'));
    if (soHome) {
      invNotes.push('5 班组已盘 ' + soHome.countedItems + '/' + soHome.totalItems + ' 项');
      if (soHome.urgentCount > 0) {
        var uNames = (soHome.urgentItems || []).slice(0, 2).map(function (u) { return u.name; }).join('、');
        invNotes.push('急缺 ' + (uNames ? uNames + ' 等 ' : '') + soHome.urgentCount + ' 项');
      }
      if (inv.stockPendingFlow > 0) invNotes.push('待核验 ' + inv.stockPendingFlow + ' 条');
    } else {
      if (st.latestDate) invNotes.push('最近盘点 ' + String(st.latestDate).slice(5));
      if (inv.stockPendingFlow > 0) invNotes.push('待核验 ' + inv.stockPendingFlow + ' 条');
      if (inv.stockSnapshotItems != null) {
        invNotes.push(inv.stockItemsTotal && inv.stockStatus !== 'ok'
          ? '仅 ' + inv.stockSnapshotItems + '/' + inv.stockItemsTotal + ' 种有数'
          : inv.stockSnapshotItems + ' 种有数');
      }
    }
    var invNoteEl = q('h-inv-note');
    if (invNoteEl) {
      invNoteEl.innerHTML = esc(invNotes.join(' · '))
        + (inv.stockPendingFlow > 0 && API ? ' · <a href="/caigou/?view=stocktake" class="underline" style="color:#8a6a2f">去核验 ›</a>' : '');
    }

    // 点评回复也算老板要盯的待办；差评已由店铺接口单独计入，这里只补非差评的待回复，避免重复计数。
    var homeOps = (daily && daily.data && daily.data.opsSummary) || {};
    var otherReplies = (Number(homeOps.pendingReviews) || 0) - (Number(homeOps.badReviews) || 0);
    if (otherReplies > 0) {
      todos = todos.concat([{ type: 'review_reply', title: '点评待回复', detail: '非差评的待回复评价', count: otherReplies, unit: '条', link: '03-运营-手机.html', tone: 'gold' }]);
    }
    // 公告栏：按「几条公告」计数，每条异常是一则播报，不再把不同单位硬加。
    set('h-todo-badge', todos.length + ' 条');
    var soHome = inv.stockOverview || null;
    var hasStoreRisk = late.length > 0 || missing.length > 0 || (soHome && soHome.urgentCount > 0) || (ins.reshootCount > 0);
    setDot('h-tile-store-dot', hasStoreRisk ? 'risk' : (todos.length > 0 ? 'gold' : 'green'));
    setNum('h-tile-store-main', hasStaff ? staff.onDuty + '/' + staff.headcount + ' 在岗' : '—');
    set('h-tile-store-sub', (hasInspection ? '巡检 ' + ins.done + '/' + ins.total + ' · ' : '') + '待办 ' + todos.length + '项');
    var box = q('h-todo-list');
    if (box) {
      box.innerHTML = todos.length ? todos.map(function (item) {
        var risk = item.tone === 'risk';
        var color = risk ? '#b4453b' : (item.tone === 'gold' ? '#8a6a2f' : '#6f7a6a');
        var bg = risk ? 'rgba(180,69,59,.08)' : 'rgba(184,135,59,.12)';
        return '<a href="' + esc(item.link || '#') + '" class="block rounded-[14px] px-3.5 py-3 mb-2.5 active:opacity-70" style="background:#faf8f3;box-shadow:inset 3px 0 0 ' + color + ',0 0 0 1px rgba(221,220,213,.8);">'
          + '<div class="flex items-start justify-between gap-3">'
          + '<div class="min-w-0">'
          + '<div class="flex items-center gap-1.5 min-w-0">'
          + '<span class="shrink-0 px-1.5 py-0.5 rounded-[4px] font-label-sm text-[10px]" style="background:' + bg + ';color:' + color + '">' + (risk ? '待处理' : '提醒') + '</span>'
          + '<span class="font-body-sm text-[12.5px] font-medium text-ink truncate">' + esc(item.title) + '</span>'
          + '</div>'
          + (item.detail ? '<p class="mt-1 font-label-sm text-[11px] text-muted leading-[1.5]">' + esc(item.detail) + '</p>' : '')
          + '</div>'
          + '<span class="shrink-0 font-label-sm text-[11px] text-muted pt-0.5">' + item.count + esc(item.unit || '') + ' ›</span>'
          + '</div></a>';
      }).join('') + '<p class="pt-0.5 font-label-sm text-[10px] text-muted opacity-70">Veno 每 60 秒检查考勤、巡检、缺货、点评与采购</p>'
        : '<div class="rounded-[14px] px-3.5 py-4" style="background:#f7f5ef;box-shadow:inset 0 0 0 1px rgba(221,220,213,.8);">'
          + '<p class="font-body-sm text-[12.5px] text-ink">今天没有需要处理的异常</p>'
          + '<p class="mt-1 font-label-sm text-[11px] text-muted">考勤、巡检、缺货、点评和采购都看过了</p></div>';
    }
    syncDateLinks(storeDate());
  }

  function jsonOrNull(url) {
    return fetch(url, { headers: { Accept: 'application/json' } })
      .then(function (r) { return r.ok ? r.json() : null; })
      .then(function (body) {
        if (body && body.code === 0) swrWrite(url, body);
        return body;
      })
      .catch(function () { return null; });
  }

  var homeOpsLoadToken = 0;

  async function loadHomeOperations(targetDate) {
    var box = q('h-ops');
    if (!hasHomeOpsSlot()) return;
    var date = targetDate || storeDate();
    var token = ++homeOpsLoadToken;
    var urls = [
      API + '/owner/v1/owner/operations/today?date=' + encodeURIComponent(date),
      API + '/owner/v1/owner/social/latest',
      API + '/owner/v1/owner/operations/groupon?date=' + encodeURIComponent(date) + '&range=month',
      API + '/owner/v1/owner/miniprogram/overview?start_date=' + encodeURIComponent(date) + '&end_date=' + encodeURIComponent(date),
      API + '/owner/v1/owner/miniprogram/overview?start_date=' + encodeURIComponent(date.slice(0, 7) + '-01') + '&end_date=' + encodeURIComponent(date)
    ];

    function paintOpsCards(out) {
      var ops = out[0] && out[0].code === 0 ? (out[0].data || {}) : {};
      var social = out[1] && out[1].code === 0 ? (out[1].data || {}) : {};
      var grouponData = out[2] && out[2].code === 0 ? (out[2].data || {}) : {};
      var mpDay = out[3] && out[3].code === 0 ? (out[3].data || null) : null;
      var mpMonth = out[4] && out[4].code === 0 ? (out[4].data || null) : null;
      var groupon = grouponData.groupon || {};
      var traffic = ops.traffic || {};
      var platform = (traffic.platforms || [])[0] || null;
      var reviews = ops.reviews || {};
      var xhs = social.xiaohongshu || null;
      var ig = social.instagram || null;
      var xhsAccount = (xhs && xhs.account) || {};
      var xhs7 = xhsAccount.metrics_7d || {};
      var xhsNotes = xhsAccount.notes_7d || {};

      function stat(label, value) {
        return '<div class="rounded-xl bg-cream/70 px-2.5 py-2"><div class="font-label-sm text-[10.5px] text-muted leading-tight">' + esc(label) + '</div>'
          + '<div class="font-headline text-[15px] font-semibold text-ink mt-1 leading-none" style="font-variant-numeric:tabular-nums;">' + value + '</div></div>';
      }
      function card(title, badge, badgeTone, body) {
        return '<div class="rounded-[20px] p-4 bg-paper" style="box-shadow:0 0 0 1px #dddcd5,0 6px 18px -8px rgba(26,34,56,0.06);">'
          + '<div class="flex items-center justify-between"><span class="font-label-md text-[13px] font-medium text-ink">' + esc(title) + '</span>'
          + (badge ? '<span class="flex-none px-2 py-0.5 rounded-[6px] font-label-sm text-[10.5px] font-medium ' + badgeTone + '">' + esc(badge) + '</span>' : '')
          + '</div>' + body + '</div>';
      }

      var trafficBody = '';
      if (platform) {
        trafficBody += '<div class="mt-3"><div class="flex items-center gap-2.5">'
          + '<span class="w-6 h-6 flex-none rounded-[7px] flex items-center justify-center font-label-sm text-[10px] font-semibold" style="background:#f4f1e8;color:#1a2238">' + (window.TOS_LANG === 'en' ? 'MT' : '美') + '</span>'
          + '<div class="flex-1 min-w-0"><div class="flex items-baseline justify-between"><span class="font-body-sm text-[12.5px] text-ink">' + esc(platform.name || '美团 / 点评') + '</span>'
          + '<span class="font-label-sm text-[11px] text-muted">' + int(platform.exposure) + ' 曝光 · ' + int(platform.visits) + ' 访问 · <b class="text-ink">' + int(platform.orders) + ' 单</b></span></div>'
          + '<div class="h-1.5 mt-1.5 rounded-full overflow-hidden" style="background:#efeeeb"><div class="h-full rounded-full" style="width:100%;background:#1a2238"></div></div></div></div></div>';
      } else {
        trafficBody += '<p class="mt-3 font-body-sm text-[12.5px] text-muted">美团 / 点评流量未接入</p>';
      }
      trafficBody += '<div class="flex items-center justify-between mt-2.5"><span class="font-label-sm text-[11px] text-muted">小红书内容 · 7 天</span>'
        + '<span class="font-label-sm text-[11px] text-ink">' + (xhs7.exposure != null ? int(xhs7.exposure) + ' 曝光 · ' + int(xhs7.views) + ' 阅读' : '未接入') + '</span></div>'
        + '<div class="flex items-center justify-between mt-1"><span class="font-label-sm text-[11px] text-muted">抖音 / Instagram 流量</span><span class="font-label-sm text-[11px] text-muted">未接入</span></div>'
        + '<p class="font-label-sm text-[10.5px] text-muted mt-2">仅美团/点评提供曝光-访问-下单同口径。</p>';

      var reviewLine = [
        reviews.rating != null ? '评分 ' + reviews.rating : null,
        reviews.goodRatePct != null ? '好评率 ' + reviews.goodRatePct + '%' : null,
        reviews.badPending != null ? '差评 ' + reviews.badPending + ' 条' : null
      ].filter(function (x) { return x; }).join(' · ');
      var igLine = ig && ig.account
        ? 'Instagram ' + int(ig.account.followers) + ' 粉丝 · 快照 ' + String(ig.observed_at_shanghai || ig.observed_at || '').slice(5, 10).replace('-', '/') + (ig.freshness === 'stale' ? '（已过期）' : '')
        : 'Instagram 未接入';
      var contentBody = '<div class="grid grid-cols-3 gap-2 mt-3">'
        + stat('7 天笔记', xhsNotes.count != null ? xhsNotes.count + ' 篇' : (xhsAccount.note_count != null ? int(xhsAccount.note_count) + ' 篇' : '—'))
        + stat('7 天曝光', xhs7.exposure != null ? int(xhs7.exposure) : '—')
        + stat('7 天赞藏', xhsNotes.like_collects != null ? String(xhsNotes.like_collects) : '—')
        + '</div>'
        + '<p class="font-label-sm text-[11px] text-muted mt-2.5">' + esc(reviewLine || '点评口碑未接入') + '</p>'
        + '<p class="font-label-sm text-[11px] text-muted mt-1">' + esc(igLine) + '</p>';

      var ad = ops.adSpendDetail
        || (homeDailyBody && homeDailyBody.data && homeDailyBody.data.ops && homeDailyBody.data.ops.adSpendDetail)
        || null;
      var adNote = ad
        ? '美团/点评推广通 ' + yuan0(ad.chargeFen) + '（' + (ad.statusText || '投放中') + ' · 余额 ' + yuan0(ad.balanceFen) + '）；小红书投流未接入。'
        : '投放花费与 ROI 未接入；券核销为美团/点评口径。';
      var grouponCardBody = '<div class="grid grid-cols-2 gap-2 mt-3">'
        + stat('团购核销', groupon.count != null ? groupon.count + ' 张' : '—')
        + stat('核销金额', groupon.amountFen != null ? fen(groupon.amountFen) : '—')
        + '</div>'
        + '<p class="font-label-sm text-[11px] text-muted mt-2.5">' + esc(adNote) + '</p>';

      var mpCardHtml = '';
      var enrolledHomeCnt = null;
      var mpMonthRevFen = null;
      var mpMonthNewCnt = null;
      if (mpDay || mpMonth) {
        var dc = (mpDay && mpDay.consumption) || {};
        var mc = (mpMonth && mpMonth.consumption) || {};
        var mm = (mpMonth && mpMonth.members) || (mpDay && mpDay.members) || {};
        var mpPts = (mpMonth && mpMonth.points) || (mpDay && mpDay.points) || {};
        enrolledHomeCnt = mm.enrolled_members != null ? mm.enrolled_members : mm.total_members;
        mpMonthRevFen = mc.net_paid_fen;
        mpMonthNewCnt = mm.new_enrolled_in_period != null ? mm.new_enrolled_in_period : (mm.new_members_in_period || 0);
        var mpBody = '<div class="grid grid-cols-3 gap-2 mt-3">'
          + stat('当日会员消费', dc.net_paid_fen != null ? fen(dc.net_paid_fen) : '—')
          + stat('本月会员实收', mc.net_paid_fen != null ? fen(mc.net_paid_fen) : '—')
          + stat('本月消费人数', mc.paying_member_count != null ? int(mc.paying_member_count) + ' 人' : '—')
          + '</div>'
          + '<div class="mt-2.5 flex items-center justify-between gap-2">'
          + '<span class="font-label-sm text-[11px] text-muted truncate">当日 ' + int(dc.paid_order_count || 0) + ' 单 · 本月入会 ' + int(mpMonthNewCnt) + ' 人 · 积分余 ' + int(mpPts.all_time_consumption_balance || 0) + '</span>'
          + '<span class="shrink-0 font-label-sm text-[11px] font-semibold" style="color:#8a6a2f">明细 ›</span></div>';
        mpCardHtml = '<a href="03b-会员分析-手机.html" class="block active:opacity-75 transition-opacity" style="text-decoration:none">'
          + card('Tévo 会员', enrolledHomeCnt != null ? '正式会员 ' + int(enrolledHomeCnt) + ' 人' : '小程序会员系统', 'bg-gold/12 text-gold', mpBody)
          + '</a>';
      }

      // 回填首页六宫格 Bento 的流量口碑、渠道团购与会员瓷砖
      setDot('h-tile-traffic-dot', reviews.badPending > 0 ? 'risk' : (reviews.pendingReply > 0 ? 'gold' : 'green'));
      setNum('h-tile-traffic-main', platform && platform.exposure != null
        ? (int(platform.exposure) + ' 曝光')
        : (xhs7.exposure != null ? (int(xhs7.exposure) + ' 曝光') : '—'));
      var tSubParts = [];
      if (platform && platform.visits != null) tSubParts.push('访问 ' + int(platform.visits));
      if (reviews.pendingReply != null) tSubParts.push('待回点评 ' + int(reviews.pendingReply) + '条');
      else if (reviews.rating != null) tSubParts.push('评分 ' + reviews.rating);
      set('h-tile-traffic-sub', tSubParts.join(' · ') || '平台曝光与口碑');

      setDot('h-tile-member-dot', 'green');
      setNum('h-tile-member-main', enrolledHomeCnt != null ? (int(enrolledHomeCnt) + ' 人') : '—');
      var mHomeSub = [];
      if (mpMonthRevFen != null) mHomeSub.push('本月 ' + shortYuan(mpMonthRevFen));
      if (mpMonthNewCnt != null) mHomeSub.push('新入 ' + int(mpMonthNewCnt));
      set('h-tile-member-sub', mHomeSub.join(' · ') || '小程序会员明细');

      if (groupon.count != null) {
        setDot('h-tile-channel-dot', 'green');
        if (!(homeOrderFlow && homeOrderFlow.dineinPct != null)) {
          setNum('h-tile-channel-main', '团购 ' + int(groupon.count) + '张');
        }
        set('h-tile-channel-sub', '团购 ' + int(groupon.count) + '张' + (groupon.amountFen != null ? ' ' + yuan0(groupon.amountFen) : '') + ' · 渠道拆解');
      }

      if (box) {
        box.innerHTML = mpCardHtml
          + card('平台流量', platform ? '美团/点评' : '未接入', 'bg-gold/12 text-gold', trafficBody)
          + card('内容与口碑', reviews.pendingReply ? '待回 ' + reviews.pendingReply + ' 条' : '口碑正常',
            reviews.pendingReply ? 'bg-risk/10 text-risk' : 'bg-green/10 text-green', contentBody)
          + card('团购与投放', groupon.count != null ? '本月' : '未接入', 'bg-gold/12 text-gold', grouponCardBody);
      }
    }

    var cachedOut = urls.map(function (u) { return swrRead(u); });
    if (cachedOut.some(Boolean)) paintOpsCards(cachedOut);

    var freshOut = await Promise.all(urls.map(jsonOrNull));
    if (token !== homeOpsLoadToken) return;
    if (freshOut.some(Boolean) || !cachedOut.some(Boolean)) {
      paintOpsCards(freshOut.map(function (v, idx) { return v || cachedOut[idx]; }));
    }
  }

  function shortYuan(v) {
    if (typeof v !== 'number' || !isFinite(v)) return '—';
    var yuan = v / 100;
    if (Math.abs(yuan) >= 1000) return (yuan < 0 ? '-¥' : '¥') + (Math.abs(yuan) / 1000).toFixed(1) + 'k';
    return (yuan < 0 ? '-¥' : '¥') + Math.round(Math.abs(yuan)).toLocaleString('zh-CN');
  }
  function hasHomeOpsSlot() {
    return Boolean(q('h-ops') || q('h-tile-traffic-main') || q('h-tile-member-main') || q('h-tile-channel-main'));
  }
  var homeOrderFlow = null;

  function money0(v) {
    if (typeof v !== 'number' || !isFinite(v)) return '—';
    var s = Math.abs(v / 100).toLocaleString('zh-CN', { maximumFractionDigits: 0 });
    return (v < 0 ? '-¥' : '¥') + s;
  }

  function monthLabel(month) {
    var m = /^(\d{4})-(\d{2})$/.exec(String(month || ''));
    return m ? Number(m[2]) + ' 月' : (month || '—');
  }

  function setMonthDelta(name, text, positive) {
    var el = q(name);
    if (!el) return;
    var icon = positive === null ? 'remove' : positive > 0 ? 'trending_up' : positive < 0 ? 'trending_down' : 'remove';
    var tone = positive === null || positive === 0 ? 'text-muted' : positive > 0 ? 'text-green' : 'text-risk';
    el.className = 'flex items-center gap-0.5 font-label-sm text-label-sm font-medium ' + tone;
    el.innerHTML = '<span class="material-symbols-outlined text-[15px]">' + icon + '</span><span>' + esc(text) + '</span>';
  }

  var COST_ITEMS = [
    { key: 'raw_materials_fen', label: '原料耗用率', link: '01f1-成本明细-手机.html?c=raw' },
    { key: 'wages_fen', label: '工资率', link: '01f1-成本明细-手机.html?c=wages' },
    { key: 'rent_fen', label: '房租率', link: '01f1-成本明细-手机.html?c=rent' },
    { key: 'utilities_fen', label: '水电物业率', link: null },
    { key: 'marketing_fen', label: '营销费率', link: '01f1-成本明细-手机.html?c=marketing' }
  ];
  function costRatio(month, key) {
    if (!month || !month.revenue_fen || month[key] == null) return null;
    return round1((month[key] / month.revenue_fen) * 100);
  }
  function paintCostAnomaly(months, latest, wantMonth) {
    var box = q('cost-anomaly');
    if (!box) return;
    if (!latest) {
      var label = wantMonth ? monthHead(wantMonth) + ' 暂无固定成本数据，无法判断成本异常。' : '固定成本月度数据未上传，无法判断成本异常。';
      box.innerHTML = '<div class="flex items-center justify-between mb-3"><h2 class="font-title-md text-title-md font-semibold text-ink">成本异常</h2>'
        + '<span class="py-1 px-2 rounded-[6px] bg-cream text-muted font-label-sm text-[11px]">' + (wantMonth ? '暂无数据' : '未上传') + '</span></div>'
        + '<p class="font-label-sm text-[11.5px] text-muted">' + esc(label) + '</p>';
      return;
    }
    var idx = months.indexOf(latest);
    if (idx < 0) {
      for (var mi = 0; mi < months.length; mi += 1) {
        if (months[mi] && months[mi].month === latest.month) { idx = mi; break; }
      }
    }
    var prev = idx > 0 ? months[idx - 1] : null;
    var items = [];
    COST_ITEMS.forEach(function (item) {
      var now = costRatio(latest, item.key);
      var before = costRatio(prev, item.key);
      if (now == null || before == null) return;
      var delta = round1(now - before);
      if (delta >= 1.5) items.push({ label: item.label, link: item.link, now: now, delta: delta });
    });
    items.sort(function (a, b) { return b.delta - a.delta; });
    var shown = items.slice(0, 3);
    var body = shown.length ? shown.map(function (item) {
      var inner = '<div class="flex items-center gap-2"><span class="w-2 h-2 rounded-full bg-risk"></span>'
        + '<span class="font-body-sm text-body-sm text-ink">' + esc(item.label) + '</span></div>'
        + '<div class="flex items-center gap-2"><span class="font-label-sm text-[11px] text-muted">' + item.now + '%</span>'
        + '<span class="font-headline text-[12px] text-risk font-semibold">+' + item.delta + 'pt</span>'
        + (item.link ? '<span class="material-symbols-outlined text-muted text-[16px]">chevron_right</span>' : '') + '</div>';
      return item.link
        ? '<a href="' + esc(item.link) + '" class="flex items-center justify-between py-2.5 active:opacity-60">' + inner + '</a>'
        : '<div class="flex items-center justify-between py-2.5">' + inner + '</div>';
    }).join('') : '<p class="py-1 font-label-sm text-[11.5px] text-muted">' + (prev ? (monthLabel(latest.month) + ' 各成本率较上月没有 ≥1.5pt 的上升。') : (monthLabel(latest.month) + ' 暂无上月数据可对比。')) + '</p>';
    box.innerHTML = '<div class="flex items-center justify-between mb-3"><h2 class="font-title-md text-title-md font-semibold text-ink">成本异常</h2>'
      + '<span class="py-1 px-2 rounded-[6px] ' + (shown.length ? 'bg-risk/10 text-risk' : 'bg-cream text-muted') + ' font-label-sm text-[11px]">' + (shown.length ? shown.length + ' 项' : '正常') + '</span></div>'
      + '<div class="divide-y divide-line">' + body + '</div>'
      + '<p class="font-label-sm text-[10.5px] text-muted mt-2">' + monthLabel(latest.month) + ' 成本率 vs ' + (prev ? monthLabel(prev.month) : '上月') + '，按当月实收计算。</p>';
  }

  var financeLoadToken = 0;
  var financeV2Cache = null;
  var financeLegacyCache = null;

  function renderFinanceView(v2Body, legacyBody, targetMonth) {
    var v2Data = v2Body && v2Body.code === 0 ? (v2Body.data || {}) : null;
    var legacyData = legacyBody && legacyBody.code === 0 ? (legacyBody.data || {}) : null;
    var mergedMap = {};
    if (legacyData && Array.isArray(legacyData.months)) {
      legacyData.months.forEach(function (m) {
        if (m && m.month) mergedMap[m.month] = Object.assign({}, m);
      });
    }
    if (v2Data && Array.isArray(v2Data.months)) {
      v2Data.months.forEach(function (m) {
        if (m && m.month) mergedMap[m.month] = Object.assign({}, mergedMap[m.month] || {}, m);
      });
    }
    var allMonths = Object.keys(mergedMap).sort().map(function (k) { return mergedMap[k]; });
    var validMonths = allMonths.filter(function (m) {
      return m && (m.revenue_fen != null || m.total_cost_fen != null);
    });
    var latestActual = (v2Data && v2Data.latestActual)
      || validMonths.filter(function (m) { return m.complete || (!m.is_estimate && m.total_cost_fen != null); }).slice(-1)[0]
      || null;
    var homeCardMonth = (v2Data && v2Data.latest && v2Data.latest.revenue_fen != null && v2Data.latest.total_cost_fen != null)
      ? v2Data.latest
      : ((legacyData && legacyData.latest) || validMonths[validMonths.length - 1] || null);

    // 首页日视图下方的「财务总览」卡片始终展示当期实时/最近月度，不随月视图切历史月偏移。
    var hfRev = q('hf-revenue');
    var hfCost = q('hf-cost');
    var hfNet = q('hf-profit');
    var hfNote = q('hf-note');
    if (homeCardMonth) {
      var hcMargin = homeCardMonth.revenue_fen && homeCardMonth.net_profit_fen != null
        ? round1((homeCardMonth.net_profit_fen / homeCardMonth.revenue_fen) * 100)
        : null;
      if (hfRev) hfRev.textContent = money0(homeCardMonth.revenue_fen);
      if (hfCost) hfCost.textContent = money0(homeCardMonth.total_cost_fen);
      if (hfNet) {
        hfNet.textContent = money0(homeCardMonth.net_profit_fen);
        hfNet.className = 'mt-1 font-headline text-[16px] font-semibold' + (homeCardMonth.net_profit_fen < 0 ? ' text-risk' : ' text-ink');
        hfNet.style.fontVariantNumeric = 'tabular-nums';
      }
      if (hfNote) {
        hfNote.textContent = monthHead(homeCardMonth.month)
          + (homeCardMonth.is_current ? ' · 截至今日' : '')
          + (homeCardMonth.is_estimate ? ' · 成本含估算' : '')
          + ' · 净利率 ' + (hcMargin != null ? hcMargin + '%' : '—')
          + (homeCardMonth.unrecorded_qr_fen > 0 ? ' · 另有台卡未建单 ' + money0(homeCardMonth.unrecorded_qr_fen) + ' 未计入利润' : '');
      }
    } else {
      ['hf-revenue', 'hf-cost', 'hf-profit', 'hf-note'].forEach(function (n) { set(n, '—'); });
    }

    var wantMonth = targetMonth || selectedMonthOf(null);
    var mbox = q('profit-months');
    if (mbox) {
      var recent6 = validMonths.filter(function (m) { return m.total_cost_fen != null; }).slice(-6);
      mbox.innerHTML = recent6.length ? recent6.map(function (m) {
        var isSel = m.month === wantMonth;
        return '<div class="flex items-center justify-between py-2.5' + (isSel ? ' px-2.5 rounded-xl bg-cream/70' : '') + '" style="box-shadow: inset 0 -1px 0 #dddcd5;' + (isSel ? 'margin-left:-10px;margin-right:-10px;' : '') + '">'
          + '<div class="min-w-0"><div class="font-body-sm text-[13px] text-ink' + (isSel ? ' font-semibold' : '') + '">' + monthLabel(m.month) + (m.is_estimate ? ' <span class="font-label-sm text-[10px] text-muted font-normal">含估算</span>' : '') + '</div>'
          + '<div class="font-label-sm text-[11px] text-muted mt-0.5">实收 ' + money0(m.revenue_fen) + ' · 总成本 ' + money0(m.total_cost_fen) + '</div></div>'
          + '<div class="text-right shrink-0"><div class="font-headline text-[13px] ' + (m.net_profit_fen >= 0 ? 'text-green' : 'text-risk') + '" style="font-variant-numeric:tabular-nums;">' + money0(m.net_profit_fen) + '</div>'
          + '<div class="font-label-sm text-[10.5px] text-muted mt-0.5">净利</div></div></div>';
      }).join('') : '<div class="py-3 font-body-sm text-[13px] text-muted">固定成本月度数据未上传</div>';
    }

    var picked = mergedMap[wantMonth] || null;
    if (picked && picked.revenue_fen == null && picked.total_cost_fen == null) picked = null;
    var monthBadge = document.getElementById('monthBadge');
    if (monthBadge) monthBadge.textContent = wantMonth;

    if (!picked) {
      var noDataMsg = validMonths.length
        ? (monthHead(wantMonth) + ' 暂无月度财务与 POS 汇总数据')
        : '固定成本月度数据未上传';
      set('profit-month', monthLabel(wantMonth) + ' · 暂无数据');
      set('month-revenue-label', monthHead(wantMonth) + ' · 暂无数据');
      setNum('month-revenue', '—');
      setMonthDelta('month-revenue-delta', validMonths.length ? '该月暂无账本或 POS 数据' : '较上月 —', null);
      setNum('month-profit', '—');
      var emptyProfitEl = q('month-profit');
      if (emptyProfitEl) emptyProfitEl.className = 'font-title-lg text-[25px] font-semibold tracking-tight text-ink';
      setMonthDelta('month-profit-delta', '较上月 —', null);
      setNum('month-orders', '—');
      setMonthDelta('month-orders-delta', '暂无订单数据', null);
      setNum('month-margin', '—');
      var emptyMarginEl = q('month-margin');
      if (emptyMarginEl) emptyMarginEl.className = 'font-title-lg text-[25px] font-semibold tracking-tight text-ink';
      setMonthDelta('month-margin-delta', '较上月 —', null);
      set('month-veno-data', noDataMsg);
      set('month-veno-ops', validMonths.length ? '可切换至有账本或 POS 数据的月份查看拆解。' : '固定成本月度数据未上传');
      set('month-veno-marketing', '对外营销月度数据暂未接入。');
      var b0 = q('profit-breakdown');
      if (b0) b0.innerHTML = '<div class="py-3 font-body-sm text-[13px] text-muted">' + esc(noDataMsg) + '</div>';
      paintCostAnomaly(validMonths, null, wantMonth);
      return;
    }

    var statusTag = picked.is_current && picked.prorated
      ? '截至今日 · 含估算'
      : (picked.is_current ? '本月实时' : (picked.is_estimate ? '成本含估算' : (picked.complete ? '已结账' : '月度账本')));
    set('profit-month', monthLabel(picked.month) + ' · ' + statusTag);
    var revenue = picked.revenue_fen;
    var rows = [
      { label: '营业实收', value: revenue, tone: 'bg-ink', link: null },
      { label: '原料耗用', value: picked.raw_materials_fen, tone: 'bg-ink/45', link: '01f1-成本明细-手机.html?c=raw' },
      { label: '工资', value: picked.wages_fen, tone: 'bg-ink/40', link: '01f1-成本明细-手机.html?c=wages' },
      { label: '房租', value: picked.rent_fen, tone: 'bg-ink/30', link: '01f1-成本明细-手机.html?c=rent' },
      { label: '水电物业', value: picked.utilities_fen, tone: 'bg-ink/20', link: null },
      { label: '营销推广', value: picked.marketing_fen, tone: 'bg-gold/60', link: '01f1-成本明细-手机.html?c=marketing' }
    ];
    var rowHtml = rows.map(function (r) {
      var barPct = revenue && typeof r.value === 'number' ? Math.min(100, Math.round((r.value / revenue) * 100)) : 0;
      var inner = '<span class="w-[68px] font-label-sm text-label-sm text-muted shrink-0">' + r.label + '</span>'
        + '<div class="flex-1 h-2 rounded-full bg-line overflow-hidden"><div class="h-full rounded-full ' + r.tone + '" style="width:' + barPct + '%"></div></div>'
        + '<span class="w-16 text-right font-headline text-[12px] text-ink" style="font-variant-numeric: tabular-nums;">' + money0(r.value) + '</span>';
      return r.link
        ? '<a href="' + r.link + '" class="flex items-center gap-2 active:opacity-60 transition-opacity">' + inner + '</a>'
        : '<div class="flex items-center gap-2">' + inner + '</div>';
    }).join('');
    var net = picked.net_profit_fen;
    var netPct = revenue && typeof net === 'number' ? Math.min(100, Math.round((Math.abs(net) / revenue) * 100)) : 0;
    rowHtml += '<div class="flex items-center gap-2 pt-2 mt-1 border-t border-line"><span class="w-[68px] font-label-sm text-label-sm text-ink font-medium shrink-0">经营利润</span>'
      + '<div class="flex-1 h-2 rounded-full bg-line overflow-hidden"><div class="h-full rounded-full ' + (net != null && net >= 0 ? 'bg-green' : 'bg-risk') + '" style="width:' + netPct + '%"></div></div>'
      + '<span class="w-16 text-right font-headline text-[12px] ' + (net != null && net >= 0 ? 'text-green' : 'text-risk') + ' font-semibold" style="font-variant-numeric: tabular-nums;">' + money0(net) + '</span></div>';
    var box = q('profit-breakdown');
    if (box) box.innerHTML = rowHtml;

    var pickedIdx = validMonths.indexOf(picked);
    var prev = pickedIdx > 0 ? validMonths[pickedIdx - 1] : null;
    var prevRevenue = prev ? prev.revenue_fen : null;
    var prevNet = prev ? prev.net_profit_fen : null;
    var revenueDeltaPct = revenue != null && prevRevenue ? Math.round(((revenue - prevRevenue) / prevRevenue) * 1000) / 10 : null;
    var profitDelta = net != null && prevNet != null ? net - prevNet : null;
    var margin = revenue && net != null ? Math.round((net / revenue) * 1000) / 10 : null;
    var prevMargin = prevRevenue && prevNet != null ? Math.round((prevNet / prevRevenue) * 1000) / 10 : null;
    var marginDeltaPt = margin != null && prevMargin != null ? Math.round((margin - prevMargin) * 10) / 10 : null;

    set('month-revenue-label', monthHead(picked.month) + ' · ' + statusTag);
    setNum('month-revenue', money0(revenue));
    if (picked.same_period && typeof picked.same_period.pct === 'number') {
      var spPct = round1(picked.same_period.pct * 100);
      setMonthDelta('month-revenue-delta', '较上月同期 ' + (spPct > 0 ? '+' : '') + spPct + '%', spPct);
    } else {
      setMonthDelta('month-revenue-delta', '较上月 ' + (revenueDeltaPct != null ? (revenueDeltaPct > 0 ? '+' : '') + revenueDeltaPct + '%' : '—'), revenueDeltaPct);
    }
    setNum('month-profit', money0(net));
    var profitEl = q('month-profit');
    if (profitEl) profitEl.className = 'font-title-lg text-[25px] font-semibold tracking-tight' + (net != null && net < 0 ? ' text-risk' : ' text-ink');
    if (picked.prorated) {
      setMonthDelta('month-profit-delta', '截至今日（按已过 ' + (picked.proration_days || picked.pos_days || '') + ' 天折算）', null);
    } else {
      setMonthDelta('month-profit-delta', '较上月 ' + (profitDelta != null ? money0(profitDelta) : '—'), profitDelta);
    }
    if (picked.pos_orders > 0) {
      setNum('month-orders', int(picked.pos_orders));
      setMonthDelta('month-orders-delta', picked.pos_days ? 'POS 累计 ' + picked.pos_days + ' 天' : 'POS 月度订单', null);
    } else {
      setNum('month-orders', '—');
      setMonthDelta('month-orders-delta', '历史账本月未记录单量', null);
    }
    setNum('month-margin', margin != null ? margin + '%' : '—');
    var marginEl = q('month-margin');
    if (marginEl) marginEl.className = 'font-title-lg text-[25px] font-semibold tracking-tight' + (margin != null && margin < 0 ? ' text-risk' : ' text-ink');
    setMonthDelta('month-margin-delta', marginDeltaPt != null ? '较上月 ' + (marginDeltaPt > 0 ? '+' : '') + marginDeltaPt + 'pt' : '较上月 —', marginDeltaPt);

    var dataEl = q('month-veno-data');
    if (dataEl) {
      var venoPrefix = monthHead(picked.month) + (picked.is_current ? '（截至今日）' : (picked.is_estimate ? '（含估算）' : ''));
      dataEl.innerHTML = esc(venoPrefix) + '：实收 <b class="font-semibold text-ink">' + money0(revenue)
        + '</b>，总成本 <b class="font-semibold text-ink">' + money0(picked.total_cost_fen)
        + '</b>，净利 <b class="font-semibold ' + (net != null && net >= 0 ? 'text-green' : 'text-risk') + '">' + money0(net) + '</b>。';
    }
    var opsEl = q('month-veno-ops');
    if (opsEl) {
      opsEl.textContent = '原料 ' + money0(picked.raw_materials_fen)
        + ' · 工资 ' + money0(picked.wages_fen)
        + ' · 房租 ' + money0(picked.rent_fen)
        + ' · 水电 ' + money0(picked.utilities_fen)
        + ' · 营销 ' + money0(picked.marketing_fen) + '。';
    }
    var mktEl = q('month-veno-marketing');
    if (mktEl) {
      if (picked.is_estimate) {
        mktEl.textContent = '对外营销月度数据暂未接入；当前成本含估算' + (latestActual ? '（最近已结账月为 ' + monthHead(latestActual.month) + '）' : '') + '。';
      } else if (picked.complete) {
        mktEl.textContent = '对外营销月度数据暂未接入；该月固定成本账本已归档。';
      } else {
        mktEl.textContent = '对外营销月度数据暂未接入。';
      }
    }
    paintCostAnomaly(validMonths, picked, wantMonth);
  }

  async function loadFinance(targetMonth) {
    var wantMonth = targetMonth || selectedMonthOf(null);
    var token = ++financeLoadToken;
    var urlV2 = API + '/owner/v1/owner/finance/monthly-v2';
    var urlLegacy = API + '/owner/v1/owner/finance/monthly';
    var cachedV2 = financeV2Cache || swrRead(urlV2);
    var cachedLegacy = financeLegacyCache || swrRead(urlLegacy);
    if (cachedV2 || cachedLegacy) {
      renderFinanceView(cachedV2, cachedLegacy, wantMonth);
    }
    var pair = await Promise.all([jsonOrNull(urlV2), jsonOrNull(urlLegacy)]);
    if (token !== financeLoadToken) return;
    if (pair[0] && pair[0].code === 0) financeV2Cache = pair[0];
    if (pair[1] && pair[1].code === 0) financeLegacyCache = pair[1];
    if (pair[0] || pair[1] || !(cachedV2 || cachedLegacy)) {
      renderFinanceView(financeV2Cache || cachedV2, financeLegacyCache || cachedLegacy, wantMonth);
    }
  }

  var homeLoadToken = 0;
  var homeStoreBody = null;
  var homeDailyBody = null;
  var syncHintRetryable = false;
  var syncHintBound = false;

  // 只替换文字和状态点，保留 #syncHint 本身的结构；超时状态可点击重试。
  function setHomeSyncHint(label, tone) {
    var el = document.getElementById('syncHint');
    if (!el) return;
    var dotCls = tone === 'risk' ? 'bg-risk' : (tone === 'sync' ? 'bg-green animate-pulse' : 'bg-green');
    el.innerHTML = '<span class="w-1.5 h-1.5 rounded-full ' + dotCls + '"></span>'
      + '<span class="font-label-sm text-label-sm tracking-tight whitespace-nowrap">' + esc(label) + '</span>';
    syncHintRetryable = tone === 'risk';
    el.style.cursor = syncHintRetryable ? 'pointer' : '';
    if (!syncHintBound) {
      syncHintBound = true;
      el.addEventListener('click', function () {
        if (!syncHintRetryable) return;
        setHomeSyncHint('同步中…', 'sync');
        reloadAll(true);
      });
    }
  }
  function reloadAll() {
    load(null);
    if (hasHomeOpsSlot()) loadHomeOperations();
  }

  async function loadHomeDaily(date, token) {
    var url = API + '/owner/v1/owner/dashboard/daily?date=' + encodeURIComponent(date);
    var cached = swrRead(url);
    if (cached && cached.code === 0) {
      homeDailyBody = cached;
      paint(cached, date);
      setHomeSyncHint('更新中…', 'sync');
    } else {
      setHomeSyncHint('同步中…', 'sync');
    }
    var body = null;
    // 手机网络抖动时 daily 会整段失败，重试一次再说失败，避免整页停在横杠。
    for (var attempt = 0; attempt < 2; attempt += 1) {
      var ctrl = typeof AbortController === 'function' ? new AbortController() : null;
      var timer = ctrl ? setTimeout(function () { ctrl.abort(); }, 10000) : null;
      try {
        var res = await fetch(url, {
          headers: { Accept: 'application/json' },
          signal: ctrl ? ctrl.signal : undefined
        });
        if (res.ok) body = await res.json();
      } catch (e) { body = null; }
      if (timer) clearTimeout(timer);
      if (token !== homeLoadToken) return;
      if (body && body.code === 0) break;
      if (attempt === 0) await new Promise(function (resolve) { setTimeout(resolve, 800); });
    }
    if (body && body.code === 0) {
      if (cached && cached.code === 0 && !isDegradedNullDaily(cached) && isDegradedNullDaily(body)) {
        // 降级空结果不覆盖已展示的真实数字。
        setHomeSyncHint('已展示缓存', 'risk');
      } else {
        swrWrite(url, body);
        homeDailyBody = body;
        paint(body, date);
      }
    } else if (!cached) {
      set('veno-headline', '数据加载失败 · 下拉刷新重试');
      setHomeSyncHint('连接超时 · 点此重试', 'risk');
    } else {
      setHomeSyncHint('已展示缓存', 'risk');
    }
    // KPI 和规则行先出来；Veno 三行由模型生成，慢一步回来再替换，不阻塞首屏。
    // daily 失败也照样请求日报：服务端会自己聚合，别让一次抖动把整张卡钉死。
    if (!body || body.code !== 0 || !(body.data && body.data.veno && body.data.veno.reportState === 'ready')) {
      void loadVenoReport(date, token);
    }
    // KPI 先出来；「点评待回复」依赖 daily，到了之后补一次待办，不阻塞人力卡片。
    if (homeStoreBody) paintHomeStore(homeStoreBody, homeDailyBody);
  }

  async function loadVenoReport(date, token) {
    var body = null;
    // 日报要跑一次模型，正常 5-7 秒；限时 15 秒并重试一次，失败必须换掉「正在生成」，不能一直转。
    for (var attempt = 0; attempt < 2; attempt += 1) {
      var ctrl = typeof AbortController === 'function' ? new AbortController() : null;
      var timer = ctrl ? setTimeout(function () { ctrl.abort(); }, 15000) : null;
      try {
        var res = await fetch(API + '/owner/v1/owner/veno/daily-report?date=' + encodeURIComponent(date), {
          headers: { Accept: 'application/json' },
          cache: 'no-store',
          signal: ctrl ? ctrl.signal : undefined
        });
        if (res.ok) body = await res.json();
      } catch (e) { body = null; }
      if (timer) clearTimeout(timer);
      if (token !== homeLoadToken) return;
      if (body && body.code === 0) break;
      if (attempt === 0) await new Promise(function (resolve) { setTimeout(resolve, 1200); });
    }
    if (token !== homeLoadToken) return;
    var data = body && body.code === 0 ? body.data : null;
    if (!data) {
      set('veno-headline', 'Veno 判断暂不可用 · 数据已同步');
      return;
    }
    if (Array.isArray(data.summaryLines) && data.summaryLines.length) {
      paintVenoLines(data.summaryLines, data.pendingTodoCount);
      set('veno-headline', 'Veno 今日判断已生成');
    } else if (data.history) {
      set('veno-headline', '历史日报不再生成 · 展示规则摘要');
    } else {
      // 模型输出没通过数字校验时服务端返回 unavailable，规则行仍在，别继续显示「正在生成」。
      set('veno-headline', 'Veno 判断暂不可用 · 规则摘要已同步');
    }
  }

  async function loadHomeStore(date, attempt, token, force) {
    var baseUrl = API + '/owner/v1/owner/store/today?date=' + encodeURIComponent(date);
    var cached = (!force && attempt === 0) ? swrRead(baseUrl) : null;
    if (cached && cached.code === 0) {
      homeStoreBody = cached;
      paintHomeStore(cached, homeDailyBody);
    }
    var body = null;
    try {
      var res = await fetch(baseUrl + (force ? '&refresh=1' : ''), { headers: { Accept: 'application/json' } });
      if (res.ok) body = await res.json();
    } catch (e) { body = null; }
    if (token !== homeLoadToken) return;
    var s = (body && body.data) || {};
    var staffOk = s.staff && s.staff.onDuty != null && s.staff.headcount != null;
    var inspectionOk = s.inspection && s.inspection.done != null && s.inspection.total != null;
    // 飞书限流时接口仍返回 200，但 staff/inspection 为空；退避重试两轮，仍失败才显示重试入口。
    if ((!body || !staffOk || !inspectionOk) && attempt < 2) {
      if (!cached) set('h-att-names', attempt ? '人力数据重试中…' : '人力数据加载中…');
      await new Promise(function (resolve) { setTimeout(resolve, attempt ? 2200 : 1000); });
      if (token !== homeLoadToken) return;
      return loadHomeStore(date, attempt + 1, token);
    }
    if (body && body.code === 0) swrWrite(baseUrl, body);
    if (body || !cached) {
      homeStoreBody = body || { data: {} };
      paintHomeStore(homeStoreBody, homeDailyBody);
    }
  }

  async function load(map) {
    var view = viewOf(map);
    var state = window.__owner4 && window.__owner4.state;
    var date = view === 'month' && state && state.month
      ? state.month.getFullYear() + '-' + String(state.month.getMonth() + 1).padStart(2, '0') + '-01'
      : currentDate(map);
    syncDateLinks(date);
    if (view === 'month') {
      loadFinance(selectedMonthOf(map));
      return;
    }
    var token = ++homeLoadToken;
    var storeCacheUrl = API + '/owner/v1/owner/store/today?date=' + encodeURIComponent(date);
    var hasCachedStore = Boolean(swrRead(storeCacheUrl));
    homeStoreBody = null;
    homeDailyBody = null;
    if (!hasCachedStore) resetHomeStore();
    loadHomeDaily(date, token);
    loadHomeStore(date, 0, token);
    if (map && hasHomeOpsSlot()) loadHomeOperations(date);
  }

  function venoAxis(value) {
    if (typeof value !== 'number' || !isFinite(value)) return '—';
    var yuan = value / 100;
    if (Math.abs(yuan) >= 1000) return '¥' + (yuan / 1000).toFixed(1) + 'k';
    return '¥' + Math.round(yuan);
  }

  function venoMetricValue(metric) {
    if (!metric) return '—';
    if (metric.unit === 'fen') return fen(metric.value);
    if (metric.unit === 'pct') return pct(metric.value);
    return int(metric.value);
  }

  function venoMetricDelta(metric) {
    if (!metric || metric.delta === null || metric.delta === undefined) return '';
    var sign = metric.delta >= 0 ? '+' : '';
    var prefix = metric.deltaLabel || '较昨日';
    if (metric.deltaUnit === '%') return prefix + ' ' + sign + metric.delta + '%';
    if (metric.deltaUnit === '单') return prefix + ' ' + sign + metric.delta + ' 单';
    if (metric.deltaUnit === 'pt') return prefix + ' ' + sign + metric.delta + 'pt';
    return '';
  }

  function monotoneSplinePath(xs, ys, minY, maxY) {
    var n = xs.length;
    if (n < 2) return '';
    if (n === 2) {
      return 'M' + xs[0].toFixed(1) + ' ' + ys[0].toFixed(1) + ' L' + xs[1].toFixed(1) + ' ' + ys[1].toFixed(1);
    }
    var dxs = [];
    var deltas = [];
    for (var i = 0; i < n - 1; i += 1) {
      var dx = xs[i + 1] - xs[i];
      dxs.push(dx);
      deltas.push(dx ? (ys[i + 1] - ys[i]) / dx : 0);
    }
    var m = new Array(n);
    m[0] = deltas[0];
    m[n - 1] = deltas[n - 2];
    for (var j = 1; j < n - 1; j += 1) {
      if (deltas[j - 1] * deltas[j] <= 0) {
        m[j] = 0;
      } else {
        m[j] = (2 * deltas[j - 1] * deltas[j]) / (deltas[j - 1] + deltas[j]);
      }
    }
    // Fritsch-Carlson tangent clamping: guarantees strict monotonicity and zero overshoot.
    for (var k = 0; k < n - 1; k += 1) {
      if (deltas[k] === 0) {
        m[k] = 0;
        m[k + 1] = 0;
      } else {
        var alpha = m[k] / deltas[k];
        var beta = m[k + 1] / deltas[k];
        var hypot = Math.sqrt(alpha * alpha + beta * beta);
        if (hypot > 3) {
          var tau = 3 / hypot;
          m[k] = tau * alpha * deltas[k];
          m[k + 1] = tau * beta * deltas[k];
        }
      }
    }
    function clampY(v) { return Math.max(minY, Math.min(maxY, v)); }
    var d = 'M' + xs[0].toFixed(1) + ' ' + ys[0].toFixed(1);
    for (var p = 0; p < n - 1; p += 1) {
      var step = dxs[p] / 3;
      var c1x = xs[p] + step;
      var c1y = clampY(ys[p] + m[p] * step);
      var c2x = xs[p + 1] - step;
      var c2y = clampY(ys[p + 1] - m[p + 1] * step);
      d += ' C' + c1x.toFixed(1) + ' ' + c1y.toFixed(1)
        + ',' + c2x.toFixed(1) + ' ' + c2y.toFixed(1)
        + ',' + xs[p + 1].toFixed(1) + ' ' + ys[p + 1].toFixed(1);
    }
    return d;
  }

  function paintVenoChart(el, trend) {
    if (!el) return;
    var note = q('veno-chart-note');
    var startEl = q('veno-chart-start');
    var endEl = q('veno-chart-end');
    var yMaxEl = q('veno-y-max');
    var yAvgEl = q('veno-y-avg');
    var yMinEl = q('veno-y-min');
    var points = trend && Array.isArray(trend.points) ? trend.points : [];
    if (points.length < 2) {
      el.innerHTML = '<div class="h-[76px] flex items-center justify-center font-label-sm text-[10px] text-muted">趋势数据不足</div>';
      if (note) note.textContent = '—';
      if (startEl) startEl.textContent = '—';
      if (endEl) endEl.textContent = '—';
      [yMaxEl, yAvgEl, yMinEl].forEach(function (item) { if (item) item.textContent = '—'; });
      return;
    }
    var rect = el.getBoundingClientRect ? el.getBoundingClientRect() : null;
    var w = Math.round((rect && rect.width) || el.clientWidth || 280);
    if (w < 160) w = 280;
    var h = 88, pad = 7, top = 10, bottom = 6;
    var values = points.map(function (point) { return Number(point.value) || 0; });
    var min = Math.min.apply(null, values);
    var max = Math.max.apply(null, values);
    if (max === min) max = min + 1;
    var xs = values.map(function (_, i) { return pad + (i / (values.length - 1)) * (w - pad * 2); });
    var ys = values.map(function (value) { return top + (1 - (value - min) / (max - min)) * (h - top - bottom); });
    var line = monotoneSplinePath(xs, ys, top, h - bottom);
    var area = line + ' L' + xs[values.length - 1].toFixed(1) + ' ' + (h - bottom)
      + ' L' + xs[0].toFixed(1) + ' ' + (h - bottom) + ' Z';
    var average = typeof trend.average === 'number'
      ? trend.average
      : values.reduce(function (sum, value) { return sum + value; }, 0) / values.length;
    if (yMaxEl) yMaxEl.textContent = venoAxis(max);
    if (yAvgEl) yAvgEl.textContent = venoAxis(average);
    if (yMinEl) yMinEl.textContent = venoAxis(min);
    var averageY = top + (1 - (average - min) / (max - min)) * (h - top - bottom);
    var lastIdx = values.length - 1;
    var defaultNote = (trend.partial ? '今日 ' : '当日 ') + fen(values[lastIdx]) + ' · 均值 ' + fen(average);
    var hitCircles = points.map(function (pt, i) {
      return '<circle class="veno-pt" data-idx="' + i + '" cx="' + xs[i].toFixed(1) + '" cy="' + ys[i].toFixed(1) + '" r="11" fill="transparent" style="cursor:pointer"/>';
    }).join('');
    el.innerHTML = '<div data-veno-chart-wrap style="position:relative;width:100%;height:' + h + 'px;touch-action:pan-y;user-select:none;-webkit-user-select:none;">'
      + '<svg viewBox="0 0 ' + w + ' ' + h + '" width="100%" height="' + h + '" style="display:block;overflow:visible" role="img" aria-label="近 14 天营业实收趋势">'
      + '<defs><linearGradient id="venoFill" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#1a2238" stop-opacity=".13"/><stop offset="1" stop-color="#1a2238" stop-opacity="0"/></linearGradient></defs>'
      + '<path d="' + area + '" fill="url(#venoFill)"/>'
      + '<line x1="' + pad + '" y1="' + averageY.toFixed(1) + '" x2="' + (w - pad) + '" y2="' + averageY.toFixed(1) + '" stroke="#c9c3b4" stroke-width="1" stroke-dasharray="4 4"/>'
      + '<line data-veno-guide x1="' + xs[lastIdx].toFixed(1) + '" y1="' + top + '" x2="' + xs[lastIdx].toFixed(1) + '" y2="' + (h - bottom) + '" stroke="rgba(26,34,56,0.22)" stroke-width="1" stroke-dasharray="2 2" style="opacity:0;transition:opacity .12s ease"/>'
      + '<path d="' + line + '" fill="none" stroke="#1a2238" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>'
      + '<circle data-veno-dot cx="' + xs[lastIdx].toFixed(1) + '" cy="' + ys[lastIdx].toFixed(1) + '" r="4.5" fill="#a8874a" stroke="#fcfbf8" stroke-width="2"/>'
      + hitCircles
      + '</svg>'
      + '<div data-veno-tip style="position:absolute;top:0;left:0;pointer-events:none;opacity:0;padding:4px 8px;border-radius:8px;background:#1a2238;color:#fcfbf8;font:500 11px/1.35 -apple-system,\'PingFang SC\',\'Microsoft YaHei\',sans-serif;font-variant-numeric:tabular-nums;white-space:nowrap;box-shadow:0 6px 16px rgba(26,34,56,.22);transform:translate(-50%,-100%);transition:opacity .14s ease"></div>'
      + '</div>';
    if (note) note.textContent = defaultNote;
    if (startEl) startEl.textContent = points[0].label || '';
    if (endEl) endEl.textContent = points[lastIdx].label || '';

    var wrap = el.querySelector('[data-veno-chart-wrap]');
    var guide = el.querySelector('[data-veno-guide]');
    var dot = el.querySelector('[data-veno-dot]');
    var tip = el.querySelector('[data-veno-tip]');
    if (!wrap || !dot || !tip) return;
    var activeIdx = -1;
    var resetTimer = null;

    function resetSelection() {
      activeIdx = -1;
      if (resetTimer) { clearTimeout(resetTimer); resetTimer = null; }
      dot.setAttribute('cx', xs[lastIdx].toFixed(1));
      dot.setAttribute('cy', ys[lastIdx].toFixed(1));
      if (guide) guide.style.opacity = '0';
      tip.style.opacity = '0';
      if (note) note.textContent = defaultNote;
    }

    function showIndex(idx, autoHide) {
      if (idx < 0 || idx >= points.length) return;
      activeIdx = idx;
      var px = xs[idx];
      var py = ys[idx];
      dot.setAttribute('cx', px.toFixed(1));
      dot.setAttribute('cy', py.toFixed(1));
      if (guide) {
        guide.setAttribute('x1', px.toFixed(1));
        guide.setAttribute('x2', px.toFixed(1));
        guide.style.opacity = '1';
      }
      var ptLabel = points[idx].label || points[idx].date || '';
      var valText = fen(values[idx]);
      tip.textContent = (ptLabel ? ptLabel + '  ' : '') + valText;
      var boxW = wrap.clientWidth || w;
      var pctX = px / w;
      var leftPx = Math.max(46, Math.min(boxW - 46, pctX * boxW));
      var topPx = Math.max(24, py - 8);
      tip.style.left = leftPx.toFixed(1) + 'px';
      tip.style.top = topPx.toFixed(1) + 'px';
      tip.style.opacity = '1';
      if (note) note.textContent = (ptLabel ? ptLabel + ' ' : '') + valText + ' · 均值 ' + fen(average);
      if (resetTimer) clearTimeout(resetTimer);
      if (autoHide) resetTimer = setTimeout(resetSelection, 4000);
    }

    function indexFromClientX(clientX) {
      var box = wrap.getBoundingClientRect();
      if (!box.width) return lastIdx;
      var rel = (clientX - box.left) / box.width;
      var targetX = rel * w;
      var best = 0;
      var bestDist = Infinity;
      for (var i = 0; i < xs.length; i += 1) {
        var dist = Math.abs(xs[i] - targetX);
        if (dist < bestDist) { bestDist = dist; best = i; }
      }
      return best;
    }

    var dragging = false;
    var downX = 0;
    var moved = false;
    var lockedIdx = -1;
    var lastPointerUpAt = 0;

    function resetAndUnlock() {
      lockedIdx = -1;
      resetSelection();
    }

    wrap.addEventListener('pointerdown', function (ev) {
      dragging = true;
      downX = ev.clientX;
      moved = false;
    });
    wrap.addEventListener('pointermove', function (ev) {
      if (dragging) {
        if (Math.abs(ev.clientX - downX) > 6) moved = true;
        if (moved) showIndex(indexFromClientX(ev.clientX), false);
        return;
      }
      if (ev.pointerType === 'mouse' && lockedIdx < 0) {
        showIndex(indexFromClientX(ev.clientX), false);
      }
    });
    wrap.addEventListener('pointerup', function (ev) {
      if (!dragging) return;
      dragging = false;
      lastPointerUpAt = Date.now();
      var hit = ev.target && ev.target.closest ? ev.target.closest('.veno-pt') : null;
      var idx = (!moved && hit) ? Number(hit.getAttribute('data-idx')) : indexFromClientX(ev.clientX);
      if (moved) {
        lockedIdx = idx;
        showIndex(idx, false);
      } else if (idx === lockedIdx) {
        resetAndUnlock();
      } else {
        lockedIdx = idx;
        showIndex(idx, false);
      }
    });
    wrap.addEventListener('pointercancel', function () {
      dragging = false;
      moved = false;
      if (lockedIdx < 0) resetSelection();
    });
    wrap.addEventListener('pointerleave', function (ev) {
      if (ev.pointerType === 'mouse' && !dragging && lockedIdx < 0) {
        resetSelection();
      }
    });
    wrap.addEventListener('click', function (ev) {
      if (Date.now() - lastPointerUpAt < 350) return;
      var hit = ev.target && ev.target.closest ? ev.target.closest('.veno-pt') : null;
      var idx = hit ? Number(hit.getAttribute('data-idx')) : indexFromClientX(ev.clientX);
      if (idx === lockedIdx) {
        resetAndUnlock();
      } else {
        lockedIdx = idx;
        showIndex(idx, false);
      }
    });
    var onDocOutside = function (ev) {
      if (!document.body.contains(wrap)) {
        document.removeEventListener('pointerdown', onDocOutside);
        return;
      }
      if (lockedIdx >= 0 && !wrap.contains(ev.target)) {
        resetAndUnlock();
      }
    };
    document.addEventListener('pointerdown', onDocOutside);
  }

  function paintVenoDrivers(el, drivers) {
    if (!el) return;
    drivers = Array.isArray(drivers) ? drivers : [];
    if (!drivers.length) {
      el.innerHTML = '';
      el.style.display = 'none';
      return;
    }
    el.style.display = '';
    el.innerHTML = drivers.map(function (driver) {
      var tone = driver.tone === 'green' ? 'text-green' : driver.tone === 'warn' ? 'text-gold' : 'text-risk';
      var dot = driver.tone === 'green' ? 'bg-green' : driver.tone === 'warn' ? 'bg-gold' : 'bg-risk';
      var impact = typeof driver.impactFen === 'number'
        ? (driver.impactFen >= 0 ? '+' : '-') + fen(Math.abs(driver.impactFen))
        : '';
      return '<div class="flex items-center justify-between py-2">'
        + '<div class="flex items-center gap-2 min-w-0"><span class="w-1.5 h-1.5 rounded-full ' + dot + '"></span>'
        + '<span class="font-body-sm text-[12px] text-ink truncate">' + esc(driver.label) + '</span></div>'
        + '<div class="flex items-center gap-2 shrink-0"><span class="font-label-md text-[11.5px] ' + tone + '">' + esc(driver.value) + '</span>'
        + (impact ? '<span class="font-label-sm text-[10px] ' + (driver.impactFen >= 0 ? 'text-green' : 'text-risk') + '">' + impact + '</span>' : '')
        + '</div></div>';
    }).join('');
  }

  function paintVenoForecast(data) {
    var wrap = q('veno-forecast-wrap');
    if (!wrap) return;
    var forecast = data.forecast || null;
    var rank = data.rank || null;
    if (!forecast && !rank) {
      wrap.style.display = 'none';
      return;
    }
    wrap.style.display = '';
    var byKey = {};
    (data.metrics || []).forEach(function (metric) { byKey[metric.key] = metric; });
    var label = q('veno-forecast-label');
    var value = q('veno-forecast-value');
    var note = q('veno-forecast-note');
    var rankEl = q('veno-rank');
    var rankNote = q('veno-rank-note');
    if (forecast) {
      if (label) label.textContent = '预计今日营业实收';
      if (value) value.textContent = fen(forecast.projectedFen);
      if (note) {
        var parts = [];
        if (typeof forecast.vsAvgPct === 'number') {
          parts.push('比近 7 天日均 ' + (forecast.vsAvgPct >= 0 ? '+' : '') + forecast.vsAvgPct + '%');
        }
        if (forecast.asOf) parts.push(forecast.asOf + ' 已完成全天 ' + forecast.completedPct + '%');
        note.textContent = parts.join(' · ');
      }
    } else {
      if (label) label.textContent = '当日营业实收';
      if (value) value.textContent = byKey.revenue ? venoMetricValue(byKey.revenue) : '—';
      if (note) note.textContent = '已结算 · 数据自动汇总';
    }
    if (rank) {
      if (rankEl) {
        rankEl.style.display = '';
        rankEl.textContent = rank.position === 1
          ? '近 ' + rank.days + ' 天最高'
          : '近 ' + rank.days + ' 天第 ' + rank.position + ' 高';
      }
      if (rankNote) {
        rankNote.style.display = '';
        rankNote.textContent = (rank.basis === 'forecast' ? '按预计 · ' : '') + '超过 ' + rank.percentile + '% 的日子';
      }
    } else {
      if (rankEl) rankEl.style.display = 'none';
      if (rankNote) rankNote.style.display = 'none';
    }
  }

  function paintVenoCard(data) {
    data = data || {};
    var isToday = data.isToday !== false;
    var dateChip = q('veno-chip-date');
    if (dateChip) {
      var date = typeof data.date === 'string' ? data.date : '';
      var weekday = '';
      if (/^\d{4}-\d{2}-\d{2}$/.test(date)) {
        weekday = '周' + ['日', '一', '二', '三', '四', '五', '六'][new Date(date + 'T00:00:00').getDay()];
      }
      dateChip.textContent = isToday
        ? (weekday || '今日')
        : (date ? date.slice(5).replace('-', '/') + (weekday ? ' ' + weekday : '') : '日期');
    }
    var stamp = q('veno-stamp');
    if (stamp) stamp.textContent = isToday ? '今日经营' : '历史日报';
    var byKey = {};
    (data.metrics || []).forEach(function (metric) { byKey[metric.key] = metric; });
    ['revenue', 'orders', 'margin'].forEach(function (key) {
      var metric = byKey[key];
      var valueEl = q('veno-m-' + key);
      var deltaEl = q('veno-m-' + key + '-delta');
      if (valueEl) valueEl.textContent = venoMetricValue(metric);
      if (deltaEl) {
        var deltaText = venoMetricDelta(metric);
        deltaEl.textContent = deltaText;
        deltaEl.style.display = deltaText ? '' : 'none';
        deltaEl.classList.remove('text-green', 'text-risk', 'text-muted');
        if (metric && metric.delta !== null && metric.delta !== undefined) {
          deltaEl.classList.add(metric.delta >= 0 ? 'text-green' : 'text-risk');
        } else {
          deltaEl.classList.add('text-muted');
        }
      }
    });
    var profitEl = q('veno-m-profit');
    if (profitEl) {
      var revMetric = byKey.revenue;
      var marginMetric = byKey.margin;
      var kpisFallback = homeDailyBody && homeDailyBody.data && homeDailyBody.data.kpis;
      var revVal = revMetric && typeof revMetric.value === 'number' ? revMetric.value : (kpisFallback && typeof kpisFallback.revenue === 'number' ? kpisFallback.revenue : null);
      var marginVal = marginMetric && typeof marginMetric.value === 'number' ? marginMetric.value : (kpisFallback && typeof kpisFallback.grossMarginPct === 'number' ? kpisFallback.grossMarginPct : null);
      profitEl.style.fontVariantNumeric = 'tabular-nums';
      profitEl.textContent = revVal != null && marginVal != null
        ? fen(Math.round(revVal * marginVal / 100))
        : '—';
    }
    paintVenoChart(q('veno-chart'), data.trend);
    paintVenoForecast(data);
    paintVenoDrivers(q('veno-drivers'), data.drivers);
    paintVenoLines(data.summaryLines || [], data.pendingTodoCount);
  }

  function initVenoComposer() {
    var input = document.getElementById('venoAskInput');
    var send = document.getElementById('venoAskSend');
    var plus = document.getElementById('venoAskPlus');
    if (!input || !send) return;
    function go() {
      var text = input.value.trim() || '分析一下今天的经营数据';
      location.href = '02-Veno工作台-手机.html?ask=' + encodeURIComponent(text);
    }
    send.addEventListener('click', go);
    input.addEventListener('keydown', function (event) {
      if (event.key === 'Enter') {
        event.preventDefault();
        go();
      }
    });
    if (plus) plus.addEventListener('click', function () {
      location.href = '02-Veno工作台-手机.html';
    });
  }

  // Veno 派活：展开玻璃入口，把「对内管理」这条即时私信店长并建飞书待办。
  function bindVenoAssign() {
    var root = document.getElementById('venoAssign');
    if (!root) return;
    var toggle = document.getElementById('venoAssignToggle');
    var panel = document.getElementById('venoAssignPanel');
    var chevron = document.getElementById('venoAssignChevron');
    var note = document.getElementById('venoAssignNote');
    var sendBtn = document.getElementById('venoAssignSend');
    var stateEl = document.getElementById('venoAssignState');
    var toEl = q('veno-assign-to');
    var subEl = q('veno-assignee');
    var dueBtns = root.querySelectorAll('[data-veno-due]');
    var assignee = '';
    var today = todayStoreDate();
    var due = today;
    var open = false;
    var loaded = false;

    function tomorrow(date) {
      var d = parseDate(date);
      d.setDate(d.getDate() + 1);
      return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
    }
    function paintDue() {
      for (var i = 0; i < dueBtns.length; i += 1) {
        var active = dueBtns[i].getAttribute('data-veno-due') === (due === today ? 'today' : 'tomorrow');
        dueBtns[i].style.background = active ? 'rgba(168,135,74,.16)' : 'rgba(255,255,255,.6)';
        dueBtns[i].style.color = active ? '#8a6a2f' : '#626777';
        dueBtns[i].style.boxShadow = active ? 'inset 0 0 0 1px rgba(168,135,74,.35)' : 'inset 0 0 0 1px rgba(221,220,213,.9)';
      }
    }
    function setState(text, kind) {
      if (!stateEl) return;
      stateEl.textContent = text || '';
      stateEl.style.color = kind === 'error' ? '#9b4b38' : (kind === 'ok' ? '#3f6254' : '#626777');
    }
    function setOpen(next) {
      open = next;
      if (toggle) toggle.setAttribute('aria-expanded', open ? 'true' : 'false');
      if (chevron) chevron.style.transform = open ? 'rotate(180deg)' : '';
      if (!panel) return;
      if (open) {
        var box = panel.firstElementChild;
        panel.style.maxHeight = ((box ? box.offsetHeight : panel.scrollHeight) + 10) + 'px';
        panel.style.opacity = '1';
      } else {
        panel.style.maxHeight = '0px';
        panel.style.opacity = '0';
      }
    }
    function loadAssignee() {
      if (loaded) return;
      loaded = true;
      fetch(API + '/owner/v1/owner/veno/assignee', { headers: { Accept: 'application/json' } })
        .then(function (res) { return res.json(); })
        .then(function (body) {
          var data = (body && body.data) || {};
          if (data.name) {
            assignee = data.name;
            var label = data.realName && data.realName !== data.name ? data.name + ' · ' + data.realName : data.name;
            if (toEl) toEl.textContent = label;
            if (subEl) subEl.textContent = 'nono 会私信 ' + data.name;
          } else {
            setState(data.hint || '没有识别到店长', 'error');
          }
        })
        .catch(function () { loaded = false; });
    }
    function prefill() {
      if (!note || note.value.trim()) return;
      var internal = q('veno-2');
      var text = internal ? String(internal.textContent || '').trim() : '';
      if (text && text !== '—') note.value = text;
    }
    function submit() {
      if (sendBtn.disabled) return;
      var text = note ? note.value.trim() : '';
      if (!text) {
        setState('先写清楚要店长做什么', 'error');
        if (note) note.focus();
        return;
      }
      sendBtn.disabled = true;
      sendBtn.textContent = '发送中…';
      setState('正在派到店长端并私信…');
      fetch(API + '/owner/v1/owner/veno/assign', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ note: text, assignee: assignee || undefined, due: due, title: 'Veno 派活' }),
      }).then(function (res) {
        return res.json().then(function (body) { return { ok: res.ok, body: body }; });
      }).then(function (result) {
        var body = result.body || {};
        var data = body.data || {};
        if (!result.ok || body.code !== 0) {
          setState(body.msg || '派活没发出去，稍后再试', 'error');
          return;
        }
        var who = data.assignee || assignee || '店长';
        if (data.dm) setState('已派到店长端，并私信 ' + who, 'ok');
        else setState('已派到店长端，私信没送到 ' + who, 'ok');
        if (note) note.value = '';
        if (data.dm) setTimeout(function () { if (open) setOpen(false); }, 1400);
      }).catch(function () {
        setState('网络异常，派活没发出去', 'error');
      }).then(function () {
        sendBtn.disabled = false;
        sendBtn.textContent = '派到店长端并私信';
      });
    }

    if (toggle) toggle.addEventListener('click', function () {
      setOpen(!open);
      if (!open) return;
      prefill();
      loadAssignee();
    });
    for (var i = 0; i < dueBtns.length; i += 1) {
      dueBtns[i].addEventListener('click', function (event) {
        var kind = event.currentTarget.getAttribute('data-veno-due');
        due = kind === 'tomorrow' ? tomorrow(today) : today;
        paintDue();
      });
    }
    if (sendBtn) sendBtn.addEventListener('click', submit);
    if (note) note.addEventListener('input', function () { setState(''); });
    paintDue();
  }

  function paintVenoLines(lines, todoCount) {
    var byKey = {};
    var byLabel = {};
    (lines || []).forEach(function (line) {
      if (!line) return;
      if (line.key) byKey[line.key] = line.text;
      if (line.label) byLabel[line.label] = line.text;
    });
    [
      ['veno-1', 'business', '经营数据'],
      ['veno-2', 'internal', '对内管理'],
      ['veno-3', 'marketing', '对外营销']
    ].forEach(function (row) {
      var el = q(row[0]);
      if (!el) return;
      var text = byKey[row[1]] || byLabel[row[2]] || '';
      var parent = el.parentElement;
      var isLegacyRow = Boolean(parent && parent.classList && parent.classList.contains('flex') && !parent.id && !parent.hasAttribute('data-veno-panel'));
      if (text) {
        el.textContent = text;
        if (isLegacyRow) parent.style.display = '';
      } else if (isLegacyRow) {
        el.textContent = '—';
        parent.style.display = 'none';
      } else {
        el.textContent = '今日暂无重点提醒';
      }
    });
    var todoEl = q('veno-todo');
    if (todoEl) {
      todoEl.textContent = (typeof todoCount === 'number') ? '完整分析 · 待办 ' + todoCount + ' 项' : '完整分析';
    }
  }

  function paint(body, date) {
    var data = body.data || {};
    var k = data.kpis || {};
    var isToday = !date || date === todayStoreDate();
    var st = k.sameTime || null;
    var qrDirect = k.qrDirect || null;
    set('kpi-gross-label', k.gross !== null && k.gross !== undefined ? '营业额 ' + fen(k.gross) : '营业额 —');
    setNum('kpi-revenue', fen(k.revenue));
    if (qrDirect && qrDirect.unrecordedFen > 0) {
      set('kpi-revenue-delta', '店内 ' + yuan0(qrDirect.posRevenueFen) + ' + 台卡 ' + yuan0(qrDirect.unrecordedFen));
      toneNeutral(q('kpi-revenue-delta'), 'remove');
    } else if (isToday && st && st.pct != null) {
      set('kpi-revenue-delta', '较昨日同期 ' + signed(st.pct, '%'));
      tone(q('kpi-revenue-delta'), st.pct >= 0);
    } else if (isToday) {
      set('kpi-revenue-delta', '今日进行中');
      toneNeutral(q('kpi-revenue-delta'), 'schedule');
    } else if (k.wowPct === null || k.wowPct === undefined) {
      set('kpi-revenue-delta', '较昨日 —');
      toneNeutral(q('kpi-revenue-delta'), 'remove');
    } else {
      set('kpi-revenue-delta', '较昨日 ' + signed(k.wowPct, '%'));
      tone(q('kpi-revenue-delta'), k.wowPct >= 0);
    }

    setNum('kpi-margin', k.grossMarginPct === null || k.grossMarginPct === undefined ? '—' : pct(k.grossMarginPct));
    var marginDeltaEl = q('kpi-margin-delta');
    if (k.grossMarginDeltaPt === null || k.grossMarginDeltaPt === undefined) {
      set('kpi-margin-delta', k.grossMarginPct != null ? (qrDirect ? '仅店内 SOP' : '按 SOP 成本') : '较昨日 —');
      toneNeutral(marginDeltaEl, 'remove');
    } else {
      set('kpi-margin-delta', '较昨日 ' + signed(k.grossMarginDeltaPt, 'pt'));
      tone(marginDeltaEl, k.grossMarginDeltaPt >= 0);
    }

    setNum('kpi-orders', int(k.orders));
    if (qrDirect && qrDirect.unrecordedCount > 0) {
      set('kpi-orders-delta', '店内 ' + (qrDirect.posOrders != null ? qrDirect.posOrders : '—') + '单 + 台卡 ' + qrDirect.unrecordedCount + '笔');
      toneNeutral(q('kpi-orders-delta'), 'remove');
    } else if (isToday) {
      set('kpi-orders-delta', '今日进行中');
      toneNeutral(q('kpi-orders-delta'), 'schedule');
    } else if (k.ordersDelta === null || k.ordersDelta === undefined) {
      set('kpi-orders-delta', '较昨日 —');
      toneNeutral(q('kpi-orders-delta'), 'remove');
    } else {
      set('kpi-orders-delta', '较昨日 ' + signed(k.ordersDelta, ' 单'));
      tone(q('kpi-orders-delta'), k.ordersDelta >= 0);
    }

    var prevAov = k.prevDayRevenue && k.prevDayOrders ? Math.round(k.prevDayRevenue / k.prevDayOrders) : null;
    var aovWow = prevAov && k.aov ? Math.round(((k.aov - prevAov) / prevAov) * 1000) / 10 : null;
    setNum('kpi-aov', fen(k.aov));
    if (qrDirect && qrDirect.unrecordedCount > 0) {
      set('kpi-aov-delta', '含台卡综合笔单价');
      toneNeutral(q('kpi-aov-delta'), 'remove');
    } else if (isToday) {
      set('kpi-aov-delta', '今日进行中');
      toneNeutral(q('kpi-aov-delta'), 'schedule');
    } else if (aovWow === null) {
      set('kpi-aov-delta', '较昨日 —');
      toneNeutral(q('kpi-aov-delta'), 'remove');
    } else {
      set('kpi-aov-delta', '较昨日 ' + signed(aovWow, '%'));
      tone(q('kpi-aov-delta'), aovWow >= 0);
    }

    var qrBanner = document.getElementById('qrMarginBanner');
    if (qrBanner) {
      if (qrDirect && qrDirect.unrecordedFen > 0) {
        var qrDate = date || todayStoreDate();
        var isEn = window.TOS_LANG === 'en';
        var qrAsk = isEn
          ? ('On ' + qrDate + ', in addition to in-store POS net revenue of ' + fen(qrDirect.posRevenueFen) + ' (' + qrDirect.posOrders + ' orders), there was '
            + fen(qrDirect.unrecordedFen) + ' (' + qrDirect.unrecordedCount + ' entries) collected via unrecorded Meituan QR standee. I want to confirm roughly which items we sold outdoors so you can estimate the gross profit and blended store gross margin using SOP recipe costs.')
          : (qrDate + ' 除了店内 POS 实收 ' + fen(qrDirect.posRevenueFen) + '（' + qrDirect.posOrders + ' 单）外，还有未建单的美团台卡收款 '
            + fen(qrDirect.unrecordedFen) + '（' + qrDirect.unrecordedCount + ' 笔）。我想跟你确认一下外场大概卖了哪些产品，帮我按配方成本算出这部分的毛利和今天整店毛利率。');
        qrBanner.className = 'rounded-[20px] px-4 py-3.5 bg-paper flex items-center justify-between gap-3';
        qrBanner.setAttribute('style', 'box-shadow:0 0 0 1px rgba(168,135,74,.38), 0 6px 18px -6px rgba(26,34,56,.05);');
        qrBanner.innerHTML = '<div class="min-w-0 flex-1">'
          + '<div class="flex items-center gap-1.5 font-label-md text-[12.5px] font-semibold text-ink">'
          + '<span class="w-2 h-2 rounded-full shrink-0" style="background:#3d5a80"></span>'
          + '<span class="truncate">含台卡未建单收款 ' + esc(fen(qrDirect.unrecordedFen)) + '（' + qrDirect.unrecordedCount + ' 笔）</span></div>'
          + '<div class="font-label-sm text-[10.5px] text-muted mt-0.5 leading-snug">暂无品项明细，理论毛利率未计入该笔；确认所售产品可测算毛利</div></div>'
          + '<a href="02-Veno工作台-手机.html?new=1&auto=1' + (isEn ? '&lang=en' : '') + '&ask=' + encodeURIComponent(qrAsk) + '" class="shrink-0 px-3 py-1.5 rounded-full font-label-sm text-[11px] font-semibold text-on-primary active:scale-95 transition-transform" style="background:#a8874a;text-decoration:none;white-space:nowrap;">核对算毛利 ›</a>';
      } else {
        qrBanner.className = 'hidden';
        qrBanner.innerHTML = '';
      }
    }

    paintVenoCard(data.veno || {});

    // 回填首页六宫格 Bento 的订单流水、分时段营业与收入渠道瓷砖
    var flowHome = data.orderFlow || null;
    homeOrderFlow = flowHome;
    setDot('h-tile-orders-dot', (flowHome && flowHome.refunded > 0) ? 'gold' : 'green');
    setNum('h-tile-orders-main', k.orders != null ? (int(k.orders) + ' 单') : '—');
    set('h-tile-orders-sub', flowHome
      ? ('堂食 ' + int(flowHome.dinein || 0) + ' · 外卖 ' + int(flowHome.delivery || 0) + ' · 退 ' + int(flowHome.refunded || 0))
      : ('客单 ' + (k.aov != null ? yuan0(k.aov) : '—') + ' · 订单明细'));

    var rhythmTone = (isToday && st && st.pct != null && st.pct < -15) ? 'risk' : ((isToday && st && st.pct != null && st.pct < 0) ? 'gold' : 'green');
    setDot('h-tile-rhythm-dot', rhythmTone);
    var fcHome = data.veno && data.veno.forecast;
    setNum('h-tile-rhythm-main', (isToday && st && st.pct != null)
      ? ('同期 ' + signed(st.pct, '%'))
      : (fcHome && fcHome.projectedRevenueFen != null ? ('预计 ' + shortYuan(fcHome.projectedRevenueFen)) : '实时分时'));
    var cutoffLabel = st && st.cutoffHour != null
      ? ('截至 ' + String(st.cutoffHour).padStart(2, '0') + ':00 同期对比 · 午晚市节奏')
      : (st && st.label ? (st.label + ' · 午晚市节奏') : '午市 / 下午茶 / 晚市节奏');
    set('h-tile-rhythm-sub', cutoffLabel);

    setDot('h-tile-channel-dot', 'green');
    if (flowHome && flowHome.dineinPct != null) {
      setNum('h-tile-channel-main', '堂食 ' + flowHome.dineinPct + '%');
    } else if (k.revenue != null) {
      setNum('h-tile-channel-main', shortYuan(k.revenue));
    }
    var chSubEl = q('h-tile-channel-sub');
    if (chSubEl && (!chSubEl.textContent || chSubEl.textContent.indexOf('团购') === -1)) {
      set('h-tile-channel-sub', flowHome
        ? ('外卖 ' + (flowHome.deliveryPct != null ? flowHome.deliveryPct + '%' : (int(flowHome.delivery || 0) + '单')) + ' · 渠道拆解')
        : '堂食 / 外卖 / 团购拆解');
    }

    setHomeSyncHint('已同步 ' + nowHM(), 'ok');
    document.body.dataset.degraded = (body.meta && body.meta.degraded || []).join(',');
  }

  function yuan0(v) {
    if (typeof v !== 'number' || !isFinite(v)) return '—';
    return '¥' + (v / 100).toLocaleString('zh-CN', { maximumFractionDigits: 0 });
  }
  function nowHM() {
    var d = new Date();
    return String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0');
  }

  function todayStoreDate() {
    // 03:00 营业日切点：北京时间 00:00–02:59 仍归属前一营业日
    return new Date(Date.now() + 5 * 3600e3).toISOString().slice(0, 10);
  }

  function storeDate() {
    var param = new URLSearchParams(location.search).get('date');
    return param || todayStoreDate();
  }

  function resetStoreView() {
    ['s-kpi-revenue', 's-kpi-orders', 's-kpi-aov', 's-kpi-margin', 's-kpi-discount', 's-kpi-onduty',
      's-staff-onduty', 's-staff-late', 's-staff-missing', 's-staff-badge', 's-staff-names', 's-staff-subtitle',
      's-order-total', 's-order-done', 's-order-active', 's-order-extra',
      's-ch-dinein-count', 's-ch-dinein-pct', 's-ch-delivery-count', 's-ch-delivery-pct', 's-ch-groupon-count', 's-ch-groupon-pct',
      's-exec-onduty-big', 's-exec-headcount', 's-exec-staff', 's-exec-hygiene', 's-exec-prep',
      's-hygiene-badge', 's-hygiene-done', 's-hygiene-review', 's-hygiene-reshoot', 's-hygiene-names',
      's-member-total', 's-member-new', 's-member-repurchase', 's-member-newcust',
      's-dish-badge', 's-dish-sub',
      's-purchase-badge', 's-purchase-sub', 's-purchase-summary', 's-purchase-cats', 's-purchase-today', 's-purchase-week', 's-purchase-month',
      's-stock-badge', 's-stock-sub', 's-stock-names', 's-stock-value', 's-stock-beer', 's-stock-low',
      's-loss-badge', 's-loss-sub', 's-loss-names', 's-loss-amount', 's-loss-yield', 's-loss-low',
      's-veno-todo'].forEach(function (name) { set(name, '—'); });
    setBar('s-exec-staff-bar', null, null);
    setBar('s-exec-hygiene-bar', null, null);
    setBar('s-exec-prep-bar', null, null);
    set('s-exec-updated', '加载中…');
    set('s-kpi-footer', '加载中…');
    set('s-attendance-summary', '加载中…');
    set('s-scene', '加载中…');
    set('s-cash', '加载中…');
    set('s-todo-count', '— 项');
    var todos = q('s-todo-list');
    if (todos) todos.innerHTML = '<div class="py-3 font-body-sm text-[13px] text-muted">加载中…</div>';
    set('s-task-count', '—');
    var tasks = q('s-task-list');
    if (tasks) tasks.innerHTML = '<div class="py-3 font-body-sm text-[13px] text-muted">加载中…</div>';
    var risks = q('s-risk-list');
    if (risks) risks.innerHTML = '<div class="py-3 font-body-sm text-[13px] text-muted">加载中…</div>';
    var dist = q('s-aov-dist');
    if (dist) dist.innerHTML = '<div class="py-2 font-label-sm text-[11px] text-muted">加载中…</div>';
  }

  var storeLoadToken = 0;

  function paintStoreGroupon(gbody) {
    var groupon = gbody && gbody.code === 0 ? (gbody.data && gbody.data.groupon) : null;
    set('s-ch-groupon-count', groupon && groupon.count != null ? groupon.count + ' 单' : '— 单');
    set('s-ch-groupon-pct', '(券)');
  }

  function paintStoreCatalog(cbody, date) {
    var catalog = cbody && cbody.code === 0 ? cbody.data : null;
    var counts = (catalog && catalog.counts) || {};
    // 菜单接口只有实时状态、没有历史快照：历史日期仍显示当前数字，但副标题标明「实时快照」。
    var menuIsToday = date === todayStoreDate();
    set('s-dish-badge', catalog
      ? (counts.soldOutToday ? '售罄 ' + counts.soldOutToday : '在售 ' + counts.available)
      : '未接入');
    set('s-dish-sub', catalog
      ? (menuIsToday ? '' : '实时快照 · ')
        + '在售 ' + int(counts.available) + ' · 当前售罄 ' + int(counts.soldOutToday)
        + (menuIsToday ? ' · 已下架 ' + int(counts.offShelf) : '')
      : '小程序菜单未接入');
    setNum('s-tile-dish-main', catalog && counts.available != null ? '在售 ' + int(counts.available) : '—');
    set('s-tile-dish-sub', catalog
      ? ('售罄 ' + int(counts.soldOutToday || 0) + ' · 实时上下架')
      : '实时上下架');
    setDot('s-tile-dish-dot', (counts && counts.soldOutToday > 0) ? 'gold' : 'green');
  }

  async function loadStore(dateArg) {
    var date = dateArg || storeDate();
    var token = ++storeLoadToken;
    syncDateLinks(date);
    var urls = [
      API + '/owner/v1/owner/dashboard/daily?date=' + encodeURIComponent(date),
      API + '/owner/v1/owner/store/today?date=' + encodeURIComponent(date),
      API + '/owner/v1/owner/metrics/guests?date=' + encodeURIComponent(date),
    ];
    var grouponUrl = API + '/owner/v1/owner/operations/groupon?date=' + encodeURIComponent(date) + '&range=day';
    var catalogUrl = API + '/owner/v1/owner/miniprogram/catalog';
    var cachedDaily = swrRead(urls[0]);
    var cachedStore = swrRead(urls[1]);
    var cachedGuests = swrRead(urls[2]);
    var cachedGroupon = swrRead(grouponUrl);
    var cachedCatalog = swrRead(catalogUrl);
    var hasCached = Boolean(cachedDaily && cachedDaily.code === 0 && cachedStore && cachedStore.code === 0);
    if (hasCached) {
      paintStore(cachedDaily, cachedStore, cachedGuests, date);
      set('s-exec-updated', '更新中…');
    } else {
      resetStoreView();
    }
    if (cachedGroupon && cachedGroupon.code === 0) paintStoreGroupon(cachedGroupon);
    if (cachedCatalog && cachedCatalog.code === 0) paintStoreCatalog(cachedCatalog, date);
    // 任务表独立并发拉取 + SWR 立即渲染，不阻塞在主接口后面。
    var tasksReq = loadStoreTasks(token);
    var grouponReq = jsonOrNull(grouponUrl);
    var catalogReq = jsonOrNull(catalogUrl);
    var bodies = [null, null, null];
    for (var attempt = 0; attempt < 2; attempt += 1) {
      // daily 和 store/today 独立解析：任一超时不拖垫另一个，只重试没拿到的。
      var todo = [];
      urls.forEach(function (u, i) { if (!(bodies[i] && bodies[i].code === 0)) todo.push(i); });
      await Promise.all(todo.map(function (i) {
        return fetchJsonWithTimeout(urls[i], 12000).then(function (b) { bodies[i] = b; });
      }));
      if (token !== storeLoadToken) return;
      if (bodies[0] && bodies[0].code === 0 && bodies[1] && bodies[1].code === 0) break;
      if (attempt === 0) await new Promise(function (resolve) { setTimeout(resolve, 800); });
    }
    if (token !== storeLoadToken) return;
    var daily = bodies[0] && bodies[0].code === 0 ? bodies[0] : null;
    var store = bodies[1] && bodies[1].code === 0 ? bodies[1] : null;
    var guests = bodies[2] && bodies[2].code === 0 ? bodies[2] : null;
    if (daily && isDegradedNullDaily(daily) && cachedDaily && cachedDaily.code === 0 && !isDegradedNullDaily(cachedDaily)) daily = cachedDaily;
    if (!daily && !store) {
      if (!hasCached) {
        set('s-exec-updated', '加载失败 · 刷新重试');
        set('s-console-summary', '今日店况暂未取到 · 请下拉刷新重试');
        set('s-kpi-footer', '数据加载失败，请刷新重试');
      } else {
        set('s-exec-updated', '已展示缓存');
      }
      return;
    }
    // 只拿到一半时，另一半用缓存补上，没有缓存就留空（显示 —）。
    paintStore(daily || (cachedDaily && cachedDaily.code === 0 ? cachedDaily : null),
      store || (cachedStore && cachedStore.code === 0 ? cachedStore : null), guests || cachedGuests, date);
    if (!daily || !store) set('s-exec-updated', '部分数据未刷新');
    var gbody = await grouponReq;
    if (token !== storeLoadToken) return;
    if (gbody || !cachedGroupon) paintStoreGroupon(gbody);
    var cbody = await catalogReq;
    if (token !== storeLoadToken) return;
    if (cbody || !cachedCatalog) paintStoreCatalog(cbody, date);
    await tasksReq;
  }

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"]/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c];
    });
  }
  function setBar(name, value, max) {
    var el = q(name);
    if (!el) return;
    var width = (typeof value === 'number' && typeof max === 'number' && max > 0)
      ? Math.max(0, Math.min(100, Math.round((value / max) * 100))) : 0;
    el.style.width = width + '%';
  }
  var expandDelegated = false;
  function bindExpandToggle() {
    if (expandDelegated || typeof document === 'undefined') return;
    expandDelegated = true;
    document.addEventListener('click', function (e) {
      var btn = e.target && e.target.closest ? e.target.closest('[data-od-expand]') : null;
      if (!btn) return;
      var more = btn.previousElementSibling;
      if (!more || !more.hasAttribute('data-od-more')) return;
      var opening = more.hidden;
      more.hidden = !opening;
      var total = btn.getAttribute('data-od-expand') || '';
      btn.textContent = opening ? '收起 ▴' : ('展开全部 ' + total + ' 项 ▾');
    });
  }

  function renderCollapsibleRows(box, rows, emptyHtml, limit) {
    var cap = limit || 4;
    if (!rows.length) {
      box.innerHTML = emptyHtml;
      return;
    }
    if (rows.length <= cap) {
      box.innerHTML = rows.join('');
      return;
    }
    bindExpandToggle();
    box.innerHTML = rows.slice(0, cap).join('')
      + '<div data-od-more hidden>' + rows.slice(cap).join('') + '</div>'
      + '<button type="button" data-od-expand="' + rows.length + '" class="w-full py-2.5 text-center font-label-sm text-[11.5px] font-medium text-muted active:opacity-60" style="box-shadow:inset 0 1px 0 #dddcd5;">展开全部 ' + rows.length + ' 项 ▾</button>';
  }

  var TODO_TONE = { risk: 'bg-risk ring-2 ring-risk/20', gold: 'bg-gold ring-2 ring-gold/20', green: 'bg-green ring-2 ring-green/20' };
  function renderTodos(todos) {
    set('s-todo-badge-num', String((todos || []).length));
    var box = q('s-todo-list');
    if (!box) return;
    var rows = (todos || []).map(function (t) {
      var note = t.detail || ((t.names && t.names.length) ? t.names.join('、') : (t.count + (t.unit || '')));
      return '<a href="' + esc(t.link || '#') + '" class="flex items-center justify-between py-3 row-press" style="box-shadow: inset 0 1px 0 #dddcd5;">'
        + '<div class="flex items-center gap-2.5 min-w-0"><span class="w-2 h-2 rounded-full ' + (TODO_TONE[t.tone] || TODO_TONE.gold) + ' shrink-0"></span>'
        + '<span class="font-body-sm text-body-sm text-ink font-medium truncate">' + esc(t.title) + ' ' + t.count + esc(t.unit || '') + '</span></div>'
        + '<div class="flex items-center gap-1 text-muted shrink-0"><span class="font-label-sm text-[11px] truncate max-w-[110px]">' + esc(note) + '</span>'
        + '<span class="material-symbols-outlined text-[17px]">chevron_right</span></div></a>';
    });
    renderCollapsibleRows(box, rows, '<div class="py-3 font-body-sm text-[13px] text-muted">今天暂未识别到异常</div>', 4);
  }
  var TASK_STATE_STYLE = {
    '待验收': 'bg-gold/15 text-gold',
    '需补充': 'bg-risk/10 text-risk',
    '进行中': 'bg-ink/10 text-ink',
    '草稿': 'bg-cream text-muted',
    '已验收': 'bg-green/10 text-green',
  };

  // 已派发 / 待验收任务：老板在这里直接验收或退回，结果写回飞书任务表。
  var lastTasksBody = null;
  var taskToastTimer = null;

  function showTaskToast(msg) {
    if (typeof document === 'undefined' || !document.body || !msg) return;
    var el = document.getElementById('od-task-toast');
    if (!el) {
      el = document.createElement('div');
      el.id = 'od-task-toast';
      el.setAttribute('data-i18n-skip', '');
      el.setAttribute('role', 'status');
      el.style.cssText = 'position:fixed;left:50%;bottom:calc(92px + env(safe-area-inset-bottom,0px));transform:translateX(-50%) translateY(6px);z-index:120;max-width:calc(100vw - 40px);padding:8px 16px;border-radius:999px;background:rgba(26,34,56,0.92);color:#fcfbf8;font-size:12.5px;line-height:1.4;white-space:nowrap;box-shadow:0 10px 24px -8px rgba(26,34,56,0.45);opacity:0;pointer-events:none;transition:opacity .18s ease,transform .18s ease;';
      document.body.appendChild(el);
    }
    el.textContent = String(msg);
    el.style.opacity = '1';
    el.style.transform = 'translateX(-50%) translateY(0)';
    if (taskToastTimer) clearTimeout(taskToastTimer);
    taskToastTimer = setTimeout(function () {
      el.style.opacity = '0';
      el.style.transform = 'translateX(-50%) translateY(6px)';
    }, 2000);
  }

  function taskBucketClient(state) {
    if (state === '待验收' || state === '需补充') return 'review';
    if (state === '已验收') return 'done';
    return 'open';
  }

  function patchTaskInBody(prevBody, updatedTask) {
    if (!prevBody || prevBody.code !== 0 || !prevBody.data || !updatedTask || !updatedTask.id) return prevBody;
    var items = (prevBody.data.items || []).map(function (it) {
      return it.id === updatedTask.id ? Object.assign({}, it, updatedTask) : it;
    });
    var rank = { review: 0, open: 1, done: 2 };
    items.sort(function (a, b) {
      var diff = rank[taskBucketClient(a.state)] - rank[taskBucketClient(b.state)];
      if (diff) return diff;
      var left = String(a.due || '');
      var right = String(b.due || '');
      return taskBucketClient(a.state) === 'done' ? right.localeCompare(left) : left.localeCompare(right);
    });
    var counts = { review: 0, open: 0, done: 0 };
    items.forEach(function (it) { counts[taskBucketClient(it.state)] += 1; });
    return Object.assign({}, prevBody, {
      data: Object.assign({}, prevBody.data, { items: items, counts: counts }),
    });
  }

  function renderTasks(body) {
    var box = q('s-task-list');
    var data = body && body.code === 0 ? body.data : null;
    if (data) lastTasksBody = body;
    if (!data) {
      set('s-task-count', '暂不可用');
      set('s-task-badge-num', '0');
      if (box) box.innerHTML = '<div class="py-3 font-body-sm text-[13px] text-muted">任务表暂不可用</div>';
      return;
    }
    var items = data.items || [];
    var counts = data.counts || {};
    var open = items.filter(function (t) { return t.state !== '已验收'; });
    set('s-task-count', '待验收 ' + (counts.review || 0) + ' · 进行中 ' + (counts.open || 0));
    set('s-task-badge-num', String(open.length));
    if (!box) return;
    if (!items.length) {
      box.innerHTML = '<div class="py-3 font-body-sm text-[13px] text-muted">暂无已派发任务</div>';
      return;
    }
    // 未验收的按紧急度排；已验收只留最近 3 条，避免把列表撑长。
    var done = items.filter(function (t) { return t.state === '已验收'; }).slice(0, 3);
    var rows = open.concat(done).slice(0, 12).map(function (t) {
      var style = TASK_STATE_STYLE[t.state] || 'bg-cream text-muted';
      var meta = [t.owner, t.due ? '截止 ' + String(t.due).slice(5) : '', t.source].filter(Boolean).join(' · ');
      var notify = t.notify ? (t.notify.ok ? '已通知群' : '通知失败') : '';
      var noteHtml = (t.state === '需补充' && t.outcome && t.outcome !== '需补充')
        ? '<div class="font-label-sm text-[11px] text-risk mt-1">' + esc(t.outcome) + '</div>'
        : '';
      var actions = (t.state === '待验收' || t.state === '需补充')
        ? '<div class="flex gap-2 mt-2.5">'
          + '<button type="button" data-task-accept="' + esc(t.id) + '" class="flex-1 rounded-xl bg-green/10 text-green font-label-md text-[12px] py-2 active:opacity-70">验收通过</button>'
          + '<button type="button" data-task-return="' + esc(t.id) + '" class="flex-1 rounded-xl bg-cream text-ink font-label-md text-[12px] py-2 active:opacity-70">退回补充</button>'
          + '</div>'
          + '<div class="hidden mt-2 flex gap-1.5" data-task-form="' + esc(t.id) + '">'
          + '<input data-task-reason="' + esc(t.id) + '" placeholder="写明要补什么（可不填）" class="flex-1 min-w-0 rounded-xl bg-cream px-3 py-2 font-body-sm text-[12.5px] text-ink outline-none" style="border:1px solid #dddcd5"/>'
          + '<button type="button" data-task-submit="' + esc(t.id) + '" class="flex-none px-3 rounded-xl bg-risk text-on-error font-label-md text-[12px] active:opacity-70">确认退回</button>'
          + '</div>'
        : '';
      return '<div class="py-3" style="box-shadow: inset 0 1px 0 #dddcd5;">'
        + '<div class="flex items-start justify-between gap-2"><div class="min-w-0">'
        + '<div class="font-body-sm text-body-sm text-ink font-medium leading-snug">' + esc(t.title) + '</div>'
        + '<div class="font-label-sm text-[11px] text-muted mt-1 truncate">' + esc(meta) + (notify ? ' · ' + esc(notify) : '') + '</div>'
        + noteHtml
        + '</div><span class="flex-none px-2 py-0.5 rounded-[5px] ' + style + ' font-label-sm text-[10.5px] whitespace-nowrap">' + esc(t.state) + '</span></div>'
        + actions + '</div>';
    });
    renderCollapsibleRows(box, rows, '<div class="py-3 font-body-sm text-[13px] text-muted">暂无已派发任务</div>', 4);
  }

  async function sendTaskDecision(id, action, reason) {
    var en = window.TOS_LANG === 'en';
    var activeBtn = action === 'accept'
      ? document.querySelector('[data-task-accept="' + id + '"]')
      : document.querySelector('[data-task-submit="' + id + '"]');
    var rowBtns = document.querySelectorAll('[data-task-accept="' + id + '"], [data-task-return="' + id + '"], [data-task-submit="' + id + '"]');
    var origText = activeBtn ? activeBtn.textContent : '';
    Array.prototype.forEach.call(rowBtns, function (b) { b.disabled = true; b.style.opacity = '0.6'; });
    if (activeBtn) {
      activeBtn.textContent = action === 'accept'
        ? (en ? 'Accepting…' : '验收中…')
        : (en ? 'Returning…' : '退回中…');
    }
    var ok = false;
    var body = null;
    try {
      var res = await fetch(API + '/owner/v1/owner/tasks/' + encodeURIComponent(id) + '/' + action, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify(action === 'return' ? { reason: reason || '' } : {}),
      });
      body = await res.json().catch(function () { return null; });
      ok = res.ok && body && body.code === 0;
      if (!ok) {
        var failMsg = (body && (body.msg || body.message)) || (en ? 'Action failed, please retry' : '操作失败，请重试');
        showTaskToast(failMsg);
        if (window.alert) window.alert(failMsg);
      }
    } catch (e) {
      var netMsg = en ? 'Network error, please retry' : '网络异常，请重试';
      showTaskToast(netMsg);
      if (window.alert) window.alert(netMsg);
    }
    if (!ok) {
      Array.prototype.forEach.call(rowBtns, function (b) { b.disabled = false; b.style.opacity = ''; });
      if (activeBtn) activeBtn.textContent = origText;
      return;
    }
    if (body && body.data && body.data.task && lastTasksBody) {
      var patched = patchTaskInBody(lastTasksBody, body.data.task);
      swrWrite(API + '/owner/v1/owner/tasks', patched);
      renderTasks(patched);
    }
    showTaskToast(action === 'accept'
      ? (en ? '✓ Accepted' : '✓ 已验收通过')
      : (en ? 'Returned for revision' : '已退回补充'));
    await loadStoreTasks(null, true);
  }

  async function loadStoreTasks(token, forceRefresh) {
    var box = q('s-task-list');
    if (!box) return;
    var baseUrl = API + '/owner/v1/owner/tasks';
    var cached = swrRead(baseUrl);
    if (!forceRefresh && cached && cached.code === 0) renderTasks(cached);
    var fetchUrl = forceRefresh ? (baseUrl + '?refresh=1') : baseUrl;
    var body = await fetch(fetchUrl, { headers: { Accept: 'application/json' }, cache: 'no-store' })
      .then(function (r) { return r.ok ? r.json() : null; })
      .catch(function () { return null; });
    if (body && body.code === 0) swrWrite(baseUrl, body);
    if (token != null && token !== storeLoadToken) return;
    if (body || !cached) renderTasks(body);
  }

  function bindTaskActions() {
    var box = q('s-task-list');
    if (!box) return;
    document.addEventListener('click', function (e) {
      var accept = e.target.closest ? e.target.closest('[data-task-accept]') : null;
      if (accept) { void sendTaskDecision(accept.getAttribute('data-task-accept'), 'accept'); return; }
      var ret = e.target.closest ? e.target.closest('[data-task-return]') : null;
      if (ret) {
        var form = box.querySelector('[data-task-form="' + ret.getAttribute('data-task-return') + '"]');
        if (form) form.classList.toggle('hidden');
        return;
      }
      var submit = e.target.closest ? e.target.closest('[data-task-submit]') : null;
      if (submit) {
        var id = submit.getAttribute('data-task-submit');
        var input = box.querySelector('[data-task-reason="' + id + '"]');
        void sendTaskDecision(id, 'return', input ? input.value : '');
      }
    });
  }

  // 旧老板端的任务只存在同一个域名的 localStorage；同源下 4.0 页面能直接读，导入后写回 4.0 任务表。
  var LEGACY_TASKS_KEY = 'tos-operating-tasks-v1';
  var LEGACY_IMPORTED_KEY = 'tos-operating-tasks-imported-v1';

  function readLegacyTasks() {
    try {
      var raw = window.localStorage.getItem(LEGACY_TASKS_KEY);
      var list = raw ? JSON.parse(raw) : [];
      return Array.isArray(list) ? list.filter(function (t) { return t && t.id && t.title; }) : [];
    } catch (e) { return []; }
  }

  function readImportedLegacyIds() {
    try {
      var raw = window.localStorage.getItem(LEGACY_IMPORTED_KEY);
      var list = raw ? JSON.parse(raw) : [];
      return Array.isArray(list) ? list : [];
    } catch (e) { return []; }
  }

  function renderLegacyTasks() {
    var card = document.getElementById('legacy-tasks-card');
    if (!card) return;
    var items = readLegacyTasks();
    if (!items.length) { card.classList.add('hidden'); return; }
    card.classList.remove('hidden');
    var imported = readImportedLegacyIds();
    var pending = items.filter(function (t) { return imported.indexOf(String(t.id)) < 0; });
    set('s-legacy-count', '共 ' + items.length + ' 条' + (pending.length ? ' · 待导入 ' + pending.length : ''));
    var box = q('s-legacy-list');
    if (box) {
      box.innerHTML = items.slice(0, 12).map(function (t) {
        var done = imported.indexOf(String(t.id)) >= 0;
        var meta = [t.owner, t.due ? '截止 ' + String(t.due).slice(5) : '', t.state].filter(Boolean).join(' · ');
        return '<div class="py-2.5" style="box-shadow: inset 0 1px 0 #dddcd5;">'
          + '<div class="flex items-start justify-between gap-2"><div class="min-w-0">'
          + '<div class="font-body-sm text-body-sm text-ink font-medium leading-snug">' + esc(t.title) + '</div>'
          + '<div class="font-label-sm text-[11px] text-muted mt-1 truncate">' + esc(meta) + '</div></div>'
          + '<span class="flex-none px-2 py-0.5 rounded-[5px] ' + (done ? 'bg-green/10 text-green' : 'bg-cream text-muted') + ' font-label-sm text-[10.5px] whitespace-nowrap">' + (done ? '已导入' : '未导入') + '</span></div></div>';
      }).join('');
    }
    var btn = card.querySelector('[data-legacy-import]');
    if (btn) {
      btn.disabled = pending.length === 0;
      btn.style.opacity = pending.length ? '' : '0.5';
      btn.textContent = pending.length ? ('导入到 4.0（' + pending.length + '）') : '已全部导入';
    }
  }

  async function importLegacyTasks() {
    var items = readLegacyTasks();
    var imported = readImportedLegacyIds();
    var pending = items.filter(function (t) { return imported.indexOf(String(t.id)) < 0; });
    if (!pending.length) return;
    var btn = document.querySelector('[data-legacy-import]');
    if (btn) { btn.disabled = true; btn.style.opacity = '0.6'; }
    var ok = false;
    try {
      var res = await fetch(API + '/owner/v1/owner/tasks/import', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({ tasks: pending }),
      });
      var body = await res.json().catch(function () { return null; });
      ok = res.ok && body && body.code === 0;
      if (ok) {
        var data = body.data || {};
        var next = readImportedLegacyIds();
        (data.items || []).concat(data.skipped_items || []).forEach(function (t) {
          var legacyId = String(t.id || '').replace(/^legacy-/, '');
          if (legacyId && next.indexOf(legacyId) < 0) next.push(legacyId);
        });
        window.localStorage.setItem(LEGACY_IMPORTED_KEY, JSON.stringify(next));
      } else if (window.alert) {
        window.alert((body && body.msg) || '导入失败，请重试');
      }
    } catch (e) {
      if (window.alert) window.alert('网络异常，请重试');
    }
    renderLegacyTasks();
    if (ok) {
      swrRemove(API + '/owner/v1/owner/tasks');
      await loadStoreTasks();
    }
  }

  function bindLegacyImport() {
    if (!document.getElementById('legacy-tasks-card')) return;
    document.addEventListener('click', function (e) {
      var btn = e.target.closest ? e.target.closest('[data-legacy-import]') : null;
      if (btn) void importLegacyTasks();
    });
    renderLegacyTasks();
  }

  function renderRisks(risks, inv) {
    var list = risks || [];
    set('s-risk-badge-num', String(list.length));
    var box = q('s-risk-list');
    if (!box) return;
    var rows = list.map(function (r) {
      var dot = r.level === 'high' ? 'bg-risk ring-2 ring-risk/20' : 'bg-gold ring-2 ring-gold/20';
      return '<div class="flex items-center justify-between py-3" style="box-shadow: inset 0 1px 0 #dddcd5;">'
        + '<div class="flex items-center gap-2.5 min-w-0"><span class="w-2 h-2 rounded-full ' + dot + ' shrink-0"></span>'
        + '<span class="font-body-sm text-body-sm text-ink font-medium truncate">' + esc(r.title) + '</span></div>'
        + '<span class="font-label-sm text-[11px] text-muted shrink-0">' + esc(r.detail) + '</span></div>';
    });
    var noteParts = [];
    if (inv && inv.shortagePending === 0) noteParts.push('近 7 天缺货 0 项');
    if (inv && inv.arrivalCount != null) {
      noteParts.push('今日到货 ' + inv.arrivalCount + ' 单' + (inv.arrivalPending != null ? ' · 待到货 ' + inv.arrivalPending + ' 单' : ''));
    }
    if (noteParts.length) {
      rows.push('<div class="flex items-center gap-2.5 py-3" style="box-shadow: inset 0 1px 0 #dddcd5;">'
        + '<span class="w-2 h-2 rounded-full bg-green shrink-0"></span>'
        + '<span class="font-body-sm text-body-sm text-muted truncate">' + esc(noteParts.join(' · ')) + '</span></div>');
    }
    renderCollapsibleRows(box, rows, '<div class="py-3 font-body-sm text-[13px] text-muted">今日暂无经营风险与到货异常</div>', 4);
  }

  function paintStore(daily, store, guests, date) {
    var k = (daily && daily.data && daily.data.kpis) || {};
    var s = (store && store.data) || {};
    setNum('s-kpi-revenue', k.revenue != null ? yuan0(k.revenue) : '—');
    setNum('s-kpi-orders', k.orders != null ? k.orders + ' 单' : '—');
    setNum('s-kpi-aov', k.aov != null ? fen(k.aov) : '—');
    setNum('s-kpi-margin', k.grossMarginPct != null ? pct(k.grossMarginPct) : '—');
    var discountPctStr = k.discount != null && k.gross ? ((k.discount / k.gross) * 100).toFixed(1) + '%' : '—';
    set('s-kpi-discount', discountPctStr);
    set('s-kpi-footer', '营业额 ' + yuan0(k.gross) + ' · 折扣与佣金 ' + yuan0(k.discount) + ' · ' + nowHM() + ' 更新');

    var staff = s.staff || {};
    var late = staff.late || [];
    var missing = staff.missingClock || [];
    var notYet = staff.notYetDue || [];
    var onDuty = staff.onDuty;
    var headcount = staff.headcount;
    setNum('s-kpi-onduty', onDuty != null && headcount != null ? onDuty + '/' + headcount : '—');
    set('s-staff-onduty', onDuty != null && headcount != null ? onDuty + '/' + headcount : '—');
    set('s-staff-late', late.length + ' 人');
    set('s-staff-missing', missing.length + ' 人');
    set('s-staff-badge', (late.length + missing.length) + ' 人异常');
    set('s-staff-names', (late.map(function (x) { return x.name + ' ' + x.minutes + '′ 迟到'; })
      .concat(missing.map(function (x) { return x.name + ' 缺卡'; }))
      .concat(notYet.map(function (x) { return x.name + ' 未到点'; }))).join(' · ') || '无异常');
    set('s-attendance-summary', onDuty == null ? '—'
      : '到岗 ' + onDuty + ' / ' + headcount + '，迟到 ' + late.length + ' 人'
        + (late.length ? '（' + late.map(function (x) { return x.name + ' ' + x.minutes + ' 分'; }).join('、') + '）' : '')
        + '，缺卡 ' + missing.length + ' 人' + (missing.length ? '（' + missing.map(function (x) { return x.name; }).join('、') + '）' : '')
        + (notYet.length ? '，未到点 ' + notYet.length + ' 人（' + notYet.map(function (x) { return x.name; }).join('、') + '）' : ''));
    var groups = staff.shiftGroups || {};
    set('s-staff-subtitle', (groups.early || groups.late) ? '早班 ' + (groups.early || 0) + ' · 晚班 ' + (groups.late || 0) : '—');

    var ins = s.inspection || {};
    var pendingShots = ins.done != null && ins.total != null ? ins.total - ins.done : null;
    set('s-hygiene-badge', pendingShots != null ? pendingShots + ' 个点位未拍' : '—');
    set('s-hygiene-done', ins.done != null && ins.total != null ? ins.done + '/' + ins.total : '—');
    set('s-hygiene-review', ins.reviewPending != null ? String(ins.reviewPending) : '—');
    set('s-hygiene-reshoot', ins.reshootCount != null ? String(ins.reshootCount) : '—');
    set('s-hygiene-names', pendingShots != null ? '未拍 ' + pendingShots + ' 个点位' : '—');
    set('s-scene', pendingShots != null
      ? '卫生 ' + ins.done + '/' + ins.total + '，' + pendingShots + ' 个点位未拍'
        + (ins.reviewPending != null ? '；待复核 ' + ins.reviewPending + ' 个' : '')
      : '未接入');

    // 订单流转：订单明细真实；出餐时效无源。
    var flow = (daily && daily.data && daily.data.orderFlow) || null;
    if (flow) {
      set('s-order-total', flow.total != null ? String(flow.total) : '—');
      set('s-order-done', '单 · 已完成 ' + (flow.completed != null ? flow.completed : '—'));
      set('s-order-active', '进行中 ' + (flow.pending != null ? flow.pending : '—'));
      var bar = q('s-order-bar');
      if (bar && bar.children.length >= 3 && flow.total) {
        bar.style.display = '';
        bar.children[0].style.width = Math.round((flow.completed / flow.total) * 100) + '%';
        bar.children[1].style.width = Math.round((flow.pending / flow.total) * 100) + '%';
        bar.children[2].style.width = Math.round((flow.refunded / flow.total) * 100) + '%';
      }
      set('s-ch-dinein-count', flow.dinein != null ? flow.dinein + ' 单' : '— 单');
      set('s-ch-dinein-pct', flow.dineinPct != null ? '(' + flow.dineinPct + '%)' : '(—%)');
      set('s-ch-delivery-count', flow.delivery != null ? flow.delivery + ' 单' : '— 单');
      set('s-ch-delivery-pct', flow.deliveryPct != null ? '(' + flow.deliveryPct + '%)' : '(—%)');
    }
    var grpEl = q('s-ch-groupon-count');
    if (grpEl && (!grpEl.textContent || grpEl.textContent === '—' || grpEl.textContent === '加载中…')) {
      set('s-ch-groupon-count', '— 单');
      set('s-ch-groupon-pct', '');
    }
    set('s-order-extra', '平均出餐 — · 退款率 ' + (k.refundRatePct != null ? k.refundRatePct + '%' : '—') + ' · 超时 —');

    // 今日执行
    set('s-exec-updated', nowHM() + ' 更新');
    set('s-exec-onduty-big', onDuty != null ? String(onDuty) : '—');
    set('s-exec-headcount', headcount != null ? '/ ' + headcount + ' 到岗' : '/ — 到岗');
    set('s-exec-staff', onDuty != null && headcount != null ? onDuty + ' / ' + headcount : '—');
    setBar('s-exec-staff-bar', onDuty, headcount);
    set('s-exec-hygiene', ins.done != null && ins.total != null ? ins.done + ' / ' + ins.total : '—');
    setBar('s-exec-hygiene-bar', ins.done, ins.total);
    // 早班备料：读库存流水里的「备料」记录，没人登记就显示 0 批，不再是死横杠。
    var prepInv = s.inventory || {};
    var prepToday = prepInv.prepToday;
    set('s-exec-prep', prepToday != null ? prepToday + ' 批' : '—');
    setBar('s-exec-prep-bar', prepInv.prepVerified, prepToday);
    var prepEl = q('s-exec-prep');
    if (prepEl) {
      prepEl.title = prepToday == null ? ''
        : (prepToday ? '已核验 ' + (prepInv.prepVerified || 0) + ' / ' + prepToday + ' 批'
          + (prepInv.prepPending ? '，待核验 ' + prepInv.prepPending : '')
          : '今天还没有备料登记');
    }

    // 待处理：按真实 todos 渲染
    var todos = s.todos || [];
    set('s-todo-count', todos.length + ' 项');
    renderTodos(todos);
    set('s-veno-todo', '完整分析 · 待处理 ' + todos.length + ' 项');

    var inv = s.inventory || {};
    set('s-purchase-badge', inv.pendingPurchase != null ? (inv.pendingPurchase ? inv.pendingPurchase + ' 单待确认' : '无待确认') : '—');
    set('s-purchase-sub', '近 7 天 ' + yuan0(inv.weeklyPurchase) + ' · 本月 ' + yuan0(inv.monthPurchase));
    set('s-purchase-summary', '近 7 天 ' + yuan0(inv.weeklyPurchase) + '，本月 ' + yuan0(inv.monthPurchase)
      + '，待确认 ' + (inv.pendingPurchase != null ? inv.pendingPurchase : '—') + ' 单；库存货值 ' + (inv.stockValue != null ? yuan0(inv.stockValue) : '—'));
    // 今日采购：有填金额的单据就显示金额；当天有单但都没填金额时显示单数；0 单时显示 ¥0 而非横杠。
    var tp = s.purchase && s.purchase.today ? s.purchase.today : null;
    var todayPurchaseShort = tp ? (tp.amountFen ? yuan0(tp.amountFen) : (tp.orders ? tp.orders + '单' : '¥0')) : '¥0';
    set('s-purchase-today', tp ? (tp.amountFen ? yuan0(tp.amountFen) : (tp.orders ? tp.orders + ' 单' : '¥0')) : '—');
    set('s-purchase-week', yuan0(inv.weeklyPurchase));
    set('s-purchase-month', yuan0(inv.monthPurchase));
    set('s-purchase-cats', tp ? (tp.orders
      ? '今日 ' + tp.orders + ' 单' + (tp.unpricedOrders ? ' · ' + tp.unpricedOrders + ' 单未填金额' : '')
        + (tp.lineNames.length ? '：' + tp.lineNames.slice(0, 3).join('、') : '')
      : '今日无采购单') : '—');

    var lossEntries = inv.lossEntries;
    var lossPending = inv.lossPending;
    var lossAmountFen = inv.lossAmountFen;
    var lossPriced = inv.lossPriced;
    var lossUnpriced = inv.lossUnpriced;
    set('s-loss-badge', lossPending != null ? (lossPending ? lossPending + ' 笔待核验' : '无待核验') : '未接入');
    set('s-loss-sub', lossEntries != null ? '近 7 天报损 ' + lossEntries + ' 笔 · 待核验 ' + (lossPending != null ? lossPending : '—') : '报损未接入');
    // 收率/报损金额都没有可用单价或应产量，卡片改为展示能算出来的真实计数。
    var lossTodayCount = Array.isArray(inv.lossItems)
      ? inv.lossItems.filter(function (x) { return x.date === date; }).length : null;
    set('s-loss-yield', prepInv.prepToday != null ? prepInv.prepToday + ' 批' : '—');
    set('s-loss-amount', lossTodayCount != null ? lossTodayCount + ' 笔' : '—');
    set('s-loss-low', lossUnpriced != null ? lossUnpriced + ' 笔' : '—');
    set('s-loss-names', lossAmountFen != null
      ? (lossUnpriced ? '按库存流水单价计 ' + (lossPriced || 0) + ' 笔 · ' + lossUnpriced + ' 笔缺单价未计入' : '按库存流水单价折算')
      : (lossUnpriced ? lossUnpriced + ' 笔报损缺单价，金额未计入' : '备料收率未接入'));

    // 商品库存：优先使用采购台账新版 5 班组实时盘点与估算货值（stockOverview），老链路仅作降级兜底。
    var st = inv.stocktake || {};
    var so = inv.stockOverview || null;
    var haveStock = so != null || inv.stockStatus != null;
    var stockPendingFlow = inv.stockPendingFlow;
    var stockValueText = inv.stockValue != null ? yuan0(inv.stockValue) : '—';
    if (so) {
      set('s-stock-badge', so.urgentCount > 0
        ? '急缺 ' + so.urgentCount + ' 项'
        : (so.countedItems >= so.totalItems && so.totalItems > 0 ? '今日已盘完' : '已盘 ' + so.countedItems + '/' + so.totalItems));
      set('s-stock-sub', '5 班组已盘 ' + so.countedItems + '/' + so.totalItems + ' 项'
        + (so.urgentCount ? ' · 急缺 ' + so.urgentCount + ' 项' : '')
        + (inv.arrivalPending ? ' · 待到货 ' + inv.arrivalPending + ' 单' : ''));
      set('s-stock-value', stockValueText);
      set('s-stock-beer', so.countedItems + '/' + so.totalItems);
      set('s-stock-low', stockPendingFlow != null ? stockPendingFlow + ' 条' : '0 条');
      var uPreview = (so.urgentItems || []).slice(0, 3).map(function (u) {
        return u.name + (u.daysLeft != null ? '(' + u.daysLeft + '天)' : '');
      }).join('、');
      set('s-stock-names', (uPreview ? '急缺：' + uPreview + ' · ' : '')
        + '已计价 ' + so.pricedCount + ' 项'
        + (so.unpricedCount ? '（另有 ' + so.unpricedCount + ' 项待补单价）' : ''));
    } else {
      set('s-stock-badge', !haveStock ? '未接入'
        : (stockPendingFlow > 0 ? '待核验 ' + stockPendingFlow + ' 条'
          : (inv.stockStatus === 'ok' ? '已盘点' : '首月盘点')));
      set('s-stock-sub', (st.latestDate ? '最近盘点 ' + st.latestDate.slice(5) : '')
        + (stockPendingFlow > 0 ? (st.latestDate ? ' · ' : '') + '待核验 ' + stockPendingFlow + ' 条' : '')
        + (inv.stockSnapshotItems != null
          ? (st.latestDate || stockPendingFlow > 0 ? ' · ' : '') + inv.stockSnapshotItems + ' 种食材有盘点数'
          : (st.latestDate || stockPendingFlow > 0 ? '' : '尚无盘点记录')));
      set('s-stock-value', inv.stockValue != null ? fen(inv.stockValue) : '—');
      set('s-stock-beer', inv.stockSnapshotItems != null
        ? inv.stockSnapshotItems + (inv.stockItemsTotal != null ? '/' + inv.stockItemsTotal : '') : '—');
      set('s-stock-low', stockPendingFlow != null ? stockPendingFlow + ' 条' : '—');
      set('s-stock-names', !haveStock ? '库存货值未接入'
        : (stockPendingFlow > 0 ? stockPendingFlow + ' 条盘点待核验，核验后计入货值'
          : (inv.stockStatus === 'ok' ? '按最近一次盘点计' : '首月盘点，货值只含已盘食材')));
    }

    set('s-cash', lossEntries != null
      ? '报损 ' + lossEntries + ' 笔（近 7 天' + (lossAmountFen != null ? '，' + fen(lossAmountFen) : '，金额未定') + '）'
      : '未接入');

    // 用户画像：双系统分开展示（微信小程序 = 真正的 Tévo 会员系统；美团 = 储值系统）。
    var members = s.members || {};
    var g = (guests && guests.data) || {};
    var mpMmStore = (g.miniprogram && g.miniprogram.month && g.miniprogram.month.members)
      || (g.miniprogram && g.miniprogram.day && g.miniprogram.day.members) || null;
    var tevoTotal = mpMmStore && (mpMmStore.enrolled_members != null ? mpMmStore.enrolled_members : mpMmStore.total_members);
    var tevoNew = mpMmStore && (mpMmStore.new_enrolled_in_period != null ? mpMmStore.new_enrolled_in_period : mpMmStore.new_members_in_period);
    set('s-member-total', tevoTotal != null ? int(tevoTotal) + ' 人' : '—');
    set('s-member-new', tevoNew != null ? int(tevoNew) + ' 人' : '—');
    set('s-member-newcust', members.total != null ? members.total.toLocaleString('zh-CN') + ' 人' : '—');
    set('s-member-repurchase', typeof g.repurchaseRatePct === 'number' && isFinite(g.repurchaseRatePct) ? g.repurchaseRatePct + '%' : '—');

    // Bento Command Console 顶部一句话摘要 + 八宫格指标回填（不输出“未接入”凑数）。
    var consoleParts = [];
    if (onDuty != null && headcount != null) consoleParts.push('在岗 ' + onDuty + '/' + headcount);
    if (ins.done != null && ins.total != null) consoleParts.push('巡检 ' + ins.done + '/' + ins.total);
    consoleParts.push('待处理 ' + todos.length + ' 项');
    if (inv.pendingPurchase > 0) consoleParts.push('待确认报货 ' + inv.pendingPurchase + ' 单');
    set('s-console-summary', consoleParts.join(' · ') || '今日门店运行正常');

    setNum('s-tile-staff-main', onDuty != null && headcount != null ? onDuty + '/' + headcount + ' 在岗' : '—');
    set('s-tile-staff-sub', '迟到 ' + late.length + ' · 缺卡 ' + missing.length);
    setDot('s-tile-staff-dot', (late.length + missing.length) > 0 ? 'risk' : 'green');

    setNum('s-tile-hygiene-main', ins.done != null && ins.total != null ? ins.done + '/' + ins.total + ' 已拍' : '—');
    set('s-tile-hygiene-sub', '待复核 ' + (ins.reviewPending != null ? ins.reviewPending : 0) + ' · 重拍 ' + (ins.reshootCount != null ? ins.reshootCount : 0));
    setDot('s-tile-hygiene-dot', (ins.reshootCount > 0) ? 'risk' : ((pendingShots > 0 || ins.reviewPending > 0) ? 'gold' : 'green'));

    setNum('s-tile-stock-main', stockValueText);
    set('s-tile-stock-sub', so
      ? ('已盘 ' + so.countedItems + '/' + so.totalItems + (so.urgentCount > 0 ? ' · 急缺 ' + so.urgentCount : ' · 正常'))
      : (inv.stockSnapshotItems != null
        ? ('已盘 ' + inv.stockSnapshotItems + (inv.stockItemsTotal != null ? '/' + inv.stockItemsTotal : ' 项') + (stockPendingFlow > 0 ? ' · 待核 ' + stockPendingFlow : ''))
        : '查看仓库明细'));
    setDot('s-tile-stock-dot', (so && so.urgentCount > 0) ? 'risk' : (stockPendingFlow > 0 ? 'gold' : 'green'));

    setNum('s-tile-purchase-main', inv.monthPurchase != null ? yuan0(inv.monthPurchase) : '—');
    set('s-tile-purchase-sub', '今日 ' + todayPurchaseShort + (inv.pendingPurchase != null ? ' · 待确认 ' + inv.pendingPurchase + '单' : ''));
    setDot('s-tile-purchase-dot', (inv.pendingPurchase > 0) ? 'gold' : 'green');

    setNum('s-tile-loss-main', prepToday != null ? prepToday + ' 批' : (lossEntries != null ? lossEntries + ' 笔' : '—'));
    set('s-tile-loss-sub', '今日报损 ' + (lossTodayCount != null ? lossTodayCount : (lossEntries != null ? lossEntries : 0)) + '笔 · 待核 ' + (lossPending != null ? lossPending : 0));
    setDot('s-tile-loss-dot', (lossPending > 0) ? 'gold' : 'green');

    setNum('s-tile-mix-main', k.grossMarginPct != null ? pct(k.grossMarginPct) : '—');
    set('s-tile-mix-sub', '客单 ' + (k.aov != null ? yuan0(k.aov) : '—') + ' · 折扣 ' + discountPctStr);
    setDot('s-tile-mix-dot', 'green');

    setNum('s-tile-member-main', tevoTotal != null ? int(tevoTotal) + ' 人' : (members.total != null ? members.total.toLocaleString('zh-CN') + ' 人' : '—'));
    var memberSubParts = [];
    if (tevoNew != null) memberSubParts.push('本月新入 ' + int(tevoNew));
    if (members.total != null) memberSubParts.push('储值户 ' + members.total.toLocaleString('zh-CN'));
    set('s-tile-member-sub', memberSubParts.join(' · ') || '会员消费明细');
    setDot('s-tile-member-dot', 'green');

    var dist = g.aovDistribution || [];
    var distBox = q('s-aov-dist');
    if (distBox) {
      if (dist.length) {
        var tones = ['bg-ink', 'bg-gold', 'bg-ink/30'];
        distBox.innerHTML = dist.map(function (d, i) {
          return '<div class="flex items-center gap-2.5' + (i ? ' mt-2.5' : '') + '">'
            + '<span class="w-16 shrink-0 font-label-sm text-[11px] text-muted">' + esc(d.label) + '</span>'
            + '<div class="flex-1 h-2 rounded-full bg-line overflow-hidden"><div class="h-full rounded-full ' + tones[i % 3] + '" style="width:' + (d.pct || 0) + '%"></div></div>'
            + '<span class="w-14 text-right font-headline text-[11px] text-ink" style="font-variant-numeric:tabular-nums;">' + (d.pct != null ? d.pct + '%' : '—') + '</span></div>';
        }).join('');
      } else {
        distBox.innerHTML = '<div class="py-2 font-label-sm text-[11px] text-muted">客单价分布未接入</div>';
      }
    }

    renderRisks(s.risks || [], inv);

    document.body.dataset.degraded = ((store && store.meta && store.meta.degraded) || []).join(',');
    syncDateLinks(storeDate());
  }

  function sumBand(hourly, start, end) {
    return hourly.reduce(function (acc, h) {
      var hour = Number(h.hour);
      if (hour >= start && hour < end) acc += Number(h.today) || 0;
      return acc;
    }, 0);
  }

  var rhythmLoadToken = 0;

  async function loadRhythm() {
    var date = storeDate();
    var token = ++rhythmLoadToken;
    syncDateLinks(date);
    var url = API + '/owner/v1/owner/metrics/rhythm?date=' + encodeURIComponent(date);
    function paintRhythmBody(body) {
      var d = (body && body.data) || {};
      var hourly = (d.hourly || []).map(function (h) { return { hour: Number(h.hour), today: Number(h.today) || 0 }; });
      var periods = [
        { key: 'p1', start: 11, end: 14 },
        { key: 'p2', start: 14, end: 17 },
        { key: 'p3', start: 17, end: 22 },
      ];
      var amounts = periods.map(function (p) { return sumBand(hourly, p.start, p.end); });
      var weekAvg = (d.weekAvgHourly || []).map(function (h) { return { hour: Number(h.hour), today: Number(h.today) || 0 }; });
      var weekAmounts = periods.map(function (p) { return sumBand(weekAvg, p.start, p.end); });
      var max = Math.max.apply(null, amounts.concat([1]));
      periods.forEach(function (p, i) {
        set('b-' + p.key + '-amount', yuan0(amounts[i]));
        set('b-' + p.key + '-orders', '单量 —');
        set('b-' + p.key + '-aov', '客单 —');
        setBar('b-' + p.key + '-bar', amounts[i], max);
        var vs = q('b-' + p.key + '-vs');
        if (vs) {
          var avg = weekAmounts[i];
          var change = avg > 0 ? Math.round(((amounts[i] - avg) / avg) * 1000) / 10 : null;
          vs.textContent = change == null ? 'vs 近 7 日 —' : 'vs 近 7 日日均 ' + (change >= 0 ? '+' : '') + change + '%';
          vs.classList.remove('text-muted', 'text-green', 'text-risk');
          vs.classList.add(change == null ? 'text-muted' : (change >= 0 ? 'text-green' : 'text-risk'));
        }
      });
      var box = q('b-hourly');
      if (box) {
        var hours = [];
        for (var h = 8; h <= 22; h += 1) hours.push(h);
        var peak = Math.max.apply(null, hourly.map(function (x) { return x.today; }).concat([0]));
        box.innerHTML = hours.map(function (hour) {
          var row = hourly.filter(function (x) { return x.hour === hour; })[0];
          var amount = row ? row.today : 0;
          var height = peak ? Math.max(4, Math.round((amount / peak) * 100)) : 4;
          var gold = peak && amount >= peak * 0.8 && amount > 0;
          return '<div class="flex flex-col items-center flex-1 min-w-0" data-tip="' + String(hour).padStart(2, '0') + ':00  ' + (amount ? yuan0(amount) : '无营收') + '">'
            + '<div class="w-full max-w-[12px] mx-auto rounded-t-[3px] ' + (gold ? 'bg-gold' : 'bg-ink/30') + '" style="height:' + height + 'px"></div>'
            + '<span class="font-label-sm text-[10px] mt-1.5 ' + (gold ? 'text-ink font-semibold' : 'text-muted') + '">' + String(hour).padStart(2, '0') + '</span></div>';
        }).join('');
      }
      var heat = q('b-heatmap');
      if (heat) {
        if (!weekAvg.length) {
          heat.innerHTML = '<div class="flex items-center justify-between mb-3"><h2 class="font-title-md text-title-md font-semibold text-ink">近 7 天时段热力</h2><span class="font-label-sm text-label-sm text-muted">未接入</span></div>'
            + '<p class="font-body-sm text-[13px] text-muted leading-[1.8]">近 7 天分时数据还没读到，稍后重试。</p>';
        } else {
          var avgByHour = {};
          weekAvg.forEach(function (x) { avgByHour[x.hour] = x.today; });
          var cells = [];
          for (var hh = 8; hh <= 22; hh += 1) cells.push({ hour: hh, amount: avgByHour[hh] || 0 });
          var cellMax = Math.max.apply(null, cells.map(function (c) { return c.amount; }).concat([0]));
          var heatBody = cells.map(function (c) {
            var alpha = cellMax ? c.amount / cellMax : 0;
            var bg = cellMax && alpha >= 0.8 ? 'background:#a8874a;' : 'background:rgba(26,34,56,' + (0.06 + alpha * 0.5).toFixed(2) + ');';
            return '<div class="flex-1 flex flex-col items-center min-w-0" data-tip="' + String(c.hour).padStart(2, '0') + ':00 日均 ' + (c.amount ? yuan0(c.amount) : '无营收') + '">'
              + '<div class="w-full rounded-[3px]" style="height:26px;' + bg + '"></div>'
              + '<span class="font-label-sm text-[9px] mt-1 text-muted">' + String(c.hour).padStart(2, '0') + '</span></div>';
          }).join('');
          heat.innerHTML = '<div class="flex items-center justify-between mb-3"><h2 class="font-title-md text-title-md font-semibold text-ink">近 7 天时段热力</h2>'
            + '<span class="font-label-sm text-label-sm text-muted">' + (d.weekDays ? '近 ' + d.weekDays + ' 日日均' : '日均') + '</span></div>'
            + '<div class="flex items-end gap-[2px]">' + heatBody + '</div>'
            + '<div class="flex items-center justify-between mt-3 font-label-sm text-[11px] text-muted"><span>08:00</span><span>15:00</span><span>22:00</span></div>';
        }
      }
      var total = amounts.reduce(function (a, b) { return a + b; }, 0);
      var peakHour = hourly.slice().sort(function (a, b) { return b.today - a.today; })[0];
      var lunchShare = total ? Math.round(amounts[0] / total * 100) : null;
      var dinnerShare = total ? Math.round(amounts[2] / total * 100) : null;
      set('b-veno', total
        ? '全天峰值 ' + String(peakHour.hour).padStart(2, '0') + ':00（' + yuan0(peakHour.today) + '）；晚市占 ' + dinnerShare + '%，午市占 ' + lunchShare + '%。桌位数与翻台率未接入。'
        : '分时营业数据未接入。');
    }
    await swrFetchJson(url, paintRhythmBody, null, { isActive: function () { return token === rhythmLoadToken; } });
  }

  function composeMonthChannels(monthBody, sixBody, grouponBody, financeBody, date) {
    var m = (monthBody && monthBody.code === 0 && monthBody.data) ? monthBody.data : null;
    var six = (sixBody && sixBody.code === 0 && sixBody.data) ? sixBody.data : null;
    var months = (six && Array.isArray(six.months)) ? six.months : [];
    var curSix = months.length ? months[months.length - 1] : null;
    var gData = (grouponBody && grouponBody.code === 0 && grouponBody.data && grouponBody.data.groupon) || null;
    var fData = (financeBody && financeBody.code === 0 && financeBody.data) || null;
    var targetYM = String(date || todayStoreDate()).slice(0, 7);
    var fCur = (fData && Array.isArray(fData.months) && fData.months.filter(function (x) { return x && x.month === targetYM; })[0])
      || (fData && fData.latest) || null;

    var by = {};
    ((m && m.items) || []).forEach(function (x) { if (x && x.channel) by[x.channel] = Object.assign({}, x); });
    var dinein = by.dinein || { channel: 'dinein' };
    var delivery = by.delivery || { channel: 'delivery' };
    var qrDirect = by.qr_direct || { channel: 'qr_direct' };

    if (dinein.amount == null && curSix && curSix.dinein != null) dinein.amount = curSix.dinein;
    if (delivery.amount == null && curSix && curSix.delivery != null) delivery.amount = curSix.delivery;
    if (qrDirect.amount == null && curSix && curSix.qrDirect != null) qrDirect.amount = curSix.qrDirect;

    var summed = (dinein.amount || 0) + (delivery.amount || 0) + (qrDirect.amount || 0);
    var total = (m && m.total != null)
      ? m.total
      : (curSix && curSix.total != null
        ? curSix.total
        : (summed > 0 ? summed : (fCur && fCur.revenue_fen != null ? fCur.revenue_fen : null)));
    var totalGross = (m && m.totalGross != null) ? m.totalGross : total;

    if (total > 0) {
      if (dinein.pct == null && dinein.amount != null) dinein.pct = round1((dinein.amount / total) * 100);
      if (delivery.pct == null && delivery.amount != null) delivery.pct = round1((delivery.amount / total) * 100);
      if (qrDirect.pct == null && qrDirect.amount > 0) qrDirect.pct = round1((qrDirect.amount / total) * 100);
    }

    var prev = (m && m.prev && (m.prev.total != null || m.prev.dinein != null || m.prev.delivery != null))
      ? m.prev
      : {};

    var mGroupon = (m && m.groupon) || {};
    var groupon = Object.assign({}, gData || {}, {});
    Object.keys(mGroupon).forEach(function (k) {
      if (mGroupon[k] != null) groupon[k] = mGroupon[k];
    });

    var hasAny = Boolean(total != null || totalGross != null || months.length || groupon.count != null || groupon.amountFen != null);
    return {
      hasAny: hasAny,
      total: total,
      totalGross: totalGross,
      prev: prev,
      dinein: dinein,
      delivery: delivery,
      qrDirect: qrDirect,
      groupon: groupon,
      months: months,
    };
  }

  var channelsLoadToken = 0;

  async function loadChannels() {
    var date = storeDate();
    var token = ++channelsLoadToken;
    syncDateLinks(date);
    var uMonth = API + '/owner/v1/owner/metrics/channels?date=' + encodeURIComponent(date) + '&range=month';
    var uSix = API + '/owner/v1/owner/metrics/channels?date=' + encodeURIComponent(date) + '&range=6m';
    var uGroupon = API + '/owner/v1/owner/operations/groupon?date=' + encodeURIComponent(date) + '&range=month';
    var uFinV2 = API + '/owner/v1/owner/finance/monthly-v2';

    var state = {
      month: swrRead(uMonth),
      six: swrRead(uSix),
      groupon: swrRead(uGroupon) || swrRead(API + '/owner/v1/owner/operations/groupon?date=' + encodeURIComponent(date)),
      finance: swrRead(uFinV2),
    };

    function setSyncHint(text) {
      var el = document.getElementById('d-sync-hint') || q('d-sync-hint');
      if (el) el.textContent = text;
    }

    function paintComposed(comp) {
      if (!comp || !comp.hasAny) return;
      var dinein = comp.dinein;
      var delivery = comp.delivery;
      var qrDirect = comp.qrDirect;
      var revenue = comp.total;
      var groupon = comp.groupon;
      var months = comp.months;

      setNum('d-month-total', comp.totalGross != null ? yuan0(comp.totalGross) : '—');
      var prev = comp.prev || {};
      var change = prev.total && revenue ? Math.round(((revenue - prev.total) / prev.total) * 1000) / 10 : null;
      var vs = q('d-month-vs');
      if (vs) {
        vs.textContent = change == null ? '较上月同期 —' : '较上月同期 ' + (change >= 0 ? '+' : '') + change + '%';
        if (change != null) tone(vs, change >= 0);
        else toneNeutral(vs, 'remove');
      }

      var C = 301.6;
      var dLen = revenue && dinein.amount != null ? (dinein.amount / revenue) * C : 0;
      var vLen = revenue && delivery.amount != null ? (delivery.amount / revenue) * C : 0;
      var qLen = revenue && qrDirect.amount > 0 ? (qrDirect.amount / revenue) * C : 0;
      function ring(name, length, offset) {
        var el = q(name);
        if (!el) return;
        el.setAttribute('stroke-dasharray', length.toFixed(1) + ' ' + Math.max(0, C - length).toFixed(1));
        el.setAttribute('stroke-dashoffset', (-offset).toFixed(1));
      }
      ring('d-donut-dinein', dLen, 0);
      ring('d-donut-delivery', vLen, dLen);
      ring('d-donut-qr', qLen, dLen + vLen);
      ring('d-donut-groupon', 0, dLen + vLen + qLen);
      setNum('d-donut-total', revenue != null ? (revenue / 1000000).toFixed(2) + '万' : '—');
      set('d-leg-dinein', dinein.pct != null ? dinein.pct + '%' : '—');
      set('d-leg-delivery', delivery.pct != null ? delivery.pct + '%' : '—');
      set('d-leg-groupon', groupon.count != null ? groupon.count + ' 张' : '—');
      var qrLegWrap = q('d-leg-qr-wrap');
      var qrRow = q('d-row-qr');
      if (qrDirect.amount > 0) {
        if (qrLegWrap) qrLegWrap.classList.remove('hidden');
        set('d-leg-qr', qrDirect.pct != null ? qrDirect.pct + '%' : '—');
        if (qrRow) {
          qrRow.classList.remove('hidden');
          var qrAskM = '本月有未建单台卡直收 ' + fen(qrDirect.amount) + '（' + (qrDirect.orders || 0) + ' 笔），我想跟你确认一下大概卖了哪些产品，帮我按配方成本测算这部分毛利。';
          qrRow.setAttribute('href', '02-Veno工作台-手机.html?new=1&auto=1&ask=' + encodeURIComponent(qrAskM));
        }
        set('d-row-qr-amount', yuan0(qrDirect.amount));
        set('d-row-qr-pct', qrDirect.pct != null ? qrDirect.pct + '%' : '—');
        setBar('d-row-qr-bar', qrDirect.amount, revenue);
        set('d-row-qr-meta', (qrDirect.orders || 0) + ' 笔未建单 · 已扣店内前台码防重 · 点此找 Veno 核对算毛利');
      } else {
        if (qrLegWrap) qrLegWrap.classList.add('hidden');
        if (qrRow) qrRow.classList.add('hidden');
      }

      set('d-row-dinein-amount', dinein.amount != null ? yuan0(dinein.amount) : '—');
      set('d-row-dinein-pct', dinein.pct != null ? dinein.pct + '%' : '—');
      setBar('d-row-dinein-bar', dinein.amount, revenue);
      set('d-row-dinein-meta', '实收占比 · 单量未接入');
      set('d-row-delivery-amount', delivery.amount != null ? yuan0(delivery.amount) : '—');
      set('d-row-delivery-pct', delivery.pct != null ? delivery.pct + '%' : '—');
      setBar('d-row-delivery-bar', delivery.amount, revenue);
      set('d-row-delivery-meta', '实收占比 · 单量未接入');
      set('d-row-groupon-amount', groupon.amountFen != null ? yuan0(groupon.amountFen) : '—');
      setBar('d-row-groupon-bar', groupon.amountFen, revenue);
      set('d-row-groupon-pct', groupon.count != null ? groupon.count + ' 张' : '—');
      set('d-row-groupon-meta', groupon.redeemRatePct != null
        ? '券核销金额 · 核销率 ' + groupon.redeemRatePct + '%'
        : '券核销金额 · 发券数未采集');
      var monthsBox = q('d-months');
      if (monthsBox && months.length) {
        monthsBox.innerHTML = months.map(function (mm, i) {
          var isLast = i === months.length - 1;
          var mTotal = mm.total || 0;
          var dp = mTotal && mm.dinein != null ? Math.round((mm.dinein / mTotal) * 100) : 0;
          var vp = mTotal && mm.delivery != null ? Math.round((mm.delivery / mTotal) * 100) : 0;
          var qp = mTotal && mm.qrDirect > 0 ? Math.max(2, Math.round((mm.qrDirect / mTotal) * 100)) : 0;
          return '<div class="flex items-center gap-3">'
            + '<span class="w-7 font-label-sm text-[11px] ' + (isLast ? 'text-ink font-semibold' : 'text-muted') + '">' + esc(mm.label) + '</span>'
            + '<div class="flex-1 flex h-2.5 rounded-full overflow-hidden"><div class="bg-ink" style="width:' + dp + '%"></div><div class="bg-gold" style="width:' + vp + '%"></div>' + (qp ? '<div style="width:' + qp + '%;background:#3d5a80"></div>' : '') + '</div>'
            + '<span class="w-14 text-right font-label-sm text-[11px] ' + (isLast ? 'text-ink font-semibold' : 'text-muted') + '" style="font-variant-numeric: tabular-nums;">'
            + (mm.total != null ? (mm.total / 1000000).toFixed(2) + ' 万' : '—') + '</span></div>';
        }).join('');
      }
    }

    var cachedComp = composeMonthChannels(state.month, state.six, state.groupon, state.finance, date);
    if (cachedComp.hasAny) {
      paintComposed(cachedComp);
      setSyncHint('缓存秒开 · 同步中');
    } else {
      setSyncHint('同步中…');
    }

    var freshCount = 0;
    function onPiece(slot, body) {
      if (token !== channelsLoadToken) return;
      if (body && body.code === 0) {
        state[slot] = body;
        freshCount += 1;
        paintComposed(composeMonthChannels(state.month, state.six, state.groupon, state.finance, date));
      }
    }

    await Promise.all([
      fetchJsonWithTimeout(uMonth, 12000).then(function (b) { onPiece('month', b); }),
      fetchJsonWithTimeout(uSix, 12000).then(function (b) { onPiece('six', b); }),
      fetchJsonWithTimeout(uGroupon, 12000).then(function (b) { onPiece('groupon', b); }),
    ]);
    if (token !== channelsLoadToken) return;
    var finalComp = composeMonthChannels(state.month, state.six, state.groupon, state.finance, date);
    if (finalComp.hasAny) {
      paintComposed(finalComp);
      setSyncHint(freshCount > 0 ? ('已同步 ' + nowHM()) : '已展示缓存');
    } else {
      setSyncHint('加载失败 · 下拉刷新重试');
    }
  }

  var CARD_STYLE = 'box-shadow:0 0 0 1px #dddcd5,0 8px 24px -6px rgba(26,34,56,0.04);';

  function round1(v) { return Math.round(v * 10) / 10; }

  function detailCard(title, meta, body) {
    return '<section class="owner-card rounded-[22px] p-4">'
      + '<div class="flex items-center justify-between gap-2 mb-2.5 min-w-0"><h2 class="font-title-md text-[15px] font-semibold text-ink truncate">' + esc(title) + '</h2>'
      + (meta ? '<span class="font-label-sm text-[11px] ink-48 shrink-0 whitespace-nowrap">' + esc(meta) + '</span>' : '') + '</div>'
      + body + '</section>';
  }

  function detailEmpty(text) {
    return '<section class="owner-card rounded-[22px] p-4 font-body-sm text-[13px] text-muted">' + esc(text) + '</section>';
  }

  function detailHero(label, value, sub, delta, tone) {
    return '<section class="owner-card rounded-[22px] p-4">'
      + '<div class="flex items-center justify-between gap-2 min-w-0"><span class="font-label-md text-[12px] ink-72 font-medium truncate">' + esc(label) + '</span>'
      + (delta ? '<span class="px-2 py-0.5 rounded-full bg-cream font-label-sm text-[11px] font-medium shrink-0 whitespace-nowrap ' + (tone || 'text-muted') + '">' + esc(delta) + '</span>' : '') + '</div>'
      + '<div class="mt-2 font-title-lg text-[30px] leading-none font-semibold text-ink tracking-tight" style="font-variant-numeric:tabular-nums;">' + value + '</div>'
      + (sub ? '<div class="font-label-sm text-[11.5px] ink-48 mt-2 leading-snug">' + sub + '</div>' : '') + '</section>';
  }

  function venoCard(text, textEn) {
    return '<section class="owner-card rounded-[22px] p-4">'
      + '<div class="flex items-center justify-between gap-2 mb-2.5"><div class="flex items-center gap-2 min-w-0">'
      + '<div class="w-7 h-7 flex items-center justify-center overflow-hidden shrink-0"><img src="assets/veno-head.png" alt="Veno" style="width:28px;height:28px;display:block;transform:scale(2.65);mix-blend-mode:multiply"/></div>'
      + '<span class="font-title-md text-[15px] font-semibold text-ink">Veno 判断</span></div>'
      + '<span class="px-2 py-0.5 rounded-full bg-cream ink-48 font-label-sm text-[10.5px] font-medium shrink-0">经营诊断</span></div>'
      + '<p class="font-body-md text-[13.5px] text-ink leading-[1.75]"' + (textEn ? ' data-i18n-en="' + esc(textEn) + '"' : '') + '>' + esc(text) + '</p></section>';
  }

  function insightCard(ins, ask) {
    var hasItems = !!(ins && ins.length);
    var bodyHtml = hasItems
      ? '<ul class="mb-1">' + ins.map(function (item) {
          var dotCls = item.level === 'warn' ? 'is-risk' : item.level === 'good' ? 'is-green' : 'is-gold';
          var rowHref = '02-Veno工作台-手机.html?ask=' + encodeURIComponent(item.text);
          return '<li style="box-shadow:inset 0 -1px 0 rgba(26,34,56,.08);">'
            + '<a href="' + rowHref + '" class="flex gap-2.5 items-start py-2.5 active:opacity-70" style="text-decoration:none;color:inherit;-webkit-tap-highlight-color:transparent;">'
            + '<span class="status-dot ' + dotCls + ' shrink-0" style="margin-top:7px;"></span>'
            + '<span class="font-body-md text-[13.5px] text-ink leading-[1.65] min-w-0 flex-1">' + esc(item.text) + '</span>'
            + '<span class="ml-auto shrink-0 text-muted" style="font-size:12px;line-height:1.65;">›</span></a></li>';
        }).join('') + '</ul>'
      : '<p class="font-body-sm text-[13px] text-muted py-1.5">当日数据还不足以形成结论。</p>';
    var href = '02-Veno工作台-手机.html' + (ask ? '?ask=' + encodeURIComponent(ask) : '');
    return '<section class="owner-card rounded-[22px] p-4" data-veno-href="' + href + '" onclick="var t=event.target;if(t&&t.closest&&!t.closest(\'a\')){location.href=this.getAttribute(\'data-veno-href\');}" style="cursor:pointer;">'
      + '<div class="flex items-center justify-between gap-2 mb-2"><div class="flex items-center gap-2 min-w-0">'
      + '<div class="w-7 h-7 flex items-center justify-center overflow-hidden shrink-0"><img src="assets/veno-head.png" alt="Veno" style="width:28px;height:28px;display:block;transform:scale(2.65);mix-blend-mode:multiply"/></div>'
      + '<span class="font-title-md text-[15px] font-semibold text-ink">Veno 判断</span></div>'
      + '<span class="px-2 py-0.5 rounded-full bg-cream ink-48 font-label-sm text-[10.5px] font-medium shrink-0">按当日数据生成</span></div>'
      + bodyHtml
      + '<a href="' + href + '" class="mt-3 flex items-center justify-center gap-1.5 rounded-full h-9 bg-ink text-paper font-label-md text-[12.5px] font-semibold active:scale-[0.98] transition" style="text-decoration:none;box-shadow:0 4px 12px -4px rgba(26,34,56,.25);">问 Veno →</a>'
      + '</section>';
  }

  function funnelRow(label, value, pctText) {
    return '<div class="flex items-center gap-3"><span class="w-12 font-label-sm text-label-sm text-muted shrink-0">' + esc(label) + '</span>'
      + '<span class="font-headline text-[17px] text-ink font-semibold" style="font-variant-numeric:tabular-nums;">' + (value != null ? int(value) : '—') + '</span>'
      + '<span class="ml-auto font-label-sm text-label-sm text-muted">' + esc(pctText) + '</span></div>';
  }

  function trafficVenoText(exposure, visits, orders, ev, vo, week) {
    if (exposure == null) return '美团/点评流量未接入，无法判断曝光与转化。';
    var text = '今日曝光 ' + int(exposure) + '，访问 ' + (visits != null ? int(visits) : '—') + '，下单 ' + (orders != null ? orders + ' 单' : '—')
      + '；曝光→访问 ' + (ev != null ? ev + '%' : '—') + '，访问→下单 ' + (vo != null ? vo + '%' : '—') + '。';
    if (week && week.exposure != null) text += '近 7 天曝光 ' + int(week.exposure) + '。';
    text += '其他平台流量未接入。';
    return text;
  }

  async function loadPlatformSummary() {
    var date = storeDate();
    syncDateLinks(date);
    var box = q('c-body');
    if (!box) return;
    var url = API + '/owner/v1/owner/operations/today?date=' + encodeURIComponent(date);
    function paintPlatform(body) {
      var t = body && body.code === 0 && body.data ? body.data.traffic : null;
      var p = t && t.platforms && t.platforms[0];
      if (!p) { box.innerHTML = detailEmpty('美团/点评流量未接入'); return; }
      var exposure = p.exposure, visits = p.visits, orders = p.orders;
      var prev = t.prev || {}, week = t.week || {};
      var ev = t.exposureVisitPct != null ? t.exposureVisitPct : (exposure && visits != null ? round1(visits / exposure * 100) : null);
      var vo = t.exposureToOrderPct != null ? t.exposureToOrderPct : (visits && orders != null ? round1(orders / visits * 100) : null);
      var delta = exposure != null && prev.exposure ? round1((exposure - prev.exposure) / prev.exposure * 100) : null;
      var deltaText = delta == null ? '较昨日 —' : '较昨日 ' + (delta >= 0 ? '+' : '') + delta + '%';
      var deltaTone = delta == null ? 'text-muted' : (delta >= 0 ? 'text-green' : 'text-risk');
      var hero = detailHero('今日曝光', exposure != null ? int(exposure) : '—',
        '曝光→访问 ' + (ev != null ? ev + '%' : '—') + ' · 访问→下单 ' + (vo != null ? vo + '%' : '—'), deltaText, deltaTone);
      var funnel = detailCard('转化漏斗', '今日',
        '<div class="space-y-3.5">'
          + funnelRow('曝光', exposure, '100%')
          + funnelRow('访问', visits, ev != null ? ev + '%' : '—')
          + funnelRow('下单', orders, vo != null ? vo + '%' : '—')
        + '</div>');
      var channelRow = '<a href="01c1-渠道详情-手机.html?c=meituan" class="block py-3 active:opacity-60" style="box-shadow:inset 0 -1px 0 #dddcd5;">'
        + '<div class="flex items-center justify-between mb-1"><span class="font-body-sm text-body-sm text-ink font-medium">美团 / 点评</span>'
        + '<span class="font-headline text-[12px] text-ink" style="font-variant-numeric:tabular-nums;">' + (exposure != null ? int(exposure) + ' 曝光' : '—')
        + '<span class="material-symbols-outlined text-[15px] text-muted align-middle">chevron_right</span></span></div>'
        + '<div class="flex items-center gap-3 font-label-sm text-[11px] text-muted"><span>访问 ' + (visits != null ? int(visits) : '—') + '</span>'
        + '<span>下单 ' + (orders != null ? orders : '—') + '</span><span class="ml-auto">下单转化 ' + (vo != null ? vo + '%' : '—') + '</span></div></a>';
      var channelRows = channelRow
        + '<a href="01c1-渠道详情-手机.html?c=xhs" class="block py-3 active:opacity-60" style="box-shadow:inset 0 -1px 0 #dddcd5;"><div class="flex items-center justify-between"><span class="font-body-sm text-body-sm text-ink">小红书</span><span class="font-label-sm text-[11px] text-muted">流量未接入<span class="material-symbols-outlined text-[15px] text-muted align-middle">chevron_right</span></span></div></a>'
        + '<a href="01c1-渠道详情-手机.html?c=douyin" class="block py-3 active:opacity-60"><div class="flex items-center justify-between"><span class="font-body-sm text-body-sm text-ink">抖音</span><span class="font-label-sm text-[11px] text-muted">流量未接入<span class="material-symbols-outlined text-[15px] text-muted align-middle">chevron_right</span></span></div></a>'
        + '<p class="font-label-sm text-[11px] text-muted mt-2">当前仅美团/点评提供曝光-访问-下单口径；小红书仅有内容数据。</p>';
      var channels = detailCard('分渠道明细', '曝光 / 访问 / 下单', channelRows);
      var bars = dailyExposureBars(t.series, date);
      var weekBody = '<div class="space-y-3">'
        + '<div class="flex items-center justify-between"><span class="font-label-sm text-[12px] text-muted">7 天曝光</span><span class="font-headline text-[17px] text-ink font-semibold">' + (week.exposure != null ? int(week.exposure) : '—') + '</span></div>'
        + '<div class="flex items-center justify-between"><span class="font-label-sm text-[12px] text-muted">7 天访问</span><span class="font-headline text-[17px] text-ink font-semibold">' + (week.visits != null ? int(week.visits) : '—') + '</span></div>'
        + '<div class="flex items-center justify-between"><span class="font-label-sm text-[12px] text-muted">7 天下单</span><span class="font-headline text-[17px] text-ink font-semibold">' + (week.orders != null ? week.orders : '—') + '</span></div>'
        + '</div>'
        + (bars
          ? '<div class="mt-4 pt-4" style="box-shadow:inset 0 1px 0 #dddcd5;"><div class="flex items-center justify-between mb-2"><span class="font-label-sm text-[12px] text-muted">逐日曝光</span><span class="font-label-sm text-[11px] text-muted">柱高为曝光人数</span></div>' + bars + '</div>'
          : '<p class="font-label-sm text-[11px] text-muted mt-3">逐日曝光未接入。</p>');
      var weekCard = detailCard('近 7 天', '累计', weekBody);
      box.innerHTML = hero + funnel + channels + weekCard + venoCard(trafficVenoText(exposure, visits, orders, ev, vo, week));
      syncDateLinks(date);
    }
    await swrFetchJson(url, paintPlatform, function () {
      box.innerHTML = detailEmpty('平台流量读取失败，稍后重试');
    });
  }

  async function loadChannelDetail() {
    var date = storeDate();
    syncDateLinks(date);
    var params = new URLSearchParams(location.search);
    var c = params.get('c') || 'dianping';
    var names = { dianping: '大众点评', meituan: '美团', xhs: '小红书', douyin: '抖音' };
    var titleEl = q('c1-title');
    if (titleEl) titleEl.textContent = names[c] || '渠道详情';
    var box = q('c1-body');
    if (!box) return;
    if (c === 'douyin') {
      box.innerHTML = detailEmpty('抖音流量未接入，无法展示曝光/访问/下单与内容表现。');
      return;
    }
    if (c === 'xhs') {
      var xhsUrl = API + '/owner/v1/owner/social/latest';
      function paintXhs(sbody) {
        var social = sbody && sbody.code === 0 ? sbody.data : null;
        var x = social && social.xiaohongshu;
        if (!x) { box.innerHTML = detailEmpty('小红书数据未接入'); return; }
        var acct = x.account || {};
        var m7 = acct.metrics_7d || {};
        var n7 = acct.notes_7d || {};
        var snapDate = String(x.observed_at_shanghai || x.observed_at || '').slice(5, 10).replace('-', '/');
        var profileHref = safeHttpsUrl(acct.profile_url);
        var hero = detailHero('7 天曝光', m7.exposure != null ? int(m7.exposure) : '—',
          '快照 ' + (snapDate || '—') + ' · 阅读 ' + (m7.views != null ? int(m7.views) : '—') + ' · 赞藏 ' + (n7.like_collects != null ? n7.like_collects : '—') + ' · 笔记 ' + (n7.count != null ? n7.count + ' 篇' : '—'), null, null);
        var acctBody = (profileHref
          ? '<div class="flex items-center justify-between mb-3"><span class="font-body-sm text-[12.5px] text-ink font-medium">' + esc(acct.nickname || '小红书官号') + '</span>' + blueLinkHtml(profileHref, '打开小红书主页 ↗', 'font-label-sm text-[11.5px] font-medium') + '</div>'
          : '')
          + '<div class="grid grid-cols-2 gap-2.5">'
          + statBox('粉丝', acct.followers != null ? int(acct.followers) : '—')
          + statBox('笔记总数', acct.note_count != null ? int(acct.note_count) : '—')
          + statBox('7 天新增', m7.followers_new != null ? '+' + m7.followers_new : '—')
          + statBox('7 天流失', m7.followers_lost != null ? m7.followers_lost : '—')
          + '</div>';
        var noteBody = '<div class="grid grid-cols-2 gap-2.5">'
          + statBox('笔记', n7.count != null ? n7.count + ' 篇' : '—')
          + statBox('曝光', n7.impressions != null ? int(n7.impressions) : '—')
          + statBox('阅读', n7.views != null ? int(n7.views) : '—')
          + statBox('赞', n7.likes != null ? n7.likes : '—')
          + statBox('收藏', n7.collects != null ? n7.collects : '—')
          + statBox('评论', n7.comments != null ? n7.comments : '—')
          + statBox('转发', n7.shares != null ? n7.shares : '—')
          + statBox('封面点击', m7.cover_ctr_pct != null ? m7.cover_ctr_pct + '%' : '—')
          + '</div>';
        var xNotes = (Array.isArray(x.notes) ? x.notes : []).filter(function (n) { return n && (n.title || n.url); }).slice(0, 12);
        var xNotesHtml = xNotes.length ? xNotes.map(function (n) {
          var titleText = n.title || '小红书笔记';
          var titleEl2 = safeHttpsUrl(n.url)
            ? blueLinkHtml(n.url, titleText, 'font-body-sm text-[13px] font-medium leading-snug block')
            : '<div class="font-body-sm text-[13px] text-ink font-medium leading-snug">' + esc(titleText) + '</div>';
          var subParts = [];
          if (n.published_at) subParts.push(String(n.published_at).slice(5, 16));
          if (n.impressions != null) subParts.push('曝光 ' + int(n.impressions));
          if (n.cover_ctr_pct != null) subParts.push('点击率 ' + n.cover_ctr_pct + '%');
          var statText = '赞 ' + int(n.likes || 0) + (n.collects != null ? ' · 藏 ' + int(n.collects) : '');
          return '<div class="flex items-start justify-between gap-3 py-2.5" style="box-shadow:inset 0 -1px 0 #dddcd5;">'
            + '<div class="min-w-0 flex-1">' + titleEl2
            + (subParts.length ? '<div class="font-label-sm text-[10.5px] text-muted mt-1">' + esc(subParts.join(' · ')) + '</div>' : '')
            + '</div><div class="text-right shrink-0 font-label-sm text-[11px] text-ink whitespace-nowrap" style="font-variant-numeric:tabular-nums;">' + esc(statText) + '</div></div>';
        }).join('') : '<p class="font-label-sm text-[11px] text-muted">暂无近期笔记明细。</p>';
        var daily = (x.daily || []).slice(-7).reverse();
        var dailyBody = daily.length ? daily.map(function (d) {
          return '<div class="flex items-center justify-between py-2.5" style="box-shadow:inset 0 -1px 0 #dddcd5;"><span class="font-label-sm text-[11px] text-muted">' + esc(String(d.date || '').slice(5)) + '</span>'
            + '<span class="font-headline text-[13px] text-ink">' + (d.exposure_7d != null ? int(d.exposure_7d) + ' 曝光' : '—') + '</span></div>';
        }).join('') : '<p class="font-label-sm text-[11px] text-muted">逐日快照未接入。</p>';
        box.innerHTML = hero + detailCard('账号', '当前', acctBody) + detailCard('近 7 天内容', '平台口径', noteBody) + detailCard('近期笔记', '点蓝字看原帖', xNotesHtml) + detailCard('曝光快照', '最新采集', dailyBody);
      }
      await swrFetchJson(xhsUrl, paintXhs, function () {
        box.innerHTML = detailEmpty('小红书数据未接入');
      });
      return;
    }
    var chUrl = API + '/owner/v1/owner/operations/today?date=' + encodeURIComponent(date);
    function paintMtChannel(body) {
      var t = body && body.code === 0 && body.data ? body.data.traffic : null;
      var p = t && t.platforms && t.platforms[0];
      if (!p) { box.innerHTML = detailEmpty('美团/点评流量未接入'); return; }
      var exposure = p.exposure, visits = p.visits, orders = p.orders;
      var prev = t.prev || {}, week = t.week || {};
      var ev = t.exposureVisitPct != null ? t.exposureVisitPct : (exposure && visits != null ? round1(visits / exposure * 100) : null);
      var vo = t.exposureToOrderPct != null ? t.exposureToOrderPct : (visits && orders != null ? round1(orders / visits * 100) : null);
      var delta = exposure != null && prev.exposure ? round1((exposure - prev.exposure) / prev.exposure * 100) : null;
      var deltaText = delta == null ? '较昨日 —' : '较昨日 ' + (delta >= 0 ? '+' : '') + delta + '%';
      var deltaTone = delta == null ? 'text-muted' : (delta >= 0 ? 'text-green' : 'text-risk');
      var hero = detailHero('今日曝光', exposure != null ? int(exposure) : '—',
        '美团/点评合并口径，暂无法拆分单平台', deltaText, deltaTone);
      var funnel = detailCard('转化漏斗', '今日',
        '<div class="space-y-3.5">' + funnelRow('曝光', exposure, '100%') + funnelRow('访问', visits, ev != null ? ev + '%' : '—') + funnelRow('下单', orders, vo != null ? vo + '%' : '—') + '</div>');
      var bars = dailyExposureBars(t.series, date);
      var weekBody = '<div class="space-y-3">'
        + '<div class="flex items-center justify-between"><span class="font-label-sm text-[12px] text-muted">7 天曝光</span><span class="font-headline text-[17px] text-ink font-semibold">' + (week.exposure != null ? int(week.exposure) : '—') + '</span></div>'
        + '<div class="flex items-center justify-between"><span class="font-label-sm text-[12px] text-muted">7 天访问</span><span class="font-headline text-[17px] text-ink font-semibold">' + (week.visits != null ? int(week.visits) : '—') + '</span></div>'
        + '<div class="flex items-center justify-between"><span class="font-label-sm text-[12px] text-muted">7 天下单</span><span class="font-headline text-[17px] text-ink font-semibold">' + (week.orders != null ? week.orders : '—') + '</span></div>'
        + '</div>'
        + (bars
          ? '<div class="mt-4 pt-4" style="box-shadow:inset 0 1px 0 #dddcd5;"><div class="flex items-center justify-between mb-2"><span class="font-label-sm text-[12px] text-muted">逐日曝光</span><span class="font-label-sm text-[11px] text-muted">柱高为曝光人数</span></div>' + bars + '</div>'
          : '<p class="font-label-sm text-[11px] text-muted mt-3">逐日曝光未接入。</p>')
        + '<p class="font-label-sm text-[11px] text-muted mt-3">曝光来源、内容表现未接入。</p>';
      box.innerHTML = hero + funnel + detailCard('近 7 天', '累计', weekBody);
    }
    await swrFetchJson(chUrl, paintMtChannel, function () {
      box.innerHTML = detailEmpty('渠道流量读取失败，稍后重试');
    });
  }

  async function loadRevenueDetail() {
    var date = storeDate();
    syncDateLinks(date);
    var params = new URLSearchParams(location.search);
    var c = params.get('c') || 'dinein';
    var box = q('d1-body');
    if (!box) return;
    var uMonth = API + '/owner/v1/owner/metrics/channels?date=' + encodeURIComponent(date) + '&range=month';
    var uSix = API + '/owner/v1/owner/metrics/channels?date=' + encodeURIComponent(date) + '&range=6m';
    var uGroupon = API + '/owner/v1/owner/operations/groupon?date=' + encodeURIComponent(date) + '&range=month';
    var uFinV2 = API + '/owner/v1/owner/finance/monthly-v2';
    var uOps = c === 'delivery' ? API + '/owner/v1/owner/operations/today?date=' + encodeURIComponent(date) : null;

    var st = {
      month: swrRead(uMonth),
      six: swrRead(uSix),
      groupon: swrRead(uGroupon) || swrRead(API + '/owner/v1/owner/operations/groupon?date=' + encodeURIComponent(date)),
      finance: swrRead(uFinV2),
      ops: uOps ? swrRead(uOps) : null,
    };

    function paintRevDetail() {
      var comp = composeMonthChannels(st.month, st.six, st.groupon, st.finance, date);
      if (!comp.hasAny) return false;
      var dinein = comp.dinein;
      var delivery = comp.delivery;
      var groupon = comp.groupon;
      var months = comp.months;
      var sum = (dinein.amount || 0) + (delivery.amount || 0);
      var prev = comp.prev || {};
      var cfg = {
        dinein: { label: '店内堂食', amount: dinein.amount, prev: prev.dinein, count: null, share: sum && dinein.amount != null ? round1(dinein.amount / sum * 100) : null },
        delivery: { label: '外卖配送', amount: delivery.amount, prev: prev.delivery, count: null, share: sum && delivery.amount != null ? round1(delivery.amount / sum * 100) : null },
        groupon: { label: '团购核销', amount: groupon.amountFen, prev: null, count: groupon.count, share: null, buyFen: groupon.buyFen ?? null, settleGapPct: groupon.settleGapPct ?? null },
      }[c] || { label: '店内堂食', amount: dinein.amount, prev: prev.dinein, count: null, share: null };
      var mom = cfg.amount != null && cfg.prev ? round1((cfg.amount - cfg.prev) / cfg.prev * 100) : null;
      var sub = c === 'groupon'
        ? '已核销 ' + (cfg.count != null ? cfg.count + ' 张' : '—') + ' · 金额不并入堂食/外卖实收'
        : '占堂食+外卖 ' + (cfg.share != null ? cfg.share + '%' : '—');
      var hero = detailHero(cfg.label, cfg.amount != null ? yuan0(cfg.amount) : '—', sub,
        mom != null ? '较上月同期 ' + (mom >= 0 ? '+' : '') + mom + '%' : '较上月同期 —',
        mom == null ? 'text-muted' : (mom >= 0 ? 'text-green' : 'text-risk'));
      var series = months.map(function (mm) {
        return { label: mm.label, value: c === 'dinein' ? mm.dinein : c === 'delivery' ? mm.delivery : null };
      });
      var max = Math.max.apply(null, series.map(function (x) { return x.value || 0; }).concat([1]));
      var trendBody = c === 'groupon'
        ? '<p class="font-label-sm text-[11px] text-muted">团购月度趋势未接入。</p>'
        : (series.length ? series.map(function (x) {
          var barPct = x.value != null ? Math.max(0, Math.min(100, Math.round(x.value / max * 100))) : 0;
          return '<div class="flex items-center gap-3 py-2"><span class="w-9 font-label-sm text-[11px] text-muted">' + esc(x.label) + '</span>'
            + '<div class="flex-1 h-2 rounded-full bg-line overflow-hidden"><div class="h-full rounded-full bg-ink" style="width:' + barPct + '%"></div></div>'
            + '<span class="w-16 text-right font-label-sm text-[11px] text-ink font-medium" style="font-variant-numeric:tabular-nums;">' + (x.value != null ? yuan0(x.value) : '—') + '</span></div>';
        }).join('') : '<p class="font-label-sm text-[11px] text-muted">近 6 个月趋势同步中…</p>');
      var trendCard = detailCard('近 6 个月', '实收', trendBody);
      var voucherCard = c === 'groupon'
        ? detailCard('券量与结算', '本期', '<div class="grid grid-cols-3 gap-2">'
            + statBox('本期售出', groupon.issuedCount != null ? groupon.issuedCount + ' 张' : '—')
            + statBox('本期核销', groupon.cohortRedeemedCount != null ? groupon.cohortRedeemedCount + ' 张' : '—')
            + statBox('核销率', groupon.redeemRatePct != null ? groupon.redeemRatePct + '%' : '—')
            + '</div>'
            + '<div class="grid grid-cols-3 gap-2 mt-2">'
            + statBox('券面总额', cfg.buyFen != null ? fen(cfg.buyFen) : '—')
            + statBox('商家结算', cfg.amount != null ? fen(cfg.amount) : '—')
            + statBox('结算差额', cfg.settleGapPct != null ? cfg.settleGapPct + '%' : '—')
            + '</div>'
            + '<p class="font-label-sm text-[11px] text-muted mt-3 leading-relaxed">核销率按「本期售出券」口径：本期已核销 / 本期售出（剔除已退款）。券售价与结算按已核销券计算，差额通常对应平台服务费；相对套餐原价的折扣率未接入。</p>')
        : '';
      var delToday = c === 'delivery' && st.ops && st.ops.code === 0 && st.ops.data ? st.ops.data.delivery : null;
      var isEnRev = window.TOS_LANG === 'en';
      var deliveryTodayCard = '';
      if (c === 'delivery' && delToday) {
        var dtOrders = Array.isArray(delToday.recentOrders) ? delToday.recentOrders : [];
        var dtRowsHtml = dtOrders.length
          ? '<div class="mt-3 pt-2.5 divide-y divide-line" style="border-top:1px solid #dddcd5;">'
            + '<div class="font-label-sm text-[11px] text-muted pb-1.5">' + (isEnRev ? 'Delivery orders' : '当日外卖订单') + '</div>'
            + dtOrders.map(function (o) {
              var itemsText = (Array.isArray(o.items) && o.items.length)
                ? o.items.map(function (g) { return (isEnRev ? g.fullName : g.name) + (g.quantity > 1 ? ' ×' + g.quantity : ''); }).join(isEnRev ? ', ' : '、')
                : (o.channel || (isEnRev ? 'Delivery' : '外卖'));
              var refunded = o.status === '已退单';
              return '<div class="flex items-start justify-between gap-2.5 py-2">'
                + '<div class="min-w-0 flex-1">'
                + '<div class="flex items-center gap-1.5"><span class="font-label-sm text-[11px] text-muted" style="font-variant-numeric:tabular-nums;">' + esc(o.time || '—') + '</span>'
                + (refunded ? '<span class="px-1.5 py-0.5 rounded bg-risk/10 text-risk font-label-sm text-[10px]">' + (isEnRev ? 'Refunded' : '已退单') + '</span>' : '')
                + '</div>'
                + '<div class="font-body-sm text-[12px] text-ink leading-snug mt-0.5">' + esc(itemsText) + '</div>'
                + '</div>'
                + '<div class="text-right shrink-0">'
                + '<div class="font-body-sm text-[12.5px] font-semibold text-ink" style="font-variant-numeric:tabular-nums;">' + (o.revenueFen != null ? fen(o.revenueFen) : '—') + '</div>'
                + (o.grossFen != null ? '<div class="font-label-sm text-[10.5px] text-muted mt-0.5" style="font-variant-numeric:tabular-nums;">' + (isEnRev ? 'Gross ' : '折前 ') + fen(o.grossFen) + '</div>' : '')
                + '</div></div>';
            }).join('')
            + '</div>'
          : '';
        deliveryTodayCard = detailCard(isEnRev ? 'Selected Day Delivery' : '当日外卖拆解', date,
          '<div class="grid grid-cols-3 gap-2">'
          + statBox(isEnRev ? 'Net rev' : '当日实收', delToday.amountFen != null ? fen(delToday.amountFen) : '—')
          + statBox(isEnRev ? 'Orders' : '有效订单', delToday.orders != null ? (isEnRev ? delToday.orders + (delToday.orders === 1 ? ' order' : ' orders') : delToday.orders + ' 单') : '—')
          + statBox(isEnRev ? 'Net rate' : '到手率', delToday.netRatePct != null ? delToday.netRatePct + '%' : '—')
          + '</div>'
          + (delToday.grossFen != null
            ? '<div class="grid grid-cols-3 gap-2 mt-2">'
              + statBox(isEnRev ? 'Gross' : '折前总额', fen(delToday.grossFen))
              + statBox(isEnRev ? 'Promo & fee' : '补贴与扣费', delToday.deductionFen != null ? fen(delToday.deductionFen) : '—')
              + statBox(isEnRev ? 'AOV' : '单均实收', delToday.aovFen != null ? fen(delToday.aovFen) : '—')
              + '</div>'
            : '')
          + dtRowsHtml);
      }
      box.innerHTML = hero + voucherCard + deliveryTodayCard + trendCard;
      syncDateLinks(date);
      return true;
    }

    var painted = paintRevDetail();
    var revFetches = [
      fetchJsonWithTimeout(uMonth, 12000).then(function (b) { if (b && b.code === 0) { st.month = b; painted = paintRevDetail() || painted; } }),
      fetchJsonWithTimeout(uSix, 12000).then(function (b) { if (b && b.code === 0) { st.six = b; painted = paintRevDetail() || painted; } }),
      fetchJsonWithTimeout(uGroupon, 12000).then(function (b) { if (b && b.code === 0) { st.groupon = b; painted = paintRevDetail() || painted; } }),
    ];
    if (uOps) revFetches.push(fetchJsonWithTimeout(uOps, 12000).then(function (b) { if (b && b.code === 0) { st.ops = b; painted = paintRevDetail() || painted; } }));
    await Promise.all(revFetches);
    if (!painted) box.innerHTML = detailEmpty('收入结构读取失败，稍后重试');
  }

  async function loadPeriodDetail() {
    var date = storeDate();
    syncDateLinks(date);
    var params = new URLSearchParams(location.search);
    var p = params.get('p') || 'dinner';
    var box = q('b1-body');
    if (!box) return;
    var cfg = {
      lunch: { label: '午市', range: '11:00–14:00', start: 11, end: 14 },
      tea: { label: '下午茶', range: '14:00–17:00', start: 14, end: 17 },
      dinner: { label: '晚市', range: '17:00–21:30', start: 17, end: 22 },
    }[p] || { label: '晚市', range: '17:00–21:30', start: 17, end: 22 };
    var url = API + '/owner/v1/owner/metrics/rhythm?date=' + encodeURIComponent(date);
    function paintPeriod(body) {
      var d = body && body.code === 0 && body.data ? body.data : {};
      var hourly = (d.hourly || []).map(function (h) { return { hour: Number(h.hour), value: Number(h.today) || 0 }; });
      if (!hourly.length) { box.innerHTML = detailEmpty('当日分时营业未接入'); return; }
      var week = (d.weekAvgHourly || []).map(function (h) { return { hour: Number(h.hour), value: Number(h.today) || 0 }; });
      var inBand = function (x) { return x.hour >= cfg.start && x.hour < cfg.end; };
      var total = hourly.reduce(function (s, x) { return s + x.value; }, 0);
      var amount = hourly.reduce(function (s, x) { return s + (inBand(x) ? x.value : 0); }, 0);
      var weekAmount = week.reduce(function (s, x) { return s + (inBand(x) ? x.value : 0); }, 0);
      var share = total ? round1(amount / total * 100) : null;
      var vs = weekAmount ? round1((amount - weekAmount) / weekAmount * 100) : null;
      var points = hourly.filter(inBand);
      var peak = points.slice().sort(function (a, b) { return b.value - a.value; })[0];
      var hero = detailHero(cfg.label + ' · ' + cfg.range, amount ? yuan0(amount) : '—',
        '占全天 ' + (share != null ? share + '%' : '—') + ' · vs 近 7 日日均 ' + (vs != null ? (vs >= 0 ? '+' : '') + vs + '%' : '—'), null, null);
      var max = Math.max.apply(null, points.map(function (x) { return x.value; }).concat([1]));
      var bars = points.map(function (x) {
        return '<div class="flex items-center gap-3"><span class="w-10 font-label-sm text-[11px] text-muted">' + String(x.hour).padStart(2, '0') + ':00</span>'
          + '<div class="flex-1 h-2 rounded-full bg-line overflow-hidden"><div class="h-full rounded-full bg-ink" style="width:' + Math.max(0, Math.min(100, Math.round(x.value / max * 100))) + '%"></div></div>'
          + '<span class="w-14 text-right font-label-sm text-[11px] text-ink font-medium" style="font-variant-numeric:tabular-nums;">' + (x.value ? yuan0(x.value) : '—') + '</span></div>';
      }).join('');
      var barsCard = detailCard('分时营收', '今日', '<div class="space-y-2.5">' + bars + '</div>');
      var gapCard = detailCard('时段效率', '未接入', '<p class="font-label-sm text-[11px] text-muted leading-relaxed">订单量、客单价、桌均、翻台率、菜品结构未接入。</p>');
      var veno = amount
        ? cfg.label + '实收 ' + yuan0(amount) + '，占全天 ' + (share != null ? share + '%' : '—')
          + (vs != null ? '，较近 7 日日均 ' + (vs >= 0 ? '+' : '') + vs + '%' : '')
          + (peak && peak.value ? '。峰值 ' + String(peak.hour).padStart(2, '0') + ':00 ' + yuan0(peak.value) : '')
          + '。订单量、客单价与翻台率未接入。'
        : '该时段今日无营收记录。';
      box.innerHTML = hero + barsCard + gapCard + venoCard(veno);
      syncDateLinks(date);
    }
    await swrFetchJson(url, paintPeriod, function () {
      box.innerHTML = detailEmpty('分时数据读取失败，稍后重试');
    });
  }

  async function loadCostDetail() {
    var date = storeDate();
    syncDateLinks(date);
    var params = new URLSearchParams(location.search);
    var c = params.get('c') || 'raw';
    var box = q('f1-body');
    if (!box) return;
    var url = API + '/owner/v1/owner/finance/monthly';
    function paintCost(body) {
      var d = body && body.code === 0 && body.data ? body.data : {};
      var months = (d.months || []).filter(function (m) { return m && m.total_cost_fen != null; });
      if (!months.length) { box.innerHTML = detailEmpty('固定成本月度数据未上传'); return; }
      var latest = months[months.length - 1];
      var prev = months.length > 1 ? months[months.length - 2] : null;
      var cfg = {
        raw: { label: '原料耗用', field: 'raw_materials_fen' },
        wages: { label: '工资', field: 'wages_fen' },
        rent: { label: '房租', field: 'rent_fen' },
        utilities: { label: '水电物业', field: 'utilities_fen' },
        marketing: { label: '营销推广', field: 'marketing_fen' },
      }[c] || { label: '原料耗用', field: 'raw_materials_fen' };
      var amount = latest[cfg.field];
      var share = amount != null && latest.total_cost_fen ? round1(amount / latest.total_cost_fen * 100) : null;
      var prevAmount = prev ? prev[cfg.field] : null;
      var mom = amount != null && prevAmount ? round1((amount - prevAmount) / prevAmount * 100) : null;
      var monthText = String(latest.month || '').split('-');
      var mHead = monthText.length === 2 ? monthText[0] + '年' + Number(monthText[1]) + '月' : (latest.month || '—');
      var monthEl = document.querySelector('[data-date-month]');
      if (monthEl) monthEl.textContent = mHead;
      var hero = detailHero(cfg.label, amount != null ? yuan0(amount) : '—',
        mHead + ' · 占总成本 ' + (share != null ? share + '%' : '—'),
        mom != null ? '较上月 ' + (mom >= 0 ? '+' : '') + mom + '%' : '较上月 —',
        mom == null ? 'text-muted' : (mom >= 0 ? 'text-risk' : 'text-green'));
      var series = months.slice(-6).map(function (m) {
        return { label: monthLabel(m.month), value: m[cfg.field] };
      });
      var max = Math.max.apply(null, series.map(function (x) { return x.value || 0; }).concat([1]));
      var trendBody = series.map(function (x) {
        var barPct = x.value != null ? Math.max(0, Math.min(100, Math.round(x.value / max * 100))) : 0;
        return '<div class="flex items-center gap-3 py-2"><span class="w-10 font-label-sm text-[11px] text-muted">' + esc(x.label) + '</span>'
          + '<div class="flex-1 h-2 rounded-full bg-line overflow-hidden"><div class="h-full rounded-full bg-ink" style="width:' + barPct + '%"></div></div>'
          + '<span class="w-16 text-right font-label-sm text-[11px] text-ink font-medium" style="font-variant-numeric:tabular-nums;">' + (x.value != null ? yuan0(x.value) : '—') + '</span></div>';
      }).join('');
      var contextBody = '<div class="space-y-3">'
        + '<div class="flex items-center justify-between"><span class="font-label-sm text-[12px] text-muted">实收</span><span class="font-headline text-[16px] text-ink font-semibold">' + (latest.revenue_fen != null ? yuan0(latest.revenue_fen) : '—') + '</span></div>'
        + '<div class="flex items-center justify-between"><span class="font-label-sm text-[12px] text-muted">总成本</span><span class="font-headline text-[16px] text-ink font-semibold">' + yuan0(latest.total_cost_fen) + '</span></div>'
        + '<div class="flex items-center justify-between"><span class="font-label-sm text-[12px] text-muted">净利</span><span class="font-headline text-[16px] ' + ((latest.net_profit_fen || 0) >= 0 ? 'text-green' : 'text-risk') + ' font-semibold">' + (latest.net_profit_fen != null ? yuan0(latest.net_profit_fen) : '—') + '</span></div>'
        + '<p class="font-label-sm text-[11px] text-muted">最近月度 ' + esc(mHead) + '；科目明细、供应商与单价未接入。</p></div>';
      box.innerHTML = hero + detailCard('近 6 个月', '月度', trendBody) + detailCard('当月经营', mHead, contextBody);
    }
    await swrFetchJson(url, paintCost, function () {
      box.innerHTML = detailEmpty('固定成本月度数据读取失败');
    });
  }

  function monthHead(month) {
    var m = /^(\d{4})-(\d{2})$/.exec(String(month || ''));
    return m ? m[1] + '年' + Number(m[2]) + '月' : String(month || '—');
  }
  function monthEn(month) {
    var m = /^(\d{4})-(\d{2})$/.exec(String(month || ''));
    if (!m) return String(month || '—');
    return ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][Number(m[2]) - 1] + ' ' + m[1];
  }

  var FINANCE_SOURCE_LABEL = { actual: '实际', ledger: '账本', pos: '实时', estimate: '估算', avg: '均值', carry: '沿用', missing: '缺' };
  var FINANCE_SOURCE_TONE = {
    actual: 'bg-cream text-muted',
    ledger: 'bg-cream text-muted',
    pos: 'bg-green/10 text-green',
    estimate: 'bg-gold/15 text-gold',
    avg: 'bg-gold/15 text-gold',
    carry: 'bg-cream text-muted',
    missing: 'bg-risk/10 text-risk'
  };
  function sourceBadge(source) {
    var label = FINANCE_SOURCE_LABEL[source];
    if (!label || source === 'actual') return '';
    var tone = FINANCE_SOURCE_TONE[source] || 'bg-cream text-muted';
    return '<span class="ml-1 px-1 py-[1px] rounded-[4px] text-[9px] font-medium align-middle ' + tone + '">' + label + '</span>';
  }

  async function loadFinanceOverview() {
    var box = q('g-body');
    if (!box) return;
    var uV2 = API + '/owner/v1/owner/finance/monthly-v2';
    var uLegacy = API + '/owner/v1/owner/finance/monthly';
    var paintFinanceOverview = function (body) {
      var d = body && body.code === 0 && body.data ? body.data : {};
      var months = (d.months || []).filter(function (m) { return m && (m.total_cost_fen != null || m.revenue_fen != null); });
      if (!months.length) {
        box.innerHTML = detailEmpty('固定成本月度数据未上传，财务页暂不可用');
        return;
      }
      var want = new URLSearchParams(location.search).get('m');
      var latest = months.filter(function (m) { return m.month === want; })[0] || d.latest || months[months.length - 1];
      var idx = -1;
      for (var i = 0; i < months.length; i += 1) if (months[i].month === latest.month) idx = i;
      var prev = idx > 0 ? months[idx - 1] : null;
      var revenue = latest.revenue_fen;
      var cost = latest.total_cost_fen;
      var net = latest.net_profit_fen;
      var margin = revenue ? round1(net / revenue * 100) : null;
      var prevMargin = prev && prev.revenue_fen ? round1(prev.net_profit_fen / prev.revenue_fen * 100) : null;
      var revenuePct = prev && prev.revenue_fen && revenue != null ? round1((revenue - prev.revenue_fen) / prev.revenue_fen * 100) : null;
      var revenuePctLabel = '收入环比';
      var revenuePrevLabel = '对比 ' + (prev ? monthHead(prev.month) : '上月');
      var sameSp = latest.same_period;
      if (sameSp && sameSp.pct != null) {
        revenuePct = round1(sameSp.pct * 100);
        revenuePctLabel = '收入环比 · 同期';
        revenuePrevLabel = '对比 ' + monthHead(sameSp.prev_month) + ' 1–' + sameSp.days + ' 日';
      }
      var monthEl = document.querySelector('[data-date-month]');
      if (monthEl) monthEl.textContent = monthHead(latest.month);

      var chips = months.slice(-6).map(function (m) {
        var active = m.month === latest.month;
        return '<a href="01g-财务总览-手机.html?m=' + encodeURIComponent(m.month) + '" class="snap-start shrink-0 px-3 py-1.5 rounded-full font-label-sm text-[11.5px] ' + (active ? 'bg-ink text-on-primary' : 'bg-paper text-muted') + '" style="' + (active ? '' : 'box-shadow:0 0 0 1px #dddcd5;') + '">' + monthHead(m.month) + '</a>';
      }).join('');

      var isCurrent = latest.is_current === true;
      var isEstimate = latest.is_estimate === true;
      var deltaText = prevMargin != null && margin != null ? (margin - prevMargin > 0 ? '+' : '') + round1(margin - prevMargin) + 'pt 净利率' : null;
      var hero = detailHero(isCurrent ? '本月经营' : '经营利润', money0(net),
        monthHead(latest.month) + ' · 营业实收 ' + money0(revenue)
          + (isCurrent ? ' · 截至今日' : ' · 净利率 ' + (margin != null ? margin + '%' : '—'))
          + (isEstimate ? ' · 成本含估算' : '')
          + (isCurrent && latest.prorated ? ' · 按 ' + latest.proration_days + ' 天折算' : ''),
        deltaText,
        margin == null || prevMargin == null ? 'text-muted' : (margin >= prevMargin ? 'text-green' : 'text-risk'));

      var revenueSource = (latest.sources || {}).revenue;
      var kpis = '<div class="grid grid-cols-2 gap-3">'
        + [
          ['营业实收', money0(revenue), revenueSource === 'pos' ? 'POS 实时累计 · 截至今日' : 'Tevo_Cost 账本实收'],
          ['总成本', money0(cost), '原料 + 人力 + 场地 + 营销' + (isEstimate ? ' · 含估算' : '')],
          ['净利率', margin != null ? margin + '%' : '—', '经营利润 ÷ 营业实收' + (isEstimate ? ' · 估算' : '')],
          [revenuePctLabel, revenuePct != null ? (revenuePct > 0 ? '+' : '') + revenuePct + '%' : '—', revenuePrevLabel]
        ].map(function (x) {
          return '<section class="owner-card rounded-[22px] p-4"><div class="kpi-well-label">' + x[0] + '</div>'
            + '<div class="mt-1.5 font-headline text-[21px] font-semibold text-ink tracking-tight" style="font-variant-numeric:tabular-nums;">' + x[1] + '</div>'
            + '<div class="font-label-sm text-[10.5px] text-muted mt-1 truncate">' + x[2] + '</div></section>';
        }).join('') + '</div>';

      var items = [
        ['原料耗用', latest.raw_materials_fen, 'raw', 'raw_materials_fen'],
        ['工资', latest.wages_fen, 'wages', 'wages_fen'],
        ['房租', latest.rent_fen, 'rent', 'rent_fen'],
        ['水电物业', latest.utilities_fen, 'utilities', 'utilities_fen'],
        ['营销推广', latest.marketing_fen, 'marketing', 'marketing_fen']
      ];
      var costBody = items.map(function (it) {
        var pct = revenue && typeof it[1] === 'number' ? Math.max(0, Math.min(100, Math.round(it[1] / revenue * 100))) : 0;
        var share = revenue && typeof it[1] === 'number' ? Math.round(it[1] / revenue * 100) + '%' : '—';
        var src = (latest.sources || {})[it[3]];
        return '<a href="01f1-成本明细-手机.html?c=' + it[2] + '" class="flex items-center gap-2 py-2.5 active:opacity-60" style="box-shadow:inset 0 -1px 0 #dddcd5;">'
          + '<span class="w-[76px] shrink-0 font-label-sm text-[11.5px] text-muted">' + it[0] + sourceBadge(src) + '</span>'
          + '<div class="flex-1 h-2 rounded-full bg-line overflow-hidden"><div class="h-full rounded-full ' + (it[2] === 'marketing' ? 'bg-gold/60' : 'bg-ink/35') + '" style="width:' + pct + '%"></div></div>'
          + '<span class="w-14 text-right font-headline text-[12px] text-ink" style="font-variant-numeric:tabular-nums;">' + money0(it[1]) + '</span>'
          + '<span class="w-9 text-right font-label-sm text-[10.5px] text-muted">' + share + '</span></a>';
      }).join('');

      var trendBody = months.slice(-6).map(function (m) {
        var active = m.month === latest.month;
        return '<a href="01g-财务总览-手机.html?m=' + encodeURIComponent(m.month) + '" class="flex items-center justify-between py-2.5 active:opacity-60" style="box-shadow:inset 0 -1px 0 #dddcd5;' + (active ? 'background:#f4f3f1;' : '') + '">'
          + '<div class="min-w-0"><div class="font-body-sm text-[13px] text-ink' + (active ? ' font-semibold' : '') + '">' + monthHead(m.month) + '</div>'
          + '<div class="font-label-sm text-[10.5px] text-muted mt-0.5">实收 ' + money0(m.revenue_fen) + ' · 总成本 ' + money0(m.total_cost_fen) + (m.is_estimate ? ' · 含估算' : '') + '</div></div>'
          + '<div class="text-right shrink-0"><div class="font-headline text-[13px] ' + ((m.net_profit_fen || 0) >= 0 ? 'text-green' : 'text-risk') + '" style="font-variant-numeric:tabular-nums;">' + money0(m.net_profit_fen) + '</div>'
          + '<div class="font-label-sm text-[10.5px] text-muted mt-0.5">经营利润</div></div></a>';
      }).join('');

      var links = '<div class="grid grid-cols-2 gap-2.5">'
        + [['收入结构', '01d-收入结构-手机.html'], ['收入构成', '01d1-收入构成-手机.html'], ['渠道详情', '01c1-渠道详情-手机.html'], ['成本明细', '01f1-成本明细-手机.html']]
          .map(function (l) {
            return '<a href="' + l[1] + '" class="rounded-[18px] bg-cream/70 px-4 py-3 flex items-center justify-between active:scale-[0.98] transition-transform"><span class="font-label-md text-[13px] text-ink font-medium">' + l[0] + '</span><span class="material-symbols-outlined text-muted text-[16px]">chevron_right</span></a>';
          }).join('') + '</div>';

      var qrNoteCard = '';
      if (latest.unrecorded_qr_fen > 0) {
        var isEnMonth = window.TOS_LANG === 'en';
        var qrMonthAsk = isEnMonth
          ? ('In ' + latest.month + ', there was ' + fen(latest.unrecorded_qr_fen) + ' (' + (latest.unrecorded_qr_count || 0)
            + ' entries) in unrecorded Meituan QR standee revenue, currently excluded from operating profit. I want to confirm roughly what items were sold so you can estimate the gross profit using SOP recipe costs.')
          : (monthHead(latest.month) + '有未建单的美团台卡收款 ' + fen(latest.unrecorded_qr_fen) + '（' + (latest.unrecorded_qr_count || 0)
            + ' 笔），这部分还没计入经营利润。我想跟你核对一下大概卖了哪些产品，帮我按 SOP 配方成本测算这部分毛利。');
        qrNoteCard = '<section class="rounded-[24px] p-4 bg-paper" style="box-shadow:0 0 0 1px rgba(168,135,74,.4), 0 8px 24px -6px rgba(26,34,56,.04);">'
          + '<div class="flex items-center justify-between gap-2">'
          + '<div class="flex items-center gap-1.5 font-title-md text-[14px] font-semibold text-ink"><span class="w-2 h-2 rounded-full" style="background:#3d5a80"></span><span>另有未建单台卡收款 ' + money0(latest.unrecorded_qr_fen) + '</span></div>'
          + '<span class="px-2 py-0.5 rounded-[5px] bg-cream text-muted font-label-sm text-[10.5px]">' + (latest.unrecorded_qr_count || 0) + ' 笔 · 未计入净利</span></div>'
          + '<p class="font-body-sm text-[12px] text-muted leading-relaxed mt-2">这部分美团收款码进账无 POS 点单 SKU 与专项原料成本明细，按严谨口径暂未计入上方经营利润。</p>'
          + '<a href="02-Veno工作台-手机.html?new=1&auto=1' + (isEnMonth ? '&lang=en' : '') + '&ask=' + encodeURIComponent(qrMonthAsk) + '" class="mt-3 flex items-center justify-center gap-1.5 rounded-full h-9 text-on-primary font-label-md text-[12.5px] font-semibold active:scale-[0.98] transition-transform" style="background:#a8874a;text-decoration:none;">跟 Veno 确认所售产品测算毛利 →</a>'
          + '</section>';
      }

      box.innerHTML = '<div class="flex gap-2 overflow-x-auto -mx-5 px-5 pb-1 snap-x snap-mandatory" style="scrollbar-width:none;-webkit-overflow-scrolling:touch">' + chips + '</div>'
        + hero + kpis + qrNoteCard
        + detailCard('成本构成', monthHead(latest.month), costBody)
        + detailCard('近 6 个月', '实收 · 成本 · 利润', trendBody)
        + detailCard('关联明细', '继续下钻', links);
    };
    var cachedFin = swrRead(uV2) || swrRead(uLegacy);
    var paintedCache = false;
    if (cachedFin && cachedFin.code === 0) {
      paintFinanceOverview(cachedFin);
      paintedCache = true;
    }
    var body = await fetchJsonWithTimeout(uV2, 12000);
    if (!body || body.code !== 0) {
      body = await fetchJsonWithTimeout(uLegacy, 12000);
    }
    if (!body) {
      if (!paintedCache) box.innerHTML = detailEmpty('财务月度数据读取失败，稍后重试');
      return;
    }
    paintFinanceOverview(body);
  }

  async function loadTodoList() {
    var date = storeDate();
    syncDateLinks(date);
    var box = q('e-body');
    if (!box) return;
    var urls = [
      API + '/owner/v1/owner/store/today?date=' + encodeURIComponent(date),
      API + '/owner/v1/owner/operations/today?date=' + encodeURIComponent(date),
    ];
    await swrFetchUrls(urls, function (bodies) {
      var storeBody = bodies[0];
      var opsBody = bodies[1];
      var store = (storeBody && storeBody.code === 0 && storeBody.data) || {};
      var ops = (opsBody && opsBody.code === 0 && opsBody.data) || {};
      var todos = store.todos || [];
      var risks = store.risks || [];
      var advice = ops.venoAdvice || [];
      var calendar = ops.calendar || { activities: [], tasks: [] };
      var total = todos.length;
      var hero = detailHero('今日待办', total + ' 项', '缺货 / 考勤 / 巡检 / 评价 / 采购');
      var pendingItems = (store.purchase && store.purchase.pendingItems) || [];
    function pendingRow(it) {
      var key = it.orderNo || it.recordId;
      var inner = '<div class="min-w-0"><div class="font-body-sm text-[12.5px] text-ink truncate">' + esc(it.supplier || '未填供应商') + (it.orderNo ? ' · ' + esc(it.orderNo) : '') + '</div>'
        + '<div class="font-label-sm text-[11px] text-muted mt-0.5 truncate">' + esc([String(it.date || '').slice(5), it.status, it.summary].filter(Boolean).join(' · ')) + '</div></div>'
        + '<div class="flex items-center gap-1 shrink-0"><span class="font-headline text-[13px] text-ink" style="font-variant-numeric:tabular-nums;">' + (it.amountFen > 0 ? fen(it.amountFen) : '金额待补') + '</span>'
        + (key ? '<span class="material-symbols-outlined text-[16px] text-muted">chevron_right</span>' : '') + '</div>';
      var style = 'box-shadow:inset 0 -1px 0 #dddcd5;';
      if (!key) return '<div class="flex items-center justify-between gap-3 py-2.5 pl-3.5" style="' + style + '">' + inner + '</div>';
      return '<a href="01e1-报货单详情-手机.html?doc=' + encodeURIComponent(key) + '&date=' + encodeURIComponent(it.date || date) + '" class="flex items-center justify-between gap-3 py-2.5 pl-3.5 active:opacity-60" style="' + style + '">' + inner + '</a>';
    }
    var todoBody = todos.length ? todos.map(function (t) {
      var isPurchase = t.type === 'purchase_confirm';
      var first = isPurchase && pendingItems.length && (pendingItems[0].orderNo || pendingItems[0].recordId) ? pendingItems[0] : null;
      var action = first
        ? '<a href="01e1-报货单详情-手机.html?doc=' + encodeURIComponent(first.orderNo || first.recordId) + '&date=' + encodeURIComponent(first.date || date) + '" class="font-label-sm text-[11px] font-medium" style="color:#8a6a2f">查看 ›</a>'
        : (isPurchase ? '<span class="font-label-sm text-[11px] text-muted">明细未接入</span>'
          : '<a href="' + esc(t.link || '#') + '" class="font-label-sm text-[11px] font-medium" style="color:#8a6a2f">查看 ›</a>');
      var note = t.detail || ((t.names && t.names.length) ? t.names.join('、') : '');
      var html = '<div class="flex items-center justify-between py-3" style="box-shadow:inset 0 -1px 0 #dddcd5;">'
        + '<div class="min-w-0"><div class="font-body-sm text-body-sm text-ink font-medium">' + esc(t.title) + ' ' + (t.count != null ? t.count : '') + esc(t.unit || '') + '</div>'
        + (note ? '<div class="font-label-sm text-[11px] text-muted mt-0.5 truncate">' + esc(note) + '</div>' : '') + '</div>'
        + '<div class="shrink-0 ml-3">' + action + '</div></div>';
      if (isPurchase && pendingItems.length) html += pendingItems.map(pendingRow).join('');
      return html;
    }).join('') : '<p class="font-body-sm text-[13px] text-muted">今天暂未识别到异常</p>';
    var todoCard = detailCard('待处理', date, todoBody);
    var riskBody = risks.length ? risks.map(function (r) {
      var dot = r.level === 'high' ? 'bg-risk' : 'bg-gold';
      return '<div class="flex items-center justify-between py-2.5" style="box-shadow:inset 0 -1px 0 #dddcd5;">'
        + '<div class="flex items-center gap-2 min-w-0"><span class="w-2 h-2 rounded-full ' + dot + ' shrink-0"></span>'
        + '<span class="font-body-sm text-[13px] text-ink truncate">' + esc(r.title) + '</span></div>'
        + '<span class="font-label-sm text-[11px] text-muted shrink-0 ml-3">' + esc(r.detail || '') + '</span></div>';
    }).join('') : '<p class="font-body-sm text-[13px] text-muted">暂无风险项</p>';
    var riskCard = detailCard('风险', risks.length + ' 条', riskBody);
    var adviceBody = advice.length ? advice.map(function (a, i) {
      return '<div class="flex items-start gap-2.5 py-2.5" style="box-shadow:inset 0 -1px 0 #dddcd5;">'
        + '<span class="font-label-sm text-[11px] text-muted mt-0.5">' + String(i + 1).padStart(2, '0') + '</span>'
        + '<p class="font-body-sm text-body-sm text-ink leading-relaxed">' + esc(a.text) + '</p></div>';
    }).join('') : '<p class="font-body-sm text-[13px] text-muted">暂无真实运营建议</p>';
    var adviceCard = detailCard('运营建议', advice.length + ' 条', adviceBody);
    var calRows = [];
    (calendar.activities || []).forEach(function (a) { calRows.push({ date: a.date, title: a.title, kind: '活动', status: a.status }); });
    (calendar.tasks || []).forEach(function (t) { calRows.push({ date: t.due, title: t.title, kind: '任务', status: t.status }); });
    calRows = calRows.filter(function (r) { return r.date && r.title; }).slice(0, 8);
    var calBody = calRows.length ? calRows.map(function (r) {
      return '<div class="flex items-center justify-between py-2.5" style="box-shadow:inset 0 -1px 0 #dddcd5;">'
        + '<div class="min-w-0"><div class="font-body-sm text-[13px] text-ink truncate">' + esc(r.title) + '</div>'
        + '<div class="font-label-sm text-[11px] text-muted mt-0.5">' + esc(r.kind) + ' · ' + esc(r.status || '—') + '</div></div>'
        + '<span class="font-label-sm text-[11px] text-muted shrink-0 ml-3">' + esc(String(r.date).slice(5)) + '</span></div>';
    }).join('') : '<p class="font-body-sm text-[13px] text-muted">近期无已排期活动或任务</p>';
    var calCard = detailCard('近期排期', '活动 / 任务', calBody);
    var veno = '今日共 ' + total + ' 项待处理，风险 ' + risks.length + ' 条、运营建议 ' + advice.length + ' 条。'
      + (pendingItems.length ? '待确认报货单 ' + pendingItems.length + ' 张已列出；' : '')
      + '活动/任务来自经营日历。';
    box.innerHTML = hero + todoCard + riskCard + adviceCard + calCard + venoCard(veno);
    syncDateLinks(date);
    }, function () {
      box.innerHTML = detailEmpty('待办读取失败，稍后重试');
    }, { canPaintCached: function (arr) { return Boolean(arr[0] || arr[1]); } });
  }

  function monthHeading(month) {
    var parts = String(month || '').split('-');
    return parts.length === 2 ? parts[0] + '年' + Number(parts[1]) + '月' : (month || '—');
  }

  function distBody(dist) {
    if (!dist || !dist.length) return '<p class="font-label-sm text-[11px] text-muted">客单价分布未接入。</p>';
    return dist.map(function (d) {
      return '<div class="flex items-center gap-3 py-2"><span class="w-20 font-label-sm text-[11px] text-muted">' + esc(d.label) + '</span>'
        + '<div class="flex-1 h-2 rounded-full bg-line overflow-hidden"><div class="h-full rounded-full bg-ink" style="width:' + (d.pct || 0) + '%"></div></div>'
        + '<span class="w-12 text-right font-label-sm text-[11px] text-ink">' + (d.pct != null ? d.pct + '%' : '—') + '</span></div>';
    }).join('');
  }

  function bindExactTap(box) {
    if (!box || box.__exactTap) return;
    box.__exactTap = true;
    box.addEventListener('click', function (ev) {
      var target = ev.target;
      if (!target || !target.closest) return;
      var bar = target.closest('[data-bar-note]');
      if (bar) {
        var note = box.querySelector('.rev7-note');
        var wrap = box.querySelector('.rev7-bars');
        var def = note ? (note.getAttribute('data-default') || '') : '';
        var text = bar.getAttribute('data-bar-note');
        var active = note ? note.textContent === text : false;
        if (note) {
          note.textContent = active ? def : text;
          note.style.color = active ? '' : '#1a2238';
          note.style.fontWeight = active ? '' : '600';
        }
        if (wrap) {
          var cols = wrap.querySelectorAll('.rev7-bar');
          for (var i = 0; i < cols.length; i += 1) {
            var fill = cols[i].querySelector('.rev7-bar-fill');
            if (!fill) continue;
            if (!active && cols[i] === bar) {
              fill.style.background = '#1a2238';
            } else {
              fill.style.background = cols[i].getAttribute('data-today') === '1' ? '#1a2238' : 'rgba(26,34,56,.12)';
            }
          }
        }
        return;
      }
      var abar = target.closest('[data-abar]');
      if (abar) {
        var awrap = abar.closest('[data-aov-bars]');
        if (!awrap) return;
        var abars = awrap.querySelectorAll('[data-abar]');
        var anote = box.querySelector('.abar-note');
        var acur = Number(awrap.getAttribute('data-sel'));
        var aidx = Number(abar.getAttribute('data-abar'));
        var atoday = -1;
        for (var au = 0; au < abars.length; au += 1) {
          if (abars[au].getAttribute('data-today') === '1') atoday = au;
        }
        var anext = aidx === acur ? (atoday >= 0 ? atoday : aidx) : aidx;
        awrap.setAttribute('data-sel', String(anext));
        for (var av = 0; av < abars.length; av += 1) {
          var afill = abars[av].querySelector('.abar-fill');
          var albl = abars[av].querySelector('.abar-label');
          var aon = av === anext;
          var aIsToday = abars[av].getAttribute('data-today') === '1';
          if (afill) {
            afill.style.width = aon ? '78%' : '64%';
            afill.style.background = aon ? '#1a2238' : (aIsToday ? 'rgba(26,34,56,.22)' : 'rgba(26,34,56,.12)');
            afill.style.boxShadow = aon ? '0 4px 12px rgba(26,34,56,.25)' : 'none';
          }
          if (albl) albl.style.display = aon ? 'block' : 'none';
        }
        if (anote) {
          var adef = anote.getAttribute('data-default') || '';
          anote.textContent = anext === atoday ? adef
            : abars[anext].getAttribute('data-day') + ' · 客单 ' + abars[anext].getAttribute('data-aov-text');
          anote.style.color = anext === atoday ? '' : '#1a2238';
          anote.style.fontWeight = anext === atoday ? '' : '600';
        }
        return;
      }
      var mbar = target.closest('[data-mbar]');
      if (mbar) {
        var mwrap = mbar.closest('[data-margin-bars]');
        if (!mwrap) return;
        var bars = mwrap.querySelectorAll('[data-mbar]');
        var note = box.querySelector('.mbar-note');
        var cur = Number(mwrap.getAttribute('data-sel'));
        var idx = Number(mbar.getAttribute('data-mbar'));
        var todayIdx = -1;
        for (var t = 0; t < bars.length; t += 1) {
          if (bars[t].getAttribute('data-today') === '1') todayIdx = t;
        }
        var next = idx === cur ? (todayIdx >= 0 ? todayIdx : idx) : idx;
        mwrap.setAttribute('data-sel', String(next));
        for (var j = 0; j < bars.length; j += 1) {
          var fill = bars[j].querySelector('.mbar-fill');
          var lbl = bars[j].querySelector('.mbar-label');
          var on = j === next;
          var isTodayBar = bars[j].getAttribute('data-today') === '1';
          if (fill) {
            fill.style.width = on ? '78%' : '64%';
            fill.style.background = on ? '#1a2238' : (isTodayBar ? 'rgba(26,34,56,.22)' : 'rgba(26,34,56,.12)');
            fill.style.boxShadow = on ? '0 4px 12px rgba(26,34,56,.25)' : 'none';
          }
          if (lbl) lbl.style.display = on ? 'block' : 'none';
        }
        if (note) {
          var def = note.getAttribute('data-default') || '';
          note.textContent = next === todayIdx ? def
            : bars[next].getAttribute('data-day') + ' · 毛利率 ' + bars[next].getAttribute('data-pct') + '%';
          note.style.color = next === todayIdx ? '' : '#1a2238';
          note.style.fontWeight = next === todayIdx ? '' : '600';
        }
        return;
      }
      var hbar = target.closest('[data-hbar]');
      if (hbar) {
        var hwrap = hbar.closest('[data-hour-bars]');
        if (!hwrap) return;
        var hbars = hwrap.querySelectorAll('[data-hbar]');
        var hnote = box.querySelector('.hbar-note');
        var hcur = Number(hwrap.getAttribute('data-sel'));
        var hpeak = Number(hwrap.getAttribute('data-peak'));
        var hidx = 0;
        for (var q = 0; q < hbars.length; q += 1) {
          if (hbars[q] === hbar) hidx = q;
        }
        var hnext = hidx === hcur ? hpeak : hidx;
        hwrap.setAttribute('data-sel', String(hnext));
        for (var r = 0; r < hbars.length; r += 1) {
          var hfill = hbars[r].querySelector('.hbar-fill');
          var hlbl = hbars[r].querySelector('.hbar-label');
          var hon = r === hnext;
          if (hfill) {
            hfill.style.width = hon ? '78%' : '64%';
            hfill.style.background = hon ? '#1a2238' : 'rgba(26,34,56,.12)';
            hfill.style.boxShadow = hon ? '0 4px 12px rgba(26,34,56,.25)' : 'none';
          }
          if (hlbl) hlbl.style.display = hon ? 'block' : 'none';
        }
        if (hnote) {
          var hdef = hnote.getAttribute('data-default') || '';
          hnote.textContent = hnext === hpeak ? hdef
            : hbar.getAttribute('data-hbar') + ' 时 · ' + hbar.getAttribute('data-count') + ' 单';
          hnote.style.color = hnext === hpeak ? '' : '#1a2238';
          hnote.style.fontWeight = hnext === hpeak ? '' : '600';
        }
        return;
      }
      var obar = target.closest('[data-obar]');
      if (obar) {
        var owrap = obar.closest('[data-order-bars]');
        if (!owrap) return;
        var obars = owrap.querySelectorAll('[data-obar]');
        var onote = box.querySelector('.obar-note');
        var ocur = Number(owrap.getAttribute('data-sel'));
        var oidx = Number(obar.getAttribute('data-obar'));
        var otoday = -1;
        for (var o = 0; o < obars.length; o += 1) {
          if (obars[o].getAttribute('data-today') === '1') otoday = o;
        }
        var onext = oidx === ocur ? (otoday >= 0 ? otoday : oidx) : oidx;
        owrap.setAttribute('data-sel', String(onext));
        for (var p = 0; p < obars.length; p += 1) {
          var ofill = obars[p].querySelector('.obar-fill');
          var olbl = obars[p].querySelector('.obar-label');
          var oon = p === onext;
          var isTodayBarO = obars[p].getAttribute('data-today') === '1';
          if (ofill) {
            ofill.style.width = oon ? '78%' : '64%';
            ofill.style.background = oon ? '#1a2238' : (isTodayBarO ? 'rgba(26,34,56,.22)' : 'rgba(26,34,56,.12)');
            ofill.style.boxShadow = oon ? '0 4px 12px rgba(26,34,56,.25)' : 'none';
          }
          if (olbl) olbl.style.display = oon ? 'block' : 'none';
        }
        if (onote) {
          var odef = onote.getAttribute('data-default') || '';
          var orev = obars[onext].getAttribute('data-rev');
          onote.textContent = onext === otoday ? odef
            : obars[onext].getAttribute('data-day') + ' · ' + obars[onext].getAttribute('data-orders') + ' 单'
              + (orev ? ' · 实收 ' + yuan0(Number(orev)) : '');
          onote.style.color = onext === otoday ? '' : '#1a2238';
          onote.style.fontWeight = onext === otoday ? '' : '600';
        }
        return;
      }
      var el = target.closest('[data-exact]');
      if (!el) return;
      var on = el.getAttribute('data-on') === '1';
      el.textContent = on ? el.getAttribute('data-short') : el.getAttribute('data-exact');
      el.setAttribute('data-on', on ? '0' : '1');
    });
  }

  // 订单明细主行文案：菜名×数量；超过 max 个用「等 N 件」收尾。
  // 餐具、打包袋这类备注行不算菜品，直接剔除，避免抢占菜名位置。
  function orderGoodsText(goods, max) {
    var NOISE = /餐具|打包盒|打包袋|吸管|湿巾|牙签|多点不送|根据餐量/;
    var arr = (Array.isArray(goods) ? goods : []).filter(function (g) {
      return g && g.name && !NOISE.test(String(g.name));
    });
    if (!arr.length) return '';
    var n = max || 4;
    var parts = arr.slice(0, n).map(function (g) {
      return String(g && g.name || '') + (g && g.quantity ? '×' + g.quantity : '');
    }).filter(Boolean);
    if (!parts.length) return '';
    return parts.join('、') + (arr.length > n ? ' 等 ' + arr.length + ' 件' : '');
  }

  // 今日订单子页：完整流水 + 渠道筛选。
  var OT_STATE = { rows: [], total: 0, k: {}, filter: '全部', updatedAt: null };

  function otAmount(fenVal) {
    if (typeof fenVal !== 'number' || !isFinite(fenVal)) return '—';
    return fenVal < 0 ? '−' + fen(Math.abs(fenVal)) : fen(fenVal);
  }

  function otClock(iso) {
    if (!iso) return '';
    var d = new Date(iso);
    if (isNaN(d.getTime())) return '';
    return String(new Date(d.getTime() + 8 * 3600e3).toISOString().slice(11, 16));
  }

  function otHourOf(row) {
    var s = String(row && row.createdAt || '');
    var m = /(\d{2}):\d{2}/.exec(s.slice(11));
    return m ? m[1] : '';
  }

  function otStat(label, value) {
    return '<div class="bento-well kpi-well px-2.5 py-2.5"><div class="kpi-well-label">' + esc(label) + '</div>'
      + '<div class="kpi-well-val">' + esc(value) + '</div></div>';
  }

  function orderFullRow(r) {
    var goods = orderGoodsText(r.goods, 4);
    var refund = r.status === '已退单';
    var mainText = goods || (refund ? '退单 · 无菜品明细' : (r.id || '—'));
    var id = r.id ? '#' + String(r.id).slice(-6) : '';
    var statusTone = refund ? 'background:rgba(155,75,56,.1);color:#9b4b38;' : 'background:rgba(63,98,84,.1);color:#3f6254;';
    var giftFen = Number(r.storedValueGiftFen) || 0;
    var rightSub = '';
    if (giftFen > 0 && !refund) {
      rightSub = '<div class="font-label-sm text-[9px] mt-0.5" style="color:#7b5b22;">扣赠金 ' + fen(giftFen) + '</div>';
    } else if (r.discountFen && !refund) {
      rightSub = '<div class="font-label-sm text-[9px] text-muted mt-0.5">省 ' + fen(Math.abs(r.discountFen)) + '</div>';
    }
    return '<div class="flex gap-3 py-3" style="box-shadow:inset 0 -1px 0 #dddcd5;">'
      + '<div class="w-10 shrink-0 pt-0.5">'
      + '<div class="font-headline text-[12.5px] font-semibold text-ink" style="font-variant-numeric:tabular-nums;">' + esc(r.createdAt ? String(r.createdAt).slice(11, 16) : '—') + '</div>'
      + '<div class="font-label-sm text-[9px] text-muted mt-0.5">' + (r.prepMinutes != null ? r.prepMinutes + ' 分' : '') + '</div></div>'
      + '<div class="min-w-0 flex-1">'
      + '<div class="font-body-sm text-[12.5px] text-ink font-medium leading-snug" style="display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden;">' + esc(mainText) + '</div>'
      + '<div class="flex items-center gap-1.5 mt-1.5 flex-wrap">'
      + (r.channel ? '<span class="px-1.5 py-0.5 rounded-[5px] bg-cream font-label-sm text-[9.5px] text-muted">' + esc(r.channel) + '</span>' : '')
      + '<span class="px-1.5 py-0.5 rounded-[5px] font-label-sm text-[9.5px] font-medium" style="' + statusTone + '">' + esc(r.status || '—') + '</span>'
      + (r.paymentTag ? '<span class="px-1.5 py-0.5 rounded-[5px] font-label-sm text-[9.5px] font-medium" style="background:rgba(168,135,74,.14);color:#7b5b22;">' + esc(r.paymentTag) + '</span>' : '')
      + (id ? '<span class="font-label-sm text-[9.5px] text-muted">' + esc(id) + '</span>' : '')
      + '</div></div>'
      + '<div class="text-right shrink-0 pt-0.5"><div class="font-headline text-[13px] font-semibold" style="font-variant-numeric:tabular-nums;' + (refund ? 'color:#9b4b38;' : 'color:#1a2238;') + '">' + otAmount(r.revenueFen) + '</div>'
      + rightSub
      + '</div></div>';
  }

  function renderTodayOrders() {
    var box = q('a1-body');
    if (!box) return;
    var rows = OT_STATE.rows;
    var k = OT_STATE.k || {};
    var counts = {};
    var channels = [];
    rows.forEach(function (r) {
      var c = r.channel || '其他';
      if (!counts[c]) { counts[c] = 0; channels.push(c); }
      counts[c] += 1;
    });
    var active = OT_STATE.filter;
    if (active !== '全部' && !counts[active]) active = '全部';
    var list = active === '全部' ? rows : rows.filter(function (r) { return (r.channel || '其他') === active; });
    var refunded = rows.filter(function (r) { return r.status === '已退单'; }).length;
    var valid = k.validOrders != null ? k.validOrders : rows.filter(function (r) { return r.status !== '已退单'; }).length;
    var preps = rows.map(function (r) { return r.prepMinutes; })
      .filter(function (v) { return typeof v === 'number' && isFinite(v); })
      .sort(function (a, b) { return a - b; });
    var median = preps.length ? preps[Math.floor(preps.length / 2)] : null;
    var total = OT_STATE.total != null ? OT_STATE.total : rows.length;
    var updated = otClock(OT_STATE.updatedAt);
    var hero = '<section class="owner-card rounded-[22px] p-4">'
      + '<div class="flex items-center justify-between"><span class="font-label-md text-[12px] ink-72 font-medium">全部订单</span>'
      + '<span class="font-label-sm text-[11px] ink-48">' + (updated ? '更新于 ' + updated : '') + '</span></div>'
      + '<div class="mt-2 flex items-baseline gap-1"><span class="font-title-lg text-[30px] leading-none font-semibold text-ink tracking-tight" style="font-variant-numeric:tabular-nums;">' + total + '</span>'
      + '<span class="font-label-md text-[13px] ink-48 font-medium">单</span></div>'
      + '<div class="font-label-sm text-[11.5px] ink-48 mt-2">实收 ' + (k.revenue != null ? fen(k.revenue) : '—')
      + ' · 客单 ' + (k.aov != null ? fen(k.aov) : '—') + '</div>'
      + '<div class="grid grid-cols-3 gap-2 mt-3.5">'
      + otStat('有效单', valid + ' 单')
      + otStat('退款', refunded + ' 笔')
      + otStat('出餐中位', median != null ? median + ' 分' : '—')
      + '</div></section>';
    var chipDefs = [{ key: '全部', n: total }].concat(channels.map(function (c) { return { key: c, n: counts[c] }; }));
    var chips = '<div class="chip-row pb-1">' + chipDefs.map(function (c) {
      var on = c.key === active;
      return '<button type="button" data-och="' + esc(c.key) + '" class="rv-chip shrink-0' + (on ? ' on' : '') + '">'
        + esc(c.key) + ' ' + c.n + '</button>';
    }).join('') + '</div>';
    var groups = [];
    var groupMap = {};
    list.forEach(function (r) {
      var h = otHourOf(r);
      if (!groupMap[h]) { groupMap[h] = { hour: h, rows: [] }; groups.push(groupMap[h]); }
      groupMap[h].rows.push(r);
    });
    var listHtml = groups.map(function (g) {
      var sum = 0;
      g.rows.forEach(function (r) { sum += r.revenueFen || 0; });
      return '<div class="flex items-center justify-between pt-3.5 pb-1">'
        + '<span class="font-label-sm text-[11px] font-semibold text-ink">' + (g.hour ? g.hour + ' 时' : '时间未知') + '</span>'
        + '<span class="font-label-sm text-[10px] text-muted">' + g.rows.length + ' 单 · ' + otAmount(sum) + '</span></div>'
        + g.rows.map(orderFullRow).join('');
    }).join('');
    var listCard = '<section class="owner-card rounded-[22px] p-4">'
      + '<div class="flex items-center justify-between mb-2.5"><h2 class="font-title-md text-[15px] font-semibold text-ink">订单流水</h2>'
      + '<span class="font-label-sm text-[10.5px] ink-48">' + list.length + ' 单 · 按时间倒序</span></div>'
      + chips
      + '<div class="mt-1">' + (listHtml || '<p class="font-label-sm text-[11px] text-muted py-3">该渠道暂无订单。</p>') + '</div></section>';
    box.innerHTML = hero + listCard;
  }

  async function loadTodayOrders() {
    var date = storeDate();
    syncDateLinks(date);
    var box = q('a1-body');
    if (!box) return;
    var titleEl = document.getElementById('ot-title');
    if (titleEl) titleEl.textContent = date === todayStoreDate() ? '今日订单' : '当日订单';
    if (box.getAttribute('data-bound') !== '1') {
      box.setAttribute('data-bound', '1');
      box.addEventListener('click', function (e) {
        var btn = e.target && e.target.closest ? e.target.closest('[data-och]') : null;
        if (!btn) return;
        OT_STATE.filter = btn.getAttribute('data-och') || '全部';
        renderTodayOrders();
      });
    }
    var urls = [
      API + '/owner/v1/owner/orders?date=' + encodeURIComponent(date) + '&limit=100',
      API + '/owner/v1/owner/dashboard/daily?date=' + encodeURIComponent(date),
    ];
    await swrFetchUrls(urls, function (bodies) {
      var ob = bodies[0];
      var db = bodies[1];
      var od = (ob && ob.code === 0 && ob.data) || {};
      var rows = Array.isArray(od.rows) ? od.rows : [];
      OT_STATE.rows = rows;
      OT_STATE.total = od.total != null ? od.total : rows.length;
      OT_STATE.k = (db && db.code === 0 && db.data && db.data.kpis) || {};
      OT_STATE.updatedAt = (ob && ob.meta && ob.meta.updatedAt) || null;
      OT_STATE.filter = '全部';
      if (!rows.length) { box.innerHTML = detailEmpty('这一天还没有订单。'); return; }
      renderTodayOrders();
    }, function () {
      box.innerHTML = detailEmpty('订单数据读取失败');
    }, { canPaintCached: function (arr) { return Boolean(arr[0] && arr[0].code === 0); } });
  }

  async function loadMetricDetail() {
    var date = storeDate();
    syncDateLinks(date);
    var params = new URLSearchParams(location.search);
    var metric = params.get('m') || 'revenue';
    var month = params.get('p') === 'month';
    var box = q('a-body');
    if (!box) return;
    bindExactTap(box);
    if (month) { await loadMonthMetric(metric, date, box); return; }
    await loadDayMetric(metric, date, box);
  }

  async function loadDayMetric(metric, date, box) {
    var isToday = date === todayStoreDate();
    var urls = [
      API + '/owner/v1/owner/dashboard/daily?date=' + encodeURIComponent(date),
      API + '/owner/v1/owner/metrics/guests?date=' + encodeURIComponent(date),
    ];
    if (metric === 'revenue') {
      urls.push(API + '/owner/v1/owner/metrics/rhythm?date=' + encodeURIComponent(date));
      urls.push(API + '/owner/v1/owner/metrics/channels?date=' + encodeURIComponent(date) + '&range=day');
      urls.push(API + '/owner/v1/owner/metrics/revenue-trend?date=' + encodeURIComponent(date) + '&range=day');
      urls.push(API + '/owner/v1/owner/insights/daily?date=' + encodeURIComponent(date));
    }
    if (metric === 'aov') {
      urls.push(API + '/owner/v1/owner/metrics/channels?date=' + encodeURIComponent(date) + '&range=day');
      urls.push(API + '/owner/v1/owner/metrics/revenue-trend?date=' + encodeURIComponent(date) + '&range=day');
      urls.push(API + '/owner/v1/owner/orders?date=' + encodeURIComponent(date) + '&limit=100');
    }
    if (metric === 'orders') {
      urls.push(API + '/owner/v1/owner/metrics/channels?date=' + encodeURIComponent(date) + '&range=day');
      urls.push(API + '/owner/v1/owner/metrics/revenue-trend?date=' + encodeURIComponent(date) + '&range=day');
      urls.push(API + '/owner/v1/owner/orders?date=' + encodeURIComponent(date) + '&limit=100');
    }
    if (metric === 'margin') {
      urls.push(API + '/owner/v1/owner/metrics/margin?date=' + encodeURIComponent(date) + '&days=14');
    }
    await swrFetchUrls(urls, function (bodies) {
    var daily = bodies[0] || null;
    var guests = bodies[1] || null;
    var k = (daily && daily.code === 0 && daily.data && daily.data.kpis) || {};
    var st = k.sameTime || null;
    var g = (guests && guests.code === 0 && guests.data) || {};
    var flow = (daily && daily.code === 0 && daily.data && daily.data.orderFlow) || {};
    if (metric === 'margin') {
      var marginBody = bodies[2] || null;
      var md = (marginBody && marginBody.code === 0 && marginBody.data) || {};
      var mt = md.today || null;
      if (!mt || mt.marginPct == null) {
        box.innerHTML = detailEmpty('成本快照或商品流水暂不可用，今天算不出理论毛利率。')
          + detailCard('参考', '当日实收', '<p class="font-body-sm text-[13px] text-ink">' + (k.revenue != null ? fen(k.revenue) : '—') + '</p>')
          + venoCard('理论毛利率按 SOP 单杯成本 × 商品销量计算；成本文件或商品结构取不到时不做估算。');
        return;
      }
      var mDeltaText = md.deltaPt != null ? '较昨日 ' + signed(md.deltaPt, 'pt') : '较昨日 —';
      var mSub = '覆盖实收 ' + (mt.coveredRevenueFen != null ? fen(mt.coveredRevenueFen) : '—')
        + ' · 理论成本 ' + (mt.costFen != null ? fen(mt.costFen) : '—')
        + (mt.bandPct != null ? ' · 误差带 ±' + mt.bandPct + 'pt' : '');
      var series = md.series || [];
      var valid = series.filter(function (x) { return x.pct != null; });
      var avgPct = md.fourWeekAvgPct;
      var vals = valid.map(function (x) { return x.pct; });
      if (avgPct != null) vals.push(avgPct);
      var lo = Math.min.apply(null, vals.concat([100])) - 0.4;
      var hi = Math.max.apply(null, vals.concat([0])) + 0.4;
      var span = (hi - lo) || 1;
      var avgBottom = avgPct != null ? Math.max(0, Math.min(92, ((avgPct - lo) / span) * 82)) : null;
      var noteDefault = '今日 ' + mt.marginPct + '%' + (avgPct != null ? ' · 四周均值 ' + avgPct + '%' : '');
      var trendBody = valid.length ? (
        '<div class="relative h-[100px]" data-margin-bars data-sel="' + (valid.length - 1) + '">'
          + (avgBottom != null ? '<div class="absolute left-0 right-0" style="bottom:' + avgBottom + '%;border-top:1px dashed rgba(26,34,56,.24);"></div>' : '')
          + '<div class="absolute inset-0 flex items-end gap-[3px]">'
          + valid.map(function (x, i) {
            var h = Math.max(7, Math.round(((x.pct - lo) / span) * 82));
            var isToday = String(x.date) === String(date);
            var isLast = i === valid.length - 1;
            var labelPos = isLast ? 'right:0;' : 'left:50%;transform:translateX(-50%);';
            return '<div class="relative flex-1 flex flex-col justify-end items-center h-full" style="cursor:pointer;"'
              + ' data-mbar="' + i + '" data-pct="' + x.pct + '" data-day="' + esc(String(x.date).slice(5).replace('-', '/')) + '"'
              + (isToday ? ' data-today="1"' : '') + '>'
              + '<span class="mbar-label absolute font-label-sm text-[9px] font-semibold" style="' + labelPos + 'bottom:calc(' + h + '% + 5px);white-space:nowrap;display:' + (isToday ? 'block' : 'none') + ';background:#1a2238;color:#fff;padding:1px 5px;border-radius:5px;">' + x.pct + '%</span>'
              + '<div class="mbar-fill rounded-[3px]" style="height:' + h + '%;width:' + (isToday ? '78%' : '64%') + ';background:' + (isToday ? '#1a2238' : 'rgba(26,34,56,.12)') + (isToday ? ';box-shadow:0 4px 12px rgba(26,34,56,.25)' : '') + ';transition:width .18s ease,background .18s ease,box-shadow .18s ease;"></div></div>';
          }).join('')
          + '</div></div>'
          + '<div class="flex justify-between mt-2 font-label-sm text-[10px] text-muted">'
          + '<span>' + esc(String(valid[0].date).slice(5).replace('-', '/')) + '</span>'
          + '<span>' + esc(String(valid[Math.floor(valid.length / 2)].date).slice(5).replace('-', '/')) + '</span>'
          + '<span>' + esc(String(valid[valid.length - 1].date).slice(5).replace('-', '/')) + '</span>'
          + '</div>'
          + '<p class="mbar-note font-label-sm text-[11px] text-muted mt-2.5" data-default="' + esc(noteDefault) + '">' + esc(noteDefault) + '</p>'
      ) : '<p class="font-label-sm text-[11px] text-muted">逐日数据未取到。</p>';
      var overall = Number(mt.marginPct);
      var cats = (Array.isArray(mt.categories) ? mt.categories : []).map(function (c) {
        var share = Number(c.sharePct) || 0;
        var margin = c.marginPct;
        var contribution = margin != null ? Math.round(share * (margin - overall) / 10) / 10 : null;
        return { label: c.label, sharePct: share, marginPct: margin, contribution: contribution };
      }).sort(function (a, b) {
        if (a.contribution == null && b.contribution == null) return 0;
        if (a.contribution == null) return 1;
        if (b.contribution == null) return -1;
        return a.contribution - b.contribution;
      });
      var catBody = cats.length ? cats.map(function (c) {
        var tone = c.contribution == null ? '#626777' : (c.contribution > 0 ? '#3f6254' : c.contribution < 0 ? '#9b4b38' : '#626777');
        var tag = c.contribution == null ? '—'
          : c.contribution > 0 ? '抬高 +' + c.contribution + 'pt'
            : c.contribution < 0 ? '拖累 ' + c.contribution + 'pt' : '持平';
        return '<div class="flex items-center gap-2 py-3" style="box-shadow:inset 0 -1px 0 #dddcd5;">'
          + '<span class="w-16 font-label-sm text-[12px] text-muted shrink-0">' + esc(c.label) + '</span>'
          + '<div class="flex-1 min-w-0"><div class="h-2 rounded-full bg-line overflow-hidden"><div class="h-full rounded-full" style="width:' + (c.sharePct || 0) + '%;background:#a8874a;"></div></div>'
          + '<div class="mt-1 font-label-sm text-[10px] text-muted">占比 ' + (c.sharePct || 0) + '%</div></div>'
          + '<div class="w-20 text-right shrink-0"><div class="font-headline text-[12px] text-ink" style="font-variant-numeric:tabular-nums;">' + (c.marginPct != null ? c.marginPct + '%' : '—') + '</div>'
          + '<div class="font-label-sm text-[10px] font-medium" style="color:' + tone + ';">' + tag + '</div></div></div>';
      }).join('') : '<p class="font-label-sm text-[11px] text-muted">品类成本未匹配。</p>';
      var drag = cats.filter(function (c) { return c.contribution != null && c.contribution < 0; })[0] || null;
      var lift = cats.filter(function (c) { return c.contribution != null && c.contribution > 0; }).pop() || null;
      var deltaText = md.deltaPt == null ? ''
        : md.deltaPt > 0 ? '，较昨日高 ' + md.deltaPt + 'pt'
          : md.deltaPt < 0 ? '，较昨日低 ' + Math.abs(md.deltaPt) + 'pt' : '，与昨日持平';
      var head = '理论毛利率 ' + mt.marginPct + '%' + deltaText;
      head += drag ? '，' + drag.label + '是最大拖累项。' : (lift ? '，主要靠' + lift.label + '撑着。' : '。');
      var explain = '';
      if (drag) {
        explain = drag.label + '占营收 ' + drag.sharePct + '%、毛利率 ' + drag.marginPct + '%，比整体低 '
          + Math.round((overall - drag.marginPct) * 10) / 10 + 'pt，折合拖累 ' + Math.abs(drag.contribution) + 'pt';
        if (lift) explain += '；' + lift.label + '毛利率 ' + lift.marginPct + '%，抬高 ' + lift.contribution + 'pt';
        explain += '。';
      } else if (!cats.length) {
        explain = '品类成本还没匹配上，暂时只能看整体，不做归因。';
      } else {
        explain = '各品类毛利率都在整体附近，结构没有明显拖累。';
      }
      if (mt.bandPct != null && mt.bandPct >= 3) {
        explain += '今天商品行 ' + (mt.matchedRows != null ? mt.matchedRows : '—') + '/' + (mt.reportRows != null ? mt.reportRows : '—') + ' 匹配，误差带 ±' + mt.bandPct + 'pt，归因仅作方向参考。';
      }
      if (k.qrDirect && k.qrDirect.unrecordedFen > 0) {
        explain += ' 另：当日有台卡未建单收款 ' + fen(k.qrDirect.unrecordedFen) + '（' + k.qrDirect.unrecordedCount + ' 笔）无点单品项明细，暂未计入理论毛利率分母；点下方「问 Veno」确认所售产品后可测算综合毛利。';
      }
      var advice = drag && drag.sharePct >= 10
        ? '先核对' + drag.label + '的 SOP 成本和折扣设置，再把占比往高毛利品类调。'
        : (md.deltaPt != null && md.deltaPt <= -0.5
          ? '先核对今天的成本快照和商品结构有没有变动。'
          : '保持当前结构，继续盯住' + (drag ? drag.label : '低毛利品类') + '的毛利率。');
      var askText = k.qrDirect && k.qrDirect.unrecordedFen > 0
        ? (date + ' 店内理论毛利率 ' + mt.marginPct + '%，另有未建单台卡收款 ' + fen(k.qrDirect.unrecordedFen) + '（' + k.qrDirect.unrecordedCount + ' 笔），我想确认一下外场卖了哪些产品，帮我算下这部分的毛利和整店毛利率。')
        : ('今天理论毛利率 ' + mt.marginPct + '%'
          + (md.deltaPt != null ? '，较昨日' + (md.deltaPt >= 0 ? '高' : '低') + Math.abs(md.deltaPt) + 'pt' : '')
          + (drag ? '，' + drag.label + '在拖累，帮我看看怎么调整' : '，帮我看看品类结构怎么优化') + '？');
      var veno = '<section class="owner-card rounded-[22px] p-4">'
        + '<div class="flex items-center justify-between mb-1"><div class="flex items-center gap-2">'
        + '<div class="w-7 h-7 flex items-center justify-center overflow-hidden"><img src="assets/veno-head.png" alt="Veno" style="width:28px;height:28px;display:block;transform:scale(2.65);mix-blend-mode:multiply"/></div>'
        + '<span class="font-title-md text-[15px] font-semibold text-ink">Veno 判断</span></div>'
        + '<span class="px-2 py-0.5 rounded-full bg-cream ink-48 font-label-sm text-[10.5px] font-medium">经营诊断</span></div>'
        + '<h3 class="font-title-md text-[15.5px] font-semibold text-ink leading-[1.5] mt-2">' + esc(head) + '</h3>'
        + '<div class="grid grid-cols-3 gap-2 mt-3">'
        + '<div class="bento-well kpi-well px-2.5 py-2"><div class="kpi-well-label">较昨日</div><div class="kpi-well-val ' + (md.deltaPt == null ? '' : md.deltaPt >= 0 ? 'text-green' : 'text-risk') + '">' + (md.deltaPt == null ? '—' : (md.deltaPt > 0 ? '+' : '') + md.deltaPt + 'pt') + '</div></div>'
        + '<div class="bento-well kpi-well px-2.5 py-2"><div class="kpi-well-label">四周均值</div><div class="kpi-well-val">' + (avgPct != null ? avgPct + '%' : '—') + '</div></div>'
        + '<div class="bento-well kpi-well px-2.5 py-2"><div class="kpi-well-label">覆盖实收</div><div class="kpi-well-val">' + (mt.coveredRevenueFen != null ? fen(mt.coveredRevenueFen) : '—') + '</div></div>'
        + '</div>'
        + '<p class="font-body-sm text-[13px] text-ink leading-relaxed mt-3">' + esc(explain) + '</p>'
        + '<div class="mt-3 pt-3" style="border-top:1px solid rgba(26,34,56,.08)"><span class="font-label-sm text-[10.5px] ink-48">建议</span><p class="font-body-sm text-[13px] text-ink mt-0.5 leading-relaxed">' + esc(advice) + '</p></div>'
        + '<a href="02-Veno工作台-手机.html?ask=' + encodeURIComponent(askText) + '" class="mt-3 flex items-center justify-center gap-1.5 rounded-full h-9 bg-ink text-paper font-label-md text-[12.5px] font-semibold active:scale-[0.98] transition" style="text-decoration:none;">问 Veno →</a>'
        + '</section>';
      box.innerHTML = detailHero('理论毛利率', mt.marginPct + '%', mSub, mDeltaText,
          md.deltaPt == null ? 'text-muted' : (md.deltaPt >= 0 ? 'text-green' : 'text-risk'))
        + veno
        + detailCard('近 14 天', (avgPct != null ? '四周均值 ' + avgPct + '%' : '按日') + ' · 可点选', trendBody)
        + detailCard('按品类加权', '营收占比 · 毛利率 · 贡献', catBody + '<p class="font-label-sm text-[11px] text-muted mt-3 leading-relaxed">贡献 = 营收占比 ×（品类毛利率 − 整体毛利率），用来比较谁在拖累、谁在抬高；只统计成本和实收都匹配上的商品行，未匹配商品不计入，也不按 0 成本处理。</p>');
      return;
    }
    if (metric === 'orders') {
      var chBody = bodies[2] || null;
      var trBody = bodies[3] || null;
      var ordBody = bodies[4] || null;
      var chData = (chBody && chBody.code === 0 && chBody.data) || {};
      var chBy = {};
      (chData.items || []).forEach(function (x) { chBy[x.channel] = x; });
      var td = (trBody && trBody.code === 0 && trBody.data) || {};
      var trendPts = (td.points || []).filter(function (p) { return p.orders != null; });
      var avgOrders = td.avgOrders;
      var ordData = (ordBody && ordBody.code === 0 && ordBody.data) || null;
      var ordRows = (ordData && ordData.rows) || [];
      var prep = flow.prep || null;
      var deltaText = isToday ? '今日进行中' : '较昨日 ' + (k.ordersDelta != null ? (k.ordersDelta >= 0 ? '+' : '') + k.ordersDelta + ' 单' : '—');
      var hero = detailHero('有效订单', k.orders != null ? k.orders + ' 单' : '—',
        '总单 ' + (flow.total != null ? flow.total : '—')
        + ' · 已完成 ' + (flow.completed != null ? flow.completed : '—')
        + ' · 进行中 ' + (flow.pending != null ? flow.pending : '—')
        + ' · 退单 ' + (flow.refunded != null ? flow.refunded : '—'),
        deltaText, isToday || k.ordersDelta == null ? 'text-muted' : (k.ordersDelta >= 0 ? 'text-green' : 'text-risk'));
      var chCounts = flow.channelCounts || {};
      var chNames = Object.keys(chCounts).sort(function (a, b) { return chCounts[b] - chCounts[a]; });
      var slowOrders = ordRows.filter(function (r) { return r.prepMinutes != null && r.prepMinutes >= 30; })
        .sort(function (a, b) { return b.prepMinutes - a.prepMinutes; });
      var hourCounts = {};
      ordRows.forEach(function (r) {
        var hh = r.createdAt ? parseInt(String(r.createdAt).slice(11, 13), 10) : NaN;
        if (!isNaN(hh)) hourCounts[hh] = (hourCounts[hh] || 0) + 1;
      });
      var hourKeys = Object.keys(hourCounts).map(Number).sort(function (a, b) { return a - b; });
      var peakHour = null, peakCount = 0;
      hourKeys.forEach(function (h) { if (hourCounts[h] > peakCount) { peakCount = hourCounts[h]; peakHour = h; } });
      var headOrd = '有效订单 ' + (k.orders != null ? k.orders : '—') + ' 单'
        + (k.ordersDelta != null ? (k.ordersDelta === 0 ? '，与昨日持平' : '，较昨日' + (k.ordersDelta > 0 ? '多 ' : '少 ') + Math.abs(k.ordersDelta) + ' 单') : '')
        + (flow.dineinPct != null ? '，堂食占 ' + flow.dineinPct + '%。' : '。');
      var explainOrd = '堂食 ' + (flow.dinein != null ? flow.dinein + ' 单' : '—')
        + '、外卖 ' + (flow.delivery != null ? flow.delivery + ' 单' : '—');
      if (chNames.length) {
        explainOrd += '；渠道是 ' + chNames.map(function (name) { return name + ' ' + chCounts[name] + ' 单'; }).join('、');
      }
      explainOrd += '。';
      if (k.refunds != null) {
        explainOrd += '今天退款 ' + k.refunds + ' 笔' + (k.refundFen != null ? ' ' + fen(k.refundFen) : '') + '。';
      }
      var adviceOrd = slowOrders.length
        ? '先查最慢的 ' + slowOrders.length + ' 单：' + slowOrders.slice(0, 3).map(function (r) {
            return (r.createdAt ? String(r.createdAt).slice(11, 16) + ' ' : '') + r.prepMinutes + ' 分钟';
          }).join('、') + '，确认是漏单还是出餐卡住。'
        : (flow.dineinPct != null && flow.dineinPct >= 80
          ? '堂食占比高，重点盯午晚高峰的出餐速度。'
          : '单量结构正常，继续盯住高峰时段的出餐速度。');
      var askOrd = '今天有效订单 ' + (k.orders != null ? k.orders : '—') + ' 单'
        + (k.ordersDelta != null ? '，较昨日' + (k.ordersDelta >= 0 ? '多' : '少') + Math.abs(k.ordersDelta) + ' 单' : '')
        + (flow.dineinPct != null ? '，堂食占 ' + flow.dineinPct + '%' : '')
        + '，帮我看看单量哪里可以优化？';
      var venoOrd = '<section class="owner-card rounded-[22px] p-4">'
        + '<div class="flex items-center justify-between mb-1"><div class="flex items-center gap-2">'
        + '<div class="w-7 h-7 flex items-center justify-center overflow-hidden"><img src="assets/veno-head.png" alt="Veno" style="width:28px;height:28px;display:block;transform:scale(2.65);mix-blend-mode:multiply"/></div>'
        + '<span class="font-title-md text-[15px] font-semibold text-ink">Veno 判断</span></div>'
        + '<span class="px-2 py-0.5 rounded-full bg-cream ink-48 font-label-sm text-[10.5px] font-medium">经营诊断</span></div>'
        + '<h3 class="font-title-md text-[15.5px] font-semibold text-ink leading-[1.5] mt-2">' + esc(headOrd) + '</h3>'
        + '<div class="grid grid-cols-3 gap-2 mt-3">'
        + '<div class="bento-well kpi-well px-2.5 py-2"><div class="kpi-well-label">较昨日</div><div class="kpi-well-val ' + (k.ordersDelta == null ? '' : k.ordersDelta >= 0 ? 'text-green' : 'text-risk') + '">' + (k.ordersDelta == null ? '—' : (k.ordersDelta > 0 ? '+' : '') + k.ordersDelta + ' 单') + '</div></div>'
        + '<div class="bento-well kpi-well px-2.5 py-2"><div class="kpi-well-label">14天日均</div><div class="kpi-well-val">' + (avgOrders != null ? avgOrders + ' 单' : '—') + '</div></div>'
        + '<div class="bento-well kpi-well px-2.5 py-2"><div class="kpi-well-label">退款率</div><div class="kpi-well-val">' + (k.refundRatePct != null ? k.refundRatePct + '%' : '—') + '</div></div>'
        + '</div>'
        + '<p class="font-body-sm text-[13px] text-ink leading-relaxed mt-3">' + esc(explainOrd) + '</p>'
        + '<div class="mt-3 pt-3" style="border-top:1px solid rgba(26,34,56,.08)"><span class="font-label-sm text-[10.5px] ink-48">建议</span><p class="font-body-sm text-[13px] text-ink mt-0.5 leading-relaxed">' + esc(adviceOrd) + '</p></div>'
        + '<a href="02-Veno工作台-手机.html?ask=' + encodeURIComponent(askOrd) + '" class="mt-3 flex items-center justify-center gap-1.5 rounded-full h-9 bg-ink text-paper font-label-md text-[12.5px] font-semibold active:scale-[0.98] transition" style="text-decoration:none;">问 Veno →</a>'
        + '</section>';
      var dineinPctSafe = Math.max(0, Math.min(100, Number(flow.dineinPct) || 0));
      var chTotal = 0;
      chNames.forEach(function (name) { chTotal += chCounts[name] || 0; });
      var channelRows = chNames.map(function (name) {
        var v = chCounts[name];
        var pct = chTotal ? Math.round(v / chTotal * 100) : null;
        return '<div class="bento-well kpi-well px-2.5 py-2">'
          + '<div class="kpi-well-label">' + esc(name) + '</div>'
          + '<div class="mt-1 flex items-baseline gap-1"><span class="font-headline text-[15px] font-semibold text-ink" style="font-variant-numeric:tabular-nums;">' + v + '</span>'
          + '<span class="font-label-sm text-[10px] text-muted">单' + (pct != null ? ' · ' + pct + '%' : '') + '</span></div></div>';
      }).join('');
      var structure = '<div class="grid grid-cols-2 gap-3">'
        + '<div><div class="font-label-sm text-[10.5px] text-muted">堂食</div>'
        + '<div class="mt-1 flex items-baseline gap-1.5"><span class="font-title-lg text-[26px] font-semibold text-ink leading-none" style="font-variant-numeric:tabular-nums;">' + (flow.dinein != null ? flow.dinein : '—') + '</span>'
        + '<span class="font-label-sm text-[11px] text-muted">单 · ' + (flow.dineinPct != null ? flow.dineinPct + '%' : '—') + '</span></div>'
        + '<div class="font-label-sm text-[10.5px] text-muted mt-1.5">实收 ' + (chBy.dinein && chBy.dinein.amount != null ? fen(chBy.dinein.amount) : '—') + '</div></div>'
        + '<div class="text-right"><div class="font-label-sm text-[10.5px] text-muted">外卖</div>'
        + '<div class="mt-1 flex items-baseline gap-1.5 justify-end"><span class="font-title-lg text-[26px] font-semibold leading-none" style="color:#a8874a;font-variant-numeric:tabular-nums;">' + (flow.delivery != null ? flow.delivery : '—') + '</span>'
        + '<span class="font-label-sm text-[11px] text-muted">单 · ' + (flow.deliveryPct != null ? flow.deliveryPct + '%' : '—') + '</span></div>'
        + '<div class="font-label-sm text-[10.5px] text-muted mt-1.5">实收 ' + (chBy.delivery && chBy.delivery.amount != null ? fen(chBy.delivery.amount) : '—') + '</div></div>'
        + '</div>'
        + '<div class="flex h-2 rounded-full overflow-hidden bg-line mt-3.5">'
        + '<div style="width:' + dineinPctSafe + '%;background:#1a2238;"></div>'
        + '<div style="width:' + (100 - dineinPctSafe) + '%;background:#a8874a;"></div></div>'
        + (channelRows ? '<div class="grid grid-cols-3 gap-2 mt-4">' + channelRows + '</div>' : '')
        + '<div class="mt-3 pt-2.5 flex items-center justify-between font-label-sm text-[11px] text-muted" style="border-top:1px solid rgba(221,220,213,.75)">'
        + '<span>全部 ' + (flow.total != null ? flow.total : '—') + ' 单 · 退款 ' + (flow.refunded != null ? flow.refunded : '—') + ' 笔 ' + (k.refundFen != null ? fen(k.refundFen) : '') + '</span>'
        + '<span>' + (k.refundRatePct != null ? '退款率 ' + k.refundRatePct + '%' : '') + '</span></div>';
      var prepTitle = prep && prep.medianMinutes != null ? '中位 ' + prep.medianMinutes + ' 分' : '未接入';
      var prepPalette = ['#1a2238', 'rgba(26,34,56,.62)', 'rgba(26,34,56,.4)', 'rgba(26,34,56,.22)', '#c9a86a'];
      var prepBins = prep && prep.distribution ? prep.distribution : [];
      var prepBody = prepBins.length
        ? '<div class="flex h-2.5 rounded-full overflow-hidden bg-line">'
          + prepBins.map(function (b, i) {
            return '<div style="width:' + (b.sharePct || 0) + '%;min-width:' + ((b.count || 0) > 0 ? 6 : 0) + 'px;background:' + prepPalette[i % prepPalette.length] + ';box-shadow:inset -1px 0 0 #fff;"></div>';
          }).join('') + '</div>'
          + '<div class="grid grid-cols-2 gap-x-4 gap-y-2 mt-3.5">'
          + prepBins.map(function (b, i) {
            return '<div class="flex items-center gap-1.5 min-w-0">'
              + '<span class="w-1.5 h-1.5 rounded-full shrink-0" style="background:' + prepPalette[i % prepPalette.length] + ';"></span>'
              + '<span class="font-label-sm text-[10.5px] text-muted truncate">' + esc(b.label) + '</span>'
              + '<span class="ml-auto font-label-sm text-[10.5px] text-ink whitespace-nowrap" style="font-variant-numeric:tabular-nums;">' + (b.count != null ? b.count + ' 单' : '—') + '</span></div>';
          }).join('') + '</div>'
          + '<p class="font-label-sm text-[11px] text-muted mt-3">平均 ' + (prep.avgMinutes != null ? prep.avgMinutes : '—')
          + ' 分 · 样本 ' + (prep.sampleCount != null ? prep.sampleCount : '—') + ' 单</p>'
        : '<p class="font-label-sm text-[11px] text-muted">订单行没有可用的创建/完成时间，出餐时长不可用。</p>';
      var slowBody = slowOrders.length
        ? '<div class="mt-4 pt-3.5" style="border-top:1px solid rgba(221,220,213,.75)">'
          + '<div class="flex items-center gap-1.5 mb-2"><span class="w-1 h-3 rounded-full" style="background:#9b4b38;"></span>'
          + '<span class="font-label-sm text-[10.5px] text-muted">超过 30 分钟的单</span></div>'
          + slowOrders.slice(0, 5).map(function (r) {
            var meta = [r.channel || '', r.id || ''].filter(Boolean).join(' · ');
            return '<div class="flex items-center justify-between gap-3 rounded-[12px] px-2.5 py-2 mb-1.5" style="background:rgba(155,75,56,.05);">'
              + '<div class="min-w-0"><div class="font-label-md text-[12px] font-semibold text-ink">' + esc(r.createdAt ? String(r.createdAt).slice(11, 16) : '—') + '</div>'
              + '<div class="font-label-sm text-[10px] text-muted mt-0.5 truncate">' + esc(meta || '—') + '</div></div>'
              + '<span class="font-headline text-[14px] font-semibold shrink-0" style="color:#9b4b38;font-variant-numeric:tabular-nums;">' + r.prepMinutes + ' 分</span></div>';
          }).join('')
          + '</div>'
        : '';
      var hourBody = '<p class="font-label-sm text-[11px] text-muted">订单时间未接入。</p>';
      if (hourKeys.length) {
        var hMin = hourKeys[0], hMax = hourKeys[hourKeys.length - 1];
        var maxHc = 1;
        hourKeys.forEach(function (h) { if (hourCounts[h] > maxHc) maxHc = hourCounts[h]; });
        var hourBars = '', hourLabels = '';
        for (var h = hMin; h <= hMax; h += 1) {
          var hc = hourCounts[h] || 0;
          var hh2 = Math.max(4, Math.round((hc / maxHc) * 72));
          var isPeak = h === peakHour;
          hourBars += '<div class="relative flex-1 flex flex-col justify-end items-center h-full" style="cursor:pointer;" data-hbar="' + h + '" data-count="' + hc + '">'
            + '<span class="hbar-label absolute font-label-sm text-[9px] font-semibold" style="left:50%;transform:translateX(-50%);bottom:calc(' + hh2 + '% + 5px);white-space:nowrap;display:' + (isPeak ? 'block' : 'none') + ';background:#1a2238;color:#fff;padding:1px 5px;border-radius:5px;">' + hc + ' 单</span>'
            + '<div class="hbar-fill rounded-[3px]" style="height:' + hh2 + '%;width:' + (isPeak ? '78%' : '64%') + ';background:' + (isPeak ? '#1a2238' : 'rgba(26,34,56,.12)') + (isPeak ? ';box-shadow:0 4px 12px rgba(26,34,56,.25)' : '') + ';transition:width .18s ease,background .18s ease,box-shadow .18s ease;"></div></div>';
          hourLabels += '<div class="flex-1 text-center font-label-sm text-[9px] text-muted">' + ((hMax - hMin) <= 11 || h % 2 === 0 ? h : '') + '</div>';
        }
        var peakIdx = peakHour != null ? peakHour - hMin : 0;
        var hourNoteDefault = '峰值 ' + peakHour + ' 时 · ' + peakCount + ' 单 · 点柱子看每小时';
        hourBody = '<div class="relative h-[92px]" data-hour-bars data-sel="' + peakIdx + '" data-peak="' + peakIdx + '">'
          + '<div class="absolute inset-x-0" style="bottom:25%;border-top:1px dashed rgba(26,34,56,.08);"></div>'
          + '<div class="absolute inset-x-0" style="bottom:50%;border-top:1px dashed rgba(26,34,56,.08);"></div>'
          + '<div class="absolute inset-x-0" style="bottom:75%;border-top:1px dashed rgba(26,34,56,.08);"></div>'
          + '<div class="absolute inset-0 flex items-end gap-[2px]">' + hourBars + '</div></div>'
          + '<div class="flex mt-2">' + hourLabels + '</div>'
          + '<p class="hbar-note font-label-sm text-[11px] text-muted mt-2.5" data-default="' + esc(hourNoteDefault) + '">' + esc(hourNoteDefault) + '</p>';
      }
      var maxOrd = 1;
      trendPts.forEach(function (p) { if ((p.orders || 0) > maxOrd) maxOrd = p.orders || 0; });
      var todayKey = String(date).slice(5).replace('-', '/');
      var noteOrdDefault = '今日 ' + (k.orders != null ? k.orders : '—') + ' 单 · 点柱子看每日';
      var avgOrdBottom = avgOrders != null ? Math.max(0, Math.min(92, (avgOrders / maxOrd) * 82)) : null;
      var trendBodyOrd = trendPts.length
        ? '<div class="relative h-[100px]" data-order-bars data-sel="' + (trendPts.length - 1) + '">'
          + '<div class="absolute inset-x-0" style="bottom:25%;border-top:1px dashed rgba(26,34,56,.06);"></div>'
          + '<div class="absolute inset-x-0" style="bottom:50%;border-top:1px dashed rgba(26,34,56,.06);"></div>'
          + '<div class="absolute inset-x-0" style="bottom:75%;border-top:1px dashed rgba(26,34,56,.06);"></div>'
          + (avgOrdBottom != null ? '<div class="absolute left-0 right-0" style="bottom:' + avgOrdBottom + '%;border-top:1px dashed rgba(26,34,56,.24);"></div>' : '')
          + '<div class="absolute inset-0 flex items-end gap-[3px]">'
          + trendPts.map(function (p, i) {
            var v = p.orders || 0;
            var h = Math.max(6, Math.round((v / maxOrd) * 82));
            var isToday = String(p.label).replace('-', '/') === todayKey;
            var isLast = i === trendPts.length - 1;
            var labelPos = isLast ? 'right:4px;' : 'left:50%;transform:translateX(-50%);';
            return '<div class="relative flex-1 flex flex-col justify-end items-center h-full" style="cursor:pointer;"'
              + ' data-obar="' + i + '" data-orders="' + v + '" data-rev="' + (p.revenue != null ? p.revenue : '') + '" data-day="' + esc(String(p.label).replace('-', '/')) + '"'
              + (isToday ? ' data-today="1"' : '') + '>'
              + '<span class="obar-label absolute font-label-sm text-[9px] font-semibold" style="' + labelPos + 'bottom:calc(' + h + '% + 5px);white-space:nowrap;display:' + (isToday ? 'block' : 'none') + ';background:#1a2238;color:#fff;padding:1px 5px;border-radius:5px;">' + v + ' 单</span>'
              + '<div class="obar-fill rounded-[3px]" style="height:' + h + '%;width:' + (isToday ? '78%' : '64%') + ';background:' + (isToday ? '#1a2238' : 'rgba(26,34,56,.12)') + (isToday ? ';box-shadow:0 4px 12px rgba(26,34,56,.25)' : '') + ';transition:width .18s ease,background .18s ease,box-shadow .18s ease;"></div></div>';
          }).join('')
          + '</div></div>'
          + '<div class="flex justify-between mt-2 font-label-sm text-[10px] text-muted">'
          + '<span>' + esc(String(trendPts[0].label).replace('-', '/')) + '</span>'
          + '<span>' + esc(String(trendPts[Math.floor(trendPts.length / 2)].label).replace('-', '/')) + '</span>'
          + '<span>' + esc(String(trendPts[trendPts.length - 1].label).replace('-', '/')) + '</span>'
          + '</div>'
          + '<p class="obar-note font-label-sm text-[11px] text-muted mt-2.5" data-default="' + esc(noteOrdDefault) + '">' + esc(noteOrdDefault) + '</p>'
        : '<p class="font-label-sm text-[11px] text-muted">趋势未取到。</p>';
      var recentRows = ordRows.slice(0, 6);
      var orderList = recentRows.length ? recentRows.map(function (r) {
        var goodsText = orderGoodsText(r.goods, 3);
        var subParts = [r.channel || '', r.status || ''].concat(r.prepMinutes != null ? [r.prepMinutes + ' 分'] : []);
        if (goodsText && r.id) subParts.push('#' + String(r.id).slice(-6));
        return '<div class="flex items-center gap-3 py-2.5" style="box-shadow:inset 0 -1px 0 #dddcd5;">'
          + '<div class="w-10 shrink-0"><div class="font-headline text-[12px] font-semibold text-ink" style="font-variant-numeric:tabular-nums;">' + esc(r.createdAt ? String(r.createdAt).slice(11, 16) : '—') + '</div>'
          + '<div class="font-label-sm text-[9.5px] text-muted mt-0.5 truncate">' + esc(r.status || '') + '</div></div>'
          + '<div class="min-w-0 flex-1"><div class="font-body-sm text-[12.5px] text-ink font-medium truncate">' + esc(goodsText || (r.status === '已退单' ? '退单 · 无菜品明细' : (r.id || '—'))) + '</div>'
          + '<div class="font-label-sm text-[10px] text-muted mt-0.5 truncate">' + esc(subParts.filter(Boolean).join(' · ') || '—') + '</div></div>'
          + '<span class="font-headline text-[13px] text-ink shrink-0" style="font-variant-numeric:tabular-nums;">'
          + (r.revenueFen != null ? fen(r.revenueFen) : '—') + '</span></div>';
      }).join('') : '<p class="font-label-sm text-[11px] text-muted">订单明细未接入。</p>';
      if (recentRows.length) {
        orderList += '<a href="01a1-今日订单-手机.html?date=' + encodeURIComponent(date) + '" class="mt-3 pt-3 flex items-center justify-between active:opacity-70" style="border-top:1px solid rgba(221,220,213,.75);">'
          + '<span class="font-label-sm text-[11px] text-muted">显示最近 ' + recentRows.length + ' 单</span>'
          + '<span class="inline-flex items-center gap-0.5 font-label-md text-[12px] font-semibold text-ink">查看全部 ' + (ordData && ordData.total != null ? ordData.total : ordRows.length) + ' 单'
          + '<span class="material-symbols-outlined text-[15px]">chevron_right</span></span></a>';
      }
      var aov = g.aovDistribution || [];
      var aovPalette = ['#1a2238', 'rgba(26,34,56,.5)', '#a8874a'];
      var aovBody = aov.length
        ? '<div class="flex h-2.5 rounded-full overflow-hidden bg-line">'
          + aov.map(function (d, i) {
            return '<div style="width:' + (d.pct || 0) + '%;background:' + aovPalette[i % aovPalette.length] + ';"></div>';
          }).join('') + '</div>'
          + '<div class="mt-3.5 space-y-2">'
          + aov.map(function (d, i) {
            return '<div class="flex items-center gap-2"><span class="w-1.5 h-1.5 rounded-full shrink-0" style="background:' + aovPalette[i % aovPalette.length] + ';"></span>'
              + '<span class="font-label-sm text-[11px] text-muted">' + esc(d.label) + '</span>'
              + '<span class="ml-auto font-label-sm text-[11px] text-ink" style="font-variant-numeric:tabular-nums;">' + (d.count != null ? d.count + ' 单 · ' : '') + (d.pct != null ? d.pct + '%' : '—') + '</span></div>';
          }).join('') + '</div>'
        : '<p class="font-label-sm text-[11px] text-muted">客单价分布未接入。</p>';
      var orderMeta = ordData && ordData.total != null ? '共 ' + ordData.total + ' 单' : (ordRows.length + ' 单');
      box.innerHTML = hero
        + venoOrd
        + detailCard('单量结构', '堂食 · 外卖 · 渠道', structure)
        + detailCard('出餐时长', prepTitle, prepBody + slowBody)
        + detailCard('时段分布', (peakHour != null ? '峰值 ' + peakHour + ' 时 · ' + peakCount + ' 单' : '当日') + ' · 可点选', hourBody)
        + detailCard('客单分布', '当日', aovBody)
        + detailCard('近 14 天', (avgOrders != null ? '日均 ' + avgOrders + ' 单' : '按日') + ' · 可点选', trendBodyOrd)
        + detailCard('订单明细', orderMeta, orderList);
      return;
    }
    if (metric === 'aov') {
      var chA = bodies[2] || null;
      var trA = bodies[3] || null;
      var ordA = bodies[4] || null;
      var aovRows = (ordA && ordA.code === 0 && ordA.data && Array.isArray(ordA.data.rows)) ? ordA.data.rows : [];
      var validAovRows = aovRows.filter(function (r) { return r.status !== '已退单' && typeof r.revenueFen === 'number'; });
      var chItemsA = (chA && chA.code === 0 && chA.data && Array.isArray(chA.data.items)) ? chA.data.items : [];
      var ptsA = (trA && trA.code === 0 && trA.data && Array.isArray(trA.data.points)) ? trA.data.points : [];
      var aovVal = k.aov != null ? k.aov : (k.revenue != null && k.validOrders ? Math.round(k.revenue / k.validOrders) : null);
      var prevAov = (k.prevDayRevenue != null && k.prevDayOrders) ? Math.round(k.prevDayRevenue / k.prevDayOrders) : null;
      var aovWow = (prevAov && aovVal != null) ? round1((aovVal - prevAov) / prevAov * 100) : null;
      var heroA = detailHero('客单价', aovVal != null ? fen(aovVal) : '—',
        '实收 ' + (k.revenue != null ? fen(k.revenue) : '—') + ' ÷ 有效 ' + (k.validOrders != null ? k.validOrders : '—') + ' 单',
        isToday ? '今日进行中' : (aovWow != null ? '较昨日 ' + (aovWow >= 0 ? '+' : '') + aovWow + '%' : '较昨日 —'),
        isToday || aovWow == null ? 'text-muted' : (aovWow >= 0 ? 'text-green' : 'text-risk'));
      var aovPts = ptsA.slice(-14).map(function (p) {
        var o = Number(p.orders);
        return { label: String(p.label), orders: o, revenue: Number(p.revenue), aov: o ? Math.round(Number(p.revenue) / o) : null };
      }).filter(function (p) { return p.aov != null; });
      var aovAvg = aovPts.length ? Math.round(aovPts.reduce(function (s, p) { return s + p.aov; }, 0) / aovPts.length) : null;
      var maxAov = Math.max.apply(null, aovPts.map(function (p) { return p.aov; }).concat([1]));
      var todayKeyA = String(date).slice(5).replace('-', '/');
      var aovNoteDefault = '今日 ' + (aovVal != null ? fen(aovVal) : '—') + (aovAvg != null ? ' · 14 天均值 ' + fen(aovAvg) : '') + ' · 点柱子看每日';
      var avgAovBottom = aovAvg != null ? Math.max(0, Math.min(92, (aovAvg / maxAov) * 82)) : null;
      var aovTrendBody = aovPts.length
        ? '<div class="relative h-[100px]" data-aov-bars data-sel="' + (aovPts.length - 1) + '">'
          + '<div class="absolute inset-x-0" style="bottom:25%;border-top:1px dashed rgba(26,34,56,.06);"></div>'
          + '<div class="absolute inset-x-0" style="bottom:50%;border-top:1px dashed rgba(26,34,56,.06);"></div>'
          + '<div class="absolute inset-x-0" style="bottom:75%;border-top:1px dashed rgba(26,34,56,.06);"></div>'
          + (avgAovBottom != null ? '<div class="absolute left-0 right-0" style="bottom:' + avgAovBottom + '%;border-top:1px dashed rgba(26,34,56,.24);"></div>' : '')
          + '<div class="absolute inset-0 flex items-end gap-[3px]">'
          + aovPts.map(function (p, i) {
            var h = Math.max(6, Math.round((p.aov / maxAov) * 82));
            var isTodayA = String(p.label).replace('-', '/') === todayKeyA;
            var isLast = i === aovPts.length - 1;
            var labelPos = isLast ? 'right:4px;' : 'left:50%;transform:translateX(-50%);';
            return '<div class="relative flex-1 flex flex-col justify-end items-center h-full" style="cursor:pointer;"'
              + ' data-abar="' + i + '" data-aov-text="' + esc(fen(p.aov)) + '" data-day="' + esc(String(p.label).replace('-', '/')) + '"'
              + (isTodayA ? ' data-today="1"' : '') + '>'
              + '<span class="abar-label absolute font-label-sm text-[9px] font-semibold" style="' + labelPos + 'bottom:calc(' + h + '% + 5px);white-space:nowrap;display:' + (isTodayA ? 'block' : 'none') + ';background:#1a2238;color:#fff;padding:1px 5px;border-radius:5px;">' + fen(p.aov) + '</span>'
              + '<div class="abar-fill rounded-[3px]" style="height:' + h + '%;width:' + (isTodayA ? '78%' : '64%') + ';background:' + (isTodayA ? '#1a2238' : 'rgba(26,34,56,.12)') + (isTodayA ? ';box-shadow:0 4px 12px rgba(26,34,56,.25)' : '') + ';transition:width .18s ease,background .18s ease,box-shadow .18s ease;"></div></div>';
          }).join('')
          + '</div></div>'
          + '<div class="flex justify-between mt-2 font-label-sm text-[10px] text-muted">'
          + '<span>' + esc(String(aovPts[0].label).replace('-', '/')) + '</span>'
          + '<span>' + esc(String(aovPts[Math.floor(aovPts.length / 2)].label).replace('-', '/')) + '</span>'
          + '<span>' + esc(String(aovPts[aovPts.length - 1].label).replace('-', '/')) + '</span>'
          + '</div>'
          + '<p class="abar-note font-label-sm text-[11px] text-muted mt-2.5" data-default="' + esc(aovNoteDefault) + '">' + esc(aovNoteDefault) + '</p>'
        : '<p class="font-label-sm text-[11px] text-muted">趋势未取到。</p>';
      var bucketDefs = [
        { label: '¥0–29', min: 0, max: 3000 },
        { label: '¥30–49', min: 3000, max: 5000 },
        { label: '¥50–79', min: 5000, max: 8000 },
        { label: '¥80–119', min: 8000, max: 12000 },
        { label: '¥120 以上', min: 12000, max: Infinity },
      ];
      var distA = bucketDefs.map(function (b) {
        var count = validAovRows.filter(function (r) { return r.revenueFen >= b.min && r.revenueFen < b.max; }).length;
        return { label: b.label, count: count, pct: validAovRows.length ? Math.round(count / validAovRows.length * 100) : null };
      });
      var distTotal = validAovRows.length;
      var smallCount = distA[0].count + distA[1].count;
      var smallPct = distTotal ? Math.round(smallCount / distTotal * 100) : null;
      var paletteA = ['#1a2238', 'rgba(26,34,56,.66)', 'rgba(26,34,56,.42)', 'rgba(26,34,56,.24)', '#c9a86a'];
      var distBodyA = distTotal
        ? '<div class="flex h-2.5 rounded-full overflow-hidden bg-line">'
          + distA.map(function (d, i) {
            return '<div style="width:' + (d.pct || 0) + '%;background:' + paletteA[i % paletteA.length] + ';"></div>';
          }).join('') + '</div>'
          + '<div class="mt-3.5 space-y-2">'
          + distA.map(function (d, i) {
            return '<div class="flex items-center gap-2"><span class="w-1.5 h-1.5 rounded-full shrink-0" style="background:' + paletteA[i % paletteA.length] + ';"></span>'
              + '<span class="font-label-sm text-[11px] text-muted">' + esc(d.label) + '</span>'
              + '<span class="ml-auto font-label-sm text-[11px] text-ink" style="font-variant-numeric:tabular-nums;">' + d.count + ' 单 · ' + (d.pct != null ? d.pct + '%' : '—') + '</span></div>';
          }).join('') + '</div>'
          + '<p class="font-label-sm text-[11px] text-muted mt-3">订单样本 ' + distTotal + ' 单 · 均值 ' + (aovVal != null ? fen(aovVal) : '—') + '</p>'
        : '<p class="font-label-sm text-[11px] text-muted">订单明细未取到。</p>';
      var chAgg = {};
      validAovRows.forEach(function (r) {
        var c = r.channel || '其他';
        if (!chAgg[c]) chAgg[c] = { orders: 0, revenue: 0 };
        chAgg[c].orders += 1;
        chAgg[c].revenue += r.revenueFen;
      });
      var chAov = Object.keys(chAgg).map(function (c) {
        var o = chAgg[c];
        return { channel: c, orders: o.orders, aov: o.orders ? Math.round(o.revenue / o.orders) : null };
      }).sort(function (a, b) { return (b.aov || 0) - (a.aov || 0); });
      var maxChAov = Math.max.apply(null, chAov.map(function (c) { return c.aov || 0; }).concat([1]));
      var chRowsA = chAov.length ? chAov.map(function (c, i) {
        var w = c.aov ? Math.max(6, Math.round(c.aov / maxChAov * 100)) : 0;
        return '<div class="py-3" style="box-shadow:inset 0 -1px 0 #dddcd5;">'
          + '<div class="flex items-baseline justify-between"><span class="font-label-sm text-[12px] text-ink font-medium">' + esc(c.channel) + '</span>'
          + '<span class="flex items-baseline gap-2"><span class="font-headline text-[16px] text-ink font-semibold" style="font-variant-numeric:tabular-nums;">' + (c.aov != null ? fen(c.aov) : '—') + '</span>'
          + '<span class="font-label-sm text-[10.5px] text-muted">' + c.orders + ' 单</span></span></div>'
          + '<div class="mt-2 h-[6px] rounded-full overflow-hidden" style="background:rgba(26,34,56,.07);">'
          + '<div class="h-full rounded-full" style="width:' + w + '%;background:' + (i === 0 ? '#1a2238' : 'rgba(26,34,56,.35)') + ';"></div></div></div>';
      }).join('') : '<p class="font-label-sm text-[11px] text-muted">订单明细未取到。</p>';
      var chOf = function (key) {
        for (var ci = 0; ci < chItemsA.length; ci += 1) if (chItemsA[ci].channel === key) return chItemsA[ci];
        return null;
      };
      var dineA = chOf('dinein');
      var deliA = chOf('delivery');
      var dineAov = dineA && dineA.orders ? Math.round(dineA.amount / dineA.orders) : null;
      var deliAov = deliA && deliA.orders ? Math.round(deliA.amount / deliA.orders) : null;
      var chSplit = (dineAov != null || deliAov != null)
        ? '<div class="grid grid-cols-2 gap-3 mb-1">'
          + '<div><div class="font-label-sm text-[10.5px] text-muted">堂食客单</div>'
          + '<div class="mt-1 flex items-baseline gap-1.5"><span class="font-title-lg text-[26px] font-semibold text-ink leading-none" style="font-variant-numeric:tabular-nums;">' + (dineAov != null ? fen(dineAov) : '—') + '</span>'
          + '<span class="font-label-sm text-[11px] text-muted">' + (dineA && dineA.orders != null ? dineA.orders + ' 单' : '') + '</span></div></div>'
          + '<div class="text-right"><div class="font-label-sm text-[10.5px] text-muted">外卖客单</div>'
          + '<div class="mt-1 flex items-baseline gap-1.5 justify-end"><span class="font-title-lg text-[26px] font-semibold leading-none" style="color:#a8874a;font-variant-numeric:tabular-nums;">' + (deliAov != null ? fen(deliAov) : '—') + '</span>'
          + '<span class="font-label-sm text-[11px] text-muted">' + (deliA && deliA.orders != null ? deliA.orders + ' 单' : '') + '</span></div></div></div>'
        : '';
      var aovHead = '客单价 ' + (aovVal != null ? fen(aovVal) : '—');
      if (dineAov != null && deliAov != null) {
        aovHead += deliAov < dineAov
          ? '，外卖 ' + fen(deliAov) + ' 在拉低整体。'
          : '，外卖 ' + fen(deliAov) + ' 高于堂食。';
      } else if (smallPct != null) {
        aovHead += '，' + smallPct + '% 的订单在 ¥50 以下。';
      } else {
        aovHead += '。';
      }
      var explainA = '';
      if (dineAov != null && deliAov != null) {
        explainA = '堂食 ' + dineA.orders + ' 单客单 ' + fen(dineAov) + '，外卖 ' + deliA.orders + ' 单客单 ' + fen(deliAov)
          + '，差 ' + fen(Math.abs(dineAov - deliAov)) + '。';
        if (distTotal) explainA += '¥50 以下小单 ' + smallCount + ' 单，占 ' + smallPct + '%。';
      } else if (distTotal) {
        explainA = '订单样本 ' + distTotal + ' 单，¥50 以下小单 ' + smallCount + ' 单占 ' + smallPct + '%。';
      } else if (aovWow != null) {
        explainA = '客单较昨日' + (aovWow >= 0 ? '高' : '低') + Math.abs(aovWow) + '%。';
      } else {
        explainA = '订单明细未取到，只能看客单总额。';
      }
      var adviceA = (deliAov != null && dineAov != null && deliAov < dineAov)
        ? '外卖用加购和满减把单笔往 ¥40 拉；堂食主推双人套餐，把 ¥50 出头的小单抬到 ¥80 档。'
        : '把销量最高的单品组进套餐，先抬 ¥50 以下小单的客单。';
      var askA = '今天客单价 ' + (aovVal != null ? fen(aovVal) : '—')
        + (deliAov != null && dineAov != null ? '，外卖只有 ' + fen(deliAov) + '、堂食 ' + fen(dineAov) : '')
        + (smallPct != null ? '，¥50 以下小单占 ' + smallPct + '%' : '') + '，怎么把客单拉上去？';
      var venoA = '<section class="owner-card rounded-[22px] p-4">'
        + '<div class="flex items-center justify-between mb-1"><div class="flex items-center gap-2">'
        + '<div class="w-7 h-7 flex items-center justify-center overflow-hidden"><img src="assets/veno-head.png" alt="Veno" style="width:28px;height:28px;display:block;transform:scale(2.65);mix-blend-mode:multiply"/></div>'
        + '<span class="font-title-md text-[15px] font-semibold text-ink">Veno 判断</span></div>'
        + '<span class="px-2 py-0.5 rounded-full bg-cream ink-48 font-label-sm text-[10.5px] font-medium">经营诊断</span></div>'
        + '<h3 class="font-title-md text-[15.5px] font-semibold text-ink leading-[1.5] mt-2">' + esc(aovHead) + '</h3>'
        + '<div class="grid grid-cols-3 gap-2 mt-3">'
        + '<div class="bento-well kpi-well px-2.5 py-2"><div class="kpi-well-label">较昨日</div><div class="kpi-well-val ' + (aovWow == null ? '' : aovWow >= 0 ? 'text-green' : 'text-risk') + '">' + (aovWow == null ? '—' : (aovWow > 0 ? '+' : '') + aovWow + '%') + '</div></div>'
        + '<div class="bento-well kpi-well px-2.5 py-2"><div class="kpi-well-label">14天均值</div><div class="kpi-well-val">' + (aovAvg != null ? fen(aovAvg) : '—') + '</div></div>'
        + '<div class="bento-well kpi-well px-2.5 py-2"><div class="kpi-well-label">外卖客单</div><div class="kpi-well-val">' + (deliAov != null ? fen(deliAov) : '—') + '</div></div>'
        + '</div>'
        + '<p class="font-body-sm text-[13px] text-ink leading-relaxed mt-3">' + esc(explainA) + '</p>'
        + '<div class="mt-3 pt-3" style="border-top:1px solid rgba(26,34,56,.08)"><span class="font-label-sm text-[10.5px] ink-48">建议</span><p class="font-body-sm text-[13px] text-ink mt-0.5 leading-relaxed">' + esc(adviceA) + '</p></div>'
        + '<a href="02-Veno工作台-手机.html?ask=' + encodeURIComponent(askA) + '" class="mt-3 flex items-center justify-center gap-1.5 rounded-full h-9 bg-ink text-paper font-label-md text-[12.5px] font-semibold active:scale-[0.98] transition" style="text-decoration:none;">问 Veno →</a>'
        + '</section>';
      var topA = validAovRows.slice().sort(function (a, b) { return (b.revenueFen || 0) - (a.revenueFen || 0); }).slice(0, 3);
      var topBody = topA.length ? topA.map(function (r) {
        var goods = orderGoodsText(r.goods, 3);
        return '<div class="flex items-center gap-3 py-2.5" style="box-shadow:inset 0 -1px 0 #dddcd5;">'
          + '<div class="w-10 shrink-0"><div class="font-headline text-[12px] font-semibold text-ink" style="font-variant-numeric:tabular-nums;">' + esc(r.createdAt ? String(r.createdAt).slice(11, 16) : '—') + '</div>'
          + '<div class="font-label-sm text-[9.5px] text-muted mt-0.5 truncate">' + esc(r.channel || '') + '</div></div>'
          + '<div class="min-w-0 flex-1 font-body-sm text-[12.5px] text-ink truncate">' + esc(goods || '明细未同步') + '</div>'
          + '<span class="font-headline text-[13px] font-semibold text-ink shrink-0" style="font-variant-numeric:tabular-nums;">' + fen(r.revenueFen) + '</span></div>';
      }).join('') : '<p class="font-label-sm text-[11px] text-muted">订单明细未取到。</p>';
      var mpGuest = g.miniprogram || null;
      var mpAovCard = '';
      if (mpGuest && (mpGuest.day || mpGuest.month)) {
        var mpDc = (mpGuest.day && mpGuest.day.consumption) || {};
        var mpMc = (mpGuest.month && mpGuest.month.consumption) || {};
        var mpMm = (mpGuest.month && mpGuest.month.members) || (mpGuest.day && mpGuest.day.members) || {};
        var mpPt = (mpGuest.month && mpGuest.month.points) || (mpGuest.day && mpGuest.day.points) || {};
        var mpHtml = '<div class="grid grid-cols-2 gap-2.5">'
          + '<div class="bento-well kpi-well px-3 py-2.5"><div class="kpi-well-label">当日小程序消费</div>'
          + '<div class="kpi-well-val">' + (mpDc.net_paid_fen != null ? fen(mpDc.net_paid_fen) : '—') + '</div>'
          + '<div class="font-label-sm text-[10.5px] text-muted mt-1 truncate">' + int(mpDc.paid_order_count || 0) + ' 单 · ' + int(mpDc.paying_member_count || 0) + ' 人</div></div>'
          + '<div class="bento-well kpi-well px-3 py-2.5"><div class="kpi-well-label">小程序客单价</div>'
          + '<div class="kpi-well-val">' + (mpDc.paid_order_count ? fen(mpDc.avg_order_net_fen) : (mpMc.paid_order_count ? fen(mpMc.avg_order_net_fen) : '—')) + '</div>'
          + '<div class="font-label-sm text-[10.5px] text-muted mt-1 truncate">' + (mpDc.paid_order_count ? '当日均价' : '本月均价') + '</div></div>'
          + '<div class="bento-well kpi-well px-3 py-2.5"><div class="kpi-well-label">本月会员净实收</div>'
          + '<div class="kpi-well-val">' + (mpMc.net_paid_fen != null ? fen(mpMc.net_paid_fen) : '—') + '</div>'
          + '<div class="font-label-sm text-[10.5px] text-muted mt-1 truncate">' + int(mpMc.paid_order_count || 0) + ' 单 · ' + int(mpMc.paying_member_count || 0) + ' 位会员</div></div>'
          + '<div class="bento-well kpi-well px-3 py-2.5"><div class="kpi-well-label">正式会员 / 积分</div>'
          + '<div class="kpi-well-val">' + int(mpMm.enrolled_members != null ? mpMm.enrolled_members : (mpMm.total_members || 0)) + ' 人</div>'
          + '<div class="font-label-sm text-[10.5px] text-muted mt-1 truncate">总账号 ' + int(mpMm.total_members || 0) + ' · 余 ' + int(mpPt.all_time_consumption_balance || 0) + ' 分</div></div>'
          + '</div>'
          + '<p class="font-label-sm text-[10.5px] text-muted mt-2.5 leading-relaxed">小程序堂食扫码单已同步计入门店堂食实收，此处为自有会员消费拆解。</p>'
          + '<a href="03b-会员分析-手机.html" class="mt-2.5 pt-2.5 flex items-center justify-between active:opacity-70" style="border-top:1px solid rgba(221,220,213,.75);text-decoration:none">'
          + '<span class="font-label-sm text-[11.5px] text-muted">查看会员消费榜、订单与积分流水</span>'
          + '<span class="inline-flex items-center gap-0.5 font-label-md text-[12px] font-semibold" style="color:#8a6a2f">会员分析<span class="material-symbols-outlined text-[15px]">chevron_right</span></span></a>';
        mpAovCard = detailCard('Tévo 会员消费', '小程序 · 真会员系统', mpHtml);
      }
      var mtStoredCard = '';
      if (g.memberAov != null || g.repurchaseRatePct != null || g.memberRevenueSharePct != null) {
        var mtHtml = '<div class="grid grid-cols-3 gap-2">'
          + '<div class="bento-well kpi-well px-2.5 py-2.5"><div class="kpi-well-label">储值卡客单</div>'
          + '<div class="kpi-well-val">' + (g.memberAov != null ? fen(g.memberAov) : '—') + '</div></div>'
          + '<div class="bento-well kpi-well px-2.5 py-2.5"><div class="kpi-well-label">占 POS 实收</div>'
          + '<div class="kpi-well-val">' + (g.memberRevenueSharePct != null ? g.memberRevenueSharePct + '%' : '—') + '</div></div>'
          + '<div class="bento-well kpi-well px-2.5 py-2.5"><div class="kpi-well-label">储值复购率</div>'
          + '<div class="kpi-well-val">' + (g.repurchaseRatePct != null ? g.repurchaseRatePct + '%' : '—') + '</div></div>'
          + '</div>'
          + '<p class="font-label-sm text-[10.5px] text-muted mt-2.5 leading-relaxed">美团体系为门店储值卡系统，与小程序 Tévo 会员系统独立核算。</p>';
        mtStoredCard = detailCard('美团储值系统', 'POS 储值卡口径', mtHtml);
      }
      box.innerHTML = heroA
        + venoA
        + detailCard('客单结构', '堂食 · 外卖 · 渠道', chSplit + chRowsA)
        + mpAovCard
        + mtStoredCard
        + detailCard('客单分布', distTotal ? distTotal + ' 单 · 5 档' : '当日', distBodyA)
        + detailCard('近 14 天', (aovAvg != null ? '均值 ' + fen(aovAvg) : '按日') + ' · 可点选', aovTrendBody)
        + detailCard('大单', '实收 Top 3', topBody);
      return;
    }
    // revenue
    var rhythm = bodies[2] || null;
    var channels = bodies[3] || null;
    var trend = bodies[4] || null;
    var insBody = bodies[5] || null;
    var ins = (insBody && insBody.code === 0 && insBody.data && insBody.data.insights) || null;
    var askText = (insBody && insBody.code === 0 && insBody.data && insBody.data.ask) || '';
    var hourly = ((rhythm && rhythm.data && rhythm.data.hourly) || []).map(function (h) { return { hour: Number(h.hour), value: Number(h.today) || 0 }; });
    var periods = [
      { label: '午市', start: 11, end: 14 },
      { label: '下午茶', start: 14, end: 17 },
      { label: '晚市', start: 17, end: 22 },
    ];
    var periodData = periods.map(function (p) {
      return {
        label: p.label,
        amount: hourly.reduce(function (s, x) { return s + (x.hour >= p.start && x.hour < p.end ? x.value : 0); }, 0),
      };
    });
    var periodMax = Math.max.apply(null, periodData.map(function (p) { return p.amount || 0; }).concat([1]));
    var periodRows = periodData.map(function (p) {
      var w = p.amount ? Math.max(4, Math.round((p.amount / periodMax) * 100)) : 0;
      return '<div class="py-2.5" style="box-shadow:inset 0 -1px 0 #dddcd5;">'
        + '<div class="flex items-baseline justify-between"><span class="font-label-sm text-[12px] text-muted">' + p.label + '</span>'
        + '<span class="font-headline text-[14px] text-ink" style="font-variant-numeric:tabular-nums;'
        + (p.amount ? 'cursor:pointer;' : '') + '"'
        + (p.amount ? ' data-exact="' + esc(fen(p.amount)) + '" data-short="' + esc(yuan0(p.amount)) + '"' : '')
        + '>' + (p.amount ? yuan0(p.amount) : '—') + '</span></div>'
        + '<div class="mt-2 h-[5px] rounded-full overflow-hidden" style="background:rgba(26,34,56,.07);">'
        + '<div class="h-full rounded-full" style="width:' + w + '%;background:rgba(26,34,56,.55);"></div></div></div>';
    }).join('');
    var peak = hourly.slice().sort(function (a, b) { return b.value - a.value; })[0];
    var chItems = (channels && channels.data && channels.data.items) || [];
    var chName = { dinein: '店内堂食', delivery: '外卖配送' };
    var chRows = chItems.map(function (x) {
      var pctv = x.pct != null ? x.pct : 0;
      var meta = [];
      if (x.orders != null) meta.push(x.orders + ' 单');
      meta.push(pctv + '%');
      return '<div class="py-2.5" style="box-shadow:inset 0 -1px 0 #dddcd5;">'
        + '<div class="flex items-baseline justify-between"><span class="font-label-sm text-[12px] text-muted">' + (chName[x.channel] || x.name) + '</span>'
        + '<span class="flex items-baseline gap-2"><span class="font-headline text-[15px] text-ink" style="font-variant-numeric:tabular-nums;'
        + (x.amount != null ? 'cursor:pointer;' : '') + '"'
        + (x.amount != null ? ' data-exact="' + esc(fen(x.amount)) + '" data-short="' + esc(yuan0(x.amount)) + '"' : '')
        + '>' + (x.amount != null ? yuan0(x.amount) : '—') + '</span>'
        + '<span class="font-label-sm text-[11px] text-muted" style="font-variant-numeric:tabular-nums;">' + meta.join(' · ') + '</span></span></div>'
        + '<div class="mt-2 h-[6px] rounded-full overflow-hidden" style="background:rgba(26,34,56,.07);">'
        + '<div class="h-full rounded-full" style="width:' + pctv + '%;background:#1a2238;"></div></div></div>';
    }).join('');
    var chGroupon = (channels && channels.data && channels.data.groupon) || null;
    var chGrouponRow = chGroupon && chGroupon.count != null
      ? '<div class="flex items-baseline justify-between py-2.5" style="box-shadow:inset 0 -1px 0 #dddcd5;">'
        + '<span class="font-label-sm text-[12px] text-muted">团购核销</span>'
        + '<span class="flex items-baseline gap-2"><span class="font-headline text-[15px] text-ink" style="font-variant-numeric:tabular-nums;">' + chGroupon.count + ' 笔</span>'
        + '<span class="font-label-sm text-[11px] text-muted">' + (chGroupon.amountFen != null ? yuan0(chGroupon.amountFen) : '—')
        + (chGroupon.redeemRatePct != null ? ' · 核销率 ' + chGroupon.redeemRatePct + '%' : '') + '</span></span></div>'
      : '';
    var chBody = chRows || chGrouponRow
      ? '<div>' + chRows + chGrouponRow + '</div>'
      : '<p class="font-label-sm text-[11px] text-muted">收入构成未接入。</p>';
    var points = (trend && trend.data && trend.data.points) || [];
    var last7 = points.slice(-7);
    var trendMax = Math.max.apply(null, last7.map(function (p) { return p.revenue || 0; }).concat([1]));
    var trendBars = last7.map(function (p) {
      var v = p.revenue || 0;
      var h = Math.max(6, Math.round((v / trendMax) * 86));
      var isToday = String(p.label) === date.slice(5);
      return '<div class="rev7-bar relative flex-1 flex flex-col justify-end h-full" style="cursor:pointer;'
        + (isToday ? 'background:rgba(26,34,56,.06);border-radius:8px;' : '') + '"'
        + (isToday ? ' data-today="1"' : '')
        + ' data-bar-note="' + esc(String(p.label) + ' 实收 ' + fen(v)) + '">'
        + (isToday
          ? '<span class="rev7-amount absolute left-1/2 font-label-sm text-[10px] text-white px-1.5 rounded-full" style="bottom:calc(' + h + '% + 6px);transform:translateX(-50%);background:#1a2238;line-height:16px;white-space:nowrap;box-shadow:0 2px 6px rgba(26,34,56,.18);">' + esc(yuan0(v)) + '</span>'
          : '')
        + '<div class="rev7-bar-fill mx-auto w-[58%] rounded-full" style="height:' + h + '%;background:'
        + (isToday ? '#1a2238;box-shadow:0 3px 10px rgba(26,34,56,.20)' : 'rgba(26,34,56,.12)') + ';"></div></div>';
    }).join('');
    var trendLabels = last7.map(function (p) {
      var isToday = String(p.label) === date.slice(5);
      return '<div class="flex-1 text-center font-label-sm text-[10px] ' + (isToday ? 'text-ink' : 'text-muted') + '"'
        + (isToday ? ' style="font-weight:600;"' : '') + '>' + esc(String(p.label).slice(3)) + '</div>';
    }).join('');
    var trendAvg = last7.length ? Math.round(last7.reduce(function (s, p) { return s + (p.revenue || 0); }, 0) / last7.length) : null;
    var trendNoteText = '今日 ' + (k.revenue != null ? fen(k.revenue) : '—')
      + ' · 7 日均值 ' + (trendAvg != null ? yuan0(trendAvg) : '—');
    var trendBody = last7.length
      ? '<div class="rev7-bars relative flex items-end gap-1.5 h-[100px]">' + trendBars + '</div>'
        + '<div class="flex gap-1.5 mt-2">' + trendLabels + '</div>'
        + '<p class="rev7-note font-label-sm text-[11px] text-muted mt-2.5" data-default="' + esc(trendNoteText) + '">' + esc(trendNoteText) + '</p>'
      : '<p class="font-label-sm text-[11px] text-muted">趋势未接入。</p>';
    if ((!ins || !ins.length) && k.revenue > 0) {
      var fb = [];
      if (isToday && st && st.pct != null) {
        fb.push({
          level: st.pct >= 0 ? 'good' : (st.pct <= -15 ? 'warn' : 'flat'),
          text: '今日至今实收 ' + fen(k.revenue) + '，较昨日同期' + (st.pct >= 0 ? '增长 ' : '下降 ') + Math.abs(st.pct) + '%'
            + (trendAvg != null ? '；近 7 日均值 ' + yuan0(trendAvg) : '') + '。',
        });
      } else if (!isToday && k.wowPct != null) {
        fb.push({
          level: k.wowPct >= 0 ? 'good' : 'warn',
          text: '当日实收 ' + fen(k.revenue) + '，较昨日' + (k.wowPct >= 0 ? '增长 ' : '下降 ') + Math.abs(k.wowPct) + '%。',
        });
      } else {
        fb.push({
          level: 'flat',
          text: (isToday ? '今日至今实收 ' : '当日实收 ') + fen(k.revenue)
            + (trendAvg != null ? '，近 7 日均值 ' + yuan0(trendAvg) : '') + '。',
        });
      }
      if (peak && peak.value > 0) {
        fb.push({
          level: 'flat',
          text: '峰值出现在 ' + String(peak.hour).padStart(2, '0') + ':00 时段，单小时实收 ' + fen(peak.value) + '。',
        });
      }
      if (chItems.length) {
        var chSummary = chItems.map(function (x) {
          return (chName[x.channel] || x.name) + ' ' + (x.orders != null ? x.orders + ' 单' : '') + (x.pct != null ? '（占 ' + x.pct + '%）' : '');
        }).join('，');
        if (chSummary) fb.push({ level: 'flat', text: chSummary + '。' });
      }
      ins = fb;
      if (!askText) {
        askText = (isToday ? '今天至今' : '当日') + '实收 ' + fen(k.revenue)
          + (k.orders != null ? '，共 ' + k.orders + ' 单' : '') + '。帮我看下经营上哪里最值得调整？';
      }
    }
    var heroR = detailHero('营业实收', k.revenue != null ? fen(k.revenue) : '—',
      '营业额 ' + (k.gross != null ? fen(k.gross) : '—') + ' · 扣佣折 ' + (k.discount != null ? fen(k.discount) : '—'),
      isToday
        ? (st && st.pct != null ? '较昨日同期 ' + (st.pct >= 0 ? '+' : '') + st.pct + '%' : '今日进行中')
        : (k.wowPct != null ? '较昨日 ' + (k.wowPct >= 0 ? '+' : '') + k.wowPct + '%' : '较昨日 —'),
      isToday
        ? (st && st.pct != null ? (st.pct >= 0 ? 'text-green' : 'text-risk') : 'text-muted')
        : (k.wowPct == null ? 'text-muted' : (k.wowPct >= 0 ? 'text-green' : 'text-risk')));
    box.innerHTML = heroR
      + insightCard(ins, askText)
      + detailCard('今日分时', peak ? '峰值 ' + String(peak.hour).padStart(2, '0') + ':00' : '—', periodRows || '<p class="font-label-sm text-[11px] text-muted">分时未接入。</p>')
      + detailCard('收入构成', '当日', chBody)
      + detailCard('近 7 天实收', '趋势', trendBody)
      + detailCard('退款', '当日', '<div>'
        + '<div class="flex items-center justify-between py-2" style="box-shadow:inset 0 -1px 0 #dddcd5;"><span class="font-label-sm text-[12px] text-muted">退款笔数</span><span class="font-headline text-[15px] text-ink">' + (k.refunds != null ? k.refunds + ' 笔' : '—') + '</span></div>'
        + '<div class="flex items-center justify-between py-2" style="box-shadow:inset 0 -1px 0 #dddcd5;"><span class="font-label-sm text-[12px] text-muted">退款金额</span><span class="font-headline text-[15px] text-ink">' + (k.refundFen != null ? fen(k.refundFen) : '—') + '</span></div>'
        + '<div class="flex items-center justify-between py-2"><span class="font-label-sm text-[12px] text-muted">退款率</span><span class="font-headline text-[15px] text-ink">' + (k.refundRatePct != null ? k.refundRatePct + '%' : '—') + '</span></div>'
        + (function () {
          var rows = k.refundItems || [];
          if (!rows.length) return '';
          return '<div class="pt-3 mt-1" style="box-shadow:inset 0 1px 0 #dddcd5;">'
            + '<div class="font-label-sm text-[11px] text-muted mb-1">退了什么</div>'
            + rows.map(function (r, i) {
              var goods = r.goods || [];
              var head = goods.length
                ? goods.map(function (g) { return esc(g.name) + ' ×' + g.quantity; }).join('、')
                : (r.reason ? esc(r.reason) : '未提供商品明细');
              var meta = [r.time, goods.length ? r.reason : null, r.type].filter(Boolean).join(' · ');
              return '<div class="py-2" style="' + (i < rows.length - 1 ? 'box-shadow:inset 0 -1px 0 #ecebe5;' : '') + '">'
                + '<div class="flex items-baseline justify-between gap-2"><span class="font-body text-[12px] text-ink" style="line-height:1.5;min-width:0;overflow-wrap:anywhere;">' + head + '</span><span class="font-headline text-[12px] text-ink whitespace-nowrap">' + fen(r.amountFen) + '</span></div>'
                + (meta ? '<div class="font-label-sm text-[11px] text-muted mt-0.5">' + esc(meta) + '</div>' : '')
                + '</div>';
            }).join('')
            + '</div>';
        })()
        + '</div>');
    }, function () {
      box.innerHTML = detailEmpty('指标数据读取失败');
    }, { canPaintCached: function (arr) { return Boolean(arr[0] && arr[0].code === 0); } });
  }

  async function loadMonthMetric(metric, date, box) {
    if (metric === 'aov') {
      var trendUrlA = API + '/owner/v1/owner/metrics/revenue-trend?date=' + encodeURIComponent(date) + '&range=month';
      await swrFetchJson(trendUrlA, function (abody) {
        var ad = (abody && abody.code === 0 && abody.data) || {};
        var apts = (ad.points || []).map(function (p) {
          var o = Number(p.orders);
          return { label: String(p.label), orders: o, revenue: Number(p.revenue), aov: o ? Math.round(Number(p.revenue) / o) : null };
        }).filter(function (p) { return p.aov != null; });
        if (!apts.length) { box.innerHTML = detailEmpty('月度客单未取到，请稍后重试。'); return; }
        var curA = apts[apts.length - 1];
        var prevA = apts.length > 1 ? apts[apts.length - 2] : null;
        var aovDelta = prevA && prevA.aov ? round1((curA.aov - prevA.aov) / prevA.aov * 100) : null;
        var avgA = Math.round(apts.reduce(function (s, p) { return s + p.aov; }, 0) / apts.length);
        var last6 = apts.slice(-6);
        var maxA = Math.max.apply(null, last6.map(function (p) { return p.aov; }).concat([1]));
        var rowsA = last6.map(function (p) {
          var w = Math.max(6, Math.round(p.aov / maxA * 100));
          var isCur = p === last6[last6.length - 1];
          return '<div class="py-3" style="box-shadow:inset 0 -1px 0 #dddcd5;">'
            + '<div class="flex items-baseline justify-between"><span class="font-label-sm text-[12px] ' + (isCur ? 'text-ink font-medium' : 'text-muted') + '">' + esc(p.label) + '</span>'
            + '<span class="flex items-baseline gap-2"><span class="font-headline text-[15px] font-semibold" style="font-variant-numeric:tabular-nums;color:' + (isCur ? '#1a2238' : '#626777') + ';">' + fen(p.aov) + '</span>'
            + '<span class="font-label-sm text-[10.5px] text-muted">' + p.orders + ' 单</span></span></div>'
            + '<div class="mt-2 h-[5px] rounded-full overflow-hidden" style="background:rgba(26,34,56,.07);">'
            + '<div class="h-full rounded-full" style="width:' + w + '%;background:' + (isCur ? '#1a2238' : 'rgba(26,34,56,.28)') + ';"></div></div></div>';
        }).join('');
        box.innerHTML = detailHero('月度客单', fen(curA.aov),
            '实收 ' + fen(curA.revenue) + ' ÷ ' + curA.orders + ' 单',
            aovDelta != null ? '较上月 ' + (aovDelta >= 0 ? '+' : '') + aovDelta + '%' : '较上月 —',
            aovDelta == null ? 'text-muted' : (aovDelta >= 0 ? 'text-green' : 'text-risk'))
          + '<div class="grid grid-cols-3 gap-2">'
          + statBox('本月单量', curA.orders + ' 单')
          + statBox('6月均值', fen(avgA))
          + statBox('本月实收', yuan0(curA.revenue))
          + '</div>'
          + detailCard('近 6 个月', '客单 · 单量', rowsA)
          + venoCard('本月客单 ' + fen(curA.aov) + '，'
            + (aovDelta != null ? '较上月 ' + (aovDelta >= 0 ? '+' : '') + aovDelta + '%' : '上月无可比数据')
            + '；近 6 个月均值 ' + fen(avgA) + '，本月 ' + curA.orders + ' 单、实收 ' + yuan0(curA.revenue) + '。');
      }, function () {
        box.innerHTML = detailEmpty('月度客单未取到，请稍后重试。');
      });
      return;
    }
    if (metric === 'orders') {
      var trendUrlM = API + '/owner/v1/owner/metrics/revenue-trend?date=' + encodeURIComponent(date) + '&range=month';
      await swrFetchJson(trendUrlM, function (mbody) {
        var md = (mbody && mbody.code === 0 && mbody.data) || {};
        var months = md.points || [];
        var days = md.monthDays || [];
        if (!months.length) { box.innerHTML = detailEmpty('月度订单未取到，请稍后重试。'); return; }
        var cur = months[months.length - 1];
        var prev = months.length > 1 ? months[months.length - 2] : null;
        var mOrders = cur.orders != null ? cur.orders : null;
        var mRevenue = cur.revenue != null ? cur.revenue : null;
        var mAov = mOrders && mRevenue != null ? Math.round(mRevenue / mOrders) : null;
        var mDelta = mOrders != null && prev && prev.orders != null ? mOrders - prev.orders : null;
        var maxOrders = Math.max.apply(null, days.map(function (d) { return d.orders || 0; }).concat([1]));
        var bars = days.map(function (d) {
          var h = Math.max(5, Math.round((d.orders || 0) / maxOrders * 100));
          return '<div class="flex-1 flex flex-col justify-end h-full"><div class="w-full rounded-[4px]" style="height:' + h + '%;background:'
            + (d.label === date.slice(5) ? '#1a2238' : 'rgba(26,34,56,0.26)') + '" title="' + esc(d.label + ' ' + d.orders + ' 单') + '"></div></div>';
        }).join('');
        var dayBars = days.length
          ? '<div class="flex items-end gap-1 h-[80px]">' + bars + '</div><div class="flex gap-1 mt-2">'
            + days.map(function (d) {
              return '<div class="flex-1 text-center font-label-sm text-[9px] text-muted">' + esc(String(d.label).slice(3)) + '</div>';
            }).join('') + '</div>'
            + (function () {
              var best = days.slice().sort(function (a, b) { return (b.orders || 0) - (a.orders || 0); })[0];
              var avgDaily = Math.round(days.reduce(function (s, d) { return s + (d.orders || 0); }, 0) / days.length);
              return '<p class="font-label-sm text-[11px] text-muted mt-3">'
                + (best && best.orders ? '最高 ' + esc(best.label) + ' ' + best.orders + ' 单 · ' : '') + '日均 ' + avgDaily + ' 单</p>';
            })()
          : '<p class="font-label-sm text-[11px] text-muted">当月逐日单量未取到。</p>';
        var monthRows = months.slice(-6).map(function (m) {
          return '<div class="flex items-center justify-between py-2.5" style="box-shadow:inset 0 -1px 0 #dddcd5;">'
            + '<span class="w-12 font-label-sm text-[11px] text-muted">' + esc(m.label) + '</span>'
            + '<span class="flex-1 font-label-sm text-[11px] text-ink" style="font-variant-numeric:tabular-nums;">' + (m.orders != null ? m.orders + ' 单' : '—') + '</span>'
            + '<span class="w-20 text-right font-label-sm text-[11px] text-muted">' + (m.revenue != null ? yuan0(m.revenue) : '—') + '</span></div>';
        }).join('');
        box.innerHTML = detailHero('月度订单', mOrders != null ? mOrders + ' 单' : '—',
            '实收 ' + (mRevenue != null ? yuan0(mRevenue) : '—') + ' · 客单 ' + (mAov != null ? fen(mAov) : '—'),
            mDelta != null ? '较上月 ' + (mDelta >= 0 ? '+' : '') + mDelta + ' 单' : '较上月 —',
            mDelta == null ? 'text-muted' : (mDelta >= 0 ? 'text-green' : 'text-risk'))
          + detailCard('当月逐日', '单量', dayBars)
          + detailCard('近 6 个月', '单量 · 实收', monthRows)
          + venoCard('最近月度订单 ' + (mOrders != null ? mOrders : '—') + ' 单，实收 ' + (mRevenue != null ? yuan0(mRevenue) : '—') + '。');
      }, function () {
        box.innerHTML = detailEmpty('月度订单未取到，请稍后重试。');
      });
      return;
    }
    var finUrl = API + '/owner/v1/owner/finance/monthly';
    await swrFetchJson(finUrl, function (body) {
      var d = body && body.code === 0 && body.data ? body.data : {};
      var months = (d.months || []).filter(function (m) { return m && m.total_cost_fen != null; });
      if (!months.length) { box.innerHTML = detailEmpty('固定成本月度数据未上传'); return; }
      var latest = months[months.length - 1];
      var prev = months.length > 1 ? months[months.length - 2] : null;
      var head = monthHeading(latest.month);
      var rev = latest.revenue_fen, net = latest.net_profit_fen, cost = latest.total_cost_fen;
      var margin = rev && net != null ? round1(net / rev * 100) : null;
      var prevMargin = prev && prev.revenue_fen && prev.net_profit_fen != null ? round1(prev.net_profit_fen / prev.revenue_fen * 100) : null;
      if (metric === 'margin') {
        var marginRows = months.slice(-6).map(function (m) {
          var pct = m.revenue_fen && m.net_profit_fen != null ? round1(m.net_profit_fen / m.revenue_fen * 100) : null;
          return '<div class="flex items-center justify-between py-2.5" style="box-shadow:inset 0 -1px 0 #dddcd5;"><span class="font-label-sm text-[11px] text-muted">' + esc(monthLabel(m.month)) + '</span>'
            + '<span class="font-headline text-[13px] ' + (pct != null && pct < 0 ? 'text-risk' : 'text-ink') + '">' + (pct != null ? pct + '%' : '—') + '</span></div>';
        }).join('');
        box.innerHTML = detailHero('利润率', margin != null ? margin + '%' : '—', head + ' · 实收 ' + (rev != null ? yuan0(rev) : '—') + ' · 净利 ' + (net != null ? yuan0(net) : '—'),
          prevMargin != null && margin != null ? '较上月 ' + (margin - prevMargin >= 0 ? '+' : '') + round1(margin - prevMargin) + 'pt' : '较上月 —',
          prevMargin != null && margin != null ? (margin - prevMargin >= 0 ? 'text-green' : 'text-risk') : 'text-muted')
          + detailCard('近 6 个月', '利润率', marginRows)
          + venoCard('最近月度 ' + head + ' 利润率 ' + (margin != null ? margin + '%' : '—') + '，实收 ' + (rev != null ? yuan0(rev) : '—') + '、净利 ' + (net != null ? yuan0(net) : '—') + '。');
        return;
      }
      if (metric === 'profit') {
        var rows = [
          { label: '原料耗用', value: latest.raw_materials_fen },
          { label: '工资', value: latest.wages_fen },
          { label: '房租', value: latest.rent_fen },
          { label: '水电物业', value: latest.utilities_fen },
          { label: '营销推广', value: latest.marketing_fen },
        ];
        var breakdown = rows.map(function (r) {
          var pct = cost && r.value != null ? Math.min(100, Math.round(r.value / cost * 100)) : 0;
          return '<div class="flex items-center gap-3 py-2"><span class="w-[68px] font-label-sm text-[11px] text-muted shrink-0">' + r.label + '</span>'
            + '<div class="flex-1 h-2 rounded-full bg-line overflow-hidden"><div class="h-full rounded-full bg-ink' + (r.label === '营销推广' ? '/60' : '') + '" style="width:' + pct + '%"></div></div>'
            + '<span class="w-16 text-right font-label-sm text-[11px] text-ink">' + (r.value != null ? yuan0(r.value) : '—') + '</span></div>';
        }).join('');
        var netRows = months.slice(-6).map(function (m) {
          return '<div class="flex items-center justify-between py-2.5" style="box-shadow:inset 0 -1px 0 #dddcd5;"><span class="font-label-sm text-[11px] text-muted">' + esc(monthLabel(m.month)) + '</span>'
            + '<span class="font-headline text-[13px] ' + ((m.net_profit_fen || 0) < 0 ? 'text-risk' : 'text-green') + '">' + (m.net_profit_fen != null ? yuan0(m.net_profit_fen) : '—') + '</span></div>';
        }).join('');
        box.innerHTML = detailHero('经营利润', net != null ? yuan0(net) : '—', head + ' · 实收 ' + (rev != null ? yuan0(rev) : '—') + ' · 总成本 ' + (cost != null ? yuan0(cost) : '—'),
          null, null)
          + detailCard('成本拆解', head, breakdown)
          + detailCard('近 6 个月', '净利', netRows)
          + venoCard('最近月度 ' + head + ' 实收 ' + (rev != null ? yuan0(rev) : '—') + '，总成本 ' + (cost != null ? yuan0(cost) : '—') + '，净利 ' + (net != null ? yuan0(net) : '—') + '。');
        return;
      }
      var revRows = months.slice(-6).map(function (m) {
        return '<div class="flex items-center justify-between py-2.5" style="box-shadow:inset 0 -1px 0 #dddcd5;"><span class="font-label-sm text-[11px] text-muted">' + esc(monthLabel(m.month)) + '</span>'
          + '<span class="font-headline text-[13px] text-ink">' + (m.revenue_fen != null ? yuan0(m.revenue_fen) : '—') + '</span></div>';
      }).join('');
      box.innerHTML = detailHero('营业实收', rev != null ? yuan0(rev) : '—', head + ' · 净利 ' + (net != null ? yuan0(net) : '—') + ' · 利润率 ' + (margin != null ? margin + '%' : '—'), null, null)
        + detailCard('近 6 个月', '实收', revRows)
        + venoCard('最近月度 ' + head + ' 实收 ' + (rev != null ? yuan0(rev) : '—') + '、总成本 ' + (cost != null ? yuan0(cost) : '—') + '、净利 ' + (net != null ? yuan0(net) : '—') + '。');
    }, function () {
      box.innerHTML = detailEmpty('固定成本月度数据读取失败');
    });
  }

  function statBox(label, value) {
    return '<div class="bento-well kpi-well px-2.5 py-2.5"><div class="kpi-well-label">' + esc(label) + '</div>'
      + '<div class="kpi-well-val">' + value + '</div></div>';
  }

  // 近 7 天逐日曝光柱：柱高按曝光，柱下标日期和曝光数，选中的营业日加深。
  function dailyExposureBars(series, date) {
    var rows = (series || []).filter(function (x) { return x.date && x.exposure != null; });
    if (!rows.length) return '';
    var max = Math.max.apply(null, rows.map(function (x) { return x.exposure; }).concat([1]));
    var bars = rows.map(function (x) {
      var height = Math.max(6, Math.round(x.exposure / max * 100));
      var fill = x.date === date ? '#1a2238' : 'rgba(26,34,56,0.26)';
      return '<div class="flex-1 flex flex-col justify-end h-full"><div class="w-full rounded-[5px]" style="height:' + height + '%;background:' + fill + ';"></div></div>';
    }).join('');
    var labels = rows.map(function (x) {
      var today = x.date === date;
      return '<div class="flex-1 text-center min-w-0"><div class="font-label-sm text-[10px] ' + (today ? 'text-ink font-medium' : 'text-muted') + '">'
        + esc(x.date.slice(5).replace('-', '/')) + '</div>'
        + '<div class="font-label-sm text-[10.5px] text-ink mt-0.5" style="font-variant-numeric:tabular-nums;">' + int(x.exposure) + '</div></div>';
    }).join('');
    return '<div class="flex items-end gap-1.5 h-[88px]">' + bars + '</div><div class="flex gap-1.5 mt-2">' + labels + '</div>';
  }

  // 一条拍摄记录：事项 + AI 结论标签 + 理由 + 班次/拍摄人/时间/照片数。
  function shotRow(x, badge, badgeCls) {
    var meta = [x.shift, x.person, x.at].filter(function (v) { return v; }).join(' · ');
    if (x.photos != null) meta += (meta ? ' · ' : '') + x.photos + ' 张照片';
    return '<div class="flex items-start justify-between gap-3 py-3" style="box-shadow:inset 0 -1px 0 #dddcd5;">'
      + '<div class="min-w-0"><div class="font-body-sm text-[13px] text-ink font-medium leading-snug">' + esc((x.items || []).join('、') || '—') + '</div>'
      + (x.reason ? '<div class="font-label-sm text-[11px] text-muted mt-1 leading-relaxed">' + esc(x.reason) + '</div>' : '')
      + (meta ? '<div class="font-label-sm text-[10px] text-muted mt-1.5">' + esc(meta) + '</div>' : '') + '</div>'
      + '<span class="px-2 py-0.5 rounded-[5px] ' + badgeCls + ' font-label-sm text-[11px] font-medium whitespace-nowrap shrink-0 mt-0.5">' + badge + '</span></div>';
  }

  function markUnavailable(name) {
    var el = q(name);
    if (!el) return;
    var heading = el.querySelector('h2');
    var title = heading ? heading.textContent : '';
    el.innerHTML = '<div class="flex items-center justify-between mb-1"><h2 class="font-title-md text-title-md font-semibold text-ink">' + esc(title) + '</h2>'
      + '<span class="font-label-sm text-label-sm text-muted">未接入</span></div>'
      + '<p class="font-body-sm text-[13px] text-muted leading-[1.8] mt-2">该模块数据源未接入。</p>';
    el.style.display = '';
  }

  function setDelta(name, current, previous, kind, compact) {
    var el = q(name);
    if (!el) return;
    var prefix = compact ? '' : '较昨日 ';
    var text = prefix + '—';
    var positive = null;
    if (typeof current === 'number' && typeof previous === 'number') {
      if (kind === 'orders') {
        var diff = current - previous;
        positive = diff >= 0;
        text = prefix + (diff >= 0 ? '+' : '') + diff + (compact ? '单' : ' 单');
      } else if (kind === 'pt') {
        var pt = Math.round((current - previous) * 10) / 10;
        positive = pt >= 0;
        text = prefix + (pt >= 0 ? '+' : '') + pt + 'pt';
      } else if (previous > 0) {
        var pctVal = Math.round(((current - previous) / previous) * 1000) / 10;
        positive = pctVal >= 0;
        text = prefix + (pctVal >= 0 ? '+' : '') + pctVal + '%';
      }
    }
    el.textContent = text;
    el.classList.remove('text-muted', 'text-green', 'text-risk');
    if (positive === null) el.classList.add('text-muted');
    else el.classList.add(positive ? 'text-green' : 'text-risk');
  }

  function riskTime(value) {
    var m = /(\d{2}:\d{2})/.exec(String(value || ''));
    return m ? m[1] : '';
  }

  function riskStatusTone(status) {
    if (status === '已入账' || status === '采购已核' || status === '今日已到货') return 'bg-green/10 text-green';
    if (status === '已到货' || status === '待到货' || status === '待关联原单') return 'bg-gold/10';
    if (status === '异常') return 'bg-risk/10 text-risk';
    return 'bg-cream text-muted';
  }

  function resetRiskView() {
    set('r-updated', '加载中…');
    set('r-shortage-count', '—');
    set('r-arrival-count', '—');
    set('r-shortage-tab', '—');
    set('r-arrival-tab', '—');
    set('r-shortage-sub', '加载中…');
    set('r-arrival-sub', '加载中…');
    var s = q('r-shortage-list');
    if (s) s.innerHTML = '<div class="py-3 font-body-sm text-[13px] text-muted">加载中…</div>';
    var a = q('r-arrival-list');
    if (a) a.innerHTML = '<div class="py-3 font-body-sm text-[13px] text-muted">加载中…</div>';
  }

  function cnDate(value) {
    var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(value || ''));
    if (!m) return value || '';
    var d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
    var week = ['日', '一', '二', '三', '四', '五', '六'][d.getDay()];
    return Number(m[2]) + '月' + Number(m[3]) + '日 周' + week;
  }

  function purchaseRegistrant(note) {
    var raw = String(note || '');
    var m = /^到货登记\s*·\s*([^｜]+)(?:｜([\s\S]*))?$/.exec(raw);
    return m ? { name: m[1].trim(), note: (m[2] || '').trim() } : { name: '', note: raw.trim() };
  }

  async function loadPurchaseDetail() {
    var params = new URLSearchParams(location.search);
    var doc = params.get('doc') || '';
    var date = params.get('date') || '';
    if (!doc) {
      // 单号缺失（旧链接、聊天里转发过的地址）时不再停在空页：直接列出当天/本月采购单供选择。
      var fallbackDay = date || todayStoreDate();
      set('pd-order-no', '未指定单据');
      set('pd-status', '请选择');
      set('pd-amount', '—');
      set('pd-supplier', '—');
      set('pd-date', date || '—');
      set('pd-channel', '—');
      set('pd-registrant', '—');
      set('pd-items-sub', '采购单');
      set('pd-total', '—');
      set('pd-receipts-sub', '—');
      var noDocItems = q('pd-items');
      if (noDocItems) {
        noDocItems.style.display = '';
        var paintNoDocList = function (body) {
          var pl = body && body.code === 0 && body.data && body.data.purchase;
          var all = (pl && pl.items) || [];
          var sameDay = all.filter(function (it) { return it.date === fallbackDay; });
          var rows = sameDay.length ? sameDay : all;
          if (!rows.length) {
            noDocItems.innerHTML = '<div class="py-3 font-body-sm text-[13px] text-muted">没有可选的采购单</div>';
            return;
          }
          noDocItems.innerHTML = rows.slice(0, 10).map(function (it) {
            var key = it.orderNo || it.recordId;
            var title = (it.supplier || '未填供应商') + (it.orderNo ? ' · ' + it.orderNo : '');
            var sub = [it.date, it.status, it.amountFen > 0 ? fen(it.amountFen) : '金额待补'].filter(function (x) { return x; }).join(' · ');
            var inner = '<div class="min-w-0"><div class="font-body-sm text-[13px] text-ink truncate">' + esc(title) + '</div>'
              + '<div class="font-label-sm text-[11px] text-muted mt-0.5 truncate">' + esc(sub) + '</div></div>'
              + '<span class="material-symbols-outlined text-[16px] text-muted">chevron_right</span>';
            if (!key) return '<div class="flex items-center justify-between gap-3 py-3" style="box-shadow:inset 0 -1px 0 #dddcd5;">' + inner + '</div>';
            return '<a href="01e1-报货单详情-手机.html?doc=' + encodeURIComponent(key) + '&date=' + encodeURIComponent(it.date || fallbackDay) + '" class="flex items-center justify-between gap-3 py-3 active:opacity-60" style="box-shadow:inset 0 -1px 0 #dddcd5;">' + inner + '</a>';
          }).join('');
        };
        var cachedNoDoc = swrRead(API + '/owner/v1/owner/store/today?date=' + encodeURIComponent(fallbackDay));
        if (cachedNoDoc && cachedNoDoc.code === 0) paintNoDocList(cachedNoDoc);
        else noDocItems.innerHTML = '<div class="py-3 font-body-sm text-[13px] text-muted">正在读取采购单…</div>';
        fetchStore(fallbackDay).then(function (body) {
          if (body && body.code === 0) paintNoDocList(body);
          else if (!cachedNoDoc) noDocItems.innerHTML = '<div class="py-3 font-body-sm text-[13px] text-muted">没有可选的采购单</div>';
        }).catch(function () {
          if (!cachedNoDoc) noDocItems.innerHTML = '<div class="py-3 font-body-sm text-[13px] text-muted">读取失败，请从采购单列表进入</div>';
        });
      }
      var noDocToggle = q('pd-items-toggle');
      if (noDocToggle) noDocToggle.style.display = 'none';
      var noDocReceipts = q('pd-receipts');
      if (noDocReceipts) noDocReceipts.innerHTML = '<div class="py-2 font-body-sm text-[13px] text-muted">选择单据后显示</div>';
      var noDocNote = q('pd-note');
      if (noDocNote) {
        noDocNote.innerHTML = '<a href="02e-仓库采购-手机.html?t=spend&date=' + encodeURIComponent(date) + '" style="color:#8a6a2f">查看本月采购单列表 ›</a>';
      }
      return;
    }
    var pdUrl = API + '/owner/v1/owner/store/purchase-detail?doc=' + encodeURIComponent(doc)
      + '&date=' + encodeURIComponent(date);
    await swrFetchJson(pdUrl, function (body) {
    var p = body.data && body.data.purchase;
    if (!p) {
      set('pd-order-no', doc);
      set('pd-status', '未找到');
      set('pd-amount', '—');
      set('pd-supplier', '—');
      set('pd-date', date || '—');
      set('pd-channel', '—');
      set('pd-registrant', '—');
      set('pd-items-sub', '—');
      set('pd-total', '—');
      set('pd-receipts-sub', '—');
      set('pd-note', body.msg || '未找到单据');
      var missItems = q('pd-items');
      if (missItems) {
        missItems.style.display = '';
        missItems.innerHTML = '<div class="py-3 font-body-sm text-[13px] text-muted">未找到单据</div>';
      }
      var missToggle = q('pd-items-toggle');
      if (missToggle) missToggle.style.display = 'none';
      var missReceipts = q('pd-receipts');
      if (missReceipts) missReceipts.innerHTML = '<div class="py-2 font-body-sm text-[13px] text-muted">未找到单据</div>';
      return;
    }
    set('pd-order-no', p.orderNo || '未编号单据');
    set('pd-page-date', cnDate(p.date || date));
    set('pd-amount', p.amountFen != null ? fen(p.amountFen) : '—');
    set('pd-supplier', p.supplier || '未填供应商');
    set('pd-date', p.date || date || '—');
    // 没有值的字段直接不占位，避免详情页出现一片「—」。
    var channelEl = q('pd-channel');
    var channelCell = channelEl && channelEl.parentElement;
    if (channelCell) channelCell.style.display = p.channel ? '' : 'none';
    set('pd-channel', p.channel || '—');
    var reg = purchaseRegistrant(p.note);
    var regEl = q('pd-registrant');
    var regCell = regEl && regEl.parentElement;
    if (regCell) regCell.style.display = reg.name ? '' : 'none';
    set('pd-registrant', reg.name || '—');
    var statusEl = q('pd-status');
    if (statusEl) {
      var tone = riskStatusTone(p.status);
      statusEl.className = 'px-2 py-0.5 rounded-[5px] font-label-sm text-[11px] font-medium ' + tone;
      statusEl.textContent = p.status || '—';
      if (tone === 'bg-gold/10') statusEl.setAttribute('style', 'color:#8a6a2f');
      else statusEl.removeAttribute('style');
    }

    var items = Array.isArray(p.lineItems) ? p.lineItems : [];
    set('pd-items-sub', items.length ? items.length + ' 项' : '无品项明细');
    var itemsBox = q('pd-items');
    if (itemsBox) {
      itemsBox.innerHTML = items.length ? items.map(function (li) {
        var qty = [li.qty, li.unit].filter(function (x) { return x !== null && x !== undefined && x !== ''; }).join('');
        var sub = [qty, li.unitPriceFen != null ? '单价 ' + fen(li.unitPriceFen) : ''].filter(Boolean).join(' · ');
        return '<div class="py-3" style="box-shadow: inset 0 -1px 0 #dddcd5;">'
          + '<div class="flex items-baseline justify-between gap-3">'
          + '<div class="min-w-0 font-body-sm text-[13px] text-ink font-medium truncate">' + esc(li.name || '未填品项') + '</div>'
          + '<div class="shrink-0 font-headline text-[13px] text-ink" style="font-variant-numeric:tabular-nums;">'
          + (li.amountFen != null ? fen(li.amountFen) : '—') + '</div></div>'
          + (sub ? '<div class="font-label-sm text-[11px] text-muted mt-1">' + esc(sub) + '</div>' : '')
          + '</div>';
      }).join('') : '<div class="py-3 font-body-sm text-[13px] text-muted">无品项明细</div>';
    }
    set('pd-total', p.amountFen != null ? fen(p.amountFen) : '—');

    var receipts = Array.isArray(p.receipts) ? p.receipts : [];
    set('pd-receipts-sub', receipts.length ? receipts.length + ' 张' : '无凭证');
    var receiptsBox = q('pd-receipts');
    if (receiptsBox) {
      receiptsBox.innerHTML = receipts.length ? receipts.map(function (u) {
        // 后端给的是 /owner/v1/...；页面实际挂在 /owner/ 下，需要再拼一次 API 前缀。
        var href = u.charAt(0) === '/' ? API + u : u;
        return '<a href="' + esc(href) + '" target="_blank" rel="noopener" class="block w-24 h-24 rounded-xl overflow-hidden bg-cream border border-line">'
          + '<img src="' + esc(href) + '" alt="到货凭证" class="w-full h-full object-cover" loading="lazy"/></a>';
      }).join('') : '<div class="py-2 font-body-sm text-[13px] text-muted">无凭证</div>';
      Array.prototype.forEach.call(receiptsBox.querySelectorAll('img'), function (img) {
        img.addEventListener('error', function () {
          var box = img.parentNode;
          if (box) box.innerHTML = '<span class="w-full h-full flex items-center justify-center font-label-sm text-[10px] text-muted">加载失败</span>';
        });
      });
    }
    var noteEl = q('pd-note');
    var noteSection = noteEl && noteEl.closest ? noteEl.closest('section') : null;
    if (noteSection) noteSection.style.display = reg.note ? '' : 'none';
    set('pd-note', reg.note || '无备注');

    // 明细是这页的核心信息，直接展开，不再折叠。
    var toggle = q('pd-items-toggle');
    if (toggle) toggle.style.display = 'none';
    if (itemsBox) itemsBox.style.display = '';
    });
  }

  async function loadRisk() {
    var date = storeDate();
    syncDateLinks(date);
    var url = API + '/owner/v1/owner/store/today?date=' + encodeURIComponent(date);
    if (!swrRead(url)) resetRiskView();
    await swrFetchJson(url, function (body) {
    var inv = (body.data && body.data.inventory) || {};
    var shortages = Array.isArray(inv.shortageItems) ? inv.shortageItems : null;
    var arrivals = Array.isArray(inv.arrivalItems) ? inv.arrivalItems : null;
    var shortCount = inv.shortagePending != null ? inv.shortagePending : (shortages ? shortages.length : null);
    set('r-shortage-count', shortCount != null ? shortCount + ' 项' : '—');
    set('r-shortage-tab', shortages ? String(shortages.length) : '—');
    set('r-shortage-sub', shortages === null ? '未接入'
      : (shortages.length ? '近 7 天上报 ' + shortages.length + ' 项' : '近 7 天无上报'));
    var sBox = q('r-shortage-list');
    if (sBox) {
      if (shortages === null) {
        sBox.innerHTML = '<div class="py-3 font-body-sm text-[13px] text-muted">缺货数据未接入</div>';
      } else if (!shortages.length) {
        sBox.innerHTML = '<div class="py-3 font-body-sm text-[13px] text-muted">近 7 天无待处理缺货</div>';
      } else {
        sBox.innerHTML = shortages.map(function (it) {
          var qty = [it.qty, it.unit].filter(function (x) { return x !== null && x !== undefined && x !== ''; }).join('');
          var statusTone = it.status === '待处理' ? 'bg-risk/10 text-risk'
            : it.status === '已采购' ? 'bg-green/10 text-green' : 'bg-cream text-muted';
          var badge = '<span class="px-2 py-0.5 rounded-[5px] ' + statusTone + ' font-label-sm text-[11px] font-medium whitespace-nowrap">' + esc(it.status || '待处理') + '</span>'
            + (it.urgent ? '<span class="px-2 py-0.5 rounded-[5px] bg-risk/10 text-risk font-label-sm text-[11px] font-medium whitespace-nowrap">急</span>' : '');
          var note = [it.reporter ? esc(it.reporter) + ' 上报' : '', it.note ? esc(it.note) : ''].filter(Boolean).join(' · ');
          return '<div class="py-3" style="box-shadow: inset 0 -1px 0 #dddcd5;">'
            + '<div class="flex items-center justify-between mb-1"><div class="flex items-center gap-2 min-w-0">'
            + '<span class="font-body-sm text-body-sm text-ink font-medium truncate">' + esc(it.name || '未填品项') + '</span>'
            + (qty ? '<span class="font-label-sm text-[11px] text-muted whitespace-nowrap">' + esc(qty) + '</span>' : '')
            + badge + '</div><span class="font-label-sm text-[11px] text-muted shrink-0">' + esc(riskTime(it.reportedAt)) + '</span></div>'
            + (note ? '<div class="font-label-sm text-[11px] text-muted leading-relaxed">' + note + '</div>' : '')
            + '</div>';
        }).join('');
      }
    }
    var arrCount = inv.arrivalCount;
    var arrPending = inv.arrivalPending;
    var arrLink = inv.arrivalPendingLinkCount;
    var arrTotalPending = (arrPending != null ? arrPending : 0) + (arrLink != null ? arrLink : 0);
    set('r-arrival-count', (arrPending != null || arrLink != null) ? arrTotalPending + ' 单' : '—');
    set('r-arrival-tab', arrivals ? String(arrivals.length) : (arrCount != null ? String(arrCount) : '—'));
    set('r-arrival-sub', arrivals === null
      ? '未接入'
      : ('今日到货 ' + (arrCount || 0) + ' 单 · 待到货 ' + (arrPending || 0) + ' 单'
        + (arrLink ? ' · 待关联 ' + arrLink + ' 单' : '')));
    var aBox = q('r-arrival-list');
    if (aBox) {
      if (arrivals === null) {
        aBox.innerHTML = '<div class="py-3 font-body-sm text-[13px] text-muted">到货登记未接入</div>';
      } else if (!arrivals.length) {
        aBox.innerHTML = '<div class="py-3 font-body-sm text-[13px] text-muted">当日无到货登记</div>';
      } else {
        aBox.innerHTML = arrivals.map(function (it) {
          var tone = riskStatusTone(it.status);
          var style = tone === 'bg-gold/10' ? ' style="color:#8a6a2f"' : '';
          var title = it.supplier
            || (it.note && /^到货登记/.test(it.note) ? String(it.note).split('｜')[0].replace(/^到货登记\s*·\s*/, '') : '')
            || '未填供应商';
          var sub = [it.orderNo, it.summary, it.note && !/^到货登记/.test(it.note) ? it.note : ''].filter(Boolean).join(' · ');
          var amount = it.amountFen > 0 ? fen(it.amountFen) : '金额待补';
          var body = '<div class="min-w-0"><div class="flex items-center gap-2"><span class="font-body-sm text-body-sm text-ink font-medium truncate">' + esc(title) + '</span>'
            + '<span class="px-2 py-0.5 rounded-[5px] ' + tone + ' font-label-sm text-[11px] font-medium whitespace-nowrap"' + style + '>' + esc(it.status) + '</span></div>'
            + '<div class="font-label-sm text-[11px] text-muted mt-0.5 truncate">' + esc(sub) + '</div></div>'
            + '<div class="flex items-center gap-1 shrink-0"><span class="font-headline text-[13px] text-ink" style="font-variant-numeric:tabular-nums;">' + amount + '</span>'
            + '<span class="material-symbols-outlined text-[17px] text-muted">chevron_right</span></div>';
          if (!it.orderNo) {
            return '<div class="flex items-center justify-between py-3" style="box-shadow: inset 0 -1px 0 #dddcd5;">' + body + '</div>';
          }
          var href = '01e1-报货单详情-手机.html?doc=' + encodeURIComponent(it.orderNo)
            + '&date=' + encodeURIComponent(it.date || date);
          return '<a class="flex items-center justify-between py-3 active:opacity-70" href="' + href + '" style="box-shadow: inset 0 -1px 0 #dddcd5;">' + body + '</a>';
        }).join('');
      }
    }
    set('r-updated', nowHM() + ' 更新');
    });
  }

  function renderContent(social) {
    var sec = q('op-content');
    if (!sec) return;
    sec.style.display = '';
    var x = social && social.xiaohongshu;
    var ig = social && social.instagram;
    if (!x) {
      set('op-content-range', '未接入');
      set('op-content-notes', '—');
      set('op-content-exposure', '—');
      set('op-content-engagement', '—');
      set('op-content-xhs-sub', '小红书数据未接入');
      set('op-content-xhs-value', '—');
      set('op-content-ig-sub', 'Instagram 数据未接入');
      var noBadge = q('op-content-ig-badge');
      if (noBadge) {
        noBadge.textContent = '未接入';
        noBadge.className = 'flex-none px-2 py-0.5 rounded-[5px] bg-cream text-muted font-label-sm text-[11px]';
      }
      set('op-content-foot', '社媒快照未生成');
      return;
    }
    var account = x.account || {};
    var metrics = account.metrics_7d || {};
    var notes = Array.isArray(x.notes) ? x.notes : [];
    var recentCount = account.notes_7d && account.notes_7d.count != null ? account.notes_7d.count : notes.length;
    var engagement = account.notes_7d && account.notes_7d.like_collects != null
      ? account.notes_7d.like_collects
      : notes.slice(0, recentCount).reduce(function (sum, n) {
        return sum + (Number(n.likes) || 0) + (Number(n.collects) || 0);
      }, 0);
    var notesTotal = account.note_count != null ? account.note_count : notes.length;
    var observed = String(x.observed_at_shanghai || x.observed_at || '').slice(0, 10);
    set('op-content-range', x.freshness === 'fresh' ? '小红书 · 近 7 天' : '小红书 · 快照 ' + observed);
    set('op-content-notes', notesTotal + ' 条');
    set('op-content-exposure', metrics.exposure != null ? Number(metrics.exposure).toLocaleString('zh-CN') : '—');
    set('op-content-engagement', String(engagement));
    var xhsSubEl = q('op-content-xhs-sub');
    if (xhsSubEl) {
      var xhsSubText = (recentCount ? recentCount + ' 篇近期笔记' : '无近期笔记')
        + (metrics.exposure != null ? ' · 曝光 ' + Number(metrics.exposure).toLocaleString('zh-CN') : '');
      var profHref = safeHttpsUrl(account.profile_url);
      xhsSubEl.innerHTML = esc(xhsSubText) + (profHref ? ' · ' + blueLinkHtml(profHref, '官号主页 ↗', 'font-medium') : '');
    }
    set('op-content-xhs-value', String(engagement));

    // 本店近期小红书笔记蓝字直跳区（点蓝字直接打开小红书原帖，不露裸网址）
    var linkedNotes = notes.filter(function (n) { return n && (n.title || n.url); });
    var notesBox = sec.querySelector('[data-od="op-content-notes-list"]');
    if (!notesBox) {
      notesBox = document.createElement('div');
      notesBox.setAttribute('data-od', 'op-content-notes-list');
      var footNode = q('op-content-foot');
      if (footNode && footNode.parentNode === sec) sec.insertBefore(notesBox, footNode);
      else sec.appendChild(notesBox);
    }
    if (linkedNotes.length) {
      var showNotes = linkedNotes.slice(0, 4);
      notesBox.innerHTML = '<div class="mt-3 pt-2.5" style="border-top:1px solid rgba(221,220,213,.75)">'
        + '<div class="flex items-center justify-between mb-1"><span class="font-label-sm text-[11px] text-muted">本店小红书笔记 · 点蓝字看原帖</span>'
        + '<a href="01c1-渠道详情-手机.html?c=xhs" class="font-label-sm text-[11px] font-medium active:opacity-60" style="color:#8a6a2f">全部 ›</a></div>'
        + showNotes.map(function (n) {
          var t = n.title || '小红书笔记';
          var titleEl = safeHttpsUrl(n.url)
            ? blueLinkHtml(n.url, t, 'font-body-sm text-[12.5px] font-medium leading-snug block truncate')
            : '<span class="font-body-sm text-[12.5px] text-ink font-medium leading-snug block truncate">' + esc(t) + '</span>';
          var stat = (n.cover_ctr_pct != null ? '点击 ' + n.cover_ctr_pct + '% · ' : '') + '赞 ' + int(n.likes || 0);
          return '<div class="flex items-center justify-between gap-2.5 py-1.5">'
            + '<div class="min-w-0 flex-1">' + titleEl + '</div>'
            + '<span class="font-label-sm text-[10.5px] text-muted shrink-0 whitespace-nowrap" style="font-variant-numeric:tabular-nums;">' + esc(stat) + '</span></div>';
        }).join('') + '</div>';
    } else {
      notesBox.innerHTML = '';
    }

    if (ig) {
      var iga = ig.account || {};
      var igDate = String(ig.observed_at_shanghai || ig.observed_at || '').slice(0, 10);
      var igFresh = ig.freshness === 'fresh';
      set('op-content-ig-sub', (iga.followers != null ? Number(iga.followers).toLocaleString('zh-CN') + ' 粉丝' : '粉丝 —')
        + (igDate ? ' · 快照 ' + igDate.slice(5) : '') + (igFresh ? '' : ' · 已过期'));
      var badge = q('op-content-ig-badge');
      if (badge) {
        badge.textContent = igFresh ? '已更新' : '数据过期';
        badge.className = 'flex-none px-2 py-0.5 rounded-[5px] font-label-sm text-[11px] '
          + (igFresh ? 'bg-green/10 text-green' : 'bg-risk/10 text-risk');
      }
    } else {
      set('op-content-ig-sub', 'Instagram 数据未接入');
      var missingBadge = q('op-content-ig-badge');
      if (missingBadge) {
        missingBadge.textContent = '未接入';
        missingBadge.className = 'flex-none px-2 py-0.5 rounded-[5px] bg-cream text-muted font-label-sm text-[11px]';
      }
    }
    set('op-content-foot', '小红书 ' + (observed || '—') + ' 采集'
      + (ig
        ? ' · IG ' + (String(ig.observed_at_shanghai || ig.observed_at || '').slice(0, 10) || '—')
          + (ig.freshness === 'fresh' ? '' : ' 已过期，待换 token')
        : ''));
  }

  function resetOperationsView() {
    ['op-exposure', 'op-visits', 'op-orders', 'op-rate', 'op-groupon-amount', 'op-groupon-count', 'op-groupon-rate',
      'op-ad-spend', 'op-ad-roi',
      'op-delivery-amount', 'op-delivery-orders', 'op-delivery-share',
      'op-rating', 'op-goodrate', 'op-review-new',
      'op-member-total', 'op-member-new', 'op-member-revenue'].forEach(function (name) { set(name, '—'); });
    ['op-exposure-delta', 'op-visits-delta', 'op-orders-delta', 'op-rate-delta'].forEach(function (name) {
      set(name, '—');
      var el = q(name);
      if (el) {
        el.classList.remove('text-green', 'text-risk');
        el.classList.add('text-muted');
      }
    });
    set('op-7d', '7 天曝光 — · 曝光→访问 —');
    set('op-advice-todo', '完整分析');
    set('op-groupon-foot', '加载中…');
    set('op-delivery-foot', '加载中…');
    set('op-review-pending', '加载中…');
    set('op-private-note', '加载中…');
    set('op-calendar-range', '加载中…');
    var advice = q('op-advice-list');
    if (advice) advice.innerHTML = '<div class="py-2.5 font-body-sm text-body-sm text-muted">加载中…</div>';
    var platforms = q('op-platforms');
    if (platforms) platforms.innerHTML = '<div class="py-2.5 font-body-sm text-body-sm text-muted">加载中…</div>';
    var deliveryPlatforms = q('op-delivery-platforms');
    if (deliveryPlatforms) deliveryPlatforms.innerHTML = '<div class="py-2.5 font-label-sm text-[11px] text-muted">加载中…</div>';
    var deliveryOrdersBox = q('op-delivery-orders-box');
    if (deliveryOrdersBox) { deliveryOrdersBox.innerHTML = ''; deliveryOrdersBox.hidden = true; }
    var calendar = q('op-calendar-list');
    if (calendar) calendar.innerHTML = '<div class="py-2.5 font-body-sm text-body-sm text-muted">加载中…</div>';
  }

  function renderCalendar(cal) {
    var sec = q('op-calendar');
    var box = q('op-calendar-list');
    var range = q('op-calendar-range');
    if (sec) sec.style.display = '';
    if (!cal) {
      set('op-tab-cal-num', '0');
      setDot('op-tile-cal-dot', 'gold');
      setNum('op-tile-cal-main', '近期暂无');
      set('op-tile-cal-sub', '排班与活动计划');
      if (range) range.textContent = '近期';
      if (box) box.innerHTML = '<div class="py-2.5 font-body-sm text-body-sm text-muted">暂无近期活动或任务排期</div>';
      return;
    }
    var rows = [];
    (cal.activities || []).forEach(function (a) {
      rows.push({ date: a.date, title: a.title, status: a.status || '待定', owner: a.owner, kind: '活动' });
    });
    (cal.tasks || []).forEach(function (t) {
      rows.push({ date: t.due, title: t.title, status: t.status || '草稿', owner: t.owner, kind: '任务' });
    });
    rows = rows.filter(function (r) { return r.date && r.title; })
      .sort(function (a, b) { return String(a.date).localeCompare(String(b.date)); })
      .slice(0, 12);
    set('op-tab-cal-num', String(rows.length));
    setDot('op-tile-cal-dot', rows.some(function (r) { return r.status === '需补充'; }) ? 'risk' : (rows.length ? 'gold' : 'green'));
    setNum('op-tile-cal-main', rows.length ? ('近期 ' + rows.length + ' 项') : '近期暂无');
    set('op-tile-cal-sub', rows.length ? (rows[0].date.slice(5).replace('-', '/') + ' ' + rows[0].title) : '排班与活动计划');
    if (!box) return;
    if (!rows.length) {
      if (range) range.textContent = '近期';
      box.innerHTML = '<div class="py-2.5 font-body-sm text-body-sm text-muted">暂无已排期活动或任务</div>';
      return;
    }
    var first = rows[0].date.slice(5).replace('-', '/');
    var last = rows[rows.length - 1].date.slice(5).replace('-', '/');
    if (range) range.textContent = first === last ? first : first + '–' + last;
    var rowHtmlList = rows.map(function (r) {
      var tone = r.status === '进行中' || r.status === '已采用'
        ? 'bg-green/10 text-green'
        : r.status === '需补充'
          ? 'bg-risk/10 text-risk'
          : r.status === '待采用' || r.status === '草稿' || r.status === '待验收'
            ? 'bg-gold/10'
            : 'bg-cream text-muted';
      var style = tone === 'bg-gold/10' ? ' style="color:#8a6a2f"' : '';
      return '<div class="flex items-center gap-3 py-2.5" style="box-shadow:inset 0 1px 0 #dddcd5;"><span class="font-label-sm text-[11px] text-muted w-10" style="font-variant-numeric:tabular-nums;">'
        + esc(r.date.slice(5)) + '</span><div class="flex-1 min-w-0"><div class="font-body-sm text-body-sm text-ink truncate">'
        + esc(r.title) + '</div><div class="font-label-sm text-[10.5px] text-muted mt-0.5 truncate">'
        + esc(r.kind + (r.owner ? ' · ' + r.owner : '')) + '</div></div><span class="flex-none px-2 py-0.5 rounded-[5px] font-label-sm text-[11px] '
        + tone + '"' + style + '>' + esc(r.status) + '</span></div>';
    });
    renderCollapsibleRows(box, rowHtmlList, '<div class="py-2.5 font-body-sm text-body-sm text-muted">暂无已排期活动或任务</div>', 4);
  }

  // 日历新建活动：写活动表，员工端日历读同一张表，提交后员工端即可看到。
  // 表单本身在 assets/activity-create.js（经营日历页也共用）。
  function bindCalendarCreate() {
    if (window.TOSActivityCreate) window.TOSActivityCreate.bind(q('op-calendar-new'), function () { loadOperations(); });
  }

  function safeHttpsUrl(url) {
    if (typeof url !== 'string') return '';
    var s = url.trim();
    return /^https:\/\//i.test(s) ? s : '';
  }

  function blueLinkHtml(url, text, extraClass) {
    var href = safeHttpsUrl(url);
    if (!href) return esc(text);
    var cls = 'active:opacity-60 ' + (extraClass || '');
    var style = 'color:#2563eb;text-decoration:none;';
    if (window.TOSExternalLink && typeof window.TOSExternalLink.anchorHtml === 'function') {
      return window.TOSExternalLink.anchorHtml(href, esc(text), { className: cls, style: style });
    }
    return '<a href="' + esc(href) + '" target="_blank" rel="noopener noreferrer" class="' + cls + '" style="' + style + '">' + esc(text) + '</a>';
  }

  function renderCreators(creators) {
    var el = q('op-creators');
    var notes = creators && Array.isArray(creators.topNotes) ? creators.topNotes : [];
    var candidates = creators && Array.isArray(creators.barterCandidates) ? creators.barterCandidates : [];
    var trackedCnt = creators && creators.totalNotesTracked != null ? creators.totalNotesTracked : notes.length;
    set('op-tab-creator-num', String(trackedCnt || 0));
    if (!el) return;
    el.style.display = '';
    if (!creators || (creators.totalNotesTracked == null && !notes.length && !candidates.length)) {
      el.innerHTML = '<div class="py-3 font-body-sm text-[12.5px] text-muted">暂无小红书达人探店追踪样本，采集更新后自动展示。</div>';
      return;
    }
    var observed = String(creators.observedAt || '').slice(5, 10);
    var topScore = notes.length && typeof notes[0].engagementScore === 'number' ? int(notes[0].engagementScore) : '—';
    var activeTab = el.getAttribute('data-creator-tab') || 'notes';
    if (activeTab === 'candidates' && !candidates.length) activeTab = 'notes';

    var countByTier = {
      tier_national: notes.filter(function (n) { return n.spatialTier === 'tier_national'; }).length,
      tier_10km: notes.filter(function (n) { return n.spatialTier === 'tier_10km'; }).length,
      tier_3km: notes.filter(function (n) { return n.spatialTier === 'tier_3km'; }).length,
    };
    var tabList = [
      { key: 'notes', label: '全部热帖（' + notes.length + '）' },
      ...(countByTier.tier_national ? [{ key: 'tier_national', label: '全国爆款（' + countByTier.tier_national + '）' }] : []),
      ...(countByTier.tier_10km ? [{ key: 'tier_10km', label: '10km同城（' + countByTier.tier_10km + '）' }] : []),
      ...(countByTier.tier_3km ? [{ key: 'tier_3km', label: '3km商圈（' + countByTier.tier_3km + '）' }] : []),
      ...(candidates.length ? [{ key: 'candidates', label: '置换达人（' + candidates.length + '）' }] : []),
    ];
    var tabsHtml = tabList.length > 1
      ? '<div class="chip-row mb-1.5">'
        + tabList.map(function (tab) {
          var on = tab.key === activeTab;
          return '<button type="button" data-creator-pill="' + tab.key + '" class="rv-chip shrink-0' + (on ? ' on' : '') + '">' + esc(tab.label) + '</button>';
        }).join('')
        + '</div>'
      : '';

    var itemRows = [];
    if (activeTab === 'candidates') {
      itemRows = candidates.slice(0, 12).map(function (c) {
        var nameLabel = '@' + (c.creatorName || '小红书博主');
        var nameHtml = safeHttpsUrl(c.creatorUrl)
          ? blueLinkHtml(c.creatorUrl, nameLabel, 'font-body-sm text-[13px] font-medium')
          : '<span class="font-body-sm text-[13px] text-ink font-medium">' + esc(nameLabel) + '</span>';
        var fansText = typeof c.creatorFans === 'number' ? ('粉丝 ' + int(c.creatorFans)) : '';
        var ipText = c.creatorIp ? ('IP ' + c.creatorIp) : '';
        var metaText = [fansText, ipText, c.barterTier || ''].filter(function (v) { return v; }).join(' · ');
        var repTitle = c.bestNoteTitle ? ('《' + c.bestNoteTitle + '》') : '';
        var repHtml = repTitle
          ? '<div class="font-label-sm text-[11px] text-muted mt-1 leading-snug">代表作：'
            + (safeHttpsUrl(c.bestNoteUrl) ? blueLinkHtml(c.bestNoteUrl, repTitle, 'font-medium') : esc(repTitle))
            + '</div>'
          : '';
        return '<div class="flex items-start justify-between gap-3 py-2.5 overflow-hidden min-w-0" style="box-shadow:inset 0 1px 0 #dddcd5;">'
          + '<div class="min-w-0 flex-1 overflow-hidden"><div>' + nameHtml + '</div>'
          + (metaText ? '<div class="font-label-sm text-[10.5px] text-muted mt-0.5 truncate">' + esc(metaText) + '</div>' : '')
          + repHtml + '</div>'
          + '<div class="text-right shrink-0"><div class="font-label-sm text-[11px] text-ink whitespace-nowrap" style="font-variant-numeric:tabular-nums;">转赞 ' + int(c.shareToLikePct || 0) + '%</div>'
          + '<div class="font-label-sm text-[10px] text-muted mt-0.5 whitespace-nowrap">赞 ' + int(c.bestLikes || 0) + ' · 转 ' + int(c.bestShares || 0) + '</div></div></div>';
      });
    } else {
      var filteredNotes = activeTab === 'notes'
        ? notes
        : notes.filter(function (n) { return n.spatialTier === activeTab; });
      itemRows = filteredNotes.slice(0, 12).map(function (n) {
        var href = safeHttpsUrl(n.url);
        var tag = n.spatialTierLabel || (n.scope === 'own' ? '本店' : (n.targetShop || n.keyword || '商圈'));
        var themeBadge = n.themeTrack ? ('<span class="px-1.5 py-0.5 rounded-[5px] font-label-sm text-[10px]" style="background:rgba(26,34,56,.06);color:#1a2238;">' + esc(n.themeTrack) + '</span>') : '';
        var darkBadge = n.isDarkHorse ? '<span class="px-1.5 py-0.5 rounded-[5px] font-label-sm text-[10px]" style="background:rgba(182,143,72,.16);color:#8a6523;">素人黑马</span>' : '';
        var tplBadge = n.copyTemplate ? ('<span class="px-1.5 py-0.5 rounded-[5px] bg-cream text-muted font-label-sm text-[10px]">' + esc(n.copyTemplate) + '</span>') : '';
        var badgesRow = (themeBadge || darkBadge || tplBadge)
          ? '<div class="flex flex-wrap items-center gap-1 mt-1">' + themeBadge + darkBadge + tplBadge + '</div>'
          : '';
        var authorText = n.creatorName ? ('@' + n.creatorName) : '小红书用户';
        var authorHtml = safeHttpsUrl(n.creatorUrl)
          ? blueLinkHtml(n.creatorUrl, authorText, 'font-medium')
          : esc(authorText);
        var restMeta = [tag, n.publishTime].filter(function (v) { return v; }).join(' · ');
        var stat = '赞 ' + int(n.likes) + ' · 藏 ' + int(n.collects);
        var titleHtml = href
          ? blueLinkHtml(href, n.title || '未命名笔记', 'font-body-sm text-[13px] font-medium leading-snug block')
          : '<div class="font-body-sm text-[13px] text-ink font-medium leading-snug">' + esc(n.title || '未命名笔记') + '</div>';
        var deltaBadge = typeof n.engagementDelta === 'number' && n.engagementDelta > 0
          ? '<span class="px-1.5 py-0.5 rounded-[5px] bg-green/10 text-green font-label-sm text-[10px]">+' + int(n.engagementDelta) + '</span>'
          : (n.isNew ? '<span class="px-1.5 py-0.5 rounded-[5px] bg-gold/10 font-label-sm text-[10px]" style="color:#8a6a2f">新</span>' : '');
        return '<div class="flex items-start justify-between gap-3 py-2.5 overflow-hidden min-w-0" style="box-shadow:inset 0 1px 0 #dddcd5;">'
          + '<div class="min-w-0 flex-1 overflow-hidden">' + titleHtml + badgesRow
          + '<div class="font-label-sm text-[10.5px] text-muted mt-1 truncate">' + authorHtml + (restMeta ? ' · ' + esc(restMeta) : '') + '</div></div>'
          + '<div class="text-right shrink-0"><div class="font-label-sm text-[11px] text-ink whitespace-nowrap" style="font-variant-numeric:tabular-nums;">' + stat + '</div>'
          + (deltaBadge ? '<div class="mt-1">' + deltaBadge + '</div>' : '') + '</div></div>';
      });
    }

    el.innerHTML = '<div class="flex items-center justify-between gap-2 mb-2 min-w-0"><span class="font-label-md text-[12.5px] font-semibold text-ink truncate">小红书达人种草</span>'
      + '<span class="font-label-sm text-[10.5px] text-muted shrink-0 whitespace-nowrap">' + esc(observed || '最新') + '</span></div>'
      + '<div class="grid grid-cols-3 gap-1.5 mb-2.5 min-w-0">'
      + '<div class="bento-well kpi-well px-2.5 py-2"><div class="kpi-well-label">追踪笔记</div><div class="kpi-well-val">' + (creators.totalNotesTracked != null ? int(creators.totalNotesTracked) + ' 篇' : '—') + '</div></div>'
      + '<div class="bento-well kpi-well px-2.5 py-2"><div class="kpi-well-label">较上轮新增</div><div class="kpi-well-val">' + (typeof creators.newNotesSincePrev === 'number' ? '+' + int(creators.newNotesSincePrev) : '—') + '</div></div>'
      + '<div class="bento-well kpi-well px-2.5 py-2"><div class="kpi-well-label">最高互动分</div><div class="kpi-well-val">' + topScore + '</div></div></div>'
      + tabsHtml
      + '<div data-creator-rows class="min-w-0 overflow-hidden"></div>'
      + '<div class="font-label-sm text-[10px] text-muted mt-2">点蓝色笔记标题或 @博主名 可直跳小红书查看原帖与主页</div>';
    var rowsHost = el.querySelector('[data-creator-rows]');
    if (rowsHost) renderCollapsibleRows(rowsHost, itemRows, '<div class="py-2.5 font-body-sm text-body-sm text-muted">暂无探店笔记样本</div>', 4);
    el.querySelectorAll('[data-creator-pill]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        el.setAttribute('data-creator-tab', btn.getAttribute('data-creator-pill') || 'notes');
        renderCreators(creators);
      });
    });
  }

  function renderCompetition(comp) {
    var el = q('op-competition');
    var allPeers = comp && Array.isArray(comp.peers) ? comp.peers : [];
    set('op-tab-comp-num', String(allPeers.length));
    if (!el) return;
    el.style.display = '';
    if (!comp || (comp.rank == null && !allPeers.length)) {
      el.innerHTML = '<div class="py-3 font-body-sm text-[12.5px] text-muted">暂无商圈竞品双平台对标样本，采集更新后自动展示。</div>';
      return;
    }
    var ownPeer = allPeers.filter(function (p) { return p && p.isOwn; })[0] || null;
    var badgeRank = ownPeer && ownPeer.rankingBadge ? (/第\s*(\d+)\s*名/.exec(ownPeer.rankingBadge) || [])[1] : null;
    var totalText = comp.rankTotal != null ? '共 ' + int(comp.rankTotal) + ' 家' : '点评榜单';
    var changeText = typeof comp.rankChange === 'number'
      ? (comp.rankChange > 0 ? '↑' + int(comp.rankChange) : comp.rankChange < 0 ? '↓' + int(Math.abs(comp.rankChange)) : '持平')
      : totalText;
    var box1Label = comp.rank != null ? '榜单排名' : (badgeRank ? '热门榜排名' : '榜单排名');
    var box1Val = comp.rank != null ? ('第 ' + int(comp.rank) + ' 名') : (badgeRank ? ('第 ' + badgeRank + ' 名') : '—');
    var box2Label = comp.sharePct != null ? '样本占比' : (ownPeer && typeof ownPeer.reviewCount === 'number' ? '本店评价' : '样本占比');
    var box2Val = comp.sharePct != null ? pct(comp.sharePct) : (ownPeer && typeof ownPeer.reviewCount === 'number' ? (int(ownPeer.reviewCount) + ' 条') : '—');
    var box3Label = (comp.rank != null && typeof comp.rankChange === 'number')
      ? '排名变化'
      : (ownPeer && typeof ownPeer.avgPriceFen === 'number' ? '本店人均' : '对标门店');
    var box3Val = (comp.rank != null && typeof comp.rankChange === 'number')
      ? changeText
      : (ownPeer && typeof ownPeer.avgPriceFen === 'number' ? yuan0(ownPeer.avgPriceFen) : (int(allPeers.length) + ' 家'));

    var tracks = ['全部', '日间咖啡轻食', '现代特调茶', '晚市特调茶空间'];
    var activeTrack = el.getAttribute('data-comp-track') || '全部';
    var filtered = activeTrack === '全部'
      ? allPeers
      : allPeers.filter(function (p) { return p.isOwn || p.track === activeTrack; });

    function quadBadge(qLabel) {
      if (!qLabel || qLabel === '本店基线') return '';
      if (qLabel === '双强标杆') return '<span class="px-1.5 py-0.5 rounded-[5px] font-label-sm text-[10px] shrink-0" style="background:rgba(182,143,72,.14);color:#8a6523;">双强标杆</span>';
      if (qLabel === '点评强承接') return '<span class="px-1.5 py-0.5 rounded-[5px] bg-green/10 text-green font-label-sm text-[10px] shrink-0">点评强承接</span>';
      if (qLabel === '红书高种草') return '<span class="px-1.5 py-0.5 rounded-[5px] font-label-sm text-[10px] shrink-0" style="background:rgba(26,34,56,.08);color:#1a2238;">红书高种草</span>';
      if (qLabel === '待实采验资') return '<span class="px-1.5 py-0.5 rounded-[5px] font-label-sm text-[10px] shrink-0" style="background:#f3f1ea;color:#7a7f8e;">待实采验资</span>';
      return '<span class="px-1.5 py-0.5 rounded-[5px] bg-ink/5 text-muted font-label-sm text-[10px] shrink-0">' + esc(qLabel) + '</span>';
    }

    var peerRows = filtered.slice(0, 18).map(function (p) {
      var isOwn = Boolean(p.isOwn);
      var hasRank = typeof p.rank === 'number';
      var dpParts = [];
      if (typeof p.rating === 'number') dpParts.push('评分 ' + p.rating);
      if (typeof p.avgPriceFen === 'number') dpParts.push('人均 ' + yuan0(p.avgPriceFen));
      if (typeof p.repeat30d === 'number') dpParts.push('30日回头客 ' + int(p.repeat30d) + ' 人');
      else if (typeof p.reviewCount === 'number' && p.reviewCount > 0) dpParts.push('评价 ' + int(p.reviewCount) + ' 条');
      if (typeof p.groupbuySoldCount === 'number' && p.groupbuySoldCount > 0) dpParts.push('团购售 ' + int(p.groupbuySoldCount) + ' 份');
      if (!hasRank && p.rankingBadge) dpParts.push(p.rankingBadge);

      var xhsLine = '';
      var xhsLinksHtml = '';
      if (p.xhs && p.xhs.noteCount > 0) {
        xhsLine = '小红书 ' + int(p.xhs.noteCount) + ' 篇 · 赞 ' + int(p.xhs.totalLikes) + ' · 转发 ' + int(p.xhs.totalShares) + '（转赞比 ' + int(p.xhs.shareToLikePct) + '%）';
        var peerNotes = Array.isArray(p.xhs.topNotes) && p.xhs.topNotes.length
          ? p.xhs.topNotes.filter(function (tn) { return tn && safeHttpsUrl(tn.url); }).slice(0, 2)
          : (p.xhs.bestTitle && safeHttpsUrl(p.xhs.bestUrl) ? [{ title: p.xhs.bestTitle, url: p.xhs.bestUrl }] : []);
        if (peerNotes.length) {
          xhsLinksHtml = '<div class="font-label-sm text-[10.5px] text-muted mt-0.5 leading-snug">红书热帖：'
            + peerNotes.map(function (tn) { return blueLinkHtml(tn.url, '《' + tn.title + '》', 'font-medium'); }).join(' · ')
            + '</div>';
        }
      } else if (p.verificationStatus === 'pending_crawl') {
        xhsLine = '已入双平台摸底队列，采集机将核验点评实销与红书互动';
      }

      var hook = Array.isArray(p.promoHooks) && p.promoHooks[0] ? p.promoHooks[0] : '';
      var badgeHtml = hasRank
        ? '<span class="font-label-sm text-[11px] ' + (isOwn ? 'text-green font-semibold' : 'text-muted') + '" style="font-variant-numeric:tabular-nums;">#' + int(p.rank) + '</span>'
        : '';
      var rightVal = typeof p.sharePct === 'number'
        ? pct(p.sharePct)
        : (typeof p.avgPriceFen === 'number' ? yuan0(p.avgPriceFen) : (p.xhs && p.xhs.totalShares > 0 ? int(p.xhs.totalShares) + '转' : '待核'));
      return '<div class="flex items-start justify-between gap-3 py-2.5 overflow-hidden" style="box-shadow:inset 0 1px 0 #dddcd5;">'
        + '<div class="min-w-0 flex-1 overflow-hidden"><div class="flex items-center gap-1.5 min-w-0">'
        + badgeHtml
        + '<span class="font-body-sm text-[13px] text-ink ' + (isOwn ? 'font-semibold' : 'font-medium') + ' truncate min-w-0">' + esc(p.name || '—') + '</span>'
        + (isOwn ? '<span class="px-1.5 py-0.5 rounded-[5px] bg-green/10 text-green font-label-sm text-[10px] shrink-0">本店</span>' : quadBadge(p.quadrant))
        + '</div>'
        + (dpParts.length ? '<div class="font-label-sm text-[10.5px] text-muted mt-1">' + esc(dpParts.join(' · ')) + '</div>' : '')
        + (xhsLine ? '<div class="font-label-sm text-[10.5px] text-muted mt-0.5 truncate">' + esc(xhsLine) + '</div>' : '')
        + xhsLinksHtml
        + (hook ? '<div class="font-label-sm text-[10.5px] text-muted mt-0.5 truncate">主推：' + esc(hook) + '</div>' : '')
        + '</div>'
        + '<div class="text-right shrink-0 font-headline text-[13.5px] font-semibold text-ink" style="font-variant-numeric:tabular-nums;">'
        + rightVal + '</div></div>';
    });

    var pillsHtml = '<div class="chip-row mb-1.5">'
      + tracks.map(function (t) {
        var on = t === activeTrack;
        return '<button type="button" data-comp-pill="' + esc(t) + '" class="rv-chip shrink-0' + (on ? ' on' : '') + '">' + esc(t) + '</button>';
      }).join('')
      + '</div>';

    el.innerHTML = '<div class="flex items-center justify-between gap-2 mb-2 min-w-0"><span class="font-label-md text-[12.5px] font-semibold text-ink truncate">商圈竞品 · 双平台对标</span>'
      + '<span class="font-label-sm text-[10.5px] text-muted shrink-0 whitespace-nowrap">' + esc(comp.district || '珠江新城') + ' · ' + int(allPeers.length) + ' 家</span></div>'
      + '<div class="grid grid-cols-3 gap-1.5 mb-2.5 min-w-0">'
      + '<div class="bento-well kpi-well px-2.5 py-2"><div class="kpi-well-label">' + esc(box1Label) + '</div><div class="kpi-well-val">' + esc(box1Val) + '</div></div>'
      + '<div class="bento-well kpi-well px-2.5 py-2"><div class="kpi-well-label">' + esc(box2Label) + '</div><div class="kpi-well-val">' + esc(box2Val) + '</div></div>'
      + '<div class="bento-well kpi-well px-2.5 py-2"><div class="kpi-well-label">' + esc(box3Label) + '</div><div class="kpi-well-val">' + esc(box3Val) + '</div></div></div>'
      + pillsHtml
      + '<div data-comp-rows class="min-w-0 overflow-hidden"></div>'
      + '<div class="font-label-sm text-[10px] text-muted mt-2">' + esc((comp.shareBasis || '小红书种草 × 大众点评承接') + (comp.observedAt ? ' · 更新于 ' + String(comp.observedAt).slice(5, 16).replace('T', ' ') : '')) + '</div>';
    var compRowsHost = el.querySelector('[data-comp-rows]');
    if (compRowsHost) renderCollapsibleRows(compRowsHost, peerRows, '<div class="py-2.5 font-body-sm text-body-sm text-muted">该赛道暂无对标门店</div>', 4);
    el.querySelectorAll('[data-comp-pill]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        el.setAttribute('data-comp-track', btn.getAttribute('data-comp-pill') || '全部');
        renderCompetition(comp);
      });
    });
  }

  var opsPageLoadToken = 0;

  async function loadOperations() {
    var date = storeDate();
    var token = ++opsPageLoadToken;
    syncDateLinks(date);
    var uOps = API + '/owner/v1/owner/operations/today?date=' + encodeURIComponent(date);
    var uGroupon = API + '/owner/v1/owner/operations/groupon?date=' + encodeURIComponent(date);
    var uMp = API + '/owner/v1/owner/miniprogram/overview?start_date=' + encodeURIComponent(date.slice(0, 7) + '-01') + '&end_date=' + encodeURIComponent(date);
    var uMarket = API + '/owner/v1/owner/market/latest';
    var uSocial = API + '/owner/v1/owner/social/latest';
    var uIg = API + '/owner/v1/owner/social/instagram';

    function mergeSocial(sbody, igBody) {
      var social = sbody && sbody.code === 0 ? Object.assign({}, sbody.data) : null;
      var igData = igBody && igBody.code === 0 ? igBody.data : null;
      if (social && igData && igData.instagram) social.instagram = igData.instagram;
      return social;
    }

    function paintOpsPage(opsBody, social, mpBody, marketBody, grouponBody) {
      var d = (opsBody && opsBody.code === 0 && opsBody.data) || {};
      var advice = d.venoAdvice || [];
      var list = q('op-advice-list');
      if (list) {
        list.innerHTML = advice.length ? advice.map(function (a, i) {
          return '<div class="flex items-start gap-2.5 py-2.5"><span class="font-label-sm text-[11px] text-muted mt-0.5">'
            + String(i + 1).padStart(2, '0') + '</span><p class="font-body-sm text-body-sm text-ink leading-relaxed">'
            + esc(a.text) + '</p></div>';
        }).join('') : '<div class="py-2.5 font-body-sm text-body-sm text-muted">暂无真实运营建议</div>';
      }
      set('op-advice-todo', '完整分析 · 待办 ' + advice.length + ' 项');

      var traffic = d.traffic;
      var platform = traffic && traffic.platforms && traffic.platforms[0];
      var prev = (traffic && traffic.prev) || {};
      var week = (traffic && traffic.week) || {};
      set('op-exposure', platform && platform.exposure != null ? int(platform.exposure) : '—');
      set('op-visits', platform && platform.visits != null ? int(platform.visits) : '—');
      set('op-orders', platform && platform.orders != null ? platform.orders + ' 单' : '—');
      set('op-rate', traffic && traffic.exposureToOrderPct != null ? traffic.exposureToOrderPct + '%' : '—');
      setDelta('op-exposure-delta', platform && platform.exposure, prev.exposure, 'pct', true);
      setDelta('op-visits-delta', platform && platform.visits, prev.visits, 'pct', true);
      setDelta('op-orders-delta', platform && platform.orders, prev.orders, 'orders', true);
      setDelta('op-rate-delta', traffic && traffic.exposureToOrderPct, prev.visitPurchasePct, 'pt', true);
      set('op-7d', week.exposure != null
        ? '7 天曝光 ' + int(week.exposure) + ' · 曝光→访问 ' + (week.exposureVisitPct != null ? week.exposureVisitPct + '%' : '—')
        : '7 天曝光 — · 曝光→访问 —');
      var platformBox = q('op-platforms');
      if (platformBox) {
        platformBox.innerHTML = platform
          ? '<a href="01c1-渠道详情-手机.html?c=dianping" class="flex items-center gap-3 py-2.5 active:opacity-60"><div class="flex-1 min-w-0"><div class="font-body-sm text-body-sm text-ink">美团 / 点评</div><div class="font-label-sm text-[11px] text-muted mt-0.5">曝光 '
            + int(platform.exposure) + ' · 访问 ' + int(platform.visits) + '</div></div><div class="text-right"><div class="font-headline text-[15px] font-semibold text-ink leading-none" style="font-variant-numeric:tabular-nums;">'
            + (platform.orders != null ? platform.orders + ' 单' : '—') + '</div><div class="font-label-sm text-[11px] text-muted mt-1">转化 '
            + (traffic.exposureToOrderPct != null ? traffic.exposureToOrderPct + '%' : '—') + '</div></div><span class="material-symbols-outlined text-muted text-[16px]">chevron_right</span></a>'
            + '<div class="py-2.5 font-label-sm text-[11px] text-muted">小红书 / 抖音 / Instagram 平台流量未接入</div>'
          : '<div class="py-2.5 font-body-sm text-body-sm text-muted">平台流量未接入</div>';
      }

      var delivery = d.delivery;
      var isEn = window.TOS_LANG === 'en';
      var hasOrders = delivery && delivery.orders != null;
      var todayStr = (typeof todayBizStr === 'function') ? todayBizStr() : new Date(Date.now() + 5 * 3600 * 1000).toISOString().slice(0, 10);
      set('op-delivery-period', date === todayStr ? (isEn ? 'Today' : '今日') : date.slice(5));
      var delAmtText = '—';
      if (delivery && delivery.amountFen != null) {
        if (delivery.amountFen === 0) delAmtText = '¥0';
        else if (Math.abs(delivery.amountFen) < 100000) delAmtText = fen(delivery.amountFen);
        else delAmtText = yuan0(delivery.amountFen);
      }
      set('op-delivery-amount', delAmtText);
      set('op-delivery-orders', hasOrders
        ? (isEn ? (delivery.orders + (delivery.orders === 1 ? ' order' : ' orders')) : (delivery.orders + ' 单'))
        : '—');
      set('op-delivery-share', delivery && delivery.sharePct != null ? delivery.sharePct + '%' : '—');
      var delFoot;
      if (delivery && delivery.grossFen > 0) {
        delFoot = isEn
          ? ('Gross ' + fen(delivery.grossFen) + ' · Promo & fee ' + fen(delivery.deductionFen || 0)
            + (delivery.netRatePct != null ? ' (' + delivery.netRatePct + '% net)' : '')
            + (delivery.aovFen != null ? ' · AOV ' + fen(delivery.aovFen) : ''))
          : ('折前 ' + fen(delivery.grossFen) + ' · 补贴与扣费 ' + fen(delivery.deductionFen || 0)
            + (delivery.netRatePct != null ? '（到手 ' + delivery.netRatePct + '%）' : '')
            + (delivery.aovFen != null ? ' · 单均 ' + fen(delivery.aovFen) : ''));
      } else if (hasOrders && delivery.orders === 0) {
        delFoot = isEn
          ? ('No delivery orders on this day' + (delivery.prevDayAmountFen != null ? ' · Yesterday ' + yuan0(delivery.prevDayAmountFen) : ''))
          : ('当日暂无外卖订单' + (delivery.prevDayAmountFen != null ? ' · 昨日实收 ' + yuan0(delivery.prevDayAmountFen) : ''));
      } else if (hasOrders) {
        delFoot = delivery.aovFen != null
          ? (isEn ? ('AOV ' + fen(delivery.aovFen) + ' · by order source channel') : ('单均实收 ' + fen(delivery.aovFen) + ' · 按订单来源渠道统计'))
          : (isEn ? 'Counted by order source channel' : '单量按订单来源渠道统计');
      } else {
        delFoot = isEn ? 'Delivery orders not connected' : '外卖单量未接入';
      }
      set('op-delivery-foot', delFoot);
      var deliveryBox = q('op-delivery-platforms');
      if (deliveryBox) {
        var deliveryPlatforms = (delivery && delivery.platforms) || [];
        deliveryBox.innerHTML = deliveryPlatforms.length
          ? deliveryPlatforms.map(function (p) {
              var pName = p.name;
              if (isEn) {
                if (pName === '美团外卖') pName = 'Meituan Delivery';
                else if (/饿了么/.test(String(pName))) pName = 'Ele.me Delivery';
              }
              var subParts = [isEn ? (int(p.orders) + (p.orders === 1 ? ' completed' : ' completed')) : (int(p.orders) + ' 单已完成')];
              if (p.refundedOrders > 0) subParts.push(isEn ? (p.refundedOrders + ' refunded') : ('退单 ' + p.refundedOrders));
              if (p.aovFen != null) subParts.push((isEn ? 'AOV ' : '单均 ') + fen(p.aovFen));
              var rightTop = p.revenueFen != null
                ? fen(p.revenueFen)
                : (isEn ? (int(p.orders) + (p.orders === 1 ? ' order' : ' orders')) : (int(p.orders) + ' 单'));
              var rightSub = p.grossFen > 0 ? ((isEn ? 'Gross ' : '折前 ') + fen(p.grossFen)) : '';
              return '<div class="flex items-center justify-between gap-3 py-2.5" style="box-shadow:inset 0 -1px 0 #dddcd5;">'
                + '<div class="min-w-0 flex-1"><div class="font-body-sm text-[13px] font-medium text-ink">' + esc(pName) + '</div>'
                + '<div class="font-label-sm text-[11px] text-muted mt-0.5">' + esc(subParts.join(' · ')) + '</div></div>'
                + '<div class="text-right shrink-0"><div class="font-headline text-[15px] font-semibold text-ink leading-none" style="font-variant-numeric:tabular-nums;">' + esc(rightTop) + '</div>'
                + (rightSub ? '<div class="font-label-sm text-[11px] text-muted mt-1" style="font-variant-numeric:tabular-nums;">' + esc(rightSub) + '</div>' : '')
                + '</div></div>';
            }).join('')
          : (hasOrders
            ? '<div class="py-2.5 font-label-sm text-[11px] text-muted">' + (isEn ? 'No delivery orders on this day' : '当日无外卖订单') + '</div>'
            : '<div class="py-2.5 font-label-sm text-[11px] text-muted">' + (isEn ? 'Delivery orders not connected' : '外卖单量未接入') + '</div>');
      }
      var deliveryOrdersBox = q('op-delivery-orders-box');
      if (deliveryOrdersBox) {
        var recOrders = (delivery && Array.isArray(delivery.recentOrders)) ? delivery.recentOrders : [];
        if (recOrders.length) {
          deliveryOrdersBox.hidden = false;
          deliveryOrdersBox.innerHTML = '<div class="rounded-2xl bg-cream/60 px-3 py-2.5">'
            + '<div class="font-label-sm text-[11px] text-muted mb-1">' + (isEn ? 'Delivery orders' : '当日外卖订单') + '</div>'
            + '<div class="divide-y divide-line/80">'
            + recOrders.map(function (o) {
              var itemsText = (Array.isArray(o.items) && o.items.length)
                ? o.items.map(function (g) { return (isEn ? g.fullName : g.name) + (g.quantity > 1 ? ' ×' + g.quantity : ''); }).join(isEn ? ', ' : '、')
                : (o.channel || (isEn ? 'Delivery' : '外卖'));
              var refunded = o.status === '已退单';
              return '<div class="flex items-start justify-between gap-2 py-2">'
                + '<div class="min-w-0 flex-1">'
                + '<div class="font-body-sm text-[12px] text-ink leading-snug">'
                + '<span class="text-muted mr-1.5" style="font-variant-numeric:tabular-nums;">' + esc(o.time || '—') + '</span>'
                + esc(itemsText)
                + (refunded ? ' <span class="px-1.5 py-0.5 rounded bg-risk/10 text-risk font-label-sm text-[10px]">' + (isEn ? 'Refunded' : '已退单') + '</span>' : '')
                + '</div></div>'
                + '<div class="text-right shrink-0" style="font-variant-numeric:tabular-nums;">'
                + '<div class="font-body-sm text-[12px] font-semibold text-ink">' + (o.revenueFen != null ? fen(o.revenueFen) : '—') + '</div>'
                + (o.grossFen != null ? '<div class="font-label-sm text-[10px] text-muted">' + (isEn ? 'Gross ' : '折前 ') + fen(o.grossFen) + '</div>' : '')
                + '</div></div>';
            }).join('')
            + '</div></div>';
        } else {
          deliveryOrdersBox.innerHTML = '';
          deliveryOrdersBox.hidden = true;
        }
      }
      var moreParts = [];
      if (delivery && delivery.mtdAmountFen != null) moreParts.push((isEn ? 'MTD net ' : '本月外卖实收 ') + yuan0(delivery.mtdAmountFen));
      if (delivery && delivery.prevDayAmountFen != null) moreParts.push((isEn ? 'Yday ' : '昨日 ') + yuan0(delivery.prevDayAmountFen));
      set('op-delivery-more-label', moreParts.length ? moreParts.join(' · ') : (isEn ? 'View monthly delivery trend' : '查看外卖月度趋势'));

      var review = d.reviews;
      set('op-rating', review && review.rating != null ? String(review.rating) : '—');
      set('op-goodrate', review && review.goodRatePct != null ? review.goodRatePct + '%' : '—');
      set('op-review-new', review && review.total != null ? review.total + ' 条' : '—');
      set('op-review-pending', review
        ? '待回复 ' + (review.pendingReply || 0) + ' 条' + (review.badPending != null ? '（差评 ' + review.badPending + '）' : '')
          + (review.goodRatePct != null && review.ratedCount != null && review.total
            ? ' · 好评率按 ' + review.ratedCount + '/' + review.total + ' 条评分' : '')
        : '评价数据未接入');

      var priv = d.members;
      var mp = mpBody && mpBody.code === 0 ? mpBody.data : null;
      var opMemTotal = mp && mp.members && (mp.members.enrolled_members != null || mp.members.total_members != null)
        ? (mp.members.enrolled_members != null ? mp.members.enrolled_members : mp.members.total_members)
        : (priv && priv.total != null ? priv.total : null);
      var opMemNew = mp && mp.members && (mp.members.new_enrolled_in_period != null || mp.members.new_members_in_period != null)
        ? (mp.members.new_enrolled_in_period != null ? mp.members.new_enrolled_in_period : mp.members.new_members_in_period)
        : (priv && priv.newThisMonth != null ? priv.newThisMonth : null);
      set('op-member-total', opMemTotal != null ? int(opMemTotal) : '—');
      set('op-member-new', opMemNew != null ? int(opMemNew) : '—');
      set('op-member-revenue', mp && mp.consumption ? fen(mp.consumption.net_paid_fen) : '—');
      set('op-private-note', mp
        ? '小程序真会员 ' + int(mp.members.enrolled_members != null ? mp.members.enrolled_members : mp.members.total_members)
          + ' 人（总账号 ' + int(mp.members.total_members) + ' · 积分余 ' + int(mp.points.all_time_consumption_balance) + '）'
          + (priv && priv.total != null ? ' · 美团储值户 ' + priv.total.toLocaleString('zh-CN') + ' 人' : '')
        : (priv && priv.total != null ? '美团储值户 ' + priv.total.toLocaleString('zh-CN') + ' 人 · 小程序数据未接入' : '会员数据未接入'));
      var privEl = q('op-private');
      if (privEl) privEl.style.display = '';

      // Growth Command Console Zone 1 顶部一句话摘要（零“未接入”凑数）
      var pulseParts = [];
      if (platform && platform.exposure != null) pulseParts.push('曝光 ' + int(platform.exposure));
      if (platform && platform.visits != null) pulseParts.push('访问 ' + int(platform.visits));
      if (review && review.rating != null) pulseParts.push('评分 ' + review.rating);
      if (review && review.pendingReply > 0) pulseParts.push('待回点评 ' + int(review.pendingReply) + '条');
      var summaryLine = (advice.length && advice[0] && advice[0].text)
        ? advice[0].text
        : (pulseParts.join(' · ') || '今日全域运营数据已同步');
      set('op-console-summary', summaryLine);

      // Growth Command Console Zone 3 六宫格运营瓷砖（日历由 renderCalendar 回填，团购由 paintOperationsGroupon 回填）
      setDot('op-tile-review-dot', (review && review.badPending > 0) ? 'risk' : ((review && review.pendingReply > 0) ? 'gold' : 'green'));
      setNum('op-tile-review-main', review && review.rating != null
        ? (review.rating + ' ★')
        : (review && review.goodRatePct != null ? ('好评 ' + review.goodRatePct + '%') : '—'));
      set('op-tile-review-sub', review
        ? ('待回 ' + int(review.pendingReply || 0) + '条 · 差评 ' + int(review.badPending || 0))
        : '点评评价明细');

      setDot('op-tile-member-dot', 'green');
      setNum('op-tile-member-main', opMemTotal != null ? (int(opMemTotal) + ' 人') : '—');
      var opMemSub = [];
      if (opMemNew != null) opMemSub.push('新入 ' + int(opMemNew));
      if (mp && mp.consumption && mp.consumption.net_paid_fen != null) opMemSub.push('本月 ' + shortYuan(mp.consumption.net_paid_fen));
      set('op-tile-member-sub', opMemSub.join(' · ') || '会员消费明细');

      var xhsObj = social && social.xiaohongshu;
      var xhsAcc = (xhsObj && xhsObj.account) || {};
      var xhs7d = xhsAcc.metrics_7d || {};
      var xhsNotes7d = xhsAcc.notes_7d || {};
      var igObj = social && social.instagram;
      var igFollowers = igObj && igObj.account && igObj.account.followers;
      setDot('op-tile-social-dot', (xhs7d.exposure != null || igFollowers != null) ? 'green' : 'gold');
      setNum('op-tile-social-main', xhs7d.exposure != null
        ? ('曝光 ' + int(xhs7d.exposure))
        : (igFollowers != null ? (int(igFollowers) + ' 粉丝') : '—'));
      var socialSub = [];
      var xhsPostCnt = xhsNotes7d.count != null ? xhsNotes7d.count : xhsAcc.note_count;
      if (xhsPostCnt != null) socialSub.push('红书 ' + int(xhsPostCnt) + '篇');
      if (igFollowers != null) socialSub.push('IG ' + int(igFollowers) + '粉');
      set('op-tile-social-sub', socialSub.join(' · ') || '小红书与 IG 内容');

      setDot('op-tile-delivery-dot', 'green');
      setNum('op-tile-delivery-main', delivery && delivery.amountFen > 0
        ? yuan0(delivery.amountFen)
        : (hasOrders ? (isEn ? ('Delivery ' + int(delivery.orders)) : ('外卖 ' + int(delivery.orders) + '单')) : (isEn ? '0 orders' : '今日 0 单')));
      set('op-tile-delivery-sub', (delivery && delivery.orders != null && delivery.sharePct != null)
        ? (isEn
          ? (int(delivery.orders) + (delivery.orders === 1 ? ' order' : ' orders') + ' · ' + delivery.sharePct + '% share ›')
          : (int(delivery.orders) + ' 单 · 占实收 ' + delivery.sharePct + '% ›'))
        : (isEn ? 'Meituan/Dianping breakdown ›' : '美团/点评渠道拆解 ›'));

      renderCalendar(d.calendar);
      renderContent(social);

      var market = marketBody && marketBody.code === 0 ? marketBody.data : null;
      renderCreators(market && market.creators);
      renderCompetition(market && market.competition);
      syncDateLinks(date);
      if (grouponBody) paintOperationsGroupon(grouponBody);
    }

    var cachedOps = swrRead(uOps);
    if (cachedOps && cachedOps.code === 0) {
      paintOpsPage(cachedOps, mergeSocial(swrRead(uSocial), swrRead(uIg)), swrRead(uMp), swrRead(uMarket), swrRead(uGroupon));
      set('op-sync-label', '更新中…');
    } else {
      resetOperationsView();
      set('op-sync-label', '同步中…');
    }

    var grouponReq = jsonOrNull(uGroupon);
    var mpReq = jsonOrNull(uMp);
    var marketReq = jsonOrNull(uMarket);
    var socialReq = Promise.all([jsonOrNull(uSocial), jsonOrNull(uIg)]);
    var body = await jsonOrNull(uOps);
    if (token !== opsPageLoadToken) return;
    if (!body || body.code !== 0) {
      if (cachedOps) {
        set('op-sync-label', '已展示缓存');
      } else {
        set('op-sync-label', '加载失败 · 刷新重试');
        set('op-console-summary', '运营数据暂未取到 · 请下拉刷新重试');
      }
      return;
    }
    swrWrite(uOps, body);
    // 主接口一到就先画页面，社媒/会员/商圈/团购慢一步再补，不让它们拖住首屏。
    paintOpsPage(body, mergeSocial(swrRead(uSocial), swrRead(uIg)), swrRead(uMp), swrRead(uMarket), swrRead(uGroupon));
    set('op-sync-label', '更新扩展中…');
    var extras = await Promise.all([socialReq, mpReq, marketReq, grouponReq]);
    if (token !== opsPageLoadToken) return;
    if (extras[0][0] && extras[0][0].code === 0) swrWrite(uSocial, extras[0][0]);
    if (extras[0][1] && extras[0][1].code === 0) swrWrite(uIg, extras[0][1]);
    if (extras[1] && extras[1].code === 0) swrWrite(uMp, extras[1]);
    if (extras[2] && extras[2].code === 0) swrWrite(uMarket, extras[2]);
    if (extras[3] && extras[3].code === 0) swrWrite(uGroupon, extras[3]);
    paintOpsPage(
      body,
      mergeSocial(extras[0][0] || swrRead(uSocial), extras[0][1] || swrRead(uIg)),
      extras[1] || swrRead(uMp),
      extras[2] || swrRead(uMarket),
      extras[3] || swrRead(uGroupon)
    );
    set('op-sync-label', nowHM() + ' 更新');
  }

  // ===== 03b 小程序会员分析 =====
  var mpState = { tab: 'overview', memberId: null, search: '', sort: 'net_spent', filter: 'all', rangeDays: 30, offset: 0, limit: 50 };

  function mpShiftDay(date, n) {
    return new Date(Date.parse(String(date) + 'T00:00:00Z') + n * 86400000).toISOString().slice(0, 10);
  }
  function mpMonthStart(date) { return String(date).slice(0, 7) + '-01'; }
  function mpStatusClass(status) {
    if (status === 'sold_out_today') return 'bg-gold/12 text-gold';
    if (status === 'off_shelf') return 'bg-risk/10 text-risk';
    return 'bg-green/10 text-green';
  }
  function mpStatusText(status) {
    return status === 'sold_out_today' ? '今日售罄' : status === 'off_shelf' ? '已下架' : '在售';
  }
  function mpFetch(path, opts) {
    var url = API + '/owner/v1/owner/miniprogram/' + path;
    var fresh = Boolean(opts && opts.fresh);
    if (!fresh) {
      var cached = swrRead(url);
      if (cached && cached.code === 0 && cached.data !== undefined) {
        fetchJsonWithTimeout(url, 12000);
        return Promise.resolve(cached.data);
      }
    }
    return fetch(url, { headers: { Accept: 'application/json' } })
      .then(function (res) {
        return res.json().catch(function () { return null; }).then(function (body) {
          if (!res.ok || !body || body.code !== 0) {
            var reason = body && body.msg ? body.msg : '读取失败';
            throw new Error(reason);
          }
          swrWrite(url, body);
          return body.data;
        });
      });
  }
  function mpBox(text, tone) {
    return '<div class="py-6 text-center font-body-sm text-[13px] ' + (tone === 'risk' ? 'text-risk' : 'text-muted') + '">' + esc(text) + '</div>';
  }
  function mpChip(label, active, attrs) {
    return '<button type="button" ' + (attrs || '') + ' class="rv-chip shrink-0' + (active ? ' on' : '') + '">' + esc(label) + '</button>';
  }
  function mpPaintTabs() {
    var order = ['overview', 'members', 'orders', 'points'];
    var host = q('mp-tabs');
    var idx = order.indexOf(mpState.tab);
    var isSeg = Boolean(host && host.classList.contains('seg-capsule'));
    if (isSeg) host.style.setProperty('--seg-idx', String(idx >= 0 ? idx : 0));
    var tabs = document.querySelectorAll('[data-mp-tab]');
    for (var i = 0; i < tabs.length; i += 1) {
      var active = tabs[i].getAttribute('data-mp-tab') === mpState.tab;
      if (isSeg || tabs[i].classList.contains('seg-btn')) {
        tabs[i].classList.toggle('is-active', active);
        tabs[i].setAttribute('aria-selected', active ? 'true' : 'false');
      } else {
        tabs[i].className = 'px-4 py-1.5 rounded-full font-label-sm text-label-sm font-medium whitespace-nowrap transition-colors tap '
          + (active ? 'bg-ink text-paper' : 'bg-white/60 text-muted');
        if (!active) tabs[i].setAttribute('style', 'box-shadow: 0 0 0 1px #dddcd5');
        else tabs[i].removeAttribute('style');
      }
    }
  }
  function mpSyncUrl() {
    var url = new URL(location.href);
    url.searchParams.set('tab', mpState.tab);
    if (mpState.memberId) url.searchParams.set('member_id', String(mpState.memberId));
    else url.searchParams.delete('member_id');
    history.replaceState(null, '', url.pathname + url.search);
  }
  function mpMemberChip() {
    return mpState.memberId
      ? '<button type="button" data-mp-clear-member class="inline-flex items-center gap-1 px-3 py-1.5 rounded-full bg-cream text-ink font-label-sm text-[11.5px] font-medium">会员 #' + mpState.memberId + ' ×</button>'
      : '';
  }
  function mpPager(total, shown) {
    if (total <= shown) return '';
    if (shown >= 200) return '<div class="py-3 text-center font-label-sm text-[11px] text-muted">仅显示前 200 条</div>';
    return '<button type="button" data-mp-more class="w-full mt-1 py-3 rounded-2xl bg-cream/70 font-label-md text-[13px] font-medium text-ink active:opacity-70">加载更多（' + shown + '/' + total + '）</button>';
  }

  async function loadMemberAnalysis() {
    var box = q('mp-body');
    if (!box) return;
    mpPaintTabs();
    if (!box.querySelector('section')) box.innerHTML = mpBox('加载中…');
    try {
      if (mpState.tab === 'overview') await mpRenderOverview(box);
      else if (mpState.tab === 'members') await mpRenderMembers(box);
      else if (mpState.tab === 'orders') await mpRenderOrders(box);
      else await mpRenderPoints(box);
    } catch (error) {
      box.innerHTML = mpBox(String(error && error.message ? error.message : error), 'risk');
    }
  }

  async function mpRenderOverview(box) {
    var date = storeDate();
    var start = mpMonthStart(date);
    var chartStart = mpShiftDay(date, -13);
    var out = await Promise.all([
      mpFetch('overview?start_date=' + encodeURIComponent(start) + '&end_date=' + encodeURIComponent(date)),
      mpFetch('daily?start_date=' + encodeURIComponent(chartStart) + '&end_date=' + encodeURIComponent(date))
    ]);
    var d = out[0] || {};
    var daily = (out[1] && out[1].items) || [];
    var c = d.consumption || {};
    var m = d.members || {};
    var p = d.points || {};
    var kpi = function (label, value, extra) {
      return '<div class="bento-well kpi-well px-3 py-2.5"><div class="kpi-well-label">' + label + '</div>'
        + '<div class="kpi-well-val">' + value + '</div>'
        + (extra ? '<div class="font-label-sm text-[10px] text-muted mt-1 truncate">' + extra + '</div>' : '') + '</div>';
    };
    var row = function (label, value, cls) {
      return '<div class="flex items-center justify-between py-2.5" style="box-shadow:inset 0 1px 0 #dddcd5;">'
        + '<span class="font-body-sm text-[12.5px] text-muted">' + label + '</span>'
        + '<span class="font-body-sm text-[12.5px] ' + (cls || 'text-ink') + '" style="font-variant-numeric:tabular-nums;">' + value + '</span></div>';
    };
    var max = Math.max.apply(null, daily.map(function (x) { return Number(x.net_paid_fen) || 0; }).concat([1]));
    var bars = daily.map(function (x) {
      var value = Number(x.net_paid_fen) || 0;
      var height = Math.max(2, Math.round((value / max) * 100));
      return '<div class="flex-1 flex flex-col items-center justify-end gap-1" title="' + esc(x.date + ' ' + fen(value)) + '">'
        + '<div class="w-full rounded-t ' + (value > 0 ? 'bg-gold/75' : 'bg-line') + '" style="height:' + height + '%;min-height:2px"></div></div>';
    }).join('');
    box.innerHTML = '<section class="owner-card rounded-[22px] p-4">'
      + '<div class="flex items-center justify-between"><h2 class="font-title-md text-title-md font-semibold text-ink">本期消费</h2>'
      + '<span class="font-label-sm text-[11px] text-muted">' + esc(start) + ' ~ ' + esc(date) + '</span></div>'
      + '<div class="grid grid-cols-2 gap-2.5 mt-3">'
      + kpi('净实收', fen(c.net_paid_fen), '实付 ' + fen(c.gross_paid_fen))
      + kpi('支付订单', int(c.paid_order_count) + ' 单', '客单 ' + fen(c.avg_order_net_fen))
      + kpi('消费人数', int(c.paying_member_count) + ' 人', m.enrolled_members != null ? ('正式会员 ' + int(m.enrolled_members) + ' / 总账号 ' + int(m.total_members)) : ('会员总数 ' + int(m.total_members)))
      + kpi('积分净增', signed(p.net_change != null ? p.net_change : p.period_net_change, ''), '余额 ' + int(p.all_time_consumption_balance))
      + '</div>'
      + '<div class="mt-4 flex items-end gap-1" style="height:76px">' + bars + '</div>'
      + '<div class="flex justify-between mt-1.5 font-label-sm text-[10px] text-muted"><span>' + esc(chartStart.slice(5)) + '</span><span>' + esc(date.slice(5)) + '</span></div>'
      + '</section>'
      + '<section class="owner-card rounded-[22px] p-4">'
      + '<h2 class="font-title-md text-[15px] font-semibold text-ink mb-1">明细</h2>'
      + row('退款', c.refund_count ? int(c.refund_count) + ' 笔 · ' + fen(c.refund_fen) : '无', c.refund_count ? 'text-risk' : 'text-ink')
      + (m.enrolled_members != null ? row('正式会员 / 未入会账号', int(m.enrolled_members) + ' 人 / ' + int(m.guest_accounts != null ? m.guest_accounts : Math.max(0, (m.total_members || 0) - m.enrolled_members)) + ' 人') : '')
      + row('本期新增入会', int(m.new_enrolled_in_period != null ? m.new_enrolled_in_period : m.new_members_in_period) + ' 人')
      + row('积分发放', int(p.period_earned))
      + row('积分冲回', int(p.period_reversed))
      + row('累计积分余额', int(p.all_time_consumption_balance))
      + '<p class="font-label-sm text-[10.5px] text-muted mt-3 leading-relaxed">口径：微信小程序为真正的 Tévo 会员系统（绑手机同意入会后按 1 元 = 1 分发积分，微信实付扣成功退款）；美团体系为门店储值系统，两套独立核算不混加。</p>'
      + '</section>';
  }

  function mpStatusBadge(status) {
    if (status === 'enrolled') {
      return '<span class="shrink-0 px-1.5 py-0.5 rounded-[5px] bg-green/10 text-green font-label-sm text-[10px] font-medium">正式会员</span>';
    }
    if (status === 'phone_bound_not_joined') {
      return '<span class="shrink-0 px-1.5 py-0.5 rounded-[5px] bg-gold/12 text-gold font-label-sm text-[10px] font-medium">已绑手机·未入会</span>';
    }
    if (status === 'phone_required') {
      return '<span class="shrink-0 px-1.5 py-0.5 rounded-[5px] bg-gold/12 text-gold font-label-sm text-[10px] font-medium">待验手机</span>';
    }
    if (status === 'guest') {
      return '<span class="shrink-0 px-1.5 py-0.5 rounded-[5px] bg-cream text-muted font-label-sm text-[10px] font-medium">未入会扫码客</span>';
    }
    return '';
  }

  function mpPointsSubtext(x) {
    var pts = Number(x.consumption_points) || 0;
    if (pts > 0) return '<div class="font-label-sm text-[10.5px] text-gold mt-0.5">' + int(pts) + ' 分</div>';
    var r = x.zero_points_reason;
    if (r === 'not_enrolled') return '<div class="font-label-sm text-[10px] text-muted mt-0.5">0 分 · 未入会不计分</div>';
    if (r === 'reversed') return '<div class="font-label-sm text-[10px] text-risk mt-0.5">0 分 · 退单已冲回</div>';
    if (r === 'before_join_or_refund') return '<div class="font-label-sm text-[10px] text-muted mt-0.5">0 分 · 入会前下单</div>';
    if (r === 'unpaid' || !x.paid_order_count) return '<div class="font-label-sm text-[10px] text-muted mt-0.5">0 分 · 未消费</div>';
    return '<div class="font-label-sm text-[10.5px] text-muted mt-0.5">0 分</div>';
  }

  async function mpRenderMembers(box) {
    var qs = 'members?sort_by=' + encodeURIComponent(mpState.sort) + '&limit=' + mpState.limit + '&offset=0'
      + (mpState.filter && mpState.filter !== 'all' ? '&membership_filter=' + encodeURIComponent(mpState.filter) : '')
      + (mpState.search ? '&search=' + encodeURIComponent(mpState.search) : '');
    var d = await mpFetch(qs);
    var items = d.items || [];
    var counts = d.counts || {};
    var filters = [
      ['all', '全部' + (counts.all != null ? ' ' + int(counts.all) : '')],
      ['enrolled', '正式会员' + (counts.enrolled != null ? ' ' + int(counts.enrolled) : '')],
      ['paid_not_enrolled', '未入会已消费' + (counts.paid_not_enrolled != null ? ' ' + int(counts.paid_not_enrolled) : '')],
      ['not_enrolled', '未入会' + (counts.not_enrolled != null ? ' ' + int(counts.not_enrolled) : '')]
    ];
    var sorts = [['net_spent', '净消费'], ['consumption_points', '积分'], ['last_order_at', '最近下单'], ['created_at', '新注册']];
    box.innerHTML = '<section class="owner-card rounded-[22px] p-4">'
      + '<div class="flex items-center gap-2"><input id="mpSearch" value="' + esc(mpState.search) + '" placeholder="搜手机号 / 昵称 / 会员号" class="bento-well flex-1 h-10 px-3 font-body-sm text-[13px] text-ink outline-none"/>'
      + '<button type="button" id="mpSearchBtn" class="h-10 px-4 rounded-xl bg-ink text-paper font-label-md text-[12.5px] font-semibold">搜索</button></div>'
      + '<div class="chip-row mt-3">' + filters.map(function (f) { return mpChip(f[1], mpState.filter === f[0], 'data-mp-filter="' + f[0] + '"'); }).join('') + '</div>'
      + '<div class="chip-row mt-2">' + sorts.map(function (s) { return mpChip(s[1], mpState.sort === s[0], 'data-mp-sort="' + s[0] + '"'); }).join('') + '</div>'
      + '<div class="flex items-center justify-between mt-3"><span class="font-label-sm text-[11px] text-muted">当前 ' + int(d.total) + ' 位账号</span>' + mpMemberChip() + '</div>'
      + '<div class="divide-y divide-line mt-1">' + (items.length ? items.map(function (x) {
          return '<button type="button" data-mp-member="' + x.member_id + '" class="w-full text-left flex items-center gap-3 py-3 active:opacity-60">'
            + '<div class="min-w-0 flex-1"><div class="flex items-center gap-1.5 min-w-0"><span class="font-body-sm text-[13.5px] text-ink font-medium truncate">' + esc(x.nickname || ('会员 #' + x.member_id)) + '</span>' + mpStatusBadge(x.membership_status) + '</div>'
            + '<div class="font-label-sm text-[11px] text-muted mt-0.5 truncate">' + esc(x.phone_masked || '未绑手机') + ' · ' + int(x.paid_order_count) + ' 单 · '
            + (x.last_payment_time ? String(x.last_payment_time).slice(5, 16) : '未消费') + '</div></div>'
            + '<div class="text-right shrink-0"><div class="font-headline text-[14px] font-semibold text-ink" style="font-variant-numeric:tabular-nums;">' + fen(x.net_spent_fen) + '</div>'
            + mpPointsSubtext(x) + '</div>'
            + '<span class="material-symbols-outlined text-muted text-[16px]">chevron_right</span></button>';
        }).join('') : mpBox('没有匹配的账号')) + '</div>'
      + mpPager(d.total, items.length)
      + '</section>';
  }

  async function mpRenderOrders(box) {
    var date = storeDate();
    var start = mpState.rangeDays === 1 ? date : mpShiftDay(date, -(mpState.rangeDays - 1));
    var qs = 'orders?start_date=' + encodeURIComponent(start) + '&end_date=' + encodeURIComponent(date)
      + '&limit=' + mpState.limit + '&offset=0'
      + (mpState.memberId ? '&member_id=' + mpState.memberId : '');
    var d = await mpFetch(qs);
    var items = d.items || [];
    var ranges = [[1, '今日'], [7, '近 7 天'], [30, '近 30 天']];
    box.innerHTML = '<section class="owner-card rounded-[22px] p-4">'
      + '<div class="chip-row">' + ranges.map(function (r) { return mpChip(r[1], mpState.rangeDays === r[0], 'data-mp-range="' + r[0] + '"'); }).join('') + mpMemberChip() + '</div>'
      + '<div class="flex items-center justify-between mt-3"><span class="font-label-sm text-[11px] text-muted">共 ' + int(d.total) + ' 单 · ' + esc(start) + ' ~ ' + esc(date) + '</span></div>'
      + '<div class="divide-y divide-line mt-1">' + (items.length ? items.map(function (x) {
          var lines = (x.items || []).map(function (line) { return (line.name || '') + '×' + (line.quantity || 1); }).join('、');
          var member = x.member_id ? '会员 #' + x.member_id : '非会员';
          return '<div class="py-3"><div class="flex items-start gap-3"><div class="min-w-0 flex-1">'
            + '<div class="font-body-sm text-[13px] text-ink font-medium truncate">' + esc(x.table_number || '—') + ' · ' + esc(member) + '</div>'
            + '<div class="font-label-sm text-[11px] text-muted mt-0.5 truncate">' + esc(String(x.payment_time || '').slice(5, 16)) + ' · ' + esc(lines || '无商品行') + '</div>'
            + '</div><div class="text-right shrink-0"><div class="font-headline text-[14px] font-semibold text-ink" style="font-variant-numeric:tabular-nums;">' + fen(x.net_paid_fen) + '</div>'
            + '<div class="font-label-sm text-[10.5px] ' + (x.refund_fen ? 'text-risk' : 'text-muted') + ' mt-0.5">' + (x.refund_fen ? '退 ' + fen(x.refund_fen) : '积分 ' + signed(x.points_net_change, '')) + '</div></div></div></div>';
        }).join('') : mpBox('该区间没有小程序订单')) + '</div>'
      + mpPager(d.total, items.length)
      + '</section>';
  }

  // 积分流水原因码：与会员后台 REASON_CN 对齐，未收录的码原样显示，不猜。
  var POINT_REASON_CN = {
    earn_order: '消费攒分',
    earn_revoke: '退款收回攒分',
    partial_earn_revoke: '部分退款收回',
    redeem_order: '下单抵现',
    redeem_refund: '退款退回抵现',
    opening_balance: '期初余额',
    adjust: '人工调整'
  };
  async function mpRenderPoints(box) {
    var date = storeDate();
    var start = mpState.rangeDays === 1 ? date : mpShiftDay(date, -(mpState.rangeDays - 1));
    var qs = 'points?start_date=' + encodeURIComponent(start) + '&end_date=' + encodeURIComponent(date)
      + '&limit=' + mpState.limit + '&offset=0'
      + (mpState.memberId ? '&member_id=' + mpState.memberId : '');
    var d = await mpFetch(qs);
    var all = d.items || [];
    // 期初余额是开户时的 0 分占位，不是一次积分变动，混在流水里会把列表冲淡。
    var items = all.filter(function (x) { return !(x.reason === 'opening_balance' && Number(x.change) === 0); });
    var mutedOpening = all.length - items.length;
    var ranges = [[1, '今日'], [7, '近 7 天'], [30, '近 30 天']];
    box.innerHTML = '<section class="owner-card rounded-[22px] p-4">'
      + '<div class="chip-row">' + ranges.map(function (r) { return mpChip(r[1], mpState.rangeDays === r[0], 'data-mp-range="' + r[0] + '"'); }).join('') + mpMemberChip() + '</div>'
      + '<div class="flex items-center justify-between mt-3"><span class="font-label-sm text-[11px] text-muted">共 ' + int(d.total) + ' 条 · ' + esc(start) + ' ~ ' + esc(date)
      + (mutedOpening ? ' · 本页收起 ' + mutedOpening + ' 条期初 0 分' : '') + '</span></div>'
      + '<div class="divide-y divide-line mt-1">' + (items.length ? items.map(function (x) {
          var plus = Number(x.change) >= 0;
          var reason = POINT_REASON_CN[x.reason] || x.reason || x.rule_version || '';
          return '<div class="flex items-center gap-3 py-3"><div class="min-w-0 flex-1">'
            + '<div class="font-body-sm text-[13px] text-ink font-medium truncate">' + esc(x.nickname || ('会员 #' + x.member_id)) + '</div>'
            + '<div class="font-label-sm text-[11px] text-muted mt-0.5 truncate">' + esc(String(x.created_at || '').slice(5, 16)) + ' · ' + esc(reason) + '</div></div>'
            + '<div class="text-right shrink-0"><div class="font-headline text-[14px] font-semibold ' + (plus ? 'text-green' : 'text-risk') + '" style="font-variant-numeric:tabular-nums;">' + signed(x.change, '') + '</div>'
            + '<div class="font-label-sm text-[10.5px] text-muted mt-0.5">余 ' + int(x.balance_after) + '</div></div></div>';
        }).join('') : mpBox('该区间没有积分流水')) + '</div>'
      + mpPager(d.total, all.length)
      + '</section>';
  }

  function initMemberAnalysis() {
    var params = new URLSearchParams(location.search);
    var tab = params.get('tab');
    mpState.tab = ['overview', 'members', 'orders', 'points'].indexOf(tab) >= 0 ? tab : 'overview';
    var member = Number(params.get('member_id'));
    mpState.memberId = Number.isSafeInteger(member) && member > 0 ? member : null;
    var tabs = q('mp-tabs');
    if (tabs) {
      tabs.addEventListener('click', function (event) {
        var button = event.target.closest('[data-mp-tab]');
        if (!button) return;
        var next = button.getAttribute('data-mp-tab');
        if (next === mpState.tab) return;
        mpState.tab = next;
        mpState.offset = 0;
        mpState.limit = 50;
        mpSyncUrl();
        loadMemberAnalysis();
      });
    }
    var box = q('mp-body');
    if (box) {
      box.addEventListener('click', function (event) {
        var target = event.target.closest('[data-mp-filter],[data-mp-sort],[data-mp-range],[data-mp-member],[data-mp-more],[data-mp-clear-member],#mpSearchBtn');
        if (!target) return;
        if (target.id === 'mpSearchBtn') {
          var input = document.getElementById('mpSearch');
          mpState.search = input ? input.value.trim() : '';
          mpState.offset = 0;
          mpState.limit = 50;
          loadMemberAnalysis();
          return;
        }
        if (target.hasAttribute('data-mp-filter')) {
          mpState.filter = target.getAttribute('data-mp-filter') || 'all';
          mpState.offset = 0;
          mpState.limit = 50;
          loadMemberAnalysis();
          return;
        }
        if (target.hasAttribute('data-mp-sort')) {
          mpState.sort = target.getAttribute('data-mp-sort');
          mpState.offset = 0;
          mpState.limit = 50;
          loadMemberAnalysis();
          return;
        }
        if (target.hasAttribute('data-mp-range')) {
          mpState.rangeDays = Number(target.getAttribute('data-mp-range')) || 30;
          mpState.offset = 0;
          mpState.limit = 50;
          loadMemberAnalysis();
          return;
        }
        if (target.hasAttribute('data-mp-member')) {
          mpState.memberId = Number(target.getAttribute('data-mp-member')) || null;
          mpState.tab = 'orders';
          mpState.offset = 0;
          mpState.limit = 50;
          mpSyncUrl();
          loadMemberAnalysis();
          return;
        }
        if (target.hasAttribute('data-mp-clear-member')) {
          mpState.memberId = null;
          mpState.offset = 0;
          mpState.limit = 50;
          mpSyncUrl();
          loadMemberAnalysis();
          return;
        }
        if (target.hasAttribute('data-mp-more')) {
          mpState.limit = Math.min(200, mpState.limit + 50);
          loadMemberAnalysis();
        }
      });
      box.addEventListener('keydown', function (event) {
        if (event.key === 'Enter' && event.target && event.target.id === 'mpSearch') {
          mpState.search = event.target.value.trim();
          mpState.offset = 0;
          mpState.limit = 50;
          loadMemberAnalysis();
        }
      });
    }
    loadMemberAnalysis();
  }

  // ===== 02f 小程序菜品管理 =====
  var dishState = { items: [], filter: 'all', loadedAt: null };

  function dishPill(item) {
    if (item.coffee_cutoff_hidden) return '<span class="px-2 py-0.5 rounded-[5px] bg-cream text-muted font-label-sm text-[11px] whitespace-nowrap">夜间隐藏</span>';
    return '<span class="px-2 py-0.5 rounded-[5px] ' + mpStatusClass(item.availability_status) + ' font-label-sm text-[11px] whitespace-nowrap">' + mpStatusText(item.availability_status) + '</span>';
  }
  function dishPaint() {
    var list = q('mpc-list');
    if (!list) return;
    var items = dishState.items.filter(function (x) { return dishState.filter === 'all' || x.availability_status === dishState.filter; });
    list.innerHTML = items.length ? items.map(function (x) {
      var price = fen(x.price_fen) + (x.member_price_fen != null ? ' · 会员 ' + fen(x.member_price_fen) : '');
      var meta = [x.category, x.unit].filter(Boolean).join(' · ');
      var stamp = x.updated_at ? ' · ' + String(x.updated_at).slice(5, 16) + (x.updated_by ? ' ' + x.updated_by : '') : '';
      return '<button type="button" data-dish-id="' + x.product_id + '" class="w-full text-left flex items-center gap-3 py-3 active:opacity-60">'
        + '<div class="min-w-0 flex-1"><div class="font-body-sm text-[13.5px] text-ink font-medium truncate">' + esc(x.name || ('#' + x.product_id)) + '</div>'
        + '<div class="font-label-sm text-[11px] text-muted mt-0.5 truncate">' + esc(price) + (meta ? ' · ' + esc(meta) : '') + esc(stamp) + '</div>'
        + (x.reason ? '<div class="font-label-sm text-[10.5px] text-muted mt-0.5 truncate">' + esc(x.reason) + '</div>' : '')
        + '</div>' + dishPill(x) + '<span class="material-symbols-outlined text-muted text-[16px]">chevron_right</span></button>';
    }).join('') : '<div class="py-4 font-body-sm text-[13px] text-muted">没有符合条件的菜品</div>';
    var count = q('mpc-count');
    if (count) count.textContent = items.length + ' / ' + dishState.items.length + ' 款';
  }
  function dishPaintSummary(d) {
    var counts = d.counts || {};
    set('mpc-available', counts.available != null ? String(counts.available) : '—');
    set('mpc-soldout', counts.soldOutToday != null ? String(counts.soldOutToday) : '—');
    set('mpc-offshelf', counts.offShelf != null ? String(counts.offShelf) : '—');
    set('mpc-revision', d.catalog_revision ? String(d.catalog_revision) : '实时快照');
    var hidden = counts.coffeeHidden ? ' · 咖啡夜间隐藏 ' + counts.coffeeHidden + ' 款' : '';
    set('mpc-note', '点菜品可切换状态 · 今日售罄次日 08:00 自动恢复' + hidden);
  }
  async function loadDishCatalog(opts) {
    var url = API + '/owner/v1/owner/miniprogram/catalog';
    var applyCatalog = function (d) {
      if (!d || !Array.isArray(d.items)) throw new Error('小程序菜品接口未配置，需先接入 Partner 服务');
      dishState.items = d.items || [];
      dishState.loadedAt = new Date();
      dishPaintSummary(d);
      dishPaint();
    };
    if (opts && opts.fresh) {
      var freshData = await mpFetch('catalog', { fresh: true });
      applyCatalog(freshData);
      return;
    }
    var cached = swrRead(url);
    var hadCache = Boolean(cached && cached.code === 0 && cached.data && Array.isArray(cached.data.items));
    if (hadCache) applyCatalog(cached.data);
    try {
      var netData = await mpFetch('catalog', { fresh: true });
      applyCatalog(netData);
    } catch (err) {
      if (!hadCache) throw err;
    }
  }
  function openDishSheet(productId) {
    var item = null;
    for (var i = 0; i < dishState.items.length; i += 1) {
      if (String(dishState.items[i].product_id) === String(productId)) item = dishState.items[i];
    }
    if (!item) return;
    var sheet = document.getElementById('dishSheet');
    if (!sheet) return;
    sheet.setAttribute('data-product', String(item.product_id));
    document.getElementById('dishTitle').textContent = item.name || ('#' + item.product_id);
    document.getElementById('dishSub').textContent = mpStatusText(item.availability_status) + ' · ' + fen(item.price_fen) + (item.updated_at ? ' · ' + String(item.updated_at).slice(5, 16) + (item.updated_by ? ' ' + item.updated_by : '') : '');
    document.getElementById('dishReason').value = item.reason || '';
    document.getElementById('dishMsg').textContent = '';
    sheet.classList.remove('hidden');
    document.body.style.overflow = 'hidden';
  }
  function closeDishSheet() {
    var sheet = document.getElementById('dishSheet');
    if (sheet) sheet.classList.add('hidden');
    document.body.style.overflow = '';
  }
  async function updateDishStatus(productId, status) {
    var reasonInput = document.getElementById('dishReason');
    var msg = document.getElementById('dishMsg');
    var reason = reasonInput ? reasonInput.value.trim() : '';
    var body = { status: status, operator: 'owner4' };
    if (reason) body.reason = reason;
    if (msg) msg.textContent = '正在提交…';
    try {
      var res = await fetch(API + '/owner/v1/owner/miniprogram/catalog/' + encodeURIComponent(productId) + '/availability', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify(body)
      });
      var payload = await res.json().catch(function () { return null; });
      if (!res.ok || !payload || payload.code !== 0) throw new Error((payload && payload.msg) || '提交失败');
      if (msg) msg.textContent = '已更新为' + mpStatusText(status) + '，小程序菜单已实时生效';
      swrRemove(API + '/owner/v1/owner/miniprogram/catalog');
      await loadDishCatalog({ fresh: true });
      setTimeout(closeDishSheet, 700);
    } catch (error) {
      if (msg) msg.textContent = String(error && error.message ? error.message : error);
    }
  }
  function initDishManager() {
    var filters = q('mpc-filters');
    if (filters) {
      filters.addEventListener('click', function (event) {
        var button = event.target.closest('[data-mpc-filter]');
        if (!button) return;
        dishState.filter = button.getAttribute('data-mpc-filter');
        var all = filters.querySelectorAll('[data-mpc-filter]');
        for (var i = 0; i < all.length; i += 1) {
          var active = all[i] === button;
          if (all[i].classList.contains('rv-chip')) {
            all[i].classList.toggle('on', active);
            all[i].setAttribute('aria-pressed', active ? 'true' : 'false');
          } else {
            all[i].className = 'px-4 py-1.5 rounded-full font-label-sm text-label-sm font-medium whitespace-nowrap transition-colors tap '
              + (active ? 'bg-ink text-paper' : 'bg-white/60 text-muted');
            if (!active) all[i].setAttribute('style', 'box-shadow: 0 0 0 1px #dddcd5');
            else all[i].removeAttribute('style');
          }
        }
        dishPaint();
      });
    }
    var list = q('mpc-list');
    if (list) {
      list.addEventListener('click', function (event) {
        var button = event.target.closest('[data-dish-id]');
        if (button) openDishSheet(button.getAttribute('data-dish-id'));
      });
    }
    var sheet = document.getElementById('dishSheet');
    if (sheet) {
      sheet.addEventListener('click', function (event) {
        if (event.target.closest('[data-dish-close]')) return closeDishSheet();
        var button = event.target.closest('[data-dish-status]');
        if (!button) return;
        var productId = sheet.getAttribute('data-product');
        var status = button.getAttribute('data-dish-status');
        var item = null;
        for (var i = 0; i < dishState.items.length; i += 1) {
          if (String(dishState.items[i].product_id) === String(productId)) item = dishState.items[i];
        }
        var name = item ? (item.name || ('#' + productId)) : ('#' + productId);
        var hint = status === 'available' ? '恢复上架后小程序菜单立即展示并可下单。'
          : status === 'sold_out_today' ? '今日售罄后小程序菜单立即隐藏，次日 08:00 自动恢复。'
            : '长期下架后小程序菜单立即隐藏，直到手动恢复。';
        if (!window.confirm('把「' + name + '」设为' + mpStatusText(status) + '？\n' + hint)) return;
        updateDishStatus(productId, status);
      });
    }
    loadDishCatalog().catch(function (error) {
      var box = q('mpc-list');
      if (box) box.innerHTML = '<div class="py-4 font-body-sm text-[13px] text-risk">' + esc(String(error && error.message ? error.message : error)) + '</div>';
      set('mpc-revision', '读取失败');
    });
  }

  // 一周总结（03 运营页）：经营数字 + 任务收口 + 线上巡检 + 下周建议
  function paintOperationsGroupon(body) {
    var groupon = body && body.code === 0 ? (body.data && body.data.groupon) : null;
    var ad = body && body.code === 0 ? (body.data && body.data.adSpend) : null;
    set('op-groupon-amount', groupon && groupon.amountFen != null ? yuan0(groupon.amountFen) : '—');
    set('op-groupon-count', groupon && groupon.count != null ? groupon.count + ' 张' : '—');
    set('op-groupon-rate', groupon && groupon.redeemRatePct != null ? groupon.redeemRatePct + '%' : '—');
    set('op-groupon-foot', groupon && groupon.count != null
      ? '本期售出 ' + (groupon.issuedCount != null ? groupon.issuedCount + ' 张' : '—') + ' · 已核销 ' + groupon.count + ' 张 · '
        + (groupon.redeemRatePct != null ? '核销率 ' + groupon.redeemRatePct + '%' : '核销率 —')
      : '团购核销未接入');
    if (ad) {
      set('op-ad-spend', yuan0(ad.chargeFen));
      set('op-ad-sub', (ad.platform || '美团/点评推广通') + ' · ' + (ad.statusText || '已接入') + '（余额 ' + yuan0(ad.balanceFen) + '）');
      set('op-ad-roi', ad.chargeFen > 0
        ? ('点击 ' + int(ad.clicks) + ' · 7日单 ' + int(ad.payOrders7d))
        : '零投放');
    } else {
      set('op-ad-spend', '未接入');
      set('op-ad-sub', '推广通快照暂未就绪');
      set('op-ad-roi', 'ROI —');
    }
    setDot('op-tile-groupon-dot', groupon && groupon.count > 0 ? 'green' : 'gold');
    setNum('op-tile-groupon-main', groupon && groupon.count != null ? ('核销 ' + int(groupon.count) + '张') : '—');
    var gTileParts = [];
    if (groupon && groupon.amountFen != null) gTileParts.push(yuan0(groupon.amountFen));
    if (ad) gTileParts.push(ad.chargeFen > 0 ? ('推广 ' + yuan0(ad.chargeFen)) : '推广零投放');
    else gTileParts.push('美团/点评核销');
    set('op-tile-groupon-sub', gTileParts.join(' · '));
  }

  function fmtDate(d) {
    var p = function (n) { return n < 10 ? '0' + n : '' + n; };
    return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate());
  }
  function parseDate(value) {
    var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value || '');
    if (m) return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
    var [y, mo, d] = todayStoreDate().split('-').map(Number);
    return new Date(y, mo - 1, d);
  }

  function initDatePicker(onChange) {
    var trigger = document.querySelector('[data-date-picker]');
    if (!trigger || document.getElementById('odPickerSheet')) return;
    var WEEK = ['日', '一', '二', '三', '四', '五', '六'];
    var today = parseDate(todayStoreDate());
    var day = parseDate(storeDate());
    var cursor = new Date(day.getFullYear(), day.getMonth(), 1);

    var holder = document.createElement('div');
    holder.innerHTML = '<div id="odPickerMask" class="fixed inset-0 z-[60] bg-ink/20 opacity-0 pointer-events-none transition-opacity duration-200"></div>'
      + '<div id="odPickerSheet" class="fixed left-0 right-0 bottom-0 z-[61] bg-paper rounded-t-[24px] pb-safe translate-y-full transition-transform duration-300" style="box-shadow:0 -8px 32px rgba(26,34,56,.14)">'
      + '<div class="pt-2.5 pb-1 flex justify-center"><span class="w-10 h-1 rounded-full bg-line"></span></div>'
      + '<div class="flex items-center justify-between px-5 py-1.5">'
      + '<button data-od-prev type="button" aria-label="上个月" class="w-8 h-8 rounded-full bg-cream flex items-center justify-center active:scale-95 transition-transform"><span class="material-symbols-outlined text-[18px] text-ink">chevron_left</span></button>'
      + '<span data-od-title class="font-title-md text-title-md font-semibold text-ink">2026年11月</span>'
      + '<button data-od-next type="button" aria-label="下个月" class="w-8 h-8 rounded-full bg-cream flex items-center justify-center active:scale-95 transition-transform"><span class="material-symbols-outlined text-[18px] text-ink">chevron_right</span></button>'
      + '</div>'
      + '<div class="px-4 pt-1 pb-3"><div class="grid grid-cols-7 text-center mb-1">'
      + ['一', '二', '三', '四', '五', '六', '日'].map(function (w) { return '<span class="py-1 font-label-sm text-[11px] text-muted">' + w + '</span>'; }).join('')
      + '</div><div data-od-grid class="grid grid-cols-7 gap-y-1"></div></div>'
      + '<div class="flex items-center justify-between px-5 py-3 border-t border-line/60">'
      + '<button data-od-today type="button" class="font-label-md text-label-md text-muted">回到今天</button>'
      + '<button data-od-close type="button" class="px-5 py-1.5 rounded-full bg-ink text-paper font-label-md text-label-md font-medium">完成</button>'
      + '</div></div>';
    document.body.appendChild(holder);

    var mask = document.getElementById('odPickerMask');
    var sheet = document.getElementById('odPickerSheet');
    var title = sheet.querySelector('[data-od-title]');
    var grid = sheet.querySelector('[data-od-grid]');

    function sameDay(a, b) {
      return a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
    }
    function paintLabels() {
      paintDateLabels(fmtDate(day));
    }
    function renderPicker() {
      title.textContent = cursor.getFullYear() + '年' + (cursor.getMonth() + 1) + '月';
      grid.innerHTML = '';
      var start = (new Date(cursor.getFullYear(), cursor.getMonth(), 1).getDay() + 6) % 7;
      var count = new Date(cursor.getFullYear(), cursor.getMonth() + 1, 0).getDate();
      for (var i = 0; i < start; i += 1) grid.appendChild(document.createElement('span'));
      for (var d = 1; d <= count; d += 1) {
        (function (value) {
          var date = new Date(cursor.getFullYear(), cursor.getMonth(), value);
          var btn = document.createElement('button');
          btn.type = 'button';
          btn.textContent = value;
          var cls = 'mx-auto w-9 h-9 rounded-full font-body-sm flex items-center justify-center transition-colors ';
          if (sameDay(date, day)) cls += 'bg-ink text-paper font-semibold';
          else if (sameDay(date, today)) cls += 'text-gold font-semibold ring-1 ring-gold/45';
          else cls += 'text-ink active:bg-cream';
          btn.className = cls;
          btn.addEventListener('click', function () {
            day = date;
            cursor = new Date(date.getFullYear(), date.getMonth(), 1);
            apply();
          });
          grid.appendChild(btn);
        })(d);
      }
    }
    function open() {
      cursor = new Date(day.getFullYear(), day.getMonth(), 1);
      renderPicker();
      document.body.style.overflow = 'hidden';
      mask.classList.remove('opacity-0', 'pointer-events-none');
      sheet.classList.remove('translate-y-full');
    }
    function close() {
      document.body.style.overflow = '';
      mask.classList.add('opacity-0', 'pointer-events-none');
      sheet.classList.add('translate-y-full');
    }
    function apply() {
      paintLabels();
      var url = new URL(location.href);
      if (sameDay(day, today)) url.searchParams.delete('date');
      else url.searchParams.set('date', fmtDate(day));
      history.replaceState(null, '', url.pathname + url.search);
      close();
      if (typeof onChange === 'function') onChange(fmtDate(day));
    }

    trigger.addEventListener('click', open);
    mask.addEventListener('click', close);
    sheet.querySelector('[data-od-close]').addEventListener('click', close);
    sheet.querySelector('[data-od-prev]').addEventListener('click', function () {
      cursor = new Date(cursor.getFullYear(), cursor.getMonth() - 1, 1);
      renderPicker();
    });
    sheet.querySelector('[data-od-next]').addEventListener('click', function () {
      cursor = new Date(cursor.getFullYear(), cursor.getMonth() + 1, 1);
      renderPicker();
    });
    sheet.querySelector('[data-od-today]').addEventListener('click', function () {
      day = today;
      cursor = new Date(today.getFullYear(), today.getMonth(), 1);
      apply();
    });
    paintLabels();
  }

  // ===== 02 店铺管理详情页 =====
  function fetchStore(date) {
    return fetchJsonWithTimeout(API + '/owner/v1/owner/store/today?date=' + encodeURIComponent(date), 12000);
  }
  function fetchStaff(name, date) {
    return fetchJsonWithTimeout(API + '/owner/v1/owner/store/staff?p=' + encodeURIComponent(name) + '&date=' + encodeURIComponent(date), 12000);
  }
  function weekdayCN(date) {
    var WEEK = ['日', '一', '二', '三', '四', '五', '六'];
    return '周' + WEEK[new Date(String(date) + 'T00:00:00Z').getUTCDay()];
  }
  // 仅下班卡：PA 记为已打卡但没有上班卡，punchAt 是下班时间，不能当成到岗时间。
  function onlyOut(p) { return Boolean(p && p.punched && p.note === '仅下班卡'); }
  function personState(p) {
    if (!p || !p.punched) return p && p.notYetDue ? { text: '未到点 · ' + (p.shiftStart || '') + ' 上班', cls: 'text-muted' } : { text: '未打卡', cls: 'text-risk' };
    if (onlyOut(p)) return { text: '仅下班卡 ' + (p.punchAt || '—'), cls: 'text-gold' };
    if (p.late) return { text: '迟到 ' + (p.lateMinutes || 0) + ' 分钟', cls: 'text-risk' };
    return { text: '到岗 ' + (p.punchAt || '—'), cls: 'text-green' };
  }
  function initialOf(name) { return String(name || '—').slice(0, 1); }
  function lossParts(item) {
    var seg = String((item && item.note) || '').split('｜');
    return {
      ingredient: (seg[1] || '').trim() || '—',
      who: (seg[2] || '').trim(),
      reason: (seg[3] || '').trim(),
      docNo: String((item && item.title) || '').split(' · ')[0] || ''
    };
  }
  function kvRow(label, value, cls) {
    return '<div class="od-kv-row flex items-center justify-between gap-3 py-2.5">'
      + '<span class="font-body-sm text-body-sm text-muted shrink-0">' + esc(label) + '</span>'
      + '<span class="font-body-sm text-body-sm ' + (cls || 'text-ink') + ' text-right">' + esc(String(value)) + '</span></div>';
  }
  function pill(text, active, attr) {
    return '<button type="button" ' + attr + ' class="px-3.5 py-1.5 rounded-full font-label-sm text-label-sm font-medium whitespace-nowrap tap '
      + (active ? 'bg-ink text-paper' : 'bg-white/60 text-muted') + '"' + (active ? '' : ' style="box-shadow:0 0 0 1px #dddcd5;"') + '>'
      + esc(text) + '</button>';
  }
  function linkRow(href, title, sub, right, rightCls) {
    return '<a href="' + esc(href) + '" class="flex items-center justify-between gap-3 py-3 row-press" style="box-shadow:inset 0 -1px 0 #dddcd5;">'
      + '<div class="min-w-0"><div class="font-body-sm text-body-sm text-ink font-medium truncate">' + esc(title) + '</div>'
      + (sub ? '<div class="font-label-sm text-[11px] text-muted mt-0.5 truncate">' + esc(sub) + '</div>' : '') + '</div>'
      + '<div class="shrink-0 text-right"><div class="font-label-sm text-[11px] ' + (rightCls || 'text-muted') + ' font-medium">' + esc(right || '') + '</div>'
      + '<span class="material-symbols-outlined text-[16px] text-muted mt-0.5">chevron_right</span></div></a>';
  }

  // 02a 员工排班
  async function loadStaffPlan() {
    var date = storeDate();
    syncDateLinks(date);
    var box = q('a2-body');
    if (!box) return;
    var tab = box._staffTab || new URLSearchParams(location.search).get('t') || 'shift';
    if (box.getAttribute('data-staff-bound') !== '1') {
      box.setAttribute('data-staff-bound', '1');
      box.addEventListener('click', function (e) {
        var btn = e.target.closest('[data-staff-tab]');
        if (!btn) return;
        box._staffTab = btn.getAttribute('data-staff-tab');
        var url = new URL(location.href);
        url.searchParams.set('t', box._staffTab);
        history.replaceState(null, '', url.pathname.split('/').pop() + url.search);
        if (typeof box._staffPaint === 'function') box._staffPaint();
      });
    }
    var storeUrl = API + '/owner/v1/owner/store/today?date=' + encodeURIComponent(date);
    await swrFetchJson(storeUrl, function (payload) {
    var staff = payload && payload.code === 0 && payload.data && payload.data.staff;
    if (!staff || !staff.people || !staff.people.length) { box.innerHTML = detailEmpty('员工排班数据未接入'); return; }
    var people = staff.people;
    var late = staff.late || [];
    var missing = staff.missingClock || [];
    var notYetList = staff.notYetDue || [];
    var onlyOutList = people.filter(onlyOut);
    box._staffTab = box._staffTab || tab;
    var byName = {};
    people.forEach(function (p) { byName[p.name] = p; });

    function row(p) {
      var st = personState(p);
      var href = '02a1-员工详情-手机.html?p=' + encodeURIComponent(p.name) + '&date=' + encodeURIComponent(date);
      return linkRow(href, p.name, (p.shift || '—') + (p.shiftStart ? ' · ' + p.shiftStart + ' 上班' : '') + (p.note && !onlyOut(p) ? ' · ' + p.note : ''), st.text, st.cls);
    }
    function groups() {
      var order = [], map = {};
      people.forEach(function (p) {
        var key = p.shift || '未排班';
        if (!map[key]) { map[key] = []; order.push(key); }
        map[key].push(p);
      });
      return order.map(function (key) {
        return '<div class="rounded-[20px] bg-white/60 p-4" style="box-shadow:0 0 0 1px #dddcd5;">'
          + '<div class="flex items-center justify-between mb-1"><div class="flex items-center gap-2"><span class="w-1 h-3.5 rounded-full bg-ink"></span>'
          + '<span class="font-title-md text-[15px] font-semibold text-ink">' + esc(key) + '</span>'
          + '</div>'
          + '<span class="font-label-sm text-[11px] text-muted">' + map[key].length + ' 人</span></div>'
          + map[key].map(row).join('') + '</div>';
      }).join('');
    }
    function exceptionBody() {
      var rows = [];
      late.forEach(function (x) {
        var base = byName[x.name] || {};
        rows.push(row({ name: x.name, shift: x.shift || base.shift, punched: true, late: true, lateMinutes: x.minutes, punchAt: base.punchAt }));
      });
      missing.forEach(function (x) {
        var base = byName[x.name] || {};
        rows.push(row({ name: x.name, shift: x.shift || base.shift, shiftStart: x.shiftStart || base.shiftStart, punched: false, late: false }));
      });
      onlyOutList.forEach(function (x) { rows.push(row(x)); });
      return rows.length ? rows.join('') : '<p class="py-2 font-label-sm text-[11.5px] text-muted">本日无考勤异常</p>';
    }
    var exceptionCount = late.length + missing.length + onlyOutList.length;
    function content() {
      var curTab = box._staffTab || tab;
      if (curTab === 'roster') return detailCard('花名册', people.length + ' 人', people.map(row).join(''));
      if (curTab === 'exception') return detailCard('考勤异常', exceptionCount + ' 人', exceptionBody());
      return groups();
    }
    function paint() {
      var curTab = box._staffTab || tab;
      var hero = detailHero('今日到岗', (staff.onDuty != null ? staff.onDuty : '—') + ' / ' + (staff.headcount != null ? staff.headcount : '—') + ' 人',
        '迟到 ' + late.length + ' 人 · 缺卡 ' + missing.length + ' 人' + (onlyOutList.length ? ' · 仅下班卡 ' + onlyOutList.length + ' 人' : '') + (notYetList.length ? ' · 未到点 ' + notYetList.length + ' 人' : ''), '截至 ' + nowHM(), 'text-muted');
      var stats = '<div class="grid grid-cols-3 gap-2">'
        + '<div class="bento-well kpi-well px-2.5 py-2.5"><div class="kpi-well-label">迟到</div>'
        + '<div class="kpi-well-val ' + (late.length ? 'text-risk' : '') + '">' + late.length + ' 人</div></div>'
        + '<div class="bento-well kpi-well px-2.5 py-2.5"><div class="kpi-well-label">请假</div>'
        + '<div class="kpi-well-val text-muted">—</div></div>'
        + '<div class="bento-well kpi-well px-2.5 py-2.5"><div class="kpi-well-label">缺卡</div>'
        + '<div class="kpi-well-val ' + (missing.length ? 'text-risk' : '') + '">' + missing.length + ' 人</div></div>'
        + '</div><p class="font-label-sm text-[10.5px] text-muted">请假：PA 未提供请假/审批记录</p>';
      var staffSegIdx = curTab === 'roster' ? 1 : curTab === 'exception' ? 2 : 0;
      var staffSeg = '<div class="seg-capsule seg-3 w-full" role="tablist" style="--seg-idx:' + staffSegIdx + '">'
        + '<span class="seg-thumb" aria-hidden="true"></span>'
        + '<button type="button" role="tab" data-staff-tab="shift" aria-selected="' + (curTab === 'shift' ? 'true' : 'false') + '" class="seg-btn' + (curTab === 'shift' ? ' is-active' : '') + '">今日排班</button>'
        + '<button type="button" role="tab" data-staff-tab="roster" aria-selected="' + (curTab === 'roster' ? 'true' : 'false') + '" class="seg-btn' + (curTab === 'roster' ? ' is-active' : '') + '">花名册 ' + people.length + '</button>'
        + '<button type="button" role="tab" data-staff-tab="exception" aria-selected="' + (curTab === 'exception' ? 'true' : 'false') + '" class="seg-btn' + (curTab === 'exception' ? ' is-active' : '') + '">考勤异常 ' + exceptionCount + '</button>'
        + '</div>';
      box.innerHTML = hero + stats + staffSeg + content();
    }
    box._staffPaint = paint;
    paint();
    }, function () {
      box.innerHTML = detailEmpty('员工排班数据未接入');
    });
  }

  // 02a1 员工详情
  async function loadStaffDetail() {
    var date = storeDate();
    syncDateLinks(date);
    var box = q('a21-body');
    if (!box) return;
    var name = new URLSearchParams(location.search).get('p');
    if (!name) { box.innerHTML = detailEmpty('缺少员工参数'); return; }
    var urls = [
      API + '/owner/v1/owner/store/today?date=' + encodeURIComponent(date),
      API + '/owner/v1/owner/store/staff?p=' + encodeURIComponent(name) + '&date=' + encodeURIComponent(date),
    ];
    await swrFetchUrls(urls, function (results) {
    var payload = results[0];
    var staffBody = results[1] && results[1].code === 0 ? results[1].data : null;
    var people = (payload && payload.code === 0 && payload.data && payload.data.staff && payload.data.staff.people) || [];
    var person = people.filter(function (p) { return p.name === name; })[0];
    if (!person) {
      box.innerHTML = detailEmpty('未找到「' + name + '」在 ' + date + ' 的考勤记录');
      return;
    }
    var st = personState(person);
    var noIn = onlyOut(person);
    var chipCls = st.cls === 'text-green' ? 'bg-green/10 text-green' : st.cls === 'text-gold' ? 'bg-gold/12 text-gold' : st.cls === 'text-muted' ? 'bg-cream text-muted' : 'bg-risk/10 text-risk';
    var hero = '<section class="owner-card rounded-[22px] p-4">'
      + '<div class="flex items-center gap-3.5"><span class="w-14 h-14 rounded-full bg-cream flex items-center justify-center font-title-lg text-[21px] font-semibold text-ink shrink-0">' + esc(initialOf(person.name)) + '</span>'
      + '<div class="flex-1 min-w-0"><div class="flex items-center gap-2"><span class="font-title-lg text-[22px] font-semibold text-ink leading-tight">' + esc(person.name) + '</span>'
      + '<span class="px-2 py-0.5 rounded-[5px] ' + chipCls + ' font-label-sm text-[11px] font-medium">' + esc(st.text) + '</span></div>'
      + '<div class="font-label-sm text-[11px] text-muted mt-1">' + esc(person.shift || '—') + (person.shiftStart ? ' · ' + person.shiftStart + ' 上班' : '') + '</div></div></div>'
      + '<div class="flex items-center gap-2 mt-4 pt-3.5" style="box-shadow:inset 0 1px 0 #dddcd5;"><span class="font-label-sm text-label-sm text-muted">今日状态</span>'
      + '<span class="ml-auto font-body-sm text-body-sm font-medium ' + st.cls + '">' + esc(st.text) + '</span></div></section>';
    var att = detailCard('今日考勤', date.slice(5),
      kvRow('今日班次', person.shift || '—')
      + kvRow('上班时间', person.shiftStart || '—')
      + kvRow('上班打卡', noIn ? '—' : (person.punchAt || '—'), noIn ? 'text-risk' : '')
      + kvRow('下班打卡', noIn ? (person.punchAt || '—') : '—')
      + kvRow('迟到时长', person.late ? ((person.lateMinutes || 0) + ' 分钟') : '0 分钟', person.late ? 'text-risk' : 'text-ink')
      + (person.note && !noIn ? kvRow('备注', person.note) : ''));

    var week = staffBody && staffBody.week;
    var weekCard;
    if (!week) {
      weekCard = detailCard('本周排班', '未接入', '<p class="font-label-sm text-[11.5px] text-muted">PA 排班数据读取失败。</p>');
    } else {
      var weekRows = week.days.map(function (d) {
        var isToday = d.date === date;
        return '<div class="flex items-center justify-between py-2.5" style="box-shadow:inset 0 1px 0 #dddcd5;">'
          + '<div class="flex items-center gap-2"><span class="font-body-sm text-body-sm ' + (isToday ? 'text-ink font-medium' : 'text-ink') + '">' + d.date.slice(5).replace('-', '/') + '</span>'
          + '<span class="font-label-sm text-[11px] text-muted">' + weekdayCN(d.date) + '</span>'
          + (isToday ? '<span class="px-1.5 py-0.5 rounded-[4px] bg-gold/12 text-gold font-label-sm text-[10px]">今日</span>' : '') + '</div>'
          + '<div class="flex items-center gap-3"><span class="font-label-sm text-[11px] ' + (d.shift ? 'text-ink' : 'text-muted') + '">' + (d.shift || '休') + '</span></div></div>';
      }).join('');
      weekCard = detailCard('本周排班', week.start.slice(5).replace('-', '/') + ' – ' + week.end.slice(5).replace('-', '/'), weekRows);
    }

    var month = staffBody && staffBody.month;
    var monthCard;
    if (!month) {
      monthCard = detailCard('本月考勤', '未接入', '<p class="font-label-sm text-[11.5px] text-muted">PA 月度出勤读取失败。</p>');
    } else {
      var monthBody = '<div class="grid grid-cols-3 gap-2">'
        + statBox('出勤', month.attendedDays != null ? month.attendedDays + ' 天' : '—')
        + statBox('迟到', month.lateCount != null ? month.lateCount + ' 次' : '—')
        + statBox('排班', month.scheduledDays + ' 天')
        + '</div>'
        + '<div class="mt-3">' + kvRow('休息', month.restDays + ' 天') + kvRow('请假', '未接入') + '</div>'
        + '<p class="font-label-sm text-[11px] text-muted mt-3 leading-[1.8]">打卡面板 11/16 启用，出勤天数仅统计有打卡记录的天数；缺卡与请假记录未接入。</p>';
      monthCard = detailCard('本月考勤', month.start.slice(5) + ' – ' + month.end.slice(5), monthBody);
    }

    var gaps = detailCard('档案', '未接入',
      '<div class="space-y-2 font-label-sm text-[11.5px] text-muted leading-[1.8]">'
      + '<p>平均到岗时间、打卡距离、打卡设备：PA 未提供。</p>'
      + '<p>手机号、入职日期、岗位工资：员工档案未接入。</p></div>');
    var venoText;
    if (!person.punched && person.notYetDue) venoText = person.name + '的班次 ' + (person.shiftStart || '') + ' 开始，现在还没到上班时间，暂无打卡记录。';
    else if (!person.punched) venoText = person.name + '的班次 ' + (person.shiftStart ? person.shiftStart + ' ' : '') + '已到上班时间，但还没有打卡记录，建议确认是否请假或漏打卡。';
    else if (noIn) venoText = person.name + ' 今日只有 ' + (person.punchAt || '') + ' 的下班卡、没有上班卡，建议核对是否漏打上班卡。';
    else if (person.late) venoText = person.name + ' 今日 ' + (person.punchAt || '') + ' 打卡，迟到 ' + (person.lateMinutes || 0) + ' 分钟，建议问清原因并记录。';
    else venoText = person.name + ' 今日 ' + (person.punchAt || '') + ' 已正常打卡，班次 ' + (person.shift || '未知') + '。';
    var veno = venoCard(venoText);
    var title = document.querySelector('header .min-w-0 span');
    if (title) title.textContent = person.name + ' · 员工详情';
    box.innerHTML = hero + att + weekCard + monthCard + gaps + veno;
    }, function () {
      box.innerHTML = detailEmpty('员工考勤数据读取失败');
    }, { canPaintCached: function (arr) { return Boolean(arr[0] && arr[0].code === 0); } });
  }

  // 02b 卫生巡检
  async function loadHygiene() {
    var date = storeDate();
    syncDateLinks(date);
    var box = q('b2-body');
    if (!box) return;
    var storeUrl = API + '/owner/v1/owner/store/today?date=' + encodeURIComponent(date);
    await swrFetchJson(storeUrl, function (payload) {
    var ins = payload && payload.code === 0 && payload.data && payload.data.inspection;
    if (!ins || ins.done == null || ins.total == null) { box.innerHTML = detailEmpty('卫生巡检数据未接入'); return; }
    var blocks = ins.blocks || [];
    var rate = ins.total ? Math.round(ins.done / ins.total * 100) : null;
    var pendingRows = [];
    blocks.forEach(function (b) {
      (b.pending || []).forEach(function (p) { pendingRows.push({ shift: b.shift, group: p.group, item: p.item }); });
    });
    var hero = detailHero('今日卫生拍摄', ins.done + ' / ' + ins.total + ' 点位',
      '待复核 ' + (ins.reviewPending != null ? ins.reviewPending : '—') + ' · 需重拍 ' + (ins.reshootCount != null ? ins.reshootCount : '—') + ' · 未完成 ' + pendingRows.length + ' 项',
      rate != null ? '完成率 ' + rate + '%' : '完成率 —', rate === 100 ? 'text-green' : 'text-muted');
    var reviewItems = ins.reviewItems || [];
    var reshootItems = ins.reshootItems || [];
    var reviewBody = reviewItems.length
      ? reviewItems.map(function (x) { return shotRow(x, '建议看一眼', 'bg-gold/12 text-gold'); }).join('')
      : (ins.reviewItems ? '<p class="py-2 font-label-sm text-[11.5px] text-muted">本日没有待复核记录</p>' : '<p class="py-2 font-label-sm text-[11.5px] text-muted">AI 初审明细未接入</p>');
    var reshootBody = reshootItems.length
      ? reshootItems.map(function (x) { return shotRow(x, '需重拍', 'bg-risk/10 text-risk'); }).join('')
      : (ins.reshootItems ? '<p class="py-2 font-label-sm text-[11.5px] text-muted">本日没有需重拍记录</p>' : '<p class="py-2 font-label-sm text-[11.5px] text-muted">AI 初审明细未接入</p>');
    var shiftBody = '<div class="mb-3 h-2 rounded-full bg-line overflow-hidden"><div class="h-full rounded-full bg-ink" style="width:' + (rate || 0) + '%"></div></div>'
      + (blocks.length ? blocks.map(function (b) {
        var r = b.rate != null ? Math.round(b.rate * 100) : (b.expected ? Math.round((b.done || 0) / b.expected * 100) : null);
        var href = '02b1-点位详情-手机.html?p=' + encodeURIComponent(b.shift || '') + '&date=' + encodeURIComponent(date);
        return '<a href="' + esc(href) + '" class="block py-3 row-press" style="box-shadow:inset 0 -1px 0 #dddcd5;">'
          + '<div class="flex items-center justify-between"><div class="flex items-center gap-2"><span class="w-1 h-3.5 rounded-full bg-ink"></span>'
          + '<span class="font-body-sm text-body-sm text-ink font-medium">' + esc(b.shift || '未分班') + '</span>'
          + '<span class="font-label-sm text-[11px] text-muted">' + (b.done != null ? b.done : '—') + '/' + (b.expected != null ? b.expected : '—') + '</span></div>'
          + '<div class="flex items-center gap-1.5"><span class="font-label-sm text-[11px] ' + (r === 100 ? 'text-green' : 'text-risk') + ' font-medium">' + (r != null ? r + '%' : '—') + '</span>'
          + '<span class="material-symbols-outlined text-[16px] text-muted">chevron_right</span></div></div>'
          + '<div class="mt-2 h-1.5 rounded-full bg-line overflow-hidden"><div class="h-full rounded-full ' + (r === 100 ? 'bg-green' : 'bg-ink') + '" style="width:' + (r || 0) + '%"></div></div></a>';
      }).join('') : '<p class="font-label-sm text-[11.5px] text-muted">班次数据未接入</p>');
    var pendingBody = pendingRows.length ? pendingRows.slice(0, 20).map(function (p) {
      var href = '02b1-点位详情-手机.html?p=' + encodeURIComponent(p.shift || '') + '&date=' + encodeURIComponent(date);
      return linkRow(href, p.item || '—', (p.shift || '—') + (p.group ? ' · ' + p.group : ''), '未完成', 'text-risk');
    }).join('') : '<p class="py-2 font-label-sm text-[11.5px] text-muted">本日无未完成项</p>';
    var gaps = detailCard('口径与缺口', '未接入',
      '<p class="font-label-sm text-[11.5px] text-muted leading-[1.8]">区域 × 班次矩阵、照片预览、复核人与标准照：PA 未提供。'
      + 'AI 结论、理由、拍摄人与时间取自当日拍摄记录' + (ins.unreviewed != null ? '；另有 ' + ins.unreviewed + ' 条未审' : '') + '。</p>');
    box.innerHTML = hero + detailCard('班次完成', '应拍进度', shiftBody)
      + detailCard('AI 初审待复核', reviewItems.length + ' 条', reviewBody)
      + detailCard('需重拍', reshootItems.length + ' 条', reshootBody)
      + detailCard('未完成项', pendingRows.length + ' 项', pendingBody) + gaps;
    }, function () {
      box.innerHTML = detailEmpty('卫生巡检数据未接入');
    });
  }

  // 02b1 点位（班次）详情
  async function loadHygienePoint() {
    var date = storeDate();
    syncDateLinks(date);
    var box = q('b21-body');
    if (!box) return;
    var shift = new URLSearchParams(location.search).get('p');
    if (!shift) { box.innerHTML = detailEmpty('缺少班次参数'); return; }
    var storeUrl = API + '/owner/v1/owner/store/today?date=' + encodeURIComponent(date);
    await swrFetchJson(storeUrl, function (payload) {
    var ins = payload && payload.code === 0 && payload.data && payload.data.inspection;
    var block = ins && (ins.blocks || []).filter(function (b) { return b.shift === shift; })[0];
    if (!block) { box.innerHTML = detailEmpty('未找到「' + shift + '」在 ' + date + ' 的巡检记录'); return; }
    var r = block.rate != null ? Math.round(block.rate * 100) : (block.expected ? Math.round((block.done || 0) / block.expected * 100) : null);
    var pending = block.pending || [];
    var hero = detailHero(shift + '巡检', (block.done != null ? block.done : '—') + ' / ' + (block.expected != null ? block.expected : '—') + ' 点位',
      '未完成 ' + pending.length + ' 项', r != null ? '完成率 ' + r + '%' : '完成率 —', r === 100 ? 'text-green' : 'text-risk');
    var progress = detailCard('完成进度', date.slice(5),
      '<div class="h-2 rounded-full bg-line overflow-hidden mb-3"><div class="h-full rounded-full ' + (r === 100 ? 'bg-green' : 'bg-ink') + '" style="width:' + (r || 0) + '%"></div></div>'
      + kvRow('应拍点位', block.expected != null ? block.expected + ' 个' : '—')
      + kvRow('已完成', block.done != null ? block.done + ' 个' : '—')
      + kvRow('完成率', r != null ? r + '%' : '—', r === 100 ? 'text-green' : 'text-risk'));
    var pendingBody = pending.length ? pending.map(function (p) {
      return '<div class="flex items-center justify-between gap-3 py-3" style="box-shadow:inset 0 -1px 0 #dddcd5;">'
        + '<div class="min-w-0"><div class="font-body-sm text-body-sm text-ink font-medium">' + esc(p.item || '—') + '</div>'
        + (p.group ? '<div class="font-label-sm text-[11px] text-muted mt-0.5">' + esc(p.group) + '</div>' : '') + '</div>'
        + '<span class="font-label-sm text-[11px] text-risk font-medium shrink-0">未完成</span></div>';
    }).join('') : '<p class="py-2 font-label-sm text-[11.5px] text-muted">该班次已全部完成</p>';
    var shots = (ins.reviewItems || []).map(function (x) { return { shot: x, badge: '建议看一眼', badgeCls: 'bg-gold/12 text-gold' }; })
      .concat((ins.reshootItems || []).map(function (x) { return { shot: x, badge: '需重拍', badgeCls: 'bg-risk/10 text-risk' }; }))
      .filter(function (s) { return s.shot.shift === shift; });
    var aiBody = shots.length
      ? shots.map(function (s) { return shotRow(s.shot, s.badge, s.badgeCls); }).join('')
      : '<p class="py-2 font-label-sm text-[11.5px] text-muted">该班次没有待复核或需重拍记录</p>';
    var gaps = detailCard('照片与标准照', '未接入',
      '<p class="font-label-sm text-[11.5px] text-muted leading-[1.8]">点位照片预览、复核人、标准照：PA 未提供。</p>');
    box.innerHTML = hero + progress + detailCard('未完成项', pending.length + ' 项', pendingBody)
      + detailCard('AI 初审', shots.length + ' 条', aiBody) + gaps;
    }, function () {
      box.innerHTML = detailEmpty('巡检记录读取失败');
    });
  }

  // 02c 备料损耗
  async function loadLoss() {
    var date = storeDate();
    syncDateLinks(date);
    var box = q('c2-body');
    if (!box) return;
    var storeUrl = API + '/owner/v1/owner/store/today?date=' + encodeURIComponent(date);
    await swrFetchJson(storeUrl, function (payload) {
    var inv = payload && payload.code === 0 && payload.data && payload.data.inventory;
    if (!inv) { box.innerHTML = detailEmpty('备料与损耗数据未接入'); return; }

    // 备料：读库存流水里的「备料」记录（早班在 /caigou/beiliao 登记）。
    var prepReady = inv.prepToday != null;
    var prepToday = inv.prepToday;
    var prepPending = inv.prepPending;
    var prepVerified = inv.prepVerified;
    var prepItems = inv.prepItems || [];
    function prepRow(item) {
      var titleParts = String(item.title || '').split(' · ');
      var batch = titleParts[0] || '';
      var person = titleParts[1] || '';
      var batches = titleParts[2] || '';
      var timeMatch = /^BL\d{8}-(\d{2})(\d{2})$/.exec(batch);
      var time = timeMatch ? timeMatch[1] + ':' + timeMatch[2] : '';
      var noteParts = String(item.note || '').split('｜');
      var name = noteParts[0] || batch || '备料';
      var used = noteParts[1] || '';
      var extra = noteParts[2] || '';
      var sub = [time, person, batches, item.status, extra].filter(function (x) { return x; }).join(' · ');
      return '<div class="flex items-start justify-between gap-3 py-3" style="box-shadow: inset 0 -1px 0 #dddcd5;">'
        + '<div class="min-w-0"><div class="font-body-sm text-body-sm text-ink font-medium truncate">' + esc(name) + '</div>'
        + '<div class="font-label-sm text-[11px] text-muted mt-0.5">' + esc(sub || '—') + '</div>'
        + (used ? '<div class="font-label-sm text-[11px] text-muted mt-0.5 truncate">投料 ' + esc(used) + '</div>' : '')
        + '</div><div class="text-right shrink-0"><div class="font-headline text-[13px] text-ink" style="font-variant-numeric:tabular-nums;">'
        + esc((item.qty != null ? item.qty : '—') + (item.unit || '')) + '</div>'
        + '<div class="font-label-sm text-[10px] text-muted">产出</div></div></div>';
    }
    var prepBody = !prepReady
      ? '<p class="py-2 font-label-sm text-[11.5px] text-muted">备料数据未接入</p>'
      : (prepItems.length ? prepItems.map(prepRow).join('') : '<p class="py-2 font-label-sm text-[11.5px] text-muted">今天还没有备料登记</p>');
    var prepHero = detailHero('今日备料', prepReady ? prepToday + ' 批' : '—',
      prepReady ? (prepToday ? '已核验 ' + prepVerified + ' · 待核验 ' + prepPending : '今天还没有备料登记') : '备料数据未接入',
      null, null);

    // 报损：没有数据时保留卡片并写明，不要把备料一起藏掉。
    var all = inv.lossItems || [];
    var hasLoss = inv.lossItems != null;
    var todayItems = all.filter(function (x) { return x.date === date; });
    var recent = all.filter(function (x) { return x.date !== date; });
    function amountText(item) {
      return item.amountFen != null ? fen(item.amountFen) : '金额未定';
    }
    function row(item) {
      var m = lossParts(item);
      var href = '02c1-报损单据-手机.html?id=' + encodeURIComponent(item.recordId || '') + '&date=' + encodeURIComponent(date);
      var sub = [m.reason, m.who, String(item.date || '').slice(5), item.status].filter(function (x) { return x; }).join(' · ');
      return linkRow(href, m.ingredient + ' × ' + (item.qty != null ? item.qty : '—') + (item.unit || ''), sub, amountText(item), item.amountFen != null ? 'text-ink' : 'text-muted');
    }
    var todayBody = !hasLoss
      ? '<p class="py-2 font-label-sm text-[11.5px] text-muted">报损数据未接入</p>'
      : (todayItems.length ? todayItems.map(row).join('') : '<p class="py-2 font-label-sm text-[11.5px] text-muted">本日暂无报损记录</p>');
    var recentBody = !hasLoss
      ? '<p class="py-2 font-label-sm text-[11.5px] text-muted">报损数据未接入</p>'
      : (recent.length ? recent.map(row).join('') : '<p class="py-2 font-label-sm text-[11.5px] text-muted">近 7 天无其他报损</p>');
    var shortage = (inv.shortageItems || []).filter(function (s) { return s.status !== '已忽略'; });
    var shortageBody = shortage.length ? shortage.map(function (s) {
      return '<div class="flex items-center justify-between gap-3 py-3" style="box-shadow:inset 0 -1px 0 #dddcd5;">'
        + '<div class="min-w-0"><div class="font-body-sm text-body-sm text-ink font-medium">' + esc(s.name || '—') + ' × ' + esc((s.qty != null ? s.qty : '—') + (s.unit || '')) + '</div>'
        + '<div class="font-label-sm text-[11px] text-muted mt-0.5">' + esc([s.reporter, s.reportedAt].filter(function (x) { return x; }).join(' · ') || '—') + '</div></div>'
        + '<span class="font-label-sm text-[11px] ' + (s.status === '待处理' ? 'text-risk' : 'text-muted') + ' font-medium shrink-0">' + esc(s.status || '—') + '</span></div>';
    }).join('') : '<p class="py-2 font-label-sm text-[11.5px] text-muted">近 7 天无缺货上报</p>';
    var gaps = detailCard('备料与损耗金额', inv.lossAmountFen != null ? '部分接入' : '未接入',
      '<p class="font-label-sm text-[11.5px] text-muted leading-[1.8]">' + (inv.lossAmountFen != null
        ? '报损金额按库存流水单价折算' + (inv.lossUnpriced ? '，另有 ' + inv.lossUnpriced + ' 笔缺单价未计入' : '') + '。'
        : '报损缺单价，金额暂未折算。')
      + '备料登记记录实际投料与产出；配方没有登记应产量，收率暂不算。</p>');
    box.innerHTML = prepHero
      + detailCard('备料明细', prepReady ? prepToday + ' 批' : '未接入', prepBody)
      + detailCard('今日报损', hasLoss ? todayItems.length + ' 笔' : '未接入', todayBody)
      + detailCard('近 7 天其他报损', hasLoss ? recent.length + ' 笔' : '未接入', recentBody)
      + detailCard('缺货上报', '近 7 天', shortageBody) + gaps;
    }, function () {
      box.innerHTML = detailEmpty('备料与损耗数据未接入');
    });
  }

  // 02c1 报损单据
  async function loadLossDetail() {
    var date = storeDate();
    syncDateLinks(date);
    var box = q('c21-body');
    if (!box) return;
    var id = new URLSearchParams(location.search).get('id');
    if (!id) { box.innerHTML = detailEmpty('缺少报损单号'); return; }
    var storeUrl = API + '/owner/v1/owner/store/today?date=' + encodeURIComponent(date);
    await swrFetchJson(storeUrl, function (payload) {
    var inv = payload && payload.code === 0 && payload.data && payload.data.inventory;
    var item = ((inv && inv.lossItems) || []).filter(function (x) { return x.recordId === id; })[0];
    if (!item) { box.innerHTML = detailEmpty('未找到该报损单（当前仅接入近 7 天记录）'); return; }
    var m = lossParts(item);
    var amountRow = item.amountFen != null
      ? kvRow('报损金额', fen(item.amountFen), 'text-risk')
        + kvRow('单价', item.unitPriceFen != null ? fen(item.unitPriceFen) + '/' + (item.unit || '') : '—')
      : kvRow('报损金额', '金额未定', 'text-muted');
    var hero = detailHero(m.ingredient, (item.qty != null ? item.qty : '—') + (item.unit || ''), m.docNo + ' · ' + (item.date || '—'), item.status || '—', item.status === '已核验' ? 'text-green' : 'text-gold');
    var detail = detailCard('单据明细', date.slice(5),
      kvRow('单号', m.docNo || '—')
      + kvRow('日期', item.date || '—')
      + kvRow('食材', m.ingredient)
      + kvRow('数量', (item.qty != null ? item.qty : '—') + (item.unit || ''))
      + amountRow
      + kvRow('原因', m.reason || '—')
      + kvRow('提报人', m.who || '—')
      + kvRow('状态', item.status || '—', item.status === '已核验' ? 'text-green' : 'text-gold')
      + (item.note ? kvRow('备注', item.note) : ''));
    var impact = detailCard('损耗影响', '部分未接入',
      '<div class="space-y-2 font-label-sm text-[11.5px] text-muted leading-[1.8]">'
      + '<p>' + (item.amountFen != null
        ? '本单报损 ' + fen(item.amountFen) + '（单价 ' + (item.unitPriceFen != null ? fen(item.unitPriceFen) : '—') + ' × ' + (item.qty != null ? item.qty : '—') + (item.unit || '') + '）。'
        : '本单未计入金额：' + (item.amountBasis === 'unit_mismatch' ? '报损单位与食材主表单位不一致。' : (item.amountBasis === 'no_master' ? '报损单未关联食材主表。' : '食材主表未填单价。')))
      + '</p><p>成本占比、对毛利影响：月度成本口径未接入。审批人与核验时间未接入。</p></div>');
    var veno = venoCard('本单为 ' + (item.date || '—') + ' 的「' + m.ingredient + '」报损，数量 ' + (item.qty != null ? item.qty : '—') + (item.unit || '') + '，原因「' + (m.reason || '未填') + '」'
      + (item.amountFen != null ? '，按食材单价折算 ' + fen(item.amountFen) : '，金额未定') + '，当前状态「' + (item.status || '—') + '」。');
    box.innerHTML = hero + detail + impact + veno;
    }, function () {
      box.innerHTML = detailEmpty('报损单据读取失败');
    });
  }

  // 02e 仓库采购
  var whRefresh = null;
  var whRefreshTimer = null;
  var whVisibilityBound = false;
  async function loadWarehouse() {
    var date = storeDate();
    syncDateLinks(date);
    var box = q('e2-body');
    if (!box) return;
    var storeUrl = API + '/owner/v1/owner/store/today?date=' + encodeURIComponent(date);
    var cachedStore = swrRead(storeUrl);
    var data = cachedStore && cachedStore.code === 0 ? cachedStore.data : null;
    var usedCache = Boolean(data);
    if (!data) {
      var payload = await fetchStore(date);
      data = payload && payload.code === 0 && payload.data;
    }
    if (!data) { box.innerHTML = detailEmpty('仓库与采购数据未接入'); return; }
    var tab = box._whTab || new URLSearchParams(location.search).get('t') || 'stock';
    box._whTab = tab;
    var todayRevenue = null;
    var updatedAt = nowHM();
    var isToday = date === todayStoreDate();

    function current() {
      var purchase = data.purchase || {};
      return {
        purchase: purchase,
        inv: data.inventory || {},
        items: purchase.items || [],
        today: purchase.today || {}
      };
    }

    // 老板最关心的四个数放一行：今日销售、今日采购、本周采购、待确认。
    function statsCard() {
      var c = current();
      var t = c.today;
      var cells = [
        { label: isToday ? '今日销售' : '当日销售', value: todayRevenue != null ? fen(todayRevenue) : '—', cls: 'text-ink' },
        { label: isToday ? '今日采购' : '当日采购', value: t.amountFen != null ? fen(t.amountFen) : '—', cls: 'text-ink' },
        { label: '近 7 天采购', value: c.purchase.weekAmountFen != null ? fen(c.purchase.weekAmountFen) : '—', cls: 'text-ink' },
        { label: '待确认', value: (c.purchase.pending != null ? c.purchase.pending : '—') + ' 单', cls: c.purchase.pending ? 'text-risk' : 'text-ink' }
      ];
      return '<section class="owner-card rounded-[22px] p-4">'
        + '<div class="flex items-center justify-between gap-2 mb-2.5 min-w-0"><span class="font-label-sm text-[11.5px] ink-72 font-medium truncate">' + (isToday ? '今日' : '当日') + '经营</span>'
        + '<span class="font-label-sm text-[10.5px] ink-48 shrink-0 whitespace-nowrap">' + weekdayCN(date) + ' · 更新于 ' + esc(updatedAt) + '</span></div>'
        + '<div class="grid grid-cols-2 gap-2">'
        + cells.map(function (cell) {
          return '<div class="bento-well kpi-well px-3 py-2.5"><div class="kpi-well-label">' + esc(cell.label) + '</div>'
            + '<div class="kpi-well-val ' + (cell.cls === 'text-risk' ? 'text-risk' : '') + '">' + esc(cell.value) + '</div></div>';
        }).join('')
        + '</div></section>';
    }

    function stockBody() {
      var inv = current().inv;
      var st = inv.stocktake || {};
      var so = inv.stockOverview || null;
      var trunc = function (s, n) {
        var str = String(s || '').replace(/\s+/g, ' ').trim();
        return str.length > n ? str.slice(0, n) + '…' : str;
      };
      var statusBadge = function (stKey) {
        if (stKey === 'bad') return '<span class="px-1.5 py-0.5 rounded-[4px] bg-risk/10 text-risk font-label-sm text-[10px] font-medium shrink-0">急缺</span>';
        if (stKey === 'warn') return '<span class="px-1.5 py-0.5 rounded-[4px] bg-gold/12 text-gold font-label-sm text-[10px] font-medium shrink-0">偏少</span>';
        if (stKey === 'done') return '<span class="px-1.5 py-0.5 rounded-[4px] bg-green/10 text-green font-label-sm text-[10px] font-medium shrink-0">已补</span>';
        if (stKey === 'ok') return '<span class="px-1.5 py-0.5 rounded-[4px] bg-cream text-muted font-label-sm text-[10px] shrink-0">充足</span>';
        return '<span class="px-1.5 py-0.5 rounded-[4px] bg-cream/70 text-muted/70 font-label-sm text-[10px] shrink-0">待盘</span>';
      };

      var stocked;
      var urgentCard = '';
      if (so) {
        var kpiTiles = '<div class="grid grid-cols-3 gap-2">'
          + '<div class="bento-well kpi-well px-2.5 py-2.5"><div class="kpi-well-label">估算货值</div>'
          + '<div class="kpi-well-val">' + esc(so.closingFen != null ? fen(so.closingFen) : '—') + '</div>'
          + '<div class="font-label-sm text-[10px] text-muted mt-0.5 truncate">已计价 ' + esc(String(so.pricedCount || 0)) + ' 项</div></div>'
          + '<div class="bento-well kpi-well px-2.5 py-2.5"><div class="kpi-well-label">今日盘点</div>'
          + '<div class="kpi-well-val">' + esc(so.countedItems + '/' + so.totalItems) + '</div>'
          + '<div class="font-label-sm text-[10px] text-muted mt-0.5 truncate">5 大班组</div></div>'
          + '<div class="bento-well kpi-well px-2.5 py-2.5"><div class="kpi-well-label">急缺预警</div>'
          + '<div class="kpi-well-val ' + (so.urgentCount ? 'text-risk' : '') + '">' + esc((so.urgentCount || 0) + ' 项') + '</div>'
          + '<div class="font-label-sm text-[10px] text-muted mt-0.5 truncate">标红或 ≤2.2天</div></div>'
          + '</div>';
        var scopeNote = '<p class="font-label-sm text-[10.5px] text-muted mt-2.5 leading-[1.6]">估算货值覆盖 ' + esc(String(so.pricedCount || 0)) + ' 项纯数字已定价食材'
          + (so.fallbackPricedCount ? '（含 ' + esc(String(so.fallbackPricedCount)) + ' 项近期采购价兜底）' : '')
          + (so.unpricedCount ? '；另有 ' + esc(String(so.unpricedCount)) + ' 项主表待补单价' : '')
          + (so.textOnlyCount ? '、' + esc(String(so.textOnlyCount)) + ' 项容器描述备料未折算金额' : '') + '。</p>';
        var allItems = Array.isArray(so.items) ? so.items : [];
        var groupHtml = (so.groups || []).map(function (g) {
          var pctVal = g.total > 0 ? Math.min(100, Math.round(g.counted / g.total * 100)) : 0;
          var barColor = pctVal >= 100 ? '#2f7b58' : '#1a2238';
          var gItems = allItems.filter(function (it) { return it.sub === g.sub; }).sort(function (a, b) {
            var ra = a.isUrgent ? 0 : (a.status ? 1 : 2);
            var rb = b.isUrgent ? 0 : (b.status ? 1 : 2);
            if (ra !== rb) return ra - rb;
            return (b.closingFen || 0) - (a.closingFen || 0);
          });
          var rowsHtml = gItems.length ? gItems.map(function (it) {
            var rightStock = it.stockText || (it.status ? '已盘' : '待盘');
            var priceText = it.closingFen != null && it.closingFen > 0 ? ' · ' + fen(it.closingFen) : '';
            var daysText = it.daysLeft != null ? ' · 约' + it.daysLeft + '天' : '';
            return '<div class="flex items-center justify-between gap-2 py-2" style="box-shadow:inset 0 1px 0 rgba(221,220,213,.7);">'
              + '<div class="min-w-0 flex items-center gap-1.5">' + statusBadge(it.status)
              + '<span class="font-body-sm text-[12.5px] text-ink truncate">' + esc(it.name) + '</span></div>'
              + '<div class="shrink-0 text-right font-label-sm text-[11px] ' + (it.isUrgent ? 'text-risk font-medium' : 'text-muted') + '" style="font-variant-numeric:tabular-nums;">'
              + esc(rightStock + priceText + daysText) + '</div></div>';
          }).join('') : '<div class="py-2 font-label-sm text-[11px] text-muted">暂无品项</div>';
          return '<details class="od-st-group rounded-2xl bg-cream/60 px-3.5 py-2.5 mt-2">'
            + '<summary class="list-none cursor-pointer">'
            + '<div class="flex items-center justify-between gap-2">'
            + '<div class="flex items-center gap-1.5 min-w-0"><span class="font-body-sm text-[13px] font-medium text-ink truncate">' + esc(g.sub) + '</span>'
            + (g.alertCount ? '<span class="px-1.5 py-px rounded-[4px] bg-risk/10 text-risk font-label-sm text-[10px] font-medium shrink-0">告警 ' + g.alertCount + '</span>' : '')
            + '</div><div class="flex items-center gap-1 shrink-0"><span class="font-headline text-[12px] text-ink font-medium" style="font-variant-numeric:tabular-nums;">' + esc(g.counted + ' / ' + g.total) + '</span>'
            + '<span class="od-st-chev material-symbols-outlined text-[16px] text-muted transition-transform">expand_more</span></div></div>'
            + '<div class="h-1.5 rounded-full bg-line mt-2 overflow-hidden"><div class="h-full rounded-full" style="width:' + pctVal + '%;background:' + barColor + ';"></div></div>'
            + '<div class="font-label-sm text-[10.5px] text-muted mt-1.5">'
            + esc(g.latestBy || g.latestAt ? ('最近更新：' + [g.latestBy, g.latestAt].filter(Boolean).join(' · ')) : '今日待盘点')
            + '</div></summary>'
            + '<div class="mt-2 pt-1 max-h-72 overflow-y-auto">' + rowsHtml + '</div></details>';
        }).join('');
        stocked = detailCard('食材盘点与库存', '5 班组 · 已盘 ' + so.countedItems + '/' + so.totalItems, kpiTiles + scopeNote + '<div class="mt-2.5">' + groupHtml + '</div>');

        var uList = Array.isArray(so.urgentItems) ? so.urgentItems : [];
        var urgentBody = uList.length ? uList.map(function (u) {
          var isRed = u.status === 'bad' || (u.daysLeft != null && u.daysLeft <= 1);
          var dotCls = isRed ? 'bg-risk ring-risk/20' : 'bg-gold ring-gold/20';
          var hint = [u.stockText ? '现存 ' + u.stockText : '现存未填', u.add ? '补货：' + trunc(u.add, 20) : (u.when ? trunc(u.when, 22) : '')].filter(Boolean).join(' · ');
          var rightTag = u.daysLeft != null
            ? '<span class="font-label-sm text-[11px] text-risk font-semibold shrink-0">约 ' + esc(String(u.daysLeft)) + ' 天用完</span>'
            : (u.status === 'bad'
              ? '<span class="font-label-sm text-[11px] text-risk font-medium shrink-0">盘点标急缺</span>'
              : '<span class="font-label-sm text-[11px] text-gold font-medium shrink-0">库存偏少</span>');
          return '<div class="flex items-center justify-between gap-3 py-3" style="box-shadow:inset 0 -1px 0 #dddcd5;">'
            + '<div class="flex items-start gap-2.5 min-w-0"><span class="w-2 h-2 mt-1.5 rounded-full ring-2 ' + dotCls + ' shrink-0"></span>'
            + '<div class="min-w-0"><div class="flex items-center gap-1.5"><span class="font-body-sm text-body-sm text-ink font-medium truncate">' + esc(u.name) + '</span>'
            + '<span class="px-1.5 py-px rounded-[4px] bg-cream font-label-sm text-[10px] text-muted shrink-0">' + esc(u.sub) + '</span></div>'
            + '<div class="font-label-sm text-[11px] text-muted mt-0.5 truncate">' + esc(hint) + '</div></div></div>'
            + rightTag + '</div>';
        }).join('') : '<p class="py-2 font-label-sm text-[11.5px] text-muted">当前无急缺或低库存预警</p>';
        urgentCard = detailCard('急缺与断货预警', so.urgentCount ? so.urgentCount + ' 项需关注' : '库存充足', urgentBody);
      } else {
        stocked = st.sessions ? detailCard('库存余额', '最近盘点 ' + (st.latestDate || '—'),
          kvRow('盘点次数', st.sessions + ' 次') + kvRow('盘点品项', (st.itemsCounted || 0) + ' 项'))
          : detailCard('库存余额', '未接入', '<p class="font-label-sm text-[11.5px] text-muted leading-[1.8]">库存余额、分类货值与安全库存未接入；盘点记录 0 次。</p>');
      }

      var shortage = (inv.shortageItems || []).filter(function (s) { return s.status !== '已忽略'; });
      var shortageBody = shortage.length ? shortage.slice(0, 10).map(function (s) {
        var qtyLabel = (s.qty != null && String(s.qty).trim() !== '') ? (' × ' + s.qty + (s.unit || '')) : '';
        return '<div class="flex items-center justify-between gap-3 py-3" style="box-shadow:inset 0 -1px 0 #dddcd5;">'
          + '<div class="min-w-0"><div class="font-body-sm text-body-sm text-ink font-medium">' + esc((s.name || '—') + qtyLabel) + '</div>'
          + '<div class="font-label-sm text-[11px] text-muted mt-0.5">' + esc([s.reporter, s.reportedAt].filter(function (x) { return x; }).join(' · ') || '—') + '</div></div>'
          + '<span class="font-label-sm text-[11px] ' + (s.status === '待处理' ? 'text-risk' : 'text-muted') + ' font-medium shrink-0">' + esc(s.status || '—') + '</span></div>';
      }).join('') : '<p class="py-2 font-label-sm text-[11.5px] text-muted">近 7 天无缺货上报</p>';

      var arrivalSummaryRows = kvRow('今日已到货', inv.arrivalCount != null ? inv.arrivalCount + ' 单' : '—')
        + kvRow('已下单待到货', inv.arrivalPending != null ? inv.arrivalPending + ' 单' : '—', inv.arrivalPending ? 'text-gold font-medium' : 'text-ink')
        + (inv.arrivalPendingLinkCount != null ? kvRow('实物待关联原单', inv.arrivalPendingLinkCount + ' 单', inv.arrivalPendingLinkCount ? 'text-gold font-medium' : 'text-ink') : '');
      var pendingLinks = Array.isArray(inv.arrivalPendingLinks) ? inv.arrivalPendingLinks : [];
      var pendingOrders = Array.isArray(inv.arrivalPendingOrders) ? inv.arrivalPendingOrders : [];
      var arrivalDetails = '';
      if (pendingLinks.length) {
        arrivalDetails += '<div class="mt-3 pt-2.5" style="box-shadow:inset 0 1px 0 #dddcd5;"><div class="font-label-sm text-[11px] text-muted font-medium mb-1">实物已收货 · 待关联采购单</div>'
          + pendingLinks.slice(0, 5).map(function (lk) {
            return '<div class="flex items-center justify-between gap-3 py-2.5" style="box-shadow:inset 0 -1px 0 rgba(221,220,213,.75);">'
              + '<div class="min-w-0"><div class="font-body-sm text-[12.5px] text-ink font-medium truncate">' + esc(lk.summary || lk.supplier || '实物到货') + '</div>'
              + '<div class="font-label-sm text-[11px] text-muted mt-0.5">' + esc([lk.staff, lk.date].filter(Boolean).join(' · ')) + '</div></div>'
              + '<span class="px-1.5 py-0.5 rounded-[4px] bg-gold/12 text-gold font-label-sm text-[10px] font-medium shrink-0">待关联</span></div>';
          }).join('') + '</div>';
      }
      if (pendingOrders.length) {
        arrivalDetails += '<div class="mt-3 pt-2.5" style="box-shadow:inset 0 1px 0 #dddcd5;"><div class="font-label-sm text-[11px] text-muted font-medium mb-1">已下单 · 待到货</div>'
          + pendingOrders.slice(0, 6).map(function (po) {
            var title = (po.supplier || '未填供应商') + (po.orderNo ? ' · ' + po.orderNo : '');
            var sub = [po.date, po.summary].filter(Boolean).join(' · ');
            var right = po.amountFen > 0 ? fen(po.amountFen) : '金额待补';
            if (po.orderNo) {
              return linkRow('01e1-报货单详情-手机.html?doc=' + encodeURIComponent(po.orderNo) + '&date=' + encodeURIComponent(po.date || date),
                title, sub, right, po.amountFen > 0 ? 'text-ink' : 'text-muted');
            }
            return '<div class="flex items-center justify-between gap-3 py-2.5" style="box-shadow:inset 0 -1px 0 rgba(221,220,213,.75);">'
              + '<div class="min-w-0"><div class="font-body-sm text-[12.5px] text-ink font-medium truncate">' + esc(title) + '</div>'
              + '<div class="font-label-sm text-[11px] text-muted mt-0.5 truncate">' + esc(sub) + '</div></div>'
              + '<span class="font-label-sm text-[11px] text-muted shrink-0">' + esc(right) + '</span></div>';
          }).join('') + '</div>';
      }
      var arrivalMeta = inv.arrivalPendingLinkCount != null
        ? ('待到货 ' + (inv.arrivalPending || 0) + ' · 待关联 ' + inv.arrivalPendingLinkCount)
        : '今日';
      return stocked + urgentCard + detailCard('缺货上报', '近 7 天', shortageBody)
        + detailCard('到货与待关联', arrivalMeta, arrivalSummaryRows + arrivalDetails);
    }
    function spendBody() {
      var c = current();
      var items = c.items;
      var t = c.today;
      // 采购 tab 先把「今天买了什么」说清楚，再往下才是本月流水。
      var todayCard = detailCard(isToday ? '今日采购' : '当日采购', t.orders != null ? t.orders + ' 单' : '—',
        kvRow('采购金额', t.amountFen != null ? fen(t.amountFen) : '金额未录入')
        + kvRow('采购品项', (t.lineNames && t.lineNames.length) ? t.lineNames.join('、') : (t.orders === 0 ? '今日暂无报货单' : '—'), (t.lineNames && t.lineNames.length) ? 'text-ink' : 'text-muted')
        + (t.unpricedOrders ? kvRow('待补金额', t.unpricedOrders + ' 单', 'text-risk') : ''));
      var list = items.length ? items.map(function (it) {
        var right = it.amountFen > 0 ? fen(it.amountFen) : '金额未录入';
        var key = it.orderNo || it.recordId;
        if (!key) {
          return '<div class="flex items-center justify-between gap-3 py-3" style="box-shadow:inset 0 -1px 0 #dddcd5;">'
            + '<div class="min-w-0"><div class="font-body-sm text-body-sm text-ink font-medium truncate">' + esc(it.supplier || '未填供应商') + '</div>'
            + '<div class="font-label-sm text-[11px] text-muted mt-0.5 truncate">' + esc([it.date, it.status, it.channel].filter(function (x) { return x; }).join(' · ')) + '</div></div>'
            + '<div class="shrink-0 font-label-sm text-[11px] ' + (it.amountFen > 0 ? 'text-ink' : 'text-muted') + ' font-medium">' + esc(right) + '</div></div>';
        }
        return linkRow('01e1-报货单详情-手机.html?doc=' + encodeURIComponent(key) + '&date=' + encodeURIComponent(it.date || date),
          (it.supplier || '未填供应商') + (it.orderNo ? ' · ' + it.orderNo : ''),
          [it.date, it.status, it.channel].filter(function (x) { return x; }).join(' · '),
          right, it.amountFen > 0 ? 'text-ink' : 'text-muted');
      }).join('') : '<p class="py-2 font-label-sm text-[11.5px] text-muted">本月暂无采购单</p>';
      return todayCard + detailCard('本月采购单', items.length + ' 单', list);
    }
    function paint() {
      var c = current();
      var curTab = box._whTab || tab;
      updatedAt = nowHM();
      var hero = detailHero(Number(date.slice(5, 7)) + '月采购', c.purchase.monthAmountFen != null ? fen(c.purchase.monthAmountFen) : '—',
        '近 7 天 ' + (c.purchase.weekAmountFen != null ? fen(c.purchase.weekAmountFen) : '—') + ' · 待确认 ' + (c.purchase.pending != null ? c.purchase.pending : '—') + ' 单', null, null);
      var whSegIdx = curTab === 'spend' ? 1 : 0;
      var whSeg = '<div class="seg-capsule seg-2 w-full" role="tablist" style="--seg-idx:' + whSegIdx + '">'
        + '<span class="seg-thumb" aria-hidden="true"></span>'
        + '<button type="button" role="tab" data-wh-tab="stock" aria-selected="' + (curTab !== 'spend' ? 'true' : 'false') + '" class="seg-btn' + (curTab !== 'spend' ? ' is-active' : '') + '">商品库存</button>'
        + '<button type="button" role="tab" data-wh-tab="spend" aria-selected="' + (curTab === 'spend' ? 'true' : 'false') + '" class="seg-btn' + (curTab === 'spend' ? ' is-active' : '') + '">采购花费 ' + c.items.length + '</button>'
        + '</div>';
      box.innerHTML = hero + statsCard() + whSeg + (curTab === 'spend' ? spendBody() : stockBody());
    }

    // 今日销售单独取，走轻量趋势接口；慢一点回来就后补，不拖住仓库首屏。
    function matchesTrendDate(pt, isoDate) {
      if (!pt || !isoDate) return false;
      var raw = String(pt.date || pt.business_date || pt.label || '').trim();
      if (!raw) return false;
      if (raw === isoDate || raw.slice(0, 10) === isoDate) return true;
      var mm = Number(isoDate.slice(5, 7));
      var dd = Number(isoDate.slice(8, 10));
      var parts = raw.replace(/[/.年月日\s]+/g, '-').replace(/^-+|-+$/g, '').split('-').filter(Boolean);
      if (parts.length === 2) return Number(parts[0]) === mm && Number(parts[1]) === dd;
      if (parts.length === 3) return parts[0] === isoDate.slice(0, 4) && Number(parts[1]) === mm && Number(parts[2]) === dd;
      return false;
    }
    function extractTodayRevenue(j) {
      if (!j || j.code !== 0 || !j.data || !Array.isArray(j.data.points)) return null;
      var hit = j.data.points.filter(function (pt) { return matchesTrendDate(pt, date); })[0];
      if (!hit) return null;
      return hit.revenue != null ? hit.revenue : (hit.value != null ? hit.value : null);
    }
    function fetchTodayRevenue() {
      var url = API + '/owner/v1/owner/metrics/revenue-trend?date=' + encodeURIComponent(date) + '&range=day';
      return jsonOrNull(url).then(function (j) {
        return extractTodayRevenue(j);
      });
    }

    var cachedTrend = swrRead(API + '/owner/v1/owner/metrics/revenue-trend?date=' + encodeURIComponent(date) + '&range=day');
    var cachedDailyRev = swrRead(API + '/owner/v1/owner/dashboard/daily?date=' + encodeURIComponent(date));
    var cachedRevVal = extractTodayRevenue(cachedTrend);
    if (cachedRevVal == null && cachedDailyRev && cachedDailyRev.code === 0 && cachedDailyRev.data && cachedDailyRev.data.kpis && cachedDailyRev.data.kpis.revenue != null) {
      cachedRevVal = cachedDailyRev.data.kpis.revenue;
    }
    if (cachedRevVal != null) todayRevenue = cachedRevVal;

    box._whPaint = paint;
    paint();
    if (box.getAttribute('data-wh-bound') !== '1') {
      box.setAttribute('data-wh-bound', '1');
      box.addEventListener('click', function (e) {
        var btn = e.target.closest('[data-wh-tab]');
        if (!btn) return;
        box._whTab = btn.getAttribute('data-wh-tab');
        var url = new URL(location.href);
        url.searchParams.set('t', box._whTab);
        history.replaceState(null, '', url.pathname.split('/').pop() + url.search);
        if (typeof box._whPaint === 'function') box._whPaint();
      });
    }

    if (usedCache) {
      fetchStore(date).then(function (pl) {
        var d = pl && pl.code === 0 && pl.data;
        if (!d || !document.body.contains(box)) return;
        data = d;
        paint();
      });
    }

    fetchTodayRevenue().then(function (v) {
      if (v == null) return;
      todayRevenue = v;
      paint();
    });

    // 实时：页面可见时每分钟重拉采购与销售，切回前台也立即刷新。
    async function refreshAll() {
      if (!document.body.contains(box)) return;
      var pl = await fetchStore(date);
      var d = pl && pl.code === 0 && pl.data;
      if (d) data = d;
      var rev = await fetchTodayRevenue();
      if (rev != null) todayRevenue = rev;
      paint();
    }
    whRefresh = refreshAll;
    if (whRefreshTimer) clearInterval(whRefreshTimer);
    whRefreshTimer = setInterval(function () {
      if (!document.hidden) refreshAll();
    }, 60 * 1000);
    if (!whVisibilityBound) {
      whVisibilityBound = true;
      document.addEventListener('visibilitychange', function () {
        if (!document.hidden && whRefresh) whRefresh();
      });
    }
  }

  /* ---------- 门店应用入口 ---------- */
  // 这里只放给老板查看用的入口，员工打卡、报货走店长端和飞书工作台，不经过老板端。
  // 卫生巡检、采购台账沿用旧老板端的链接；财务已迁入 4.0（01g-财务总览）。页面里用 <section data-apps="…"> 占位。
  // 地址是站点根路径：只在挂在线上子路径时显示（本地根路径联调时这些服务不存在）。
  var APPS = {
    store: [
      ['/owner/clean/', '卫生巡检', 'cleaning_services'],
      ['/caigou/', '采购台账', 'inventory']
    ]
  };
  function mountApps() {
    var box = document.querySelector('[data-apps]');
    if (!box || !API) return;
    var apps = APPS[box.getAttribute('data-apps')] || [];
    if (!apps.length) return;
    box.className = 'rounded-[24px] p-5 bg-paper';
    box.style.boxShadow = '0 0 0 1px #dddcd5, 0 8px 24px -6px rgba(26,34,56,0.04)';
    box.innerHTML = '<h2 class="font-title-md text-title-md font-semibold text-ink mb-3">门店应用</h2>'
      + '<div class="flex gap-2.5 overflow-x-auto -mx-5 px-5 pb-1 snap-x snap-mandatory" style="scrollbar-width:none;-webkit-overflow-scrolling:touch">'
      + apps.map(function (a) {
        return '<a href="' + a[0] + '" class="snap-start shrink-0 w-[112px] rounded-[18px] bg-cream/70 p-3 active:scale-[0.98] transition-transform tap">'
          + '<span class="w-9 h-9 rounded-full bg-white/80 flex items-center justify-center"><span class="material-symbols-outlined text-[20px] text-ink">' + a[2] + '</span></span>'
          + '<span class="block font-label-md text-[13px] font-medium text-ink mt-2.5">' + a[1] + '</span></a>';
      }).join('') + '</div>';
  }

  // ===== 02g 商品分析 =====
  var pmState = { range: 'day', rank: 'revenue', query: '', date: '', data: null };
  var pmToken = 0;

  function pmNumber(value) {
    var n = Number(value);
    if (!isFinite(n)) return '—';
    return Number.isInteger(n) ? String(n) : String(Math.round(n * 10) / 10);
  }

  function pmDateRange(range, date) {
    var today = todayStoreDate();
    if (range === 'week') {
      var day = parseDate(date);
      var monday = new Date(day.getFullYear(), day.getMonth(), day.getDate() - ((day.getDay() + 6) % 7));
      var sunday = new Date(monday.getFullYear(), monday.getMonth(), monday.getDate() + 6);
      var weekEnd = fmtDate(sunday);
      return { start: fmtDate(monday), end: weekEnd > today ? today : weekEnd };
    }
    if (range === 'month') {
      var year = Number(date.slice(0, 4));
      var month = Number(date.slice(5, 7));
      var monthEnd = fmtDate(new Date(year, month, 0));
      return { start: date.slice(0, 7) + '-01', end: monthEnd > today ? today : monthEnd };
    }
    return { start: date, end: date };
  }

  function pmPaintRange() {
    var box = q('pm-range');
    if (!box) return;
    var btns = box.querySelectorAll('[data-range]');
    var index = 0;
    for (var i = 0; i < btns.length; i += 1) {
      var on = btns[i].getAttribute('data-range') === pmState.range;
      if (on) {
        index = i;
        btns[i].setAttribute('data-on', 'true');
      } else {
        btns[i].removeAttribute('data-on');
      }
    }
    var thumb = box.querySelector('.pm-seg-thumb');
    if (thumb) thumb.style.transform = 'translateX(' + (index * 100) + '%)';
  }

  function pmPaintRank() {
    var box = q('pm-sort');
    if (!box) return;
    var btns = box.querySelectorAll('[data-rank]');
    for (var i = 0; i < btns.length; i += 1) {
      var on = btns[i].getAttribute('data-rank') === pmState.rank;
      btns[i].className = 'px-2 py-0.5 rounded-full font-label-sm text-[10.5px] font-medium whitespace-nowrap ' + (on ? 'bg-ink text-paper' : 'bg-cream text-muted');
    }
  }

  function pmPaintSummary(data) {
    var totals = data.totals || {};
    var coverage = data.coverage || {};
    set('pm-revenue', fen(totals.revenueFen));
    set('pm-qty', totals.quantity == null ? '—' : pmNumber(totals.quantity) + ' 件');
    set('pm-returned', fen(totals.returnedFen));
    set('pm-discount', fen(totals.discountFen));
    set('pm-matched', coverage.matchedRows == null ? '—' : coverage.matchedRows + '/' + coverage.reportRows + ' 款');
    var range = pmDateRange(pmState.range, pmState.date);
    var label = pmState.range === 'week' ? '本周' : pmState.range === 'month' ? '本月' : '单日';
    var days = pmState.range !== 'day' && coverage.coveredDays != null && coverage.expectedDays != null
      ? ' · ' + coverage.coveredDays + '/' + coverage.expectedDays + ' 天'
      : '';
    set('pm-range-text', label + ' ' + range.start.slice(5).replace('-', '.') + '–' + range.end.slice(5).replace('-', '.') + days);
  }

  var PM_CAT_COLOR = { coffee: '#7a5c3e', tea: '#3f6254', food: '#a8874a', evening: '#9b4b38', other: '#bdb8ac' };
  var PM_DONUT_R = 40;
  var PM_DONUT_C = 2 * Math.PI * PM_DONUT_R;

  function pmPaintCategories(categories) {
    var box = q('pm-categories');
    if (!box) return;
    if (!categories.length) {
      box.innerHTML = '<div class="py-2 font-label-sm text-[12px] text-muted">暂无商品数据</div>';
      return;
    }
    var offset = 0;
    var arcs = categories.map(function (item) {
      var share = item.sharePct == null ? 0 : Math.max(0, item.sharePct);
      if (!share) return '';
      var len = Math.max(1, share / 100 * PM_DONUT_C - 2.5);
      var arc = '<circle cx="50" cy="50" r="' + PM_DONUT_R + '" fill="none" stroke="' + (PM_CAT_COLOR[item.key] || '#c9c4b8')
        + '" stroke-width="9" stroke-linecap="round" stroke-dasharray="' + len + ' ' + (PM_DONUT_C - len)
        + '" stroke-dashoffset="' + (-offset) + '"/>';
      offset += share / 100 * PM_DONUT_C;
      return arc;
    }).join('');
    var top = categories[0];
    var legend = categories.map(function (item) {
      return '<div class="flex items-center gap-2">'
        + '<span class="w-[7px] h-[7px] rounded-full shrink-0" style="background:' + (PM_CAT_COLOR[item.key] || '#c9c4b8') + '"></span>'
        + '<span class="flex-1 min-w-0 truncate font-label-sm text-[11.5px] text-ink">' + esc(item.label) + '</span>'
        + '<span class="font-headline text-[11.5px] font-semibold text-ink shrink-0" style="font-variant-numeric: tabular-nums;">' + (item.sharePct == null ? '—' : item.sharePct + '%') + '</span>'
        + '</div>';
    }).join('');
    box.innerHTML = '<div class="flex items-center gap-4">'
      + '<div class="relative w-[104px] h-[104px] shrink-0">'
      + '<svg class="pm-donut w-full h-full" viewBox="0 0 100 100" style="transform:rotate(-90deg)">'
      + '<circle cx="50" cy="50" r="' + PM_DONUT_R + '" fill="none" stroke="#eeece5" stroke-width="9"/>' + arcs + '</svg>'
      + '<div class="absolute inset-0 flex flex-col items-center justify-center">'
      + '<span class="font-label-sm text-[9.5px] text-muted leading-none">第一品类</span>'
      + '<span class="font-headline text-[14px] font-semibold text-ink mt-1 leading-none">' + esc(top.label) + '</span>'
      + '<span class="font-label-sm text-[10px] text-gold mt-1 leading-none" style="font-variant-numeric: tabular-nums;">' + (top.sharePct == null ? '—' : top.sharePct + '%') + '</span>'
      + '</div></div>'
      + '<div class="flex-1 min-w-0 space-y-[9px]">' + legend + '</div>'
      + '</div>';
  }

  function pmPaintSeries(categories) {
    var box = q('pm-series');
    if (!box) return;
    if (!categories.some(function (item) { return item.series && item.series.length; })) {
      box.classList.remove('grid-cols-2');
      box.innerHTML = '<div class="col-span-2 rounded-xl bg-cream/70 px-3 py-2.5 font-label-sm text-[10.5px] text-muted">实时 POS 未提供系列，按 5 大类汇总。</div>';
      return;
    }
    box.classList.add('grid-cols-2');
    box.innerHTML = categories.map(function (item) {
      var text = (item.series || []).slice(0, 4).map(function (series) {
        return esc(series.label) + ' ' + yuan0(series.revenueFen);
      }).join(' · ');
      return '<div class="rounded-xl bg-cream/70 px-3 py-2.5 min-w-0">'
        + '<div class="font-label-sm text-[11px] text-ink font-semibold">' + esc(item.label) + '</div>'
        + '<div class="font-label-sm text-[10.5px] text-muted leading-[1.65] mt-0.5">' + (text || '—') + '</div></div>';
    }).join('');
  }

  function pmRowHtml(row, index, ctx) {
    var unit = row.unit || '件';
    var value = Number(ctx && ctx.key ? row[ctx.key] : row.revenueFen) || 0;
    var share = ctx && ctx.total > 0 ? Math.round(value / ctx.total * 1000) / 10 : null;
    var shareLabel = row.revenueFen < 0 ? '退货' : '占比 ' + (share == null ? '—' : share + '%');
    var barW = ctx && ctx.max > 0 ? Math.max(2, Math.round(value / ctx.max * 100)) : 0;
    var top3 = index < 3;
    var rank = ('0' + (index + 1)).slice(-2);
    var margin = row.marginPct == null
      ? '<span class="font-label-sm text-[10.5px] text-gold shrink-0">未核成本</span>'
      : '<span class="font-label-sm text-[10.5px] text-muted shrink-0" style="font-variant-numeric: tabular-nums;">毛利 ' + row.marginPct + '%</span>';
    var detailRow = function (label, text) {
      return '<div class="flex items-baseline justify-between gap-2">'
        + '<span class="font-label-sm text-[10.5px] text-muted">' + label + '</span>'
        + '<span class="font-label-sm text-[11px] text-ink font-medium" style="font-variant-numeric: tabular-nums;">' + text + '</span>'
        + '</div>';
    };
    var detail = detailRow('折前均价', fen(row.listPriceFen))
      + detailRow('折后均价', fen(row.unitPriceFen))
      + detailRow('优惠', fen(row.discountFen))
      + (row.returnedQuantity > 0 ? detailRow('退菜', pmNumber(row.returnedQuantity)) : '')
      + (row.giftQuantity > 0 ? detailRow('赠菜', pmNumber(row.giftQuantity)) : '')
      + '<div class="col-span-2 flex items-center gap-1.5 pt-0.5">'
      + (row.costFen == null
        ? '<span class="w-1.5 h-1.5 rounded-full bg-gold"></span><span class="font-label-sm text-[10.5px] text-gold">未核成本</span>'
        : '<span class="w-1.5 h-1.5 rounded-full bg-green"></span><span class="font-label-sm text-[10.5px] text-muted">已核成本 · 单份 ' + fen(row.unitCostFen) + '</span>')
      + '</div>';
    return '<details class="pm-row border-t border-line/70" style="animation-delay:' + (index * 24) + 'ms">'
      + '<summary class="flex items-start gap-3 py-3.5 row-press">'
      + '<span class="w-6 shrink-0 pt-px font-headline text-[10.5px] font-semibold leading-[18px]" style="font-variant-numeric: tabular-nums;color:' + (top3 ? '#a8874a' : '#a9a79f') + '">' + rank + '</span>'
      + '<div class="flex-1 min-w-0">'
      + '<div class="flex items-baseline justify-between gap-2">'
      + '<span class="font-body-md text-[13.5px] text-ink font-medium truncate">' + esc(row.name) + '</span>'
      + '<span class="font-headline text-[13.5px] text-ink font-semibold shrink-0" style="font-variant-numeric: tabular-nums;">' + fen(row.revenueFen) + '</span>'
      + '</div>'
      + '<div class="flex items-center gap-1.5 mt-1.5">'
      + '<span class="px-1.5 py-px rounded-[4px] bg-cream font-label-sm text-[9.5px] text-muted shrink-0">' + esc(row.categoryLabel || '其他') + '</span>'
      + '<span class="font-label-sm text-[10.5px] text-muted shrink-0" style="font-variant-numeric: tabular-nums;">' + pmNumber(row.quantity) + ' ' + esc(unit) + '</span>'
      + margin
      + '<span class="ml-auto font-label-sm text-[10px] text-muted shrink-0" style="font-variant-numeric: tabular-nums;">' + shareLabel + '</span>'
      + '<span class="material-symbols-outlined text-[15px] text-muted shrink-0 chev">expand_more</span>'
      + '</div>'
      + '<div class="mt-2 h-[3px] rounded-full overflow-hidden" style="background:#e9e6de">'
      + '<div class="h-full rounded-full" style="width:' + barW + '%;background:' + (top3 ? 'linear-gradient(90deg,#c9a86b,#a8874a)' : 'rgba(26,34,56,.22)') + '"></div>'
      + '</div></div></summary>'
      + '<div class="ml-9 mb-3 mt-0.5 rounded-2xl bg-cream/70 px-3 py-2.5 grid grid-cols-2 gap-x-3 gap-y-1.5">' + detail + '</div>'
      + '</details>';
  }

  function pmPaintList() {
    var box = q('pm-list');
    if (!box || !pmState.data) return;
    var items = (pmState.data.items || []).slice();
    var key = pmState.rank === 'qty' ? 'quantity' : pmState.rank === 'discount' ? 'discountFen' : 'revenueFen';
    if (pmState.query) {
      items = items.filter(function (item) { return String(item.name || '').toLowerCase().indexOf(pmState.query) >= 0; });
    }
    items.sort(function (a, b) { return (Number(b[key]) || 0) - (Number(a[key]) || 0) || (b.revenueFen - a.revenueFen); });
    // 列表默认只渲染前 50 条；退货行收入为负会排到末尾，单独补进来，避免被截断隐藏。
    pmState.totalCount = items.length;
    var shown = items.slice(0, 50);
    var trimmedReturns = items.slice(50).filter(function (item) { return Number(item.revenueFen) < 0; });
    items = shown.concat(trimmedReturns);
    pmState.shownCount = items.length;
    if (!items.length) {
      box.innerHTML = '<div class="py-6 text-center font-label-sm text-[11.5px] text-muted">没有匹配的商品</div>';
      return;
    }
    var max = 0;
    var total = 0;
    for (var i = 0; i < items.length; i += 1) {
      var v = Number(items[i][key]) || 0;
      if (v > max) max = v;
      total += v;
    }
    var html = '';
    for (var j = 0; j < items.length; j += 1) html += pmRowHtml(items[j], j, { key: key, max: max, total: total });
    box.innerHTML = html;
    pmPaintCoverage(pmState.data);
  }

  function pmPaintInsight(data) {
    var el = q('pm-insight');
    if (!el) return;
    var items = data.items || [];
    var total = (data.totals || {}).revenueFen || 0;
    if (!items.length || !total) {
      el.textContent = '这个区间还没有商品销售明细。';
      return;
    }
    var top = items[0];
    var topShare = Math.round((top.revenueFen / total) * 1000) / 10;
    var topCat = (data.categories || [])[0];
    var first = top.name + ' 贡献 ' + topShare + '% 实收' + (topCat ? '，' + topCat.label + '占 ' + (topCat.sharePct == null ? '—' : topCat.sharePct + '%') : '') + '。';
    var withCost = items.filter(function (item) { return item.marginPct != null; }).slice(0, 10);
    var low = withCost.slice().sort(function (a, b) { return a.marginPct - b.marginPct; })[0];
    var coverage = data.coverage || {};
    var second = low
      ? low.name + ' 毛利率 ' + low.marginPct + '%，是前十里最低的。'
      : '成本匹配 ' + coverage.matchedRows + '/' + coverage.reportRows + ' 款，其余未核成本。';
    el.textContent = first + second;
  }

  function pmPaintCoverage(data) {
    var coverage = data.coverage || {};
    var days = coverage.coveredDays != null && coverage.expectedDays != null
      ? '覆盖 ' + coverage.coveredDays + '/' + coverage.expectedDays + ' 天 · '
      : '';
    set('pm-coverage', days
      + '商品明细 ' + (coverage.sourceItems == null ? '—' : coverage.sourceItems) + ' 行，已核成本 '
      + (coverage.matchedRows == null ? '—' : coverage.matchedRows) + '/' + (coverage.reportRows == null ? '—' : coverage.reportRows) + ' 款'
      + (pmState.totalCount != null && pmState.shownCount != null
        ? ' · 列表 ' + pmState.shownCount + '/' + pmState.totalCount + ' 条'
        : ''));
  }

  function pmEmpty(message) {
    pmState.data = null;
    set('pm-revenue', '—');
    set('pm-qty', '—');
    set('pm-returned', '—');
    set('pm-discount', '—');
    set('pm-matched', '—');
    pmPaintCategories([]);
    pmPaintSeries([]);
    var list = q('pm-list');
    if (list) list.innerHTML = '<div class="py-3 font-label-sm text-[11.5px] text-muted">' + esc(message) + '</div>';
    set('pm-insight', message);
    set('pm-coverage', '—');
  }

  function pmSkeleton() {
    var rows = '';
    for (var i = 0; i < 5; i += 1) {
      rows += '<div class="flex items-start gap-3 py-3.5 border-t border-line/70">'
        + '<span class="w-6 h-2.5 rounded bg-ink/10 animate-pulse"></span>'
        + '<div class="flex-1 min-w-0">'
        + '<div class="h-3 rounded bg-ink/10 animate-pulse" style="width:' + (58 + i * 7) + '%"></div>'
        + '<div class="h-2.5 rounded bg-ink/5 animate-pulse mt-2.5" style="width:' + (34 + i * 6) + '%"></div>'
        + '</div>'
        + '<span class="w-12 h-3 rounded bg-ink/10 animate-pulse"></span>'
        + '</div>';
    }
    return rows;
  }

  function loadProductMix() {
    if (!q('pm-body')) return;
    var range = pmDateRange(pmState.range, pmState.date);
    var token = ++pmToken;
    var url = API + '/owner/v1/owner/metrics/product-mix?start=' + encodeURIComponent(range.start)
      + '&end=' + encodeURIComponent(range.end) + '&rank=revenue&limit=500';
    var applyProductMix = function (data) {
      pmState.data = data;
      pmPaintSummary(data);
      pmPaintCategories(data.categories || []);
      pmPaintSeries(data.categories || []);
      pmPaintList();
      pmPaintInsight(data);
      pmPaintCoverage(data);
    };
    var cached = swrRead(url);
    var hadCache = Boolean(cached && cached.code === 0 && cached.data);
    if (hadCache) {
      applyProductMix(cached.data);
    } else {
      var list = q('pm-list');
      if (list) list.innerHTML = pmSkeleton();
      set('pm-insight', '正在读取商品明细…');
    }
    fetchJsonWithTimeout(url, 12000)
      .then(function (payload) {
        if (token !== pmToken) return;
        var data = payload && payload.code === 0 ? (payload.data || null) : null;
        if (!data) {
          if (!hadCache) pmEmpty('商品数据暂不可用');
          return;
        }
        applyProductMix(data);
      })
      .catch(function () {
        if (token !== pmToken) return;
        if (!hadCache) pmEmpty('商品数据暂不可用');
      });
  }

  function initProductMix() {
    pmState.date = storeDate();
    pmState.range = 'day';
    pmState.rank = 'revenue';
    pmState.query = '';
    paintDateLabels(pmState.date);
    initDatePicker(function (date) {
      pmState.date = date;
      loadProductMix();
    });
    var rangeBox = q('pm-range');
    if (rangeBox) rangeBox.addEventListener('click', function (event) {
      var btn = event.target.closest('[data-range]');
      if (!btn) return;
      pmState.range = btn.getAttribute('data-range');
      pmPaintRange();
      loadProductMix();
    });
    var sortBox = q('pm-sort');
    if (sortBox) sortBox.addEventListener('click', function (event) {
      var btn = event.target.closest('[data-rank]');
      if (!btn) return;
      pmState.rank = btn.getAttribute('data-rank');
      pmPaintRank();
      pmPaintList();
    });
    var search = q('pm-search');
    if (search) search.addEventListener('input', function () {
      pmState.query = String(search.value || '').trim().toLowerCase();
      pmPaintList();
    });
    pmPaintRange();
    pmPaintRank();
    loadProductMix();
  }

  var prefetchInFlight = typeof Set === 'function' ? new Set() : null;
  function warmPrefetchTarget(t) {
    if (!t || !t.key || !t.url) return;
    if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
    if (swrAgeMs(t.key) <= (t.minAgeMs || 60000)) return;
    if (prefetchInFlight && prefetchInFlight.has(t.key)) return;
    if (prefetchInFlight) prefetchInFlight.add(t.key);
    var headers = (t.kind === 'blackboard' || t.kind === 'cal-plans' || t.kind === 'cal-pending')
      ? { Accept: 'application/json', 'X-TOS-Read': '1' }
      : { Accept: 'application/json' };
    fetch(t.url, { headers: headers })
      .then(function (r) { return r.ok ? r.json() : null; })
      .then(function (body) {
        if (!body) return;
        if (t.kind === 'blackboard') {
          if (Array.isArray(body.items)) swrWrite(t.key, body);
        } else if (t.kind === 'cal-plans') {
          swrWrite(t.key, {
            activities: Array.isArray(body.activities) ? body.activities : [],
            tasks: Array.isArray(body.tasks) ? body.tasks : [],
            synced_at: body.synced_at || null,
            offline: false,
          });
        } else if (t.kind === 'cal-pending') {
          if (Array.isArray(body.proposals)) swrWrite(t.key, body.proposals);
        } else if (body.code === 0) {
          swrWrite(t.key, body);
        }
      })
      .catch(function () {})
      .then(function () {
        if (prefetchInFlight) prefetchInFlight.delete(t.key);
      });
  }

  var siblingPrefetched = false;
  function scheduleSiblingPrefetch() {
    if (siblingPrefetched) return;
    siblingPrefetched = true;
    var run = function () {
      if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
      if (typeof document !== 'undefined' && document.hidden) return;
      var today = todayStoreDate();
      var qDate = encodeURIComponent(today);
      var lang = window.TOS_LANG === 'en' ? 'en' : 'zh';
      var wbBase = (window.TOSPlan && window.TOSPlan.apiBase)
        || (API + '/api/owner-workbench');
      var targets = [
        { key: API + '/owner/v1/owner/dashboard/daily?date=' + qDate, url: API + '/owner/v1/owner/dashboard/daily?date=' + qDate, kind: 'api' },
        { key: API + '/owner/v1/owner/store/today?date=' + qDate, url: API + '/owner/v1/owner/store/today?date=' + qDate, kind: 'api' },
        { key: API + '/owner/v1/owner/operations/today?date=' + qDate, url: API + '/owner/v1/owner/operations/today?date=' + qDate, kind: 'api' },
        { key: API + '/owner/v1/owner/operations/groupon?date=' + qDate, url: API + '/owner/v1/owner/operations/groupon?date=' + qDate, kind: 'api' },
        { key: API + '/owner/v1/owner/operations/groupon?date=' + qDate + '&range=month', url: API + '/owner/v1/owner/operations/groupon?date=' + qDate + '&range=month', kind: 'api' },
        { key: API + '/owner/v1/owner/metrics/channels?date=' + qDate + '&range=month', url: API + '/owner/v1/owner/metrics/channels?date=' + qDate + '&range=month', kind: 'api' },
        { key: API + '/owner/v1/owner/metrics/channels?date=' + qDate + '&range=6m', url: API + '/owner/v1/owner/metrics/channels?date=' + qDate + '&range=6m', kind: 'api' },
        { key: API + '/owner/v1/owner/metrics/rhythm?date=' + qDate, url: API + '/owner/v1/owner/metrics/rhythm?date=' + qDate, kind: 'api' },
        { key: API + '/owner/v1/owner/finance/monthly-v2', url: API + '/owner/v1/owner/finance/monthly-v2', kind: 'api' },
        { key: API + '/owner/v1/owner/market/latest', url: API + '/owner/v1/owner/market/latest', kind: 'api' },
        { key: API + '/owner/v1/owner/social/latest', url: API + '/owner/v1/owner/social/latest', kind: 'api' },
        { key: API + '/owner/v1/owner/social/instagram', url: API + '/owner/v1/owner/social/instagram', kind: 'api' },
        { key: API + '/owner/v1/owner/miniprogram/overview?start_date=' + encodeURIComponent(today.slice(0, 7) + '-01') + '&end_date=' + qDate, url: API + '/owner/v1/owner/miniprogram/overview?start_date=' + encodeURIComponent(today.slice(0, 7) + '-01') + '&end_date=' + qDate, kind: 'api' },
        { key: 'blackboard:' + today + ':' + lang, url: wbBase + '/blackboard?date=' + qDate + '&lang=' + encodeURIComponent(lang), kind: 'blackboard', minAgeMs: 300000 },
        { key: 'cal:plans', url: wbBase + '/plans', kind: 'cal-plans' },
        { key: 'cal:pending', url: wbBase + '/proposals', kind: 'cal-pending' }
      ];
      targets.forEach(warmPrefetchTarget);
    };
    if (typeof window.requestIdleCallback === 'function') {
      window.requestIdleCallback(run, { timeout: 1500 });
    } else {
      setTimeout(run, 600);
    }
  }

  var linkIntentBound = false;
  function targetsForLinkHref(rawHref) {
    if (!rawHref) return [];
    var parsed;
    try { parsed = new URL(rawHref, location.href); } catch (e) { return []; }
    var file = decodeURIComponent(parsed.pathname.split('/').pop() || '');
    var mCode = /^(\d{2}[a-z0-9]*)-/i.exec(file);
    if (!mCode) return [];
    var code = mCode[1].toLowerCase();
    var sp = parsed.searchParams;
    var date = sp.get('date') || storeDate();
    var qDate = encodeURIComponent(date);
    var wbBase = (window.TOSPlan && window.TOSPlan.apiBase)
      || (API + '/api/owner-workbench');
    var api = function (path) {
      var u = API + '/owner/v1/owner/' + path;
      return { key: u, url: u, kind: 'api' };
    };
    if (code === '01a') {
      var m = sp.get('m') || 'revenue';
      if (sp.get('p') === 'month') {
        if (m === 'aov' || m === 'orders') return [api('metrics/revenue-trend?date=' + qDate + '&range=month')];
        return [api('finance/monthly')];
      }
      var list = [api('dashboard/daily?date=' + qDate), api('metrics/guests?date=' + qDate)];
      if (m === 'revenue') {
        list.push(api('metrics/rhythm?date=' + qDate), api('metrics/channels?date=' + qDate + '&range=day'), api('metrics/revenue-trend?date=' + qDate + '&range=day'), api('insights/daily?date=' + qDate));
      } else if (m === 'margin') {
        list.push(api('metrics/margin?date=' + qDate + '&days=14'));
      } else if (m === 'orders' || m === 'aov') {
        list.push(api('metrics/channels?date=' + qDate + '&range=day'), api('metrics/revenue-trend?date=' + qDate + '&range=day'), api('orders?date=' + qDate + '&limit=100'));
      }
      return list;
    }
    if (code === '01a1') return [api('orders?date=' + qDate + '&limit=100'), api('dashboard/daily?date=' + qDate)];
    if (code === '01b' || code === '01b1') return [api('metrics/rhythm?date=' + qDate)];
    if (code === '01c') return [api('metrics/channels?date=' + qDate + '&range=day')];
    if (code === '01c1') {
      var chRange = sp.get('p') === 'month' ? 'month' : 'day';
      return [api('metrics/channels?date=' + qDate + '&range=' + chRange)];
    }
    if (code === '01d' || code === '01d1') {
      return [
        api('metrics/channels?date=' + qDate + '&range=month'),
        api('metrics/channels?date=' + qDate + '&range=6m'),
        api('operations/groupon?date=' + qDate + '&range=month')
      ];
    }
    if (code === '01e') return [api('store/today?date=' + qDate), api('operations/today?date=' + qDate)];
    if (code === '01e1') {
      var doc = sp.get('doc');
      return doc ? [api('store/purchase-detail?doc=' + encodeURIComponent(doc) + '&date=' + qDate)] : [api('store/today?date=' + qDate)];
    }
    if (code === '01f1') return [api('finance/monthly-v2')];
    if (code === '01g') return [api('finance/monthly-v2')];
    if (code === '02a' || code === '02b' || code === '02b1' || code === '02c' || code === '02c1' || code === '02d') {
      return [api('store/today?date=' + qDate)];
    }
    if (code === '02a1') {
      var person = sp.get('p');
      var out = [api('store/today?date=' + qDate)];
      if (person) out.push(api('store/staff?p=' + encodeURIComponent(person) + '&date=' + qDate));
      return out;
    }
    if (code === '02e') return [api('store/today?date=' + qDate), api('metrics/revenue-trend?date=' + qDate + '&range=day')];
    if (code === '02f') return [api('miniprogram/catalog')];
    if (code === '02g') return [api('metrics/product-mix?start=' + qDate + '&end=' + qDate + '&rank=revenue&limit=500')];
    if (code === '03a') {
      return [
        { key: 'cal:plans', url: wbBase + '/plans', kind: 'cal-plans' },
        { key: 'cal:pending', url: wbBase + '/proposals', kind: 'cal-pending' }
      ];
    }
    if (code === '03b') {
      return [api('miniprogram/overview?start_date=' + encodeURIComponent(date.slice(0, 7) + '-01') + '&end_date=' + qDate)];
    }
    if (code === '03c') {
      return [api('social/latest'), api('social/instagram')];
    }
    return [];
  }

  function bindLinkIntentPrefetch() {
    if (linkIntentBound || typeof document === 'undefined') return;
    linkIntentBound = true;
    var trigger = function (ev) {
      var target = ev && ev.target && ev.target.closest ? ev.target.closest('a[href*="-手机.html"]') : null;
      if (!target) return;
      var href = target.getAttribute('href');
      if (!href || href.charAt(0) === '#') return;
      targetsForLinkHref(href).forEach(warmPrefetchTarget);
    };
    document.addEventListener('pointerdown', trigger, { passive: true });
    document.addEventListener('touchstart', trigger, { passive: true });
    document.addEventListener('mouseover', trigger, { passive: true });
  }

  function boot() {
    mountApps();
    scheduleSiblingPrefetch();
    bindLinkIntentPrefetch();
    if (q('pm-body')) {
      initProductMix();
      return;
    }
    if (q('g-body')) {
      loadFinanceOverview();
      return;
    }
    if (q('pd-order-no')) {
      loadPurchaseDetail();
      return;
    }
    if (q('r-shortage-list')) {
      initDatePicker(loadRisk);
      loadRisk();
      return;
    }
    if (q('c-body')) {
      loadPlatformSummary();
      return;
    }
    if (q('c1-body')) {
      loadChannelDetail();
      window.addEventListener('owner4:channel', function () { loadChannelDetail(); });
      return;
    }
    if (q('d1-body')) {
      loadRevenueDetail();
      window.addEventListener('owner4:revchannel', function () { loadRevenueDetail(); });
      return;
    }
    if (q('b1-body')) {
      loadPeriodDetail();
      window.addEventListener('owner4:slot', function () { loadPeriodDetail(); });
      return;
    }
    if (q('f1-body')) {
      loadCostDetail();
      window.addEventListener('owner4:cost', function () { loadCostDetail(); });
      return;
    }
    if (q('e-body')) {
      loadTodoList();
      return;
    }
    if (q('a-body')) {
      loadMetricDetail();
      window.addEventListener('owner4:metric', function () { loadMetricDetail(); });
      return;
    }
    if (q('a1-body')) {
      loadTodayOrders();
      return;
    }
    if (q('a2-body')) {
      loadStaffPlan();
      return;
    }
    if (q('a21-body')) {
      loadStaffDetail();
      return;
    }
    if (q('b2-body')) {
      loadHygiene();
      return;
    }
    if (q('b21-body')) {
      loadHygienePoint();
      return;
    }
    if (q('c2-body')) {
      loadLoss();
      return;
    }
    if (q('c21-body')) {
      loadLossDetail();
      return;
    }
    if (q('e2-body')) {
      loadWarehouse();
      return;
    }
    if (q('mp-body')) {
      initMemberAnalysis();
      return;
    }
    if (q('mpc-list')) {
      initDishManager();
      return;
    }
    if (q('op-advice-list') || q('op-console-summary')) {
      initDatePicker(loadOperations);
      bindCalendarCreate();
      loadOperations();
      return;
    }
    if (q('b-hourly')) {
      initDatePicker(loadRhythm);
      loadRhythm();
      return;
    }
    if (q('d-month-total')) {
      initDatePicker(loadChannels);
      loadChannels();
      return;
    }
    if (q('kpi-revenue')) {
      initVenoComposer();
      bindVenoAssign();
      load(null);
      var loadBelowFold = function () {
        if (viewOf(null) !== 'month') loadFinance();
        if (hasHomeOpsSlot()) loadHomeOperations();
      };
      if (typeof window.requestAnimationFrame === 'function') window.requestAnimationFrame(loadBelowFold);
      else loadBelowFold();
      var attCard = document.getElementById('card-attendance');
      if (attCard) attCard.addEventListener('click', function (e) {
        if (e.target.closest('a')) return;
        loadHomeStore(storeDate(), 0, homeLoadToken);
      });
      var invCard = document.getElementById('card-inventory');
      if (invCard) invCard.addEventListener('click', function (e) {
        if (e.target.closest('a')) return;
        // 库存与采购卡片就是入口：进商品库存与采购明细。
        location.href = '02e-仓库采购-手机.html?t=stock';
      });
      window.addEventListener('owner4:date', function (e) {
        var detail = e.detail || {};
        var linkDate = detail.view === 'month' && detail.month ? detail.month + '-01' : detail.date;
        if (linkDate) syncDateLinks(linkDate);
        load(detail);
      });
      return;
    }
    if (q('s-kpi-revenue')) {
      bindTaskActions();
      bindLegacyImport();
      initDatePicker(loadStore);
      loadStore();
      return;
    }
    syncDateLinks(storeDate());
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
})();
