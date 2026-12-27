// 经营日历与「待确认」卡片的页面侧脚本。
// 数据来自本机工作台链路（5208）：/plans 读飞书经营日历与任务表，/proposals 是 Veno 生成、等老板确认的卡片。
// 链路不可达时，日历退回同源的 /owner/v1 排期（只读），待确认与确认操作不可用。
(function () {
  // 统一走同源的 /api/owner-workbench：电脑上是 5230（或 5196 的 vite 桥）转给本机 5208，手机经局域网打开也一样能用。
  // 服务器上整站挂在子路径（/owner/veno/）：接口地址跟着本脚本所在目录走，页面和接口落在同一个目录下，
  // 浏览器登录一次就够（不同目录会重复弹密码框）。脚本在 /assets/ 下，所以去掉最后一级。
  // 联调时可用 ?wb=http://127.0.0.1:5209 指到另一个工作台实例（例如假数据后端）。
  var SELF_NODE = (document.currentScript && document.currentScript.src) ? document.currentScript : document.querySelector('script[src*="owner-calendar.js"]');
  var SELF = (SELF_NODE && SELF_NODE.src) || '';
  var BASE = SELF ? new URL('.', SELF).pathname.replace(/\/?assets\/$/, '') : '';
  var SWR_NS = 'tos40.swr.v2:';
  var SWR_PREFIX = SWR_NS + 'cal:';
  var SWR_TTL_MS = 12 * 60 * 60 * 1000;
  var SWR_MAX_ENTRIES = 40;
  var SWR_MAX_BYTES = 300 * 1024;
  function swrStore() {
    try { if (window.localStorage) return window.localStorage; } catch (e) {}
    try { if (window.sessionStorage) return window.sessionStorage; } catch (e) {}
    return null;
  }
  function swrRead(key) {
    try {
      var store = swrStore();
      if (!store) return null;
      var raw = store.getItem(SWR_PREFIX + key);
      if (!raw) return null;
      var rec = JSON.parse(raw);
      if (!rec || typeof rec.ts !== 'number' || Date.now() - rec.ts > SWR_TTL_MS) return null;
      return rec.data;
    } catch (e) { return null; }
  }
  function swrPrune(store, incomingBytes) {
    var items = [];
    var total = incomingBytes || 0;
    for (var i = 0; i < store.length; i += 1) {
      var k = store.key(i);
      if (!k || k.indexOf(SWR_NS) !== 0) continue;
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
    try {
      var store = swrStore();
      if (!store) return;
      var str = JSON.stringify({ ts: Date.now(), data: data });
      if (str.length > SWR_MAX_BYTES) return;
      swrPrune(store, str.length);
      store.setItem(SWR_PREFIX + key, str);
    } catch (e) {}
  }
  function swrRemove(key) {
    try {
      var store = swrStore();
      if (store) store.removeItem(SWR_PREFIX + key);
    } catch (e) {}
  }
  var WORKBENCH = window.TOSWorkbenchBase || new URLSearchParams(location.search).get('wb') || BASE;
  var API = WORKBENCH + '/api/owner-workbench';
  var WEEK = ['日', '一', '二', '三', '四', '五', '六'];
  var CALENDAR_PAGE = '03a-经营日历-手机.html';
  var VENO_PAGE = '02-Veno工作台-手机.html';
  var ACTIVITY_TAGS = { 待采用: 'gold', 已采用: 'green', 已跳过: 'muted' };
  var TASK_TAGS = { 草稿: 'gold', 进行中: 'green', 待验收: 'green', 需补充: 'risk', 已验收: 'muted' };
  var pendingCache = null;
  var PENDING_TTL = 4000;
  var calendarRefresh = null;

  function pad2(n) { return (n < 10 ? '0' : '') + n; }
  function today() { return new Date(Date.now() + 5 * 3600e3).toISOString().slice(0, 10); }
  function esc(t) {
    return String(t == null ? '' : t).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;').replace(/>/g, '&gt;');
  }
  function noon(iso) { return new Date(iso + 'T12:00:00'); }
  function addDays(iso, n) {
    var d = noon(iso);
    d.setDate(d.getDate() + n);
    return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate());
  }
  var EN_MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  function md(iso) {
    if (!iso) return '';
    if (isEn()) return (EN_MONTHS[Number(iso.slice(5, 7)) - 1] || iso.slice(5, 7)) + ' ' + Number(iso.slice(8, 10));
    return Number(iso.slice(5, 7)) + ' 月 ' + Number(iso.slice(8, 10)) + ' 日';
  }
  function short(iso) { return iso ? Number(iso.slice(5, 7)) + '/' + Number(iso.slice(8, 10)) : ''; }
  function dayLabel(iso) { var d = noon(iso); return (d.getMonth() + 1) + '月' + d.getDate() + '日 周' + WEEK[d.getDay()]; }
  function clock(iso) {
    var d = new Date(iso);
    if (isNaN(d.getTime())) return '';
    return pad2(d.getHours()) + ':' + pad2(d.getMinutes());
  }

  /* ---------- 请求 ---------- */
  function request(path, options) {
    options = options || {};
    var headers = { 'X-TOS-Read': '1' };
    if (options.body) headers['Content-Type'] = 'application/json';
    return fetch(API + path, { method: options.method || 'GET', headers: headers, body: options.body, cache: 'no-store' })
      .then(function (res) {
        return res.json().catch(function () { return {}; }).then(function (body) {
          if (!res.ok) { var err = new Error(body.error || ('WORKBENCH_' + res.status)); err.code = body.error; err.status = res.status; throw err; }
          return body;
        });
      });
  }
  function jsonOrNull(url) {
    return fetch(url, { headers: { Accept: 'application/json' } })
      .then(function (r) { return r.ok ? r.json() : null; })
      .catch(function () { return null; });
  }

  function normalizePlans(state, offline) {
    var activities = (state.activities || []).filter(function (a) { return a.id && a.event_date; });
    var tasks = (state.tasks || []).filter(function (t) { return t.id; }).map(function (t) {
      return {
        id: t.id, title: t.title || '', owner: t.owner || '待指定', state: t.state || '草稿', due: t.due || '',
        source: t.source || '', start: t.start || '', end: t.end || '', description: t.description || '',
        participants: Array.isArray(t.participants) ? t.participants : [],
      };
    });
    return { activities: activities, tasks: tasks, synced_at: state.synced_at || '', offline: !!offline };
  }

  function loadPlans() {
    return request('/plans').then(function (state) {
      var out = normalizePlans(state, false);
      swrWrite('plans', out);
      return out;
    }, function () {
      // 链路不可达（电脑上的 5208 没启动）：退回同源的只读排期（跟着脚本目录走，线上子路径下也能到达）。
      return jsonOrNull(BASE + '/owner/v1/owner/operations/today?date=' + encodeURIComponent(today())).then(function (body) {
        var cal = body && body.code === 0 && body.data ? body.data.calendar : null;
        if (!cal) throw new Error('PLANS_UNAVAILABLE');
        var out = normalizePlans({
          synced_at: cal.syncedAt,
          activities: (cal.activities || []).map(function (a) {
            return { id: a.id, title: a.title, event_date: a.date, status: a.status, owner: a.owner || '' };
          }),
          tasks: (cal.tasks || []).map(function (t) {
            return { id: t.id, title: t.title, due: t.due, state: t.status, owner: t.owner || '' };
          }),
        }, true);
        swrWrite('plans', out);
        return out;
      });
    });
  }

  function loadPending() {
    if (pendingCache && Date.now() - pendingCache.at < PENDING_TTL) return pendingCache.promise;
    var entry = { at: Date.now(), promise: null };
    entry.promise = request('/proposals').then(function (body) {
      var list = body.proposals || [];
      swrWrite('pending', list);
      return list;
    });
    pendingCache = entry;
    return entry.promise;
  }

  // 确认或忽略一张卡片；结果回来后通知所有入口刷新角标。
  function resolve(proposalId, action, body) {
    var opts = { method: 'POST' };
    if (body && action !== 'dismiss') opts.body = JSON.stringify(body);
    return request('/proposals/' + encodeURIComponent(proposalId) + '/' + (action === 'dismiss' ? 'dismiss' : 'confirm'), opts)
      .then(function (resp) {
        pendingCache = null;
        swrRemove('plans');
        swrRemove('pending');
        var proposal = resp.proposal;
        document.dispatchEvent(new CustomEvent('tos:proposal-resolved', { detail: { proposal: proposal, action: action } }));
        refreshBadges();
        return proposal;
      });
  }

  /* ---------- 排班：这天谁上班 ---------- */
  // 和原老板端经营日历用同一个接口：飞书排班表只读同步，按天给出班次和人名。
  var scheduleCache = {};
  function isoOf(d) { return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate()); }
  // 月视图格子的起止日（含前后补齐的格子），排班按这个范围取，一次最多 42 天。
  function monthRange(year, month) {
    var offset = (new Date(year, month, 1).getDay() + 6) % 7;
    var total = new Date(year, month + 1, 0).getDate();
    var count = Math.ceil((offset + total) / 7) * 7 - 1;
    return [isoOf(new Date(year, month, 1 - offset)), isoOf(new Date(year, month, 1 - offset + count))];
  }
  function loadSchedule(start, end) {
    var key = start + '/' + end;
    var swrKey = 'sched:' + start + ':' + end;
    if (scheduleCache[key]) return scheduleCache[key];
    var entry = request('/schedule?start=' + start + '&end=' + end).then(function (body) {
      var days = {};
      (body.days || []).forEach(function (d) {
        if (!d.date) return;
        days[d.date] = (d.shifts || []).filter(function (g) { return g.shift && g.staff && g.staff.length; });
      });
      var out = { days: days, synced_at: body.synced_at || '' };
      swrWrite(swrKey, out);
      return out;
    });
    scheduleCache[key] = entry;
    // 读失败不缓存，下次翻回来再试。
    entry.catch(function () { delete scheduleCache[key]; });
    return entry;
  }
  function headcount(groups) {
    return (groups || []).reduce(function (n, g) { return n + g.staff.length; }, 0);
  }
  function shiftsHtml(groups) {
    return '<div class="flex flex-col gap-2">' + groups.map(function (g) {
      return '<div class="tc-shift-card bento-well"><div class="flex items-center justify-between gap-2">'
        + '<span class="font-label-md text-[12.5px] font-semibold text-ink">' + esc(g.shift) + '</span>'
        + '<span class="font-label-sm text-[11px] text-muted" style="font-variant-numeric:tabular-nums;">' + g.staff.length + ' 人</span></div>'
        + '<div class="font-body-sm text-[12.5px] text-ink/80 mt-1 leading-relaxed">' + esc(g.staff.join('、')) + '</div></div>';
    }).join('') + '</div>';
  }

  /* ---------- 日历计算 ---------- */
  function byDay(plans) {
    var map = {};
    function push(key, bucket, item) {
      if (!map[key]) map[key] = { activities: [], tasks: [] };
      map[key][bucket].push(item);
    }
    plans.activities.forEach(function (a) { push(a.event_date, 'activities', a); });
    plans.tasks.forEach(function (t) { if (t.due) push(t.due, 'tasks', t); });
    return map;
  }
  function isActive(item, dateKey) {
    return dateKey === 'activities' ? item.status !== '已跳过' : item.state !== '已验收';
  }
  // 接下来 N 天（含今天）的排期：已跳过的活动、已验收的任务不算。
  function upcoming(plans, days) {
    var start = today(), end = addDays(start, days), out = [];
    plans.activities.forEach(function (a) {
      if (a.status !== '已跳过' && a.event_date >= start && a.event_date < end) out.push({ date: a.event_date, kind: 'activity', title: a.title });
    });
    plans.tasks.forEach(function (t) {
      if (t.state !== '已验收' && t.due && t.due >= start && t.due < end) out.push({ date: t.due, kind: 'task', title: t.title });
    });
    return out.sort(function (a, b) { return a.date.localeCompare(b.date) || (a.kind === b.kind ? 0 : (a.kind === 'activity' ? -1 : 1)); });
  }
  function overdue(plans) {
    var start = today();
    return plans.tasks.filter(function (t) { return t.due && t.due < start && t.state !== '已验收'; });
  }
  function dots(items) {
    var out = [];
    items.activities.forEach(function (a) { if (isActive(a, 'activities') && out.indexOf('campaign') < 0) out.push('campaign'); });
    items.tasks.forEach(function (t) { if (isActive(t, 'tasks') && out.indexOf('operations') < 0) out.push('operations'); });
    return out;
  }
  function askHref(text) { return VENO_PAGE + '?ask=' + encodeURIComponent(text); }

  /* ---------- 行与标签 ---------- */
  function tag(text, tone) {
    if (!text) return '';
    var cls = tone === 'green' ? 'tc-tag tc-green' : tone === 'risk' ? 'tc-tag tc-risk' : tone === 'muted' ? 'tc-tag tc-muted' : 'tc-tag tc-gold';
    return '<span class="' + cls + '">' + esc(text) + '</span>';
  }
  function activityTag(a) { return tag(a.status, ACTIVITY_TAGS[a.status] || 'gold'); }
  function taskTag(t) { return tag(t.state, TASK_TAGS[t.state] || 'gold'); }

  function activityRow(a, opts) {
    opts = opts || {};
    var muted = a.status === '已跳过';
    var meta = [a.owner ? '负责人 ' + a.owner : '', a.type === 'b2b' ? 'B2B' : a.type === 'loyalty' ? '会员活动' : ''].filter(Boolean).join(' · ');
    var flags = [a.plan ? '已有方案' : '', a.poster ? '有海报' : '', a.steps && a.steps.length ? a.steps.length + ' 个准备节点' : ''].filter(Boolean);
    return '<div class="tc-row' + (muted ? ' tc-row-muted' : '') + '">' +
      '<div class="tc-row-main"><div class="flex flex-wrap items-center gap-1.5"><span class="tc-title">' + esc(a.title) + '</span>' + activityTag(a) + '</div>' +
      (meta ? '<div class="tc-meta">' + esc(meta) + (flags.length ? ' · ' + esc(flags.join(' · ')) : '') + '</div>' : (flags.length ? '<div class="tc-meta">' + esc(flags.join(' · ')) + '</div>' : '')) +
      (a.note ? '<div class="tc-note">' + esc(a.note) + '</div>' : '') + '</div>' +
      (opts.action && !muted ? '<a class="tc-act" href="' + esc(askHref('给「' + a.title + '」派准备任务')) + '">派任务<span class="material-symbols-outlined">chevron_right</span></a>' : '') +
      '</div>';
  }
  function taskRow(t, opts) {
    opts = opts || {};
    var time = t.start && t.end ? t.start + '–' + t.end : t.start || t.end || '';
    var meta = [t.owner ? '负责人 ' + t.owner : '', time ? time + ' 开始' : '', t.source ? '来自' + t.source : '',
      t.participants && t.participants.length ? '参与 ' + t.participants.join('、') : '', opts.late ? '原定 ' + md(t.due) : ''].filter(Boolean).join(' · ');
    return '<div class="tc-row' + (t.state === '已验收' ? ' tc-row-muted' : '') + '">' +
      '<div class="tc-row-main"><div class="flex flex-wrap items-center gap-1.5"><span class="tc-title">' + esc(t.title) + '</span>' + taskTag(t) + (opts.late ? tag('逾期', 'risk') : '') + '</div>' +
      (meta ? '<div class="tc-meta">' + esc(meta) + '</div>' : '') +
      (t.description ? '<div class="tc-note">' + esc(t.description) + '</div>' : '') + '</div></div>';
  }

  /* ---------- 待确认卡片 ---------- */
  function isEn() { return window.TOS_LANG === 'en'; }
  function kindCopy(p) {
    if (isEn()) {
      if (p.kind === 'set_activity_status') {
        return p.payload.status === '已跳过'
          ? { kicker: 'Pending · Skip campaign', action: 'Confirm skip', done: 'Campaign marked skipped' }
          : { kicker: 'Pending · Adopt campaign', action: 'Confirm adopt', done: 'Campaign adopted' };
      }
      if (p.kind === 'notify_group') return { kicker: 'Pending · Nono group reminder', action: 'Confirm & send', done: 'Sent by Nono' };
      if (p.kind === 'dispatch_rnd_trial') return { kicker: 'Pending · Nono bar trial SOP', action: 'Confirm & send to bar', done: 'Sent to bar by Nono' };
      if (p.kind === 'reply_review') {
        var rpe = p.payload || {};
        var pLblEn = rpe.platform_label || 'review';
        return {
          kicker: (rpe.replace_existing || rpe.already_replied) ? ('Pending · Replace ' + pLblEn + ' reply') : ('Pending · Publish ' + pLblEn + ' reply'),
          action: (rpe.replace_existing || rpe.already_replied) ? 'Replace & publish' : 'Confirm & publish',
          done: 'Published on ' + pLblEn,
        };
      }
      if (p.kind === 'reschedule_activity') return { kicker: 'Pending · Reschedule', action: 'Confirm reschedule', done: 'Moved to ' + md(p.payload.event_date) };
      return { kicker: 'Pending · Assign tasks', action: 'Confirm & assign', done: 'Assigned' };
    }
    if (p.kind === 'notify_group') return { kicker: '待确认 · Nono 群提醒', action: '确认让 Nono 发送', done: 'Nono 已发送' };
    if (p.kind === 'dispatch_rnd_trial') return { kicker: '待确认 · Nono 派发吧台打版', action: '确认发给吧台打版', done: 'Nono 已私信吧台打版' };
    if (p.kind === 'reply_review') {
      var rp = p.payload || {};
      var pLabel = rp.platform_label || '评价';
      return {
        kicker: (rp.replace_existing || rp.already_replied) ? ('待确认 · 覆盖重发' + pLabel + '回复') : ('待确认 · 发布' + pLabel + '回复'),
        action: (rp.replace_existing || rp.already_replied) ? '确认覆盖并发布' : '确认发布回复',
        done: '已发布到' + pLabel,
      };
    }
    if (p.kind === 'set_activity_status') {
      return p.payload.status === '已跳过'
        ? { kicker: '待确认 · 跳过活动', action: '确认跳过', done: '活动已标记为跳过' }
        : { kicker: '待确认 · 采用活动', action: '确认采用', done: '活动已标记为采用' };
    }
    if (p.kind === 'reschedule_activity') return { kicker: '待确认改期', action: '确认改期', done: '活动已改到 ' + md(p.payload.event_date) };
    return { kicker: '待确认派发', action: '确认派发', done: '已派发' };
  }
  function proposalLines(p) {
    var payload = p.payload || {};
    var activity = payload.activity || {};
    if (p.kind === 'reply_review') {
      var revMeta = [payload.platform_label || '', payload.rating ? (payload.rating + (isEn() ? '★' : ' 分')) : '', payload.published_at || ''].filter(Boolean).join(' · ');
      var out = [];
      if (payload.review_excerpt) out.push({ main: '“' + payload.review_excerpt + '”', meta: revMeta || (isEn() ? 'Customer review' : '顾客原评') });
      if (p.status !== 'pending') {
        out.push({ main: payload.content || '', meta: isEn() ? 'Published reply' : '已发回复内容' });
      }
      return out;
    }
    if (p.kind === 'dispatch_rnd_trial') {
      var whoBar = payload.recipient || 'Max';
      var ver = payload.version_label || 'v1';
      var checks = Array.isArray(payload.acceptance_checks) ? payload.acceptance_checks.filter(Boolean) : [];
      var sopSnippet = String(payload.sop_markdown || '').replace(/\s+/g, ' ').slice(0, 120);
      var rows = [
        {
          main: (payload.drink_name || (isEn() ? 'New drink trial' : '新品打版')) + ' · ' + ver,
          meta: (isEn() ? 'Recipient: ' : '私信接收人：') + whoBar + (isEn() ? ' · Cost & margin stripped' : ' · 已自动隐去成本与毛利'),
        },
      ];
      if (sopSnippet) rows.push({ main: sopSnippet + (String(payload.sop_markdown || '').length > 120 ? '…' : ''), meta: isEn() ? 'Halal A1+A2+B SOP preview' : '清真 A1+A2+B 试做步骤预览' });
      if (checks.length) rows.push({ main: checks.join('；'), meta: isEn() ? 'Tasting acceptance checks' : '打版试喝验收项' });
      return rows;
    }
    if (p.kind === 'notify_group') {
      var hasMentions = Array.isArray(payload.mentions) && payload.mentions.length;
      var who = hasMentions
        ? ((isEn() ? '@ ' : '@ 提醒：') + payload.mentions.join('、'))
        : (payload.mention_all
          ? (isEn() ? '@ Everyone' : '@ 提醒：所有人')
          : (isEn() ? 'Group message (no @mention)' : '群内普通提醒（不 @ 人）'));
      return [
        { main: who, meta: isEn() ? 'Tévo Work Group' : 'Tévo工作群' },
        { main: payload.message || '', meta: isEn() ? 'Message preview' : '提醒内容' },
      ];
    }
    if (p.kind === 'create_tasks' || p.kind === 'create_ops_tasks') {
      return (payload.tasks || []).map(function (t) {
        return isEn()
          ? { main: t.title, meta: (t.owner || 'Unassigned') + ' · Due ' + md(t.due) }
          : { main: t.title, meta: (t.owner || '待指定') + ' · 截止 ' + md(t.due) };
      });
    }
    if (p.kind === 'reschedule_activity') {
      return [{ main: md(payload.previous_date) + ' → ' + md(payload.event_date), meta: isEn() ? (payload.shifted_steps ? 'Prep steps shifted by the same days' : 'Prep steps unchanged') : (payload.shifted_steps ? '准备节点按同样天数同步平移' : '准备节点不动') }];
    }
    var verb = payload.status === '已采用' ? '采用' : '跳过';
    var meta = isEn() ? ('Event date ' + md(activity.event_date)) : ('活动日期 ' + md(activity.event_date));
    if (p.status === 'confirmed') meta += isEn() ? (payload.status === '已采用' ? ' · Adopted' : ' · Skipped') : (' · 已' + verb);
    else if (p.status === 'dismissed') meta += isEn() ? ' · Dismissed' : (' · 未' + verb + '，保持' + (activity.status || '待采用'));
    else meta += isEn() ? ' · Pending' : (' · 当前' + (activity.status || '待采用'));
    return [{ main: activity.title || '', meta: meta }];
  }
  function resultLine(p) {
    var r = p.result || {};
    if (p.kind === 'reply_review') {
      var targetName = r.platform_label || (p.payload && p.payload.platform_label) || (isEn() ? 'review portal' : '评价后台');
      if (isEn()) return (r.replaced ? 'Replaced & published on ' : 'Published on ') + targetName + (r.reply_time ? ' · ' + r.reply_time : '');
      return (r.replaced ? '已覆盖并发布到' : '已发布到') + targetName + (r.reply_time ? ' · ' + r.reply_time : '');
    }
    if (p.kind === 'notify_group') {
      return isEn() ? 'Sent to Tévo Work Group by Nono' : 'Nono 已发到「Tévo工作群」';
    }
    if (p.kind === 'dispatch_rnd_trial') {
      var targetBar = r.recipient || (p.payload && p.payload.recipient) || 'Max';
      return isEn()
        ? ('Nono sent the sanitized Halal trial SOP to ' + targetBar + (r.has_image ? ' (with reference photo)' : ''))
        : ('Nono 已将脱敏清真打版 SOP 私信发给 ' + targetBar + (r.has_image ? '（已附参考图）' : ''));
    }
    if (p.kind === 'create_tasks' || p.kind === 'create_ops_tasks') {
      if (isEn()) {
        var enLine = 'Created ' + (r.total_created || 0) + ((r.total_created || 0) === 1 ? ' task' : ' tasks');
        if (r.skipped && r.skipped.length) enLine += ' · ' + r.skipped.length + ' skipped';
        if (!r.notified) enLine += ' · Group notice not sent';
        else enLine += ' · Group notified';
        return enLine;
      }
      var line = '已建 ' + (r.total_created || 0) + ' 项任务';
      if (r.skipped && r.skipped.length) line += ' · ' + r.skipped.length + ' 项已存在，跳过';
      if (!r.notified) line += ' · 群通知没发出去';
      else if (r.notified < r.total_created) line += ' · 群通知发出 ' + r.notified + ' 条';
      else line += ' · 群通知已发';
      return line;
    }
    if (p.kind === 'reschedule_activity') return kindCopy(p).done + (r.shifted_steps ? (isEn() ? ' · ' + r.shifted_steps + ' prep steps shifted' : ' · ' + r.shifted_steps + ' 个准备节点同步平移') : '');
    return kindCopy(p).done;
  }
  function proposalSummaryTitle(p) {
    var payload = (p && p.payload) || {};
    var activity = payload.activity || {};
    if (p.kind === 'create_tasks' || p.kind === 'reschedule_activity' || p.kind === 'set_activity_status') {
      return activity.title || payload.activity_id || kindCopy(p).kicker;
    }
    if (p.kind === 'create_ops_tasks') return (payload.module || payload.module_id || (isEn() ? 'Ops tasks' : '日常运营派单'));
    if (p.kind === 'notify_group') return payload.title || (isEn() ? 'Store reminder' : '店务群提醒');
    if (p.kind === 'dispatch_rnd_trial') return (payload.drink_name || (isEn() ? 'New drink trial' : '新品打版')) + (payload.version_label ? ' · ' + payload.version_label : '');
    if (p.kind === 'reply_review') return (payload.platform_label || (isEn() ? 'Customer review' : '顾客评价')) + (payload.rating ? ' ' + payload.rating + '★' : '');
    return kindCopy(p).kicker;
  }

  // 一张卡片的完整 HTML；外层带 data-proposal，确认后整张替换。
  // 不传 opts.collapsible 时与原版完全一致（兼容 02-Veno工作台）。
  function proposalCardHtml(p, opts) {
    opts = opts || {};
    var copy = kindCopy(p);
    var payload = p.payload || {};
    var activity = payload.activity || {};
    var done = p.status === 'confirmed', dismissed = p.status === 'dismissed';
    var superseded = dismissed && p.result && p.result.superseded;
    var lines = proposalLines(p);
    var head = done ? copy.done
      : superseded ? (isEn() ? 'Replaced by newer card' : '已由新卡片替代')
      : dismissed ? (isEn() ? 'Dismissed' : '已忽略')
      : copy.kicker;
    var isCollapsible = Boolean(opts.collapsible);
    var isCollapsed = Boolean(isCollapsible && opts.collapsed);
    var html = '<div class="tp-card' + (done || dismissed ? ' tp-settled' : '') + (done ? ' tp-confirmed' : '') + (isCollapsed ? ' is-collapsed' : '') + '" data-proposal="' + esc(p.proposal_id) + '">';
    if (isCollapsible) {
      html += '<button type="button" class="tp-collapse-bar" data-prop-toggle aria-expanded="' + (isCollapsed ? 'false' : 'true') + '">'
        + '<span class="min-w-0 flex-1 text-left"><span class="tp-kicker block">' + esc(head) + '</span>'
        + '<span class="font-body-sm text-[13px] font-semibold text-ink truncate block mt-0.5">' + esc(proposalSummaryTitle(p)) + '</span></span>'
        + '<span class="material-symbols-outlined text-[18px] text-muted shrink-0 tp-chev">expand_more</span></button>';
    }
    html += '<div class="tp-head"><span class="tp-kicker">' + esc(head) + '</span>' +
      (!done && !dismissed ? '<span class="tp-wait">' + (isEn() ? 'Awaiting confirmation' : '等你确认') + '</span>' : done ? '<span class="material-symbols-outlined tp-check">check_circle</span>' : '') + '</div>';
    if (p.kind === 'create_tasks' || p.kind === 'reschedule_activity') {
      html += '<div class="tp-title">' + esc(activity.title || payload.activity_id || '') + '</div>';
      if (p.kind === 'create_tasks') html += '<div class="tp-sub">' + esc(md(activity.event_date)) + (activity.owner ? ' · ' + esc(activity.owner) : '') + (isEn() ? ' · Writes to task table & notifies group after confirmation' : ' · 确认后写入任务表并发群通知') + '</div>';
    } else if (p.kind === 'create_ops_tasks') {
      html += '<div class="tp-title">' + esc((isEn() ? 'Ops tasks · ' : '日常运营派单 · ') + (payload.module || payload.module_id || (isEn() ? 'Execution' : '执行任务'))) + '</div>';
      html += '<div class="tp-sub">' + esc((payload.period ? payload.period + ' · ' : '') + (isEn() ? 'Writes to task table & notifies group after confirmation' : '确认后写入任务表并发群通知')) + '</div>';
    } else if (p.kind === 'notify_group') {
      html += '<div class="tp-title">' + esc(payload.title || (isEn() ? 'Store reminder' : '店务群提醒')) + '</div>';
      html += '<div class="tp-sub">' + esc(isEn() ? 'Nono will post this in Tévo Work Group after you confirm' : '确认后由 Nono 发到「Tévo工作群」并 @ 对应人员') + '</div>';
    } else if (p.kind === 'dispatch_rnd_trial') {
      html += '<div class="tp-title">' + esc((payload.drink_name || (isEn() ? 'Bar Trial SOP' : '新品打版 SOP')) + ' · ' + (payload.version_label || 'v1')) + '</div>';
      html += '<div class="tp-sub">' + esc(isEn() ? 'Cost & margin numbers are auto-stripped; Nono will DM the barista after you confirm' : '已自动隐去成本与毛利数字，点确认后由 Nono 私信发给吧台负责人试做') + '</div>';
    } else if (p.kind === 'reply_review') {
      html += '<div class="tp-title">' + esc((payload.platform_label || (isEn() ? 'Customer review' : '顾客评价')) + (payload.rating ? ' · ' + payload.rating + (isEn() ? '★' : ' 分') : '')) + '</div>';
      html += '<div class="tp-sub">' + esc(isEn() ? 'You can edit the reply below before publishing directly to Meituan/Dianping' : '可直接微调下方文案，点确认后自动写入并发布到美团/大众点评后台') + '</div>';
    }
    html += '<div class="tp-list">' + lines.map(function (l) {
      return '<div class="tp-line"><span class="tp-line-main">' + esc(l.main) + '</span><span class="tp-line-meta">' + esc(l.meta) + '</span></div>';
    }).join('') + '</div>';
    if (!done && !dismissed && p.kind === 'reply_review') {
      html += '<div class="tp-reply-box">' +
        '<div class="tp-reply-bar"><span>' + (isEn() ? 'Reply draft (editable)' : '回复正文（可微调）') + '</span><span data-prop-reply-len>' + String((payload.content || '').length) + '/500</span></div>' +
        '<textarea class="tp-reply-edit" data-prop-reply-input rows="4" maxlength="500">' + esc(payload.content || '') + '</textarea>' +
        (payload.already_replied
          ? '<label class="tp-replace-opt"><input type="checkbox" data-prop-replace' + (payload.replace_existing !== false ? ' checked' : '') + '><span>' + (isEn() ? 'Delete and replace existing merchant reply' : '覆盖替换该评价原有的商家回复') + '</span></label>'
          : '') +
        '</div>';
    }
    if (done && (p.kind === 'create_tasks' || p.kind === 'create_ops_tasks' || p.kind === 'notify_group' || p.kind === 'dispatch_rnd_trial' || p.kind === 'reply_review')) html += '<div class="tp-result">' + esc(resultLine(p)) + '</div>';
    if (done && p.kind === 'dispatch_rnd_trial') {
      var drinkTitle = payload.drink_name || '';
      var tasteLabel = isEn() ? 'Log tasting feedback & iterate v2' : '录入第一杯试喝反馈 · 迭代 v2';
      var tastePrompt = isEn()
        ? ('We just tasted Cup #1 of "' + drinkTitle + '". Help me calibrate v2 based on my feedback:')
        : ('刚试喝了「' + drinkTitle + '」第一杯，帮我按试喝反馈校准 v2 配方（茶骨厚度、糖度与层次）：');
      html += '<button type="button" class="tp-followup" data-prop-followup="' + esc(tastePrompt) + '">' +
        '<span class="material-symbols-outlined" style="font-size:16px">science</span><span>' + esc(tasteLabel) + '</span></button>';
    }
    if (done && p.kind === 'notify_group') {
      var isReviewCard = /差评|评价|投诉|评分|review|rating|complaint/i.test((payload.title || '') + ' ' + (payload.message || ''));
      var followLabel = isReviewCard
        ? (isEn() ? 'Read group replies & draft response' : '查看群内回复并拟评价回复')
        : (isEn() ? 'Check group replies' : '查看群内最新回复');
      var followPrompt = isReviewCard
        ? (isEn()
          ? 'Check how the team replied in the work group about this review, and draft 3 response options based on what they verified'
          : '看看群里同事对这条差评怎么回复的，结合他们核实的实情和建议帮我写 3 个版本的评价回复文案')
        : (isEn()
          ? 'Check how the team replied in the work group to that reminder'
          : '看看群里同事对刚发那条提醒怎么回复的');
      html += '<button type="button" class="tp-followup" data-prop-followup="' + esc(followPrompt) + '">' +
        '<span class="material-symbols-outlined" style="font-size:16px">forum</span><span>' + esc(followLabel) + '</span></button>';
    }
    if (done && p.kind === 'reschedule_activity') html += '<div class="tp-result">' + esc(resultLine(p)) + '</div>';
    if (!done && !dismissed) {
      html += (p.error ? '<div class="tp-error">' + (isEn() ? 'Previous attempt failed (' + esc(p.error) + '). Tap to retry.' : '上次没成功（' + esc(p.error) + '），可以再点一次') + '</div>' : '') +
        '<div class="tp-actions"><button type="button" class="tp-btn tp-ghost" data-prop-act="dismiss">' + (isEn() ? 'Not now' : '暂不') + '</button>' +
        '<button type="button" class="tp-btn tp-primary" data-prop-act="confirm">' + esc(copy.action) + '</button></div>';
    }
    return html + '</div>';
  }

  // 在容器上挂一次点击代理：确认 / 暂不都是走链路，结果回来后整张卡片重画。
  function mountProposals(root, onChange) {
    if (!root || root.getAttribute('data-prop-mounted') === '1') return;
    root.setAttribute('data-prop-mounted', '1');
    root.addEventListener('click', function (e) {
      var toggleBar = e.target.closest('[data-prop-toggle]');
      if (toggleBar) {
        var tCard = toggleBar.closest('[data-proposal]');
        if (!tCard) return;
        var opening = tCard.classList.contains('is-collapsed');
        [].forEach.call(root.querySelectorAll('.tp-card[data-proposal]'), function (c) {
          var shouldOpen = (c === tCard) && opening;
          c.classList.toggle('is-collapsed', !shouldOpen);
          var bar = c.querySelector('[data-prop-toggle]');
          if (bar) bar.setAttribute('aria-expanded', shouldOpen ? 'true' : 'false');
        });
        return;
      }
      var follow = e.target.closest('[data-prop-followup]');
      if (follow) {
        var prompt = follow.getAttribute('data-prop-followup') || '';
        var fCard = follow.closest('[data-proposal]');
        var fId = fCard ? fCard.getAttribute('data-proposal') : '';
        if (!prompt) return;
        var ev = new CustomEvent('tos:proposal-followup', { cancelable: true, detail: { prompt: prompt, proposalId: fId } });
        if (document.dispatchEvent(ev)) location.href = askHref(prompt);
        return;
      }
      var btn = e.target.closest('[data-prop-act]');
      if (!btn) return;
      var card = btn.closest('[data-proposal]');
      if (!card) return;
      var action = btn.getAttribute('data-prop-act');
      var id = card.getAttribute('data-proposal');
      var label = btn.textContent;
      var body = null;
      var replyInput = card.querySelector('[data-prop-reply-input]');
      if (action === 'confirm' && replyInput) {
        var textVal = String(replyInput.value || '').trim();
        if (!textVal) {
          replyInput.focus();
          return;
        }
        var replaceBox = card.querySelector('[data-prop-replace]');
        body = { content: textVal };
        if (replaceBox) body.replace_existing = Boolean(replaceBox.checked);
      }
      [].forEach.call(card.querySelectorAll('button,textarea,input'), function (b) { b.disabled = true; });
      btn.textContent = isEn()
        ? (action === 'confirm' ? 'Publishing…' : 'Dismissing…')
        : (action === 'confirm' ? (replyInput ? '正在发布…' : '正在写入…') : '正在处理…');
      resolve(id, action, body).then(function (proposal) {
        card.outerHTML = proposalCardHtml(proposal);
        if (onChange) onChange(proposal);
      }, function (err) {
        btn.textContent = label;
        [].forEach.call(card.querySelectorAll('button,textarea,input'), function (b) { b.disabled = false; });
        var note = card.querySelector('.tp-error');
        if (note) note.remove();
        card.querySelector('.tp-actions').insertAdjacentHTML('beforebegin', '<div class="tp-error">' + (isEn() ? 'Connection failed (' + esc(err && (err.code || err.message)) + '). Please try again.' : '这次没连上（' + esc(err && (err.code || err.message)) + '），再试一次') + '</div>');
      });
    });
    root.addEventListener('input', function (e) {
      var ta = e.target.closest('[data-prop-reply-input]');
      if (!ta) return;
      var box = ta.closest('.tp-reply-box');
      var counter = box && box.querySelector('[data-prop-reply-len]');
      if (counter) counter.textContent = String(ta.value.length) + '/500';
    });
  }

  /* ---------- 入口钩子：角标、横条、完整日历页 ---------- */
  function renderBadges(list) {
    var n = list.length;
    [].forEach.call(document.querySelectorAll('[data-cal-badge]'), function (el) {
      if (!n) { el.hidden = true; el.style.display = 'none'; el.textContent = ''; return; }
      el.hidden = false;
      el.style.display = '';
      el.textContent = el.getAttribute('data-cal-badge') === 'count' ? String(n) : '待我确认 ' + n;
    });
  }
  function refreshBadges() {
    return loadPending().then(renderBadges, function () { return null; });
  }

  // 7 天窗口里没有排期时，横条改显示最近的一场，免得入口看着像空的。
  function nextUp(plans) {
    var start = today(), best = null;
    function take(date, kind, title) {
      if (!date || date < start || (best && best.date <= date)) return;
      best = { date: date, kind: kind, title: title };
    }
    plans.activities.forEach(function (a) { if (a.status !== '已跳过') take(a.event_date, 'activity', a.title); });
    plans.tasks.forEach(function (t) { if (t.state !== '已验收') take(t.due, 'task', t.title); });
    return best;
  }

  function renderBar(plans) {
    var items = upcoming(plans, 7);
    var next = items.length ? null : nextUp(plans);
    [].forEach.call(document.querySelectorAll('[data-cal-bar]'), function (bar) {
      var count = bar.querySelector('[data-cal-bar-count]');
      var preview = bar.querySelector('[data-cal-bar-preview]');
      if (count) count.textContent = plans.offline ? '—' : (items.length ? items.length + ' 项安排' : (next ? '7 天内暂无' : '暂无安排'));
      if (preview) {
        preview.textContent = plans.offline
          ? '营销活动与全店任务'
          : (items.length
            ? items.slice(0, 3).map(function (it) { return short(it.date) + ' ' + it.title; }).join(' · ') + (items.length > 3 ? ' 等' : '')
            : (next ? (window.TOS_LANG === 'en' ? 'Next ' + short(next.date) + ' ' + next.title : '下一' + (next.kind === 'activity' ? '场' : '项') + ' ' + short(next.date) + ' ' + next.title) : '近期没有排期'));
      }
    });
  }

  function calendarPage() {
    var grid = document.getElementById('calGrid');
    if (!grid || grid.getAttribute('data-cal-mounted') === '1') return null;
    grid.setAttribute('data-cal-mounted', '1');
    var title = document.getElementById('calTitle');
    var monthCount = document.getElementById('calMonthCount');
    var dayHead = document.getElementById('calDayHead');
    var dayCount = document.getElementById('calDayCount');
    var actBox = document.getElementById('calActs');
    var taskBox = document.getElementById('calTasks');
    var planEmpty = document.getElementById('calPlanEmpty');
    var sync = document.getElementById('calSync');
    var pendingSection = document.getElementById('calPendingSection');
    var pendingToggle = document.getElementById('calPendingToggle');
    var pendingDrawer = document.getElementById('calPendingDrawer');
    var pendingPreview = document.getElementById('calPendingPreview');
    var pendingToggleLabel = document.getElementById('calPendingToggleLabel');
    var pendingChevron = document.getElementById('calPendingChevron');
    var pendingLink = document.getElementById('calPendingLink');
    var pendingBox = document.getElementById('calPending');
    var pendingCount = document.getElementById('calPendingCount');
    var shiftBox = document.getElementById('calShifts');
    var monthListBox = document.getElementById('calMonthList');
    var ownerBar = document.getElementById('calOwnerBar');
    var ownerToggle = document.getElementById('calOwnerToggle');
    var daySeg = document.getElementById('calDaySeg');
    var panelPlan = document.getElementById('calPanelPlan');
    var panelShift = document.getElementById('calPanelShift');
    var panelMonth = document.getElementById('calPanelMonth');
    var tabPlanCount = document.getElementById('calTabPlanCount');
    var tabShiftCount = document.getElementById('calTabShiftCount');
    var tabMonthCount = document.getElementById('calTabMonthCount');

    var ownerParams = new URLSearchParams(location.search);
    var ownerFilter = String(ownerParams.get('owner') || ownerParams.get('calendarOwner') || '').trim();
    var ownerOpen = Boolean(ownerFilter);
    var pendingOpen = location.hash === '#calPendingSection';
    var expandedProposalId = '';
    var activeTab = 'plan';

    function syncPendingDrawer() {
      if (pendingDrawer) pendingDrawer.hidden = !pendingOpen;
      if (pendingToggle) pendingToggle.setAttribute('aria-expanded', pendingOpen ? 'true' : 'false');
      if (pendingToggleLabel) pendingToggleLabel.textContent = pendingOpen ? '收起' : '处理';
      if (pendingChevron) pendingChevron.style.transform = pendingOpen ? 'rotate(180deg)' : '';
    }
    syncPendingDrawer();

    function setDayTab(tab) {
      activeTab = (tab === 'shift' || tab === 'month') ? tab : 'plan';
      var idx = activeTab === 'plan' ? 0 : (activeTab === 'shift' ? 1 : 2);
      if (daySeg) {
        daySeg.style.setProperty('--seg-idx', String(idx));
        [].forEach.call(daySeg.querySelectorAll('[data-cal-tab]'), function (btn) {
          btn.setAttribute('aria-selected', btn.getAttribute('data-cal-tab') === activeTab ? 'true' : 'false');
        });
      }
      if (panelPlan) panelPlan.hidden = activeTab !== 'plan';
      if (panelShift) panelShift.hidden = activeTab !== 'shift';
      if (panelMonth) panelMonth.hidden = activeTab !== 'month';
    }
    setDayTab('plan');

    function ownerName(item) { return String((item && item.owner) || '').trim(); }
    function isOwnerPlaceholder(name) { return !name || name === '待指定' || name === '待定' || name === '待选'; }
    function ownerNames(list) {
      var seen = {};
      (list.activities || []).concat(list.tasks || []).forEach(function (item) {
        var name = ownerName(item);
        if (!isOwnerPlaceholder(name)) seen[name] = 1;
      });
      return Object.keys(seen).sort(function (a, b) { return a.localeCompare(b, 'zh-Hans-CN'); });
    }
    function shownPlans() {
      if (!ownerFilter) return plans;
      return {
        activities: plans.activities.filter(function (a) { return ownerName(a) === ownerFilter; }),
        tasks: plans.tasks.filter(function (t) { return ownerName(t) === ownerFilter; }),
        synced_at: plans.synced_at,
        offline: plans.offline,
      };
    }
    function renderOwnerBar() {
      if (!plans) return;
      var names = ownerNames(plans);
      if (ownerFilter && names.indexOf(ownerFilter) < 0) ownerFilter = '';
      if (ownerToggle) {
        ownerToggle.hidden = !names.length;
        ownerToggle.textContent = ownerFilter ? ('负责人 · ' + ownerFilter) : '筛选负责人 ▾';
        ownerToggle.setAttribute('aria-expanded', ownerOpen ? 'true' : 'false');
      }
      if (!ownerBar) return;
      ownerBar.hidden = !names.length || (ownerToggle ? !ownerOpen : false);
      ownerBar.innerHTML = names.length ? ['全部'].concat(names).map(function (name) {
        var value = name === '全部' ? '' : name;
        return '<button type="button" class="cal-owner" data-owner="' + esc(value) + '" aria-pressed="' + (ownerFilter === value ? 'true' : 'false') + '">' + esc(name) + '</button>';
      }).join('') : '';
    }
    var urlDate = new URLSearchParams(location.search).get('date');
    var plans = null;
    // 排班按当前显示的月份取；null 表示这个月的排班没读到。
    var schedule = null;
    var scheduleFor = { key: '', done: true };
    var first = /^\d{4}-\d{2}-\d{2}$/.test(urlDate || '') ? urlDate : today();
    var cy = noon(first).getFullYear(), cm = noon(first).getMonth(), sel = first;

    function ensureSchedule() {
      var key = cy + '-' + cm;
      if (scheduleFor.key === key && scheduleFor.done) return;
      var range = monthRange(cy, cm);
      var cachedSched = swrRead('sched:' + range[0] + ':' + range[1]);
      if (cachedSched && !schedule) schedule = cachedSched;
      scheduleFor = { key: key, done: false };
      loadSchedule(range[0], range[1]).then(function (loaded) {
        if (scheduleFor.key !== key) return;
        schedule = loaded;
        scheduleFor.done = true;
        render();
      }, function () {
        if (scheduleFor.key !== key) return;
        if (!cachedSched) schedule = null;
        scheduleFor.done = true;
        render();
      });
    }

    function renderMonthList(days, monthKey) {
      if (!monthListBox) return;
      var rows = [];
      Object.keys(days).sort().forEach(function (dateKey) {
        if (dateKey.slice(0, 7) !== monthKey) return;
        days[dateKey].activities.forEach(function (a) {
          if (isActive(a, 'activities')) rows.push({ date: dateKey, kind: '活动', title: a.title, meta: a.owner || '', tag: activityTag(a) });
        });
        days[dateKey].tasks.forEach(function (t) {
          if (isActive(t, 'tasks')) rows.push({ date: dateKey, kind: '任务', title: t.title, meta: t.owner || '', tag: taskTag(t) });
        });
      });
      if (tabMonthCount) tabMonthCount.textContent = rows.length ? String(rows.length) : '';
      monthListBox.innerHTML = rows.length ? rows.map(function (r) {
        return '<button type="button" class="tc-agenda-row" data-jump-date="' + esc(r.date) + '">'
          + '<span class="font-label-sm text-[11px] text-muted w-11 shrink-0 text-left" style="font-variant-numeric:tabular-nums;">' + esc(short(r.date)) + '</span>'
          + '<span class="min-w-0 flex-1 text-left"><span class="block font-body-sm text-[13px] text-ink font-medium truncate">' + esc(r.title) + '</span>'
          + '<span class="block font-label-sm text-[10.5px] text-muted truncate">' + esc(r.kind + (r.meta ? ' · ' + r.meta : '')) + '</span></span>'
          + r.tag + '</button>';
      }).join('') : empty('本月暂无进行中的活动或任务');
    }

    function render() {
      if (!plans) return;
      renderOwnerBar();
      ensureSchedule();
      var currentPlans = shownPlans();
      var monthKey = cy + '-' + pad2(cm + 1);
      var days = byDay(currentPlans);
      var hasOverdue = overdue(currentPlans).length > 0;
      var todayIso = today();
      var monthItems = 0;
      Object.keys(days).forEach(function (key) {
        if (key.slice(0, 7) !== monthKey) return;
        monthItems += days[key].activities.filter(function (a) { return isActive(a, 'activities'); }).length
          + days[key].tasks.filter(function (t) { return isActive(t, 'tasks'); }).length;
      });
      if (title) title.textContent = cy + ' 年 ' + (cm + 1) + ' 月';
      if (monthCount) monthCount.textContent = monthItems ? '本月 ' + monthItems + ' 项安排' : '本月暂无安排';
      var offset = (new Date(cy, cm, 1).getDay() + 6) % 7;
      var total = new Date(cy, cm + 1, 0).getDate();
      var count = Math.ceil((offset + total) / 7) * 7;
      var html = '';
      for (var i = 0; i < count; i++) {
        var dt = new Date(cy, cm, 1 - offset + i);
        var key = dt.getFullYear() + '-' + pad2(dt.getMonth() + 1) + '-' + pad2(dt.getDate());
        var cls = 'cal-cell' + (dt.getMonth() !== cm ? ' out' : '') + (key === sel ? ' sel' : '') + (key === todayIso ? ' today' : '');
        var staff = schedule ? headcount(schedule.days[key]) : 0;
        var cellDots = dots(days[key] || { activities: [], tasks: [] }).slice();
        if (key === todayIso && hasOverdue && cellDots.indexOf('overdue') < 0) cellDots.push('overdue');
        html += '<button type="button" class="' + cls + '" data-key="' + key + '" aria-label="' + dayLabel(key) + (staff ? '，' + staff + ' 人上班' : '') + '"><span class="n">' + dt.getDate() + '</span><span class="cal-dots">' +
          cellDots.map(function (t) { return '<i class="' + t + '"></i>'; }).join('') + '</span></button>';
      }
      grid.innerHTML = html;
      renderDay();
      renderMonthList(days, monthKey);
      renderSync();
    }
    function empty(text) { return '<div class="cal-empty">' + esc(text) + '</div>'; }
    function renderDay() {
      if (!plans) return;
      var days = byDay(shownPlans());
      var items = days[sel] || { activities: [], tasks: [] };
      // 看今天时，把之前没做完的任务折叠放进逾期抽屉，避免刷屏。
      var late = sel === today() ? overdue(shownPlans()) : [];
      var groups = schedule ? (schedule.days[sel] || []) : [];
      var staff = headcount(groups);
      if (dayHead) dayHead.textContent = dayLabel(sel);
      var n = items.activities.length + items.tasks.length;
      var parts = [];
      if (n) parts.push(n + ' 项安排' + (late.length ? ' · 逾期 ' + late.length : ''));
      else if (late.length) parts.push('逾期 ' + late.length + ' 项');
      if (staff) parts.push(staff + ' 人上班');
      if (dayCount) dayCount.textContent = parts.join(' · ') || '暂无安排';
      if (tabPlanCount) tabPlanCount.textContent = (n + late.length) ? String(n + late.length) : '';
      if (tabShiftCount) tabShiftCount.textContent = staff ? String(staff) : '';
      if (shiftBox) shiftBox.innerHTML = !schedule ? empty('排班暂时读不到') : groups.length ? shiftsHtml(groups) : empty('这天没有排班记录');

      var hasActs = items.activities.length > 0;
      var hasTasksOrLate = items.tasks.length > 0 || late.length > 0;
      if (actBox) {
        if (planEmpty) actBox.hidden = !hasActs;
        actBox.innerHTML = hasActs
          ? items.activities.map(function (a) { return activityRow(a, { action: !plans.offline }); }).join('')
          : (planEmpty ? '' : empty('这天没有营销活动'));
      }
      if (taskBox) {
        if (planEmpty) taskBox.hidden = !hasTasksOrLate;
        var tasksHtml = items.tasks.map(function (t) { return taskRow(t); }).join('');
        var lateHtml = late.length
          ? '<details class="tc-overdue-box"><summary><span>历史逾期未完结 ' + late.length + ' 项</span><span class="text-[11px] font-medium">展开</span></summary><div class="pt-1">'
            + late.map(function (t) { return taskRow(t, { late: true }); }).join('')
            + '</div></details>'
          : '';
        taskBox.innerHTML = hasTasksOrLate
          ? (tasksHtml + lateHtml)
          : (planEmpty ? '' : empty('这天没有全店任务'));
      }
      if (planEmpty) {
        var allEmpty = !hasActs && !hasTasksOrLate;
        planEmpty.hidden = !allEmpty;
        if (allEmpty && !planEmpty.innerHTML.trim()) {
          planEmpty.innerHTML = '<div class="bento-well text-center py-4 px-3"><div class="font-body-sm text-[12.5px] text-muted">当日暂无活动与任务安排</div>'
            + '<button type="button" data-cal-jump-month class="mt-2 px-3 py-1 rounded-full bg-paper text-ink font-label-sm text-[11.5px] font-medium active:opacity-70" style="box-shadow:0 0 0 1px #dddcd5;">查看本月全部排期 ›</button></div>';
        }
      }
    }
    function renderSync() {
      if (!sync) return;
      sync.textContent = plans.offline
        ? '离线排期'
        : (plans.synced_at ? clock(plans.synced_at) + ' 同步' : '飞书已连');
    }
    // 刚处理过的卡片留在列表里，让老板看到「已派发 / 已忽略」的结果，而不是点一下就消失。
    var settled = [];
    function rememberSettled(proposal) {
      settled = [proposal].concat(settled.filter(function (item) { return item.proposal_id !== proposal.proposal_id; })).slice(0, 5);
    }
    function renderPending(list) {
      list = Array.isArray(list) ? list : [];
      if (!pendingSection) return;
      var hasCollapsible = Boolean(pendingDrawer || pendingToggle);
      if (list.length) {
        var stillExists = list.some(function (p) { return p.proposal_id === expandedProposalId; });
        if (!stillExists) expandedProposalId = list[0].proposal_id;
      } else {
        expandedProposalId = '';
      }
      var cards = list.map(function (p) {
        return hasCollapsible
          ? proposalCardHtml(p, { collapsible: true, collapsed: p.proposal_id !== expandedProposalId })
          : proposalCardHtml(p);
      }).concat(settled.map(function (p) {
        return hasCollapsible ? proposalCardHtml(p, { collapsible: true, collapsed: true }) : proposalCardHtml(p);
      }));
      pendingSection.hidden = !cards.length;
      var heading = document.getElementById('calPendingTitle');
      if (heading) heading.textContent = list.length ? '待我确认' : '刚刚处理';
      var desc = document.getElementById('calPendingDesc');
      if (desc) desc.textContent = list.length
        ? 'Veno 整理好的安排，点确认后才会写入日历、任务表并通知群里；不点就不会发生任何事。'
        : '这次已经处理完的安排如下，结果已同步到日历和任务表。';
      if (pendingCount) pendingCount.textContent = String(list.length);
      if (pendingPreview) {
        if (list.length) {
          var previewTitles = list.slice(0, 2).map(proposalSummaryTitle).join(' · ');
          pendingPreview.textContent = list.length > 2 ? (previewTitles + ' 等 ' + list.length + ' 项') : previewTitles;
        } else {
          pendingPreview.textContent = '已全部处理';
        }
      }
      if (pendingBox) {
        pendingBox.innerHTML = cards.join('');
        mountProposals(pendingBox, function (proposal) {
          // 没写成功的卡片还是待确认，不算已处理。
          if (proposal.status !== 'pending') {
            rememberSettled(proposal);
            if (proposal.proposal_id === expandedProposalId) expandedProposalId = '';
          }
          refresh();
        });
      }
      syncPendingDrawer();
    }
    function refresh() {
      return Promise.all([loadPlans(), loadPending().catch(function () { return []; })]).then(function (out) {
        plans = out[0];
        render();
        renderPending(out[1]);
        renderBadges(out[1]);
      });
    }
    function bind(id, fn) { var el = document.getElementById(id); if (el) el.addEventListener('click', fn); }
    // 翻月后选中那天跟着换到新月份的 1 号（和原老板端日历一致），否则所选日期会落在排班范围之外。
    bind('calPrev', function () { cm -= 1; if (cm < 0) { cm = 11; cy -= 1; } sel = cy + '-' + pad2(cm + 1) + '-01'; render(); });
    bind('calNext', function () { cm += 1; if (cm > 11) { cm = 0; cy += 1; } sel = cy + '-' + pad2(cm + 1) + '-01'; render(); });
    bind('calTodayBtn', function () { var d = noon(today()); cy = d.getFullYear(); cm = d.getMonth(); sel = today(); render(); });
    bind('calRetry', refresh);
    bind('calPendingToggle', function () {
      pendingOpen = !pendingOpen;
      syncPendingDrawer();
    });
    if (pendingLink) {
      pendingLink.addEventListener('click', function (e) {
        if (!pendingSection) return;
        e.preventDefault();
        pendingOpen = true;
        syncPendingDrawer();
        pendingSection.scrollIntoView({ behavior: 'smooth', block: 'start' });
      });
    }
    bind('calOwnerToggle', function () {
      ownerOpen = !ownerOpen;
      renderOwnerBar();
    });
    if (daySeg) {
      daySeg.addEventListener('click', function (e) {
        var btn = e.target.closest('[data-cal-tab]');
        if (!btn) return;
        setDayTab(btn.getAttribute('data-cal-tab'));
      });
    }
    if (planEmpty) {
      planEmpty.addEventListener('click', function (e) {
        if (e.target.closest('[data-cal-jump-month]')) setDayTab('month');
      });
    }
    if (monthListBox) {
      monthListBox.addEventListener('click', function (e) {
        var row = e.target.closest('[data-jump-date]');
        if (!row) return;
        var nextDate = row.getAttribute('data-jump-date');
        if (!nextDate) return;
        sel = nextDate;
        var d = noon(sel);
        if (d.getMonth() !== cm || d.getFullYear() !== cy) { cm = d.getMonth(); cy = d.getFullYear(); }
        render();
        setDayTab('plan');
      });
    }
    // 新建活动：懒调用 window.TOSActivityCreate，不依赖脚本加载先后顺序。
    bind('calNewAct', function () {
      if (window.TOSActivityCreate && typeof window.TOSActivityCreate.open === 'function') {
        window.TOSActivityCreate.open(refresh, { date: sel });
      }
    });
    grid.addEventListener('click', function (e) {
      var b = e.target.closest('.cal-cell');
      if (!b) return;
      sel = b.getAttribute('data-key');
      var d = noon(sel);
      if (d.getMonth() !== cm) { cm = d.getMonth(); cy = d.getFullYear(); }
      render();
    });
    if (ownerBar) ownerBar.addEventListener('click', function (e) {
      var chip = e.target.closest('.cal-owner');
      if (!chip) return;
      ownerFilter = chip.getAttribute('data-owner') || '';
      try {
        var next = new URL(location.href);
        if (ownerFilter) next.searchParams.set('owner', ownerFilter);
        else { next.searchParams.delete('owner'); next.searchParams.delete('calendarOwner'); }
        history.replaceState(null, '', next);
      } catch (_) {}
      render();
    });
    document.addEventListener('tos:proposal-resolved', function () { refresh(); });
    var initRange = monthRange(cy, cm);
    var cachedSchedInit = swrRead('sched:' + initRange[0] + ':' + initRange[1]);
    if (cachedSchedInit) schedule = cachedSchedInit;
    var cachedPlans = swrRead('plans');
    var cachedPending = swrRead('pending');
    if (cachedPending) {
      renderPending(cachedPending);
      renderBadges(cachedPending);
    }
    if (cachedPlans) {
      plans = cachedPlans;
      render();
      if (sync) sync.textContent = '缓存 · 同步中';
    } else {
      grid.innerHTML = '';
      if (actBox) actBox.innerHTML = empty('加载中…');
      if (taskBox) taskBox.innerHTML = empty('加载中…');
      if (shiftBox) shiftBox.innerHTML = empty('加载中…');
    }
    refresh().catch(function () {
      if (cachedPlans) return;
      if (sync) sync.textContent = '连接失败';
      if (actBox) actBox.innerHTML = empty('没有读到营销活动');
      if (taskBox) taskBox.innerHTML = empty('没有读到全店任务');
    });
    return { refresh: refresh };
  }

  function boot() {
    // ?veno=demo 是整页演示模式，不连链路。
    if (/[?&]veno=demo(&|$)/.test(location.search)) return;
    if (document.querySelector('[data-cal-page]')) {
      calendarRefresh = calendarPage();
      return;
    }
    var hasBadge = document.querySelector('[data-cal-badge]');
    var hasBar = document.querySelector('[data-cal-bar]');
    if (hasBar) {
      var cachedBar = swrRead('plans');
      if (cachedBar) renderBar(cachedBar);
      loadPlans().then(renderBar, function () { return null; });
    }
    if (hasBadge) {
      var cachedBadge = swrRead('pending');
      if (cachedBadge) renderBadges(cachedBadge);
      refreshBadges();
    }
  }

  var style = document.createElement('style');
  style.textContent = [
    '.tc-row{display:flex;align-items:flex-start;gap:12px;padding:11px 0;border-bottom:1px solid #e8e5dd}',
    '.tc-row:last-child{border-bottom:0}',
    '.tc-row-main{flex:1;min-width:0}',
    '.tc-row-muted .tc-title{color:#626777}',
    '.tc-title{font-size:13.5px;color:#1a2238;line-height:1.45}',
    '.tc-meta,.tc-note{font-size:11px;color:#626777;margin-top:3px;line-height:1.55}',
    '.tc-note{display:-webkit-box;-webkit-line-clamp:1;-webkit-box-orient:vertical;overflow:hidden}',
    '.tc-act{flex-shrink:0;display:inline-flex;align-items:center;font-size:12px;color:#8a6a2f;padding-top:2px}',
    '.tc-act .material-symbols-outlined{font-size:16px}',
    '.tc-tag{flex-shrink:0;padding:1.5px 7px;border-radius:6px;font-size:10.5px;line-height:16px;font-weight:500;white-space:nowrap}',
    '.tc-gold{background:rgba(168,135,74,.14);color:#8a6a2f}',
    '.tc-green{background:rgba(63,98,84,.12);color:#3f6254}',
    '.tc-risk{background:rgba(155,75,56,.11);color:#9b4b38}',
    '.tc-muted{background:#efeeeb;color:#626777}',
    '.tp-card{border-radius:18px;background:rgba(242,239,232,.72);padding:12px 14px 14px}',
    '.tp-settled{background:rgba(242,239,232,.5)}',
    '.tp-head{display:flex;align-items:center;justify-content:space-between;gap:8px}',
    '.tp-kicker{font-size:11px;font-weight:600;letter-spacing:.04em;color:#8a6a2f}',
    '.tp-wait{font-size:10.5px;color:#626777}',
    '.tp-check{font-size:18px;color:#3f6254}',
    '.tp-title{font-size:14.5px;font-weight:600;color:#1a2238;margin-top:6px;line-height:1.45}',
    '.tp-sub{font-size:11px;color:#626777;margin-top:2px}',
    '.tp-list{margin-top:8px}',
    '.tp-line{display:flex;flex-direction:column;gap:1px;padding:7px 0;border-bottom:1px solid rgba(221,220,213,.7)}',
    '.tp-line:last-child{border-bottom:0}',
    '.tp-line-main{font-size:12.5px;color:#1a2238;line-height:1.5}',
    '.tp-line-meta{font-size:11px;color:#626777}',
    '.tp-settled .tp-line-main{color:#45464d}',
    '.tp-result{margin-top:6px;font-size:12px;color:#3f6254;line-height:1.6}',
    '.tp-followup{margin-top:10px;width:100%;height:38px;border:0;border-radius:999px;background:#fcfbf8;color:#1a2238;box-shadow:inset 0 0 0 1px #d5d2c8;font-family:inherit;font-size:12.5px;font-weight:500;display:inline-flex;align-items:center;justify-content:center;gap:6px;cursor:pointer;transition:transform .18s cubic-bezier(.2,.7,.3,1)}',
    '.tp-followup:active{transform:scale(.98)}',
    '.tp-reply-box{margin-top:8px}',
    '.tp-reply-bar{display:flex;align-items:center;justify-content:space-between;font-size:11px;color:#626777;margin-bottom:5px}',
    '.tp-reply-edit{width:100%;box-sizing:border-box;border-radius:12px;border:1px solid #d5d2c8;background:#fcfbf8;padding:9px 11px;font-family:inherit;font-size:12.5px;line-height:1.65;color:#1a2238;resize:vertical;outline:none}',
    '.tp-reply-edit:focus{border-color:#8a6a2f}',
    '.tp-replace-opt{display:flex;align-items:center;gap:6px;margin-top:7px;font-size:11.5px;color:#626777;cursor:pointer}',
    '.tp-error{margin-top:8px;font-size:11.5px;color:#9b4b38;line-height:1.5}',
    '.tp-actions{display:flex;gap:8px;margin-top:12px}',
    '.tp-btn{flex:1;height:42px;border:0;border-radius:999px;font-family:inherit;font-size:13px;font-weight:500;transition:transform .18s cubic-bezier(.2,.7,.3,1)}',
    '.tp-btn:active{transform:scale(.97)}',
    '.tp-btn:disabled{opacity:.55}',
    '.tp-ghost{background:#fcfbf8;color:#1a2238;box-shadow:inset 0 0 0 1px #dddcd5}',
    '.tp-primary{background:#1a2238;color:#fcfbf8}',
    '.cal-badge{font-size:11px;font-weight:500;color:#8a6a2f;background:rgba(168,135,74,.14);border-radius:999px;padding:3px 10px}',
    '.cal-badge-count{position:absolute;top:-4px;right:-4px;min-width:18px;height:18px;padding:0 5px;border-radius:999px;background:#9b4b38;color:#fff;font-size:10.5px;line-height:18px;text-align:center;font-weight:600}',
    '.tc-shifts{padding:10px 12px;border-radius:14px;background:rgba(238,232,219,.6)}',
    '.tc-shift{display:flex;align-items:baseline;gap:12px;font-size:13px;line-height:1.8}',
    '.tc-shift b{flex:0 0 40px;color:#765b2b;font-weight:600}',
    '.tc-shift span{flex:1;min-width:0;color:#1a2238}',
    '.tc-shift small{flex-shrink:0;color:#626777;font-size:11px}',
  ].join('\n');
  document.head.appendChild(style);

  window.TOSPlan = {
    today: today,
    addDays: addDays,
    md: md,
    short: short,
    dayLabel: dayLabel,
    esc: esc,
    // Veno 工作台页的问答也用这个地址，和日历、待确认卡片走同一条链路。
    apiBase: API,
    loadPlans: loadPlans,
    loadPending: loadPending,
    resolve: resolve,
    upcoming: upcoming,
    byDay: byDay,
    dots: dots,
    activityRow: activityRow,
    taskRow: taskRow,
    proposalCardHtml: proposalCardHtml,
    mountProposals: mountProposals,
    refreshBadges: refreshBadges,
    refresh: function () { return calendarRefresh ? calendarRefresh.refresh() : Promise.resolve(); },
    calendarPage: calendarPage,
    monthRange: monthRange,
    loadSchedule: loadSchedule,
    headcount: headcount,
    // Veno 工作台日历弹层用的演示数据形状：把真实排期映射成原来的 CAL 条目。
    // 排班（早班/晚班 + 人名）排在当天最前面；rank 决定列表顺序。
    toEvents: function (plans, schedule) {
      var out = [];
      if (schedule && schedule.days) {
        Object.keys(schedule.days).forEach(function (d) {
          schedule.days[d].forEach(function (g) {
            out.push({ d: d, t: g.shift, e: '', type: 'shift', name: g.staff.join('、'), owner: '', live: true, kind: 'shift', meta: g.staff.length + ' 人', count: g.staff.length, rank: g.shift === '晚班' ? 1 : 0 });
          });
        });
      }
      plans.activities.forEach(function (a) {
        out.push({ d: a.event_date, t: '全天', e: '', type: 'campaign', name: a.title, owner: a.owner || '待定', live: true, kind: 'activity', id: a.id, meta: a.status || '待采用', rank: 2 });
      });
      plans.tasks.forEach(function (t) {
        out.push({ d: t.due, t: t.start || '当天', e: t.end || '', type: 'operations', name: t.title, owner: t.owner, live: true, kind: 'task', id: t.id, meta: t.state || '草稿', rank: 3 });
      });
      return out;
    },
  };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
})();
