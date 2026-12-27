// 03c 点评评价：列表只读，口碑判断与回复草稿都走 Veno 同一个模型。
// 无数据一律显示 —；接口失败给重试，不把空值写成“无异常”。
(function () {
  var node = (document.currentScript && document.currentScript.src) ? document.currentScript : document.querySelector('script[src*="owner-reviews.js"]');
  var API = window.OWNER4_API_BASE || (node && node.src ? new URL('.', node.src).pathname.replace(/\/?assets\/$/, '') : '');
  var SWR_NS = 'tos40.swr.v2:';
  var SWR_PREFIX = SWR_NS + 'rv:';
  var SWR_TTL_MS = 12 * 60 * 60 * 1000;
  var SWR_MAX_ENTRIES = 40;
  var SWR_MAX_BYTES = 300 * 1024;
  var listLoadToken = 0;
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
  function swrClearAll() {
    try {
      var store = swrStore();
      if (!store) return;
      var keys = [];
      for (var i = 0; i < store.length; i += 1) {
        var k = store.key(i);
        if (k && k.indexOf(SWR_PREFIX) === 0) keys.push(k);
      }
      keys.forEach(function (k) { store.removeItem(k); });
    } catch (e) {}
  }
  var state = { days: 30, filter: 'all', start: '', end: '', items: [], summary: null, drafts: {}, insight: null, loading: false };
  if (typeof document !== 'undefined' && !document.getElementById('rv-glass-fx')) {
    var fx = document.createElement('style');
    fx.id = 'rv-glass-fx';
    fx.textContent = '.rv-thinking{position:relative;overflow:hidden;color:#856327!important;background:linear-gradient(135deg,rgba(255,252,244,.86),rgba(248,236,208,.72))!important;box-shadow:inset 0 1px 0 rgba(255,255,255,.95),0 0 0 1px rgba(168,135,74,.42),0 6px 14px -6px rgba(168,135,74,.32)!important}'
      + '.rv-thinking::after{content:"";position:absolute;inset:0;background:linear-gradient(105deg,transparent 20%,rgba(255,255,255,.68) 50%,transparent 80%);transform:translateX(-100%);animation:rvGlassSweep 1.8s ease-in-out infinite}'
      + '.rv-skel{position:relative;overflow:hidden}.rv-skel::after{content:"";position:absolute;inset:0;background:linear-gradient(105deg,transparent 25%,rgba(255,255,255,.72) 50%,rgba(218,184,118,.18) 58%,transparent 80%);transform:translateX(-100%);animation:rvGlassSweep 1.9s ease-in-out infinite}'
      + '@keyframes rvGlassSweep{0%{transform:translateX(-100%)}100%{transform:translateX(120%)}}'
      + '@media (prefers-reduced-motion:reduce){.rv-thinking::after,.rv-skel::after{animation:none!important}}';
    document.head.appendChild(fx);
  }

  function $(id) { return document.getElementById(id); }
  function esc(value) {
    return String(value == null ? '' : value).replace(/[&<>"']/g, function (ch) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch];
    });
  }
  function num(value, digits) {
    if (typeof value !== 'number' || !isFinite(value)) return '—';
    return digits ? value.toFixed(digits) : String(value);
  }
  function stars(rating) {
    if (typeof rating !== 'number' || !isFinite(rating)) return '—';
    var full = Math.floor(rating);
    var out = '';
    for (var i = 0; i < 5; i += 1) out += i < full ? '★' : '☆';
    return out;
  }
  function shanghaiNow() { return new Date(Date.now() + 5 * 3600e3); }
  function isoDay(date) { return date.toISOString().slice(0, 10); }
  function startOfDays(days) {
    var date = shanghaiNow();
    date.setUTCDate(date.getUTCDate() - (days - 1));
    return isoDay(date);
  }
  function timeLabel(iso) {
    var value = String(iso || '');
    return value.length >= 16 ? value.slice(5, 16).replace('T', ' ') : '—';
  }

  function syncChips() {
    var rangeBox = $('rvRange');
    if (rangeBox) rangeBox.style.setProperty('--seg-idx', state.days === 90 ? '1' : '0');
    var ranges = document.querySelectorAll('#rvRange [data-days]');
    for (var i = 0; i < ranges.length; i += 1) {
      var activeR = Number(ranges[i].getAttribute('data-days')) === state.days;
      ranges[i].classList.toggle('is-active', activeR);
      ranges[i].classList.toggle('on', activeR);
      ranges[i].setAttribute('aria-selected', activeR ? 'true' : 'false');
    }
    var filterBox = $('rvFilter');
    if (filterBox) {
      var fIdx = state.filter === 'pending' ? '1' : state.filter === 'bad' ? '2' : '0';
      filterBox.style.setProperty('--seg-idx', fIdx);
    }
    var filters = document.querySelectorAll('#rvFilter [data-filter]');
    for (var j = 0; j < filters.length; j += 1) {
      var activeF = filters[j].getAttribute('data-filter') === state.filter;
      filters[j].classList.toggle('is-active', activeF);
      filters[j].classList.toggle('on', activeF);
      filters[j].setAttribute('aria-selected', activeF ? 'true' : 'false');
    }
  }

  function paintSummary() {
    var s = state.summary || {};
    var elPlat = $('rvS-platform');
    var elAvg = $('rvS-average');
    var elPend = $('rvS-pending');
    var elBad = $('rvS-bad');
    if (elPlat) elPlat.textContent = num(s.platformRating);
    if (elAvg) elAvg.textContent = num(s.averageRating);
    if (elPend) {
      elPend.textContent = typeof s.pending === 'number' ? String(s.pending) : '—';
      elPend.classList.toggle('text-gold', typeof s.pending === 'number' && s.pending > 0);
    }
    if (elBad) {
      elBad.textContent = typeof s.badCount === 'number' ? String(s.badCount) : '—';
      elBad.classList.toggle('text-risk', typeof s.badCount === 'number' && s.badCount > 0);
    }
  }

  function draftBlock(item) {
    var draft = state.drafts[item.id];
    if (!draft) {
      return '<div data-draft class="hidden mt-2.5 bento-well p-3">'
        + '<div class="font-label-sm text-[10px] text-muted mb-1">Veno 草稿</div>'
        + '<p data-draft-text class="text-[12.5px] leading-[1.7] text-ink whitespace-pre-wrap">Veno 正在写…</p>'
        + '<div class="mt-2 flex items-center gap-2"><button type="button" data-act="copy" class="rv-chip on">复制</button>'
        + '<a data-act="ask" class="rv-chip" href="#">继续问 Veno</a></div></div>';
    }
    var ask = '帮我再改一版这条点评回复：' + String(item.text || '').slice(0, 80) + (String(item.text || '').length > 80 ? '…' : '');
    return '<div data-draft class="mt-2.5 bento-well p-3">'
      + '<div class="font-label-sm text-[10px] text-muted mb-1">Veno 草稿</div>'
      + '<p data-draft-text class="text-[12.5px] leading-[1.7] text-ink whitespace-pre-wrap">' + esc(draft) + '</p>'
      + '<div class="mt-2 flex items-center gap-2"><button type="button" data-act="publish" class="rv-chip on">确认发布</button>'
      + '<button type="button" data-act="copy" class="rv-chip">复制</button>'
      + '<a data-act="ask" class="rv-chip" href="02-Veno工作台-手机.html?ask=' + encodeURIComponent(ask) + '">继续问 Veno</a></div></div>';
  }

  function openReviewPhoto(src) {
    if (!src) return;
    var old = document.getElementById('rvPhotoPreview');
    if (old) old.remove();
    var overlay = document.createElement('div');
    overlay.id = 'rvPhotoPreview';
    overlay.className = 'fixed inset-0 z-[120] bg-black/80 backdrop-blur-sm flex flex-col items-center justify-center p-4';
    overlay.innerHTML = '<img src="' + esc(src) + '" alt="" referrerpolicy="no-referrer" class="max-w-full max-h-[82vh] rounded-[16px] object-contain shadow-2xl"/>'
      + '<button type="button" class="mt-4 px-4 py-1.5 rounded-full bg-white/20 text-white font-label-sm text-[12px]">关闭预览</button>';
    overlay.addEventListener('click', function () { overlay.remove(); });
    document.body.appendChild(overlay);
  }

  function reviewCard(item) {
    var pending = !item.replied;
    var pics = Array.isArray(item.pictures) ? item.pictures.filter(function (p) { return p && (p.url || p.thumbUrl); }).slice(0, 9) : [];
    var mediaHtml = pics.length
      ? '<div class="mt-2.5 grid grid-cols-3 gap-1.5">' + pics.map(function (p) {
        var full = p.url || p.thumbUrl;
        var thumb = p.thumbUrl || p.url;
        return '<button type="button" data-act="preview" data-src="' + esc(full) + '" class="block w-full overflow-hidden rounded-[10px] bg-cream active:scale-95 transition" style="aspect-ratio:1/1;padding:0;border:0;cursor:pointer;box-shadow:0 0 0 1px rgba(26,34,56,0.08)">'
          + '<img src="' + esc(thumb) + '" alt="" loading="lazy" referrerpolicy="no-referrer" style="width:100%;height:100%;object-fit:cover;display:block"/></button>';
      }).join('') + '</div>'
      : '';
    return '<article data-id="' + esc(item.id) + '" class="owner-card rounded-[20px] p-3.5">'
      + '<div class="flex items-start justify-between gap-2">'
      + '<div class="min-w-0"><div class="flex items-center gap-1.5"><span class="text-[12px] leading-none" style="color:#a8874a">' + stars(item.rating) + '</span>'
      + '<span class="font-label-sm text-[10.5px] text-muted">' + num(item.rating, 1) + '</span></div>'
      + '<div class="mt-1 font-label-sm text-[10px] text-muted truncate">' + esc(item.author) + ' · ' + timeLabel(item.publishedAt) + '</div></div>'
      + '<span class="flex-none px-2 py-0.5 rounded-[6px] font-label-sm text-[10px] font-medium" style="background:' + (pending ? '#f6e8c9' : '#eef0ee') + ';color:' + (pending ? '#8a6a2f' : '#626777') + '">' + (pending ? '待回复' : '已回复') + '</span></div>'
      + '<p data-text class="rv-clamp mt-2 text-[13px] leading-[1.7] text-ink">' + esc(item.text || '（无文字内容）') + '</p>'
      + mediaHtml
      + '<div class="mt-2.5 flex items-center gap-2"><button type="button" data-act="expand" class="rv-chip">展开</button>'
      + (pending ? '<button type="button" data-act="draft" class="rv-chip">Veno 帮回</button>' : '')
      + '</div>' + draftBlock(item) + '</article>';
  }

  function renderList(errorText) {
    var box = $('rvList');
    if (!box) return;
    if (state.loading) {
      box.innerHTML = '<div class="owner-card rounded-[20px] p-3.5 space-y-2.5">'
        + '<div class="owner-skel h-3 w-24 rounded-full"></div>'
        + '<div class="owner-skel h-3.5 w-full rounded-full"></div>'
        + '<div class="owner-skel h-3.5 w-3/4 rounded-full"></div></div>'
        + '<div class="owner-card rounded-[20px] p-3.5 space-y-2.5">'
        + '<div class="owner-skel h-3 w-28 rounded-full"></div>'
        + '<div class="owner-skel h-3.5 w-full rounded-full"></div>'
        + '<div class="owner-skel h-3.5 w-2/3 rounded-full"></div></div>';
      if ($('rvCount')) $('rvCount').textContent = '';
      return;
    }
    if (errorText) {
      box.innerHTML = '<button type="button" data-act="retry" class="w-full owner-card rounded-[20px] p-4 text-left font-body-sm text-[12.5px] text-muted">' + esc(errorText) + '</button>';
      if ($('rvCount')) $('rvCount').textContent = '';
      return;
    }
    if (!state.items.length) {
      box.innerHTML = '<div class="owner-card rounded-[20px] p-4 font-body-sm text-[12.5px] text-muted">这个区间没有符合条件的评价。</div>';
      if ($('rvCount')) $('rvCount').textContent = '0 条';
      return;
    }
    box.innerHTML = state.items.map(reviewCard).join('');
    if ($('rvCount')) $('rvCount').textContent = state.items.length + ' 条';
  }

  function renderInsight() {
    var insight = state.insight;
    var headline = $('rvHeadline');
    var priorities = $('rvPriorities');
    var suggestion = $('rvSuggestion');
    var stamp = $('rvStamp');
    if (!insight) {
      headline.textContent = 'Veno 正在读最近的点评…';
      priorities.innerHTML = '';
      suggestion.textContent = '';
      stamp.textContent = '';
      return;
    }
    if (insight.state !== 'ready') {
      headline.textContent = insight.message || 'Veno 暂时读不出结论';
      priorities.innerHTML = '';
      suggestion.textContent = '';
      stamp.textContent = '数据已同步，结论稍后再试。';
      return;
    }
    headline.textContent = insight.headline || '—';
    priorities.innerHTML = (insight.priorities || []).map(function (text, index) {
      return '<li class="flex gap-2"><span class="flex-none w-4 h-4 rounded-full flex items-center justify-center text-[9.5px] font-medium" style="background:#f2efe8;color:#8a6a2f">' + (index + 1) + '</span>'
        + '<span class="text-[12.5px] leading-[1.65] text-ink">' + esc(text) + '</span></li>';
    }).join('');
    suggestion.textContent = insight.suggestion ? '可以这样动：' + insight.suggestion : '';
    stamp.textContent = (insight.generatedAt ? 'Veno 生成于 ' + timeLabel(insight.generatedAt) : '')
      + (insight.observedAt ? ' · 数据截至 ' + timeLabel(insight.observedAt) : '');
  }

  function query() {
    var reply = state.filter === 'pending' ? 'pending' : 'all';
    var rating = state.filter === 'bad' ? 'bad' : 'all';
    return '/owner/v1/owner/reviews?start=' + state.start + '&end=' + state.end + '&reply=' + reply + '&rating=' + rating;
  }

  async function loadList() {
    var url = API + query();
    var token = ++listLoadToken;
    var cached = swrRead(url);
    if (cached) {
      state.items = Array.isArray(cached.items) ? cached.items : [];
      state.summary = cached.summary || null;
      state.observedAt = cached.observedAt || null;
      state.loading = false;
      paintSummary();
      renderList();
      if ($('rvNote')) {
        $('rvNote').textContent = (state.observedAt ? '数据截至 ' + timeLabel(state.observedAt) + ' · ' : '') + '后台更新中…';
      }
    } else {
      state.loading = true;
      renderList();
    }
    try {
      var response = await fetch(url, { headers: { Accept: 'application/json' } });
      var body = await response.json();
      if (token !== listLoadToken) return;
      if (!response.ok || body.code !== 0) throw new Error(body.message || 'LOAD_FAILED');
      var data = body.data || {};
      swrWrite(url, data);
      state.items = Array.isArray(data.items) ? data.items : [];
      state.summary = data.summary || null;
      state.observedAt = data.observedAt || null;
      state.loading = false;
      paintSummary();
      renderList();
      if (state.observedAt) {
        $('rvNote').textContent = '数据截至 ' + timeLabel(state.observedAt)
          + ' · 点评接口只读，回复请到点评商家版发送；Veno 草稿可以直接复制。';
      }
    } catch (error) {
      if (token !== listLoadToken) return;
      if (cached) {
        if ($('rvNote') && state.observedAt) {
          $('rvNote').textContent = '数据截至 ' + timeLabel(state.observedAt) + ' · 展示最近缓存';
        }
        return;
      }
      state.items = [];
      state.summary = null;
      state.loading = false;
      paintSummary();
      renderList('点评数据暂不可用 · 点这里重试');
    }
  }

  async function loadInsight(refresh) {
    var button = $('rvRefresh');
    if (button) {
      button.textContent = 'Veno 研判中…';
      button.classList.add('rv-thinking');
    }
    try {
      var response = await fetch(API + '/owner/v1/owner/reviews/insight', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({ start: state.start, end: state.end, refresh: refresh === true }),
      });
      var body = await response.json();
      state.insight = (body && body.code === 0 && body.data) ? body.data : { state: 'unavailable', message: 'Veno 判断暂不可用' };
    } catch (error) {
      state.insight = { state: 'unavailable', message: 'Veno 判断暂不可用 · 网络中断' };
    }
    if (button) {
      button.classList.remove('rv-thinking');
      button.textContent = '重新判断';
    }
    renderInsight();
  }

  async function loadDraft(article, item) {
    var block = article.querySelector('[data-draft]');
    var text = article.querySelector('[data-draft-text]');
    if (!block || !text) return;
    block.classList.remove('hidden');
    if (state.drafts[item.id]) { text.textContent = state.drafts[item.id]; return; }
    text.textContent = 'Veno 正在写…';
    try {
      var response = await fetch(API + '/owner/v1/owner/reviews/draft', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({ id: item.id, start: state.start, end: state.end }),
      });
      var body = await response.json();
      if (body && body.code === 0 && body.data && body.data.state === 'ready' && body.data.draft) {
        state.drafts[item.id] = body.data.draft;
        text.textContent = body.data.draft;
        article.outerHTML = reviewCard(item);
      } else {
        text.textContent = '这条草稿没生成出来，点“Veno 帮回”再试一次。';
      }
    } catch (error) {
      text.textContent = 'Veno 暂时不可用，点“Veno 帮回”再试一次。';
    }
  }

  function copyText(value, button) {
    var done = function () {
      var old = button.textContent;
      button.textContent = '已复制';
      setTimeout(function () { button.textContent = old; }, 1200);
    };
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(value).then(done).catch(function () { fallback(); });
    } else { fallback(); }
    function fallback() {
      var area = document.createElement('textarea');
      area.value = value;
      area.style.position = 'fixed';
      area.style.opacity = '0';
      document.body.appendChild(area);
      area.select();
      try { document.execCommand('copy'); done(); } catch (error) { /* 复制失败时保留原文供手动选择 */ }
      document.body.removeChild(area);
    }
  }

  function itemOf(article) {
    var id = article && article.getAttribute('data-id');
    return state.items.filter(function (item) { return item.id === id; })[0] || null;
  }

  document.addEventListener('click', function (event) {
    var target = event.target.closest('[data-act],[data-days],[data-filter]');
    if (!target) return;
    if (target.hasAttribute('data-days')) {
      state.days = Number(target.getAttribute('data-days'));
      state.start = startOfDays(state.days);
      state.end = isoDay(shanghaiNow());
      syncChips();
      loadList();
      loadInsight(false);
      return;
    }
    if (target.hasAttribute('data-filter')) {
      state.filter = target.getAttribute('data-filter');
      syncChips();
      loadList();
      return;
    }
    var act = target.getAttribute('data-act');
    var article = target.closest('article');
    if (act === 'retry') { loadList(); return; }
    if (act === 'preview') { openReviewPhoto(target.getAttribute('data-src')); return; }
    if (act === 'expand' && article) {
      var text = article.querySelector('[data-text]');
      if (!text) return;
      var clamped = text.classList.contains('rv-clamp');
      text.classList.toggle('rv-clamp', !clamped);
      target.textContent = clamped ? '收起' : '展开';
      return;
    }
    if (act === 'draft' && article) {
      var item = itemOf(article);
      if (item) loadDraft(article, item);
      return;
    }
    if (act === 'publish' && article) {
      var pubRow = itemOf(article);
      var pubDraft = pubRow ? state.drafts[pubRow.id] : '';
      if (!pubRow || !pubDraft) return;
      if (!window.confirm('确认将这段回复直接发布到平台后台？\n\n' + pubDraft)) return;
      target.disabled = true;
      target.textContent = '发布中…';
      fetch(API + '/owner/v1/owner/reviews/reply', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({ review_id: pubRow.id, content: pubDraft, replace_existing: Boolean(pubRow.replied) }),
      }).then(function (r) { return r.json(); }).then(function (body) {
        if (body && body.code === 0 && body.data && body.data.ok) {
          pubRow.replied = true;
          swrClearAll();
          target.textContent = '已发布';
          article.outerHTML = reviewCard(pubRow);
        } else {
          target.disabled = false;
          target.textContent = '重试发布';
          alert((body && body.message) || '发布失败，请稍后重试');
        }
      }).catch(function () {
        target.disabled = false;
        target.textContent = '重试发布';
        alert('网络中断，请稍后重试');
      });
      return;
    }
    if (act === 'copy' && article) {
      var row = itemOf(article);
      var draft = row ? state.drafts[row.id] : '';
      if (draft) copyText(draft, target);
    }
  });

  $('rvRefresh').addEventListener('click', function () { loadInsight(true); });
  state.start = startOfDays(state.days);
  state.end = isoDay(shanghaiNow());
  syncChips();
  paintSummary();
  loadList().then(function () { loadInsight(false); });
})();
