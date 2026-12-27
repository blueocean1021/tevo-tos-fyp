// 老板端 4.0 中英切换层。中文是源，英文靠 assets/i18n-dict.js 的词表 + 规则翻译。
// 页面只引这一份脚本；动态渲染的节点由 MutationObserver 兜底，接口请求会自动带上 x-tos-lang。
(function () {
  'use strict';
  var STORE = 'tos-lang';
  var ATTRS = ['placeholder', 'aria-label', 'title', 'alt'];
  var params = new URLSearchParams(location.search);
  var qlang = params.get('lang');
  var saved = null;
  try { saved = localStorage.getItem(STORE); } catch (e) {}
  var lang = (qlang === 'en' || qlang === 'zh') ? qlang : (saved === 'en' ? 'en' : 'zh');
  if (qlang === 'en' || qlang === 'zh') { try { localStorage.setItem(STORE, qlang); } catch (e) {} }
  window.TOS_LANG = lang;
  if (lang === 'en') document.documentElement.setAttribute('lang', 'en');

  var DICT = {};
  var FRAG = {};
  var FRAG_KEYS = null;
  var dictLoadPromise = null;
  var selfScript = (document.currentScript && document.currentScript.src)
    ? document.currentScript
    : document.querySelector('script[src*="i18n.js"]');
  var ASSET_BASE = selfScript && selfScript.src ? new URL('.', selfScript.src).href : 'assets/';
  var EN_MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  var EN_WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

  function syncDictionaries() {
    DICT = window.TOS_I18N_DICT || DICT || {};
    FRAG = window.TOS_I18N_FRAG || FRAG || {};
    FRAG_KEYS = Object.keys(FRAG)
      .filter(function (key) { return key.length >= 2; })
      .sort(function (a, b) { return b.length - a.length; });
  }

  function loadScriptOnce(url) {
    return new Promise(function (resolve) {
      if (typeof document === 'undefined' || !document.head) { resolve(); return; }
      var script = document.createElement('script');
      script.src = url;
      script.async = true;
      script.onload = function () { resolve(); };
      script.onerror = function () { resolve(); };
      document.head.appendChild(script);
    });
  }

  function ensureEnDictionaries() {
    if (lang !== 'en') return Promise.resolve();
    if (window.TOS_I18N_DICT && window.TOS_I18N_FRAG) {
      if (!FRAG_KEYS) syncDictionaries();
      return Promise.resolve();
    }
    if (dictLoadPromise) return dictLoadPromise;
    var tasks = [];
    if (!window.TOS_I18N_DICT) tasks.push(loadScriptOnce(ASSET_BASE + 'i18n-dict.js'));
    if (!window.TOS_I18N_FRAG) tasks.push(loadScriptOnce(ASSET_BASE + 'i18n-frag.js'));
    dictLoadPromise = Promise.all(tasks).then(function () {
      syncDictionaries();
    });
    return dictLoadPromise;
  }

  function unitOf(count, one, many) {
    return Number(String(count).replace(/,/g, '')) === 1 ? '1 ' + one : count + ' ' + many;
  }
  function units(text) {
    return String(text)
      .replace(/(\d+(?:\.\d+)?)\s*万/g, function (_, n) { return (Number(n) * 10).toFixed(1) + 'k'; })
      .replace(/(\d[\d,]*)\s*分钟/g, function (_, n) { return unitOf(n, 'min', 'min'); })
      .replace(/(\d[\d,]*)\s*单/g, function (_, n) { return unitOf(n, 'order', 'orders'); })
      .replace(/(\d[\d,]*)\s*项/g, function (_, n) { return unitOf(n, 'item', 'items'); })
      .replace(/(\d[\d,]*)\s*笔/g, function (_, n) { return unitOf(n, 'entry', 'entries'); })
      .replace(/(\d[\d,]*)\s*人/g, function (_, n) { return unitOf(n, 'person', 'staff'); })
      .replace(/(\d[\d,]*)\s*张/g, function (_, n) { return unitOf(n, 'voucher', 'vouchers'); })
      .replace(/(\d[\d,]*)\s*条/g, '$1')
      .replace(/(\d[\d,]*)\s*种/g, function (_, n) { return unitOf(n, 'type', 'types'); })
      .replace(/(\d[\d,]*)\s*克/g, '$1 g')
      .replace(/(\d[\d,]*)\s*天/g, function (_, n) { return unitOf(n, 'day', 'days'); })
      .replace(/(\d[\d,]*)\s*次/g, function (_, n) { return unitOf(n, 'time', 'times'); })
      .replace(/(\d[\d,]*)\s*篇/g, function (_, n) { return unitOf(n, 'post', 'posts'); })
      .replace(/(\d[\d,]*)\s*个/g, '$1');
  }

  // 组合翻译：整句没命中时，按标点和数字拆开，逐段替换片段词，再兜底数字单位。
  function compose(text) {
    if (!FRAG_KEYS) syncDictionaries();
    var out = String(text);
    out = out.replace(/(\d{4})\s*年\s*(\d{1,2})\s*月/g, function (_, year, month) {
      return EN_MONTHS[Number(month) - 1] + ' ' + year;
    });
    out = out.replace(/(\d{1,2})月(\d{1,2})日/g, function (_, month, day) {
      return EN_MONTHS[Number(month) - 1] + ' ' + Number(day);
    });
    out = out.replace(/(\d{1,2})\s*月\s*(\d{1,2})\s*日/g, function (_, month, day) {
      return EN_MONTHS[Number(month) - 1] + ' ' + Number(day);
    });
    out = out.replace(/周([日一二三四五六])/g, function (_, day) {
      return EN_WEEKDAYS['日一二三四五六'.indexOf(day)];
    });
    out = out.replace(/(\d{1,2}:\d{2})\s*开始/g, 'Starts $1');
    out = out.replace(/(^|[·，,；;（(]\s*)仅/g, '$1Only ');
    out = out.replace(/缺货\s*(\d+)\s*项（近\s*7\s*天上报）/g, function (_, n) { return n + ' stock-outs (reported in the last 7 days)'; });
    out = out.replace(/今日到货\s*(\d+)\s*单/g, function (_, n) { return 'Arrivals today: ' + n; });
    out = out.replace(/待到货\s*(\d+)\s*单/g, function (_, n) { return n + ' pending arrival'; });
    out = out.replace(/今日\s*(\d+)\s*单/g, function (_, n) { return 'Today ' + unitOf(n, 'order', 'orders'); });
    out = out.replace(/近\s*7\s*天/g, 'last 7 days');
    out = out.replace(/（元）/g, '(CNY)').replace(/\(元\)/g, '(CNY)');
    out = out.replace(/(\d+)\s*天(曝光|访问|下单|赞藏|笔记)/g, function (_, n, kind) {
      var label = { '曝光': 'day impressions', '访问': 'day visits', '下单': 'day orders', '赞藏': 'day likes & saves', '笔记': 'day posts' }[kind];
      return n + '-' + label;
    });
    out = out.replace(/(\d+)\s*日(曝光|阅读|访问|下单|赞藏|笔记)/g, function (_, n, kind) {
      var label = { '曝光': 'day impressions', '阅读': 'day views', '访问': 'day visits', '下单': 'day orders', '赞藏': 'day likes & saves', '笔记': 'day posts' }[kind];
      return n + '-' + label;
    });
    out = out.replace(/，/g, ', ').replace(/、/g, ', ').replace(/；/g, '; ')
      .replace(/（/g, ' (').replace(/）/g, ') ').replace(/：/g, ': ');
    for (var i = 0; i < FRAG_KEYS.length; i += 1) {
      var key = FRAG_KEYS[i];
      if (out.indexOf(key) !== -1) out = out.split(key).join(' ' + FRAG[key] + ' ');
    }
    out = units(out);
    return out
      .replace(/\s+([,.;:!?%])/g, '$1')
      .replace(/\(\s+/g, '(')
      .replace(/\s+\)/g, ')')
      .replace(/\s{2,}/g, ' ')
      .replace(/^[\s,;·]+|[\s,;·]+$/g, '')
      .trim();
  }

  // 带数字的动态句只能靠规则：先整句匹配，再统一处理单位。
  var RULES = window.TOS_I18N_RULES || [
    [/^巡检未完成$/, function () { return 'Unfinished inspections'; }],
    [/^订单量变化$/, function () { return 'Order volume change'; }],
    [/^客单价变化$/, function () { return 'Avg ticket change'; }],
    [/^历史日报$/, function () { return 'Past report'; }],
    [/^美团外卖$/, function () { return 'Meituan Delivery'; }],
    [/^营业日内退款$/, function () { return 'Same-day refund'; }],
    [/^小程序菜单\s*·\s*实时上下架$/, function () { return 'Mini-program menu · Live availability'; }],
    [/^正在读最近的点评…$/, function () { return 'Loading recent reviews…'; }],
    [/^需要联网\s*·\s*TOS\s*老板端$/, function () { return 'Offline · TOS Owner Panel'; }],
    [/^当前没有网络$/, function () { return 'You are offline'; }],
    [/^经营数据需要联网读取。已缓存的页面可以继续浏览，数据将在恢复网络后更新。$/, function () { return 'Live store data requires an internet connection. Cached pages remain viewable and will update once reconnected.'; }],
    [/^重新加载$/, function () { return 'Reload'; }],
    [/^台卡直收$/, function () { return 'QR standee direct'; }],
    [/^台卡直收（未建单）$/, function () { return 'QR standee (unrecorded)'; }],
    [/^美团收款码直收（未建\s*POS\s*单）$/, function () { return 'Meituan QR direct (not entered in POS)'; }],
    [/^仅店内\s*SOP$/, function () { return 'In-store SOP only'; }],
    [/^含台卡综合笔单价$/, function () { return 'Blended avg incl. QR standee'; }],
    [/^核对算毛利\s*›$/, function () { return 'Estimate margin ›'; }],
    [/^(?:跟|在)\s*Veno\s*确认所售产品测算毛利\s*[→›]$/, function () { return 'Estimate margin with Veno →'; }],
    [/^暂无品项明细，理论毛利率未计入该笔；确认所售产品可测算毛利$/, function () { return 'No item breakdown yet, excluded from SOP margin; confirm sold items to estimate margin'; }],
    [/^这部分美团收款码进账无\s*POS\s*点单\s*SKU\s*与专项原料成本明细，按严谨口径暂未计入上方经营利润。$/, function () { return 'These Meituan QR receipts lack POS SKU and ingredient cost records, so they are excluded from operating profit above.'; }],
    [/^独立收款码直收且未补录\s*POS\s*订单的款项，已计入实收看板，但无品项与\s*SOP\s*原料明细，未并入上方月度净利润以免虚增。$/, function () { return 'Unrecorded QR standee receipts are included in revenue dashboards, but excluded from monthly net profit above due to missing SKU/ingredient details.'; }],
    [/^店内\s*(¥[\d,.]+)\s*\+\s*台卡\s*(¥[\d,.]+)$/, function (_, pos, qr) { return 'In-store ' + pos + ' + QR ' + qr; }],
    [/^店内\s*(.+?)\s*\+\s*台卡\s*(.+)$/, function (_, pos, qr) { return 'In-store ' + units(pos) + ' + QR ' + units(qr); }],
    [/^含台卡未建单收款\s*(¥[\d,.]+)（(\d+)\s*笔）$/, function (_, amt, cnt) { return 'Incl. unrecorded QR ' + amt + ' (' + unitOf(cnt, 'entry', 'entries') + ')'; }],
    [/^台卡未建单收款\s*·\s*(\d+)\s*笔$/, function (_, cnt) { return 'Unrecorded QR · ' + unitOf(cnt, 'entry', 'entries'); }],
    [/^另有未建单台卡收款\s*(¥[\d,.]+)$/, function (_, amt) { return 'Plus unrecorded QR ' + amt; }],
    [/^(\d+)\s*笔\s*·\s*未计入净利$/, function (_, cnt) { return unitOf(cnt, 'entry', 'entries') + ' · Excl. from profit'; }],
    [/^(\d{4})年(\d{1,2})月(.*)$/, function (_, year, month, rest) {
      var head = EN_MONTHS[Number(month) - 1] + ' ' + year;
      var tail = String(rest || '')
        .replace(/截至今日/g, 'through today')
        .replace(/成本含估算/g, 'incl. est. cost')
        .replace(/净利率/g, 'net margin')
        .replace(/另有台卡未建单\s*(¥[\d,.]+)\s*未计入利润/g, 'excl. $1 unrecorded QR from profit');
      return head + tail;
    }],
    [/^营收：有账本的月份用\s*Tevo_Cost\s*实收；账本未覆盖的月份用\s*POS\s*逐日实收累计（本月为截至今日）。$/, function () { return 'Revenue: uses Tevo_Cost ledger where closed; otherwise sums daily POS net revenue (month-to-date for current month).'; }],
    [/^工资：实际月用账本；缺月优先取店长端应发合计，取不到用近\s*3\s*个有效月加权（50\/30\/20）。$/, function () { return 'Wages: uses ledger for closed months; otherwise manager payroll estimate, falling back to 3-month weighted avg (50/30/20).'; }],
    [/^水电：缺月用近\s*3\s*个有效月加权（50\/30\/20）；房租沿用最近一次实际值；异常月（净利率低于\s*-20%）不参与加权。$/, function () { return 'Utilities: 3-month weighted avg (50/30/20) when missing; rent carries latest actual; outlier months (net margin < -20%) excluded.'; }],
    [/^原料：优先取采购单据应计（采购总额\s*-\s*待确认\s*-\s*异常），覆盖不足时回退加权均值；营销：取财务端手工录入。$/, function () { return 'Ingredients: accrued from procurement orders (total minus pending/flagged), falling back to weighted avg; marketing from manual entries.'; }],
    [/^本月未结束时，成本按已过天数折算，避免拿整月估算对比几天的营收。$/, function () { return 'For an in-progress month, costs are prorated by elapsed days to avoid comparing full-month estimates against partial-month revenue.'; }],
    [/^退款笔数$/, function () { return 'Refund count'; }],
    [/^退款金额$/, function () { return 'Refund amount'; }],
    [/^退款率$/, function () { return 'Refund rate'; }],
    [/^订单量与团购核销拆分未接入。$/, function () { return 'Order count and Groupon redemption breakdown are not connected.'; }],
    [/^当日实收\s*(.+?)，营业额\s*(.+?)，折扣与佣金\s*(.+?)。近四周同日均值\s*(.+?)。$/, function (_, net, revenue, discount, avg) {
      return 'Net revenue ' + net + ', revenue ' + revenue + ', discounts & commission ' + discount + '. 4-week same-day average ' + avg + '.';
    }],
    [/^下单转化\s*(.+)$/, function (_, value) { return 'Order conversion ' + value; }],
    [/^转化\s*(.+)$/, function (_, value) { return 'Conversion ' + value; }],
    [/^订单量、客单价、桌均、翻台率、时段结构未接入。$/, function () { return 'Order count, avg ticket, spend per table, turnover and daypart mix are not connected.'; }],
    [/^暂无风险项$/, function () { return 'No risks'; }],
    [/^小红书\s*\/\s*抖音\s*\/\s*Instagram 平台流量未接入$/, function () { return 'Xiaohongshu / Douyin / Instagram traffic is not connected'; }],
    [/^当日无外卖订单$/, function () { return 'No delivery orders today'; }],
    [/^数据周报$/, function () { return 'Weekly data report'; }],
    [/^(晚市|午市|下午茶)实收\s*(¥[\d,.]+)，占全天\s*([\d.]+%)，较近\s*7\s*日日均\s*([+\-]?[\d.]+%)。峰值\s*(\d{1,2}:\d{2})\s*(¥[\d,.]+)。订单量、客单价与翻台率未接入。$/, function (_, period, amount, share, change, time, peak) {
      var label = { '晚市': 'Evening', '午市': 'Lunch', '下午茶': 'Afternoon tea' }[period] || period;
      return label + ' net revenue ' + amount + ', ' + share + ' of daily total, ' + change + ' vs 7-day average. Peak ' + time + ' ' + peak + '. Order count, avg ticket and turnover are not connected.';
    }],
    [/^订单量、客单价、桌均、翻台率、菜品结构未接入。$/, function () { return 'Order count, avg ticket, spend per table, turnover and menu mix are not connected.'; }],
    [/^曝光来源、内容表现未接入。$/, function () { return 'Impression sources and content performance are not connected.'; }],
    [/^营业额\s*(¥[\d,.]+)，实收\s*(¥[\d,.]+)，(\d+)\s*单，客单\s*(¥[\d,.]+)，较昨日\s*([+\-]?[\d.]+%)$/, function (_, revenue, net, orders, aov, wow) {
      return 'Revenue ' + revenue + ', net revenue ' + net + ', ' + orders + ' orders, avg ticket ' + aov + ', ' + wow + ' vs yesterday';
    }],
    [/^门店应用$/, function () { return 'Store apps'; }],
    [/^数据来自 Tevo_Cost 月度账本（(.+?) 至 (.+?)）。净现金流、利润分配、单品毛利排名暂未接入；营业实收不等同银行到账。$/, function (_, from, to) {
      var fmt = function (s) { var m = /(\d{4})年(\d{1,2})月/.exec(s); return m ? EN_MONTHS[Number(m[2]) - 1] + ' ' + m[1] : s; };
      return 'Source: Tevo_Cost monthly ledger (' + fmt(from) + ' – ' + fmt(to) + '). Cash flow, profit distribution and per-product margin ranking are not connected; revenue is not the same as bank receipts.';
    }],
    [/^抖音\s*\/\s*Instagram 流量$/, function () { return 'Douyin / Instagram traffic'; }],
    [/^仅美团\/点评提供曝光-访问-下单同口径。$/, function () { return 'Only Meituan/Dianping provide impressions, visits and orders on the same basis.'; }],
    [/^投放花费与 ROI 未接入；券核销为美团\/点评口径。$/, function () { return 'Ad spend and ROI are not connected; voucher redemptions follow Meituan/Dianping.'; }],
    [/^今日共\s*(\d+)\s*项待处理，风险\s*(\d+)\s*条、运营建议\s*(\d+)\s*条。(?:待确认报货单\s*(\d+)\s*张已列出；)?活动\/任务来自经营日历。$/, function (_, total, risks, advice, pending) {
      return total + ' pending items today: ' + risks + ' risks, ' + advice + ' operations suggestions.' + (pending ? ' ' + pending + ' restock requests to confirm are listed;' : '') + ' Campaigns and tasks come from the business calendar.';
    }],
    [/^今日曝光\s*(.+?)，访问\s*(.+?)，下单\s*(.+?)；曝光→访问\s*(.+?)，访问→下单\s*(.+?)。(?:近\s*7\s*天曝光\s*(.+?)。)?其他平台流量未接入。$/, function (_, exposure, visits, orders, ev, vo, week) {
      return 'Today impressions ' + exposure + ', visits ' + visits + ', orders ' + String(orders).replace(/\s*单$/, '') + '; impressions → visits ' + ev + ', visits → orders ' + vo + '.' + (week ? ' Last 7 days impressions ' + week + '.' : '') + ' Other platform traffic is not connected.';
    }],
    [/^美团\/点评流量未接入，无法判断曝光与转化。$/, function () { return 'Meituan/Dianping traffic is not connected; cannot assess impressions or conversion.'; }],
    [/^全天峰值\s*(\d{1,2}:\d{2})（(.+?)）；晚市占\s*(\d+)%，午市占\s*(\d+)%。桌位数与翻台率未接入。$/, function (_, time, amount, dinner, lunch) {
      return 'Peak ' + time + ' (' + amount + '); dinner ' + dinner + '%, lunch ' + lunch + '%. Table count and turnover are not connected.';
    }],
    [/^vs\s*近\s*7\s*日日均\s*(.+)$/, function (_, value) { return 'vs 7-day average ' + value; }],
    [/^近\s*7\s*日日均$/, function () { return '7-day average'; }],
    [/^近\s*7\s*天时段热力$/, function () { return '7-day hourly heatmap'; }],
    [/^流量未接入$/, function () { return 'Traffic not connected'; }],
    [/^当前仅美团\/点评提供曝光-访问-下单口径；小红书仅有内容数据。$/, function () { return 'Only Meituan/Dianping provide impressions, visits and orders on the same basis; Xiaohongshu has content data only.'; }],
    [/^逐日曝光$/, function () { return 'Daily impressions'; }],
    [/^柱高为曝光人数$/, function () { return 'Bar height = impressions'; }],
    [/^请假：PA 未提供请假\/审批记录$/, function () { return 'Leave: PA does not provide leave or approval records'; }],
    [/^查看\s*›$/, function () { return 'View ›'; }],
    [/^现有库存\s*<\s*安全库存。$/, function () { return 'Current stock < safety stock.'; }],
    [/^(\d{4})年(\d{1,2})月\s*(.+?)\s*(¥[\d,.-]+)，占总成本\s*([\d.]+%|—)(?:，较上月\s*([+\-]?[\d.]+%|—))?。当月实收\s*(¥[\d,.-]+|—)、净利\s*(¥[\d,.-]+|—)。科目明细未接入，无法拆到单项。$/, function (_, year, month, label, amount, share, mom, revenue, net) {
      return EN_MONTHS[Number(month) - 1] + ' ' + year + ' ' + (DICT[label] || label) + ' ' + amount + ', ' + share + ' of total cost' + (mom ? ', ' + mom + ' vs last month' : '') + '. Net revenue ' + revenue + ', net profit ' + net + '. Cost categories are not connected, so no item-level breakdown.';
    }],
    [/^最近月度\s*(.+?)；科目明细、供应商与单价未接入。$/, function (_, month) {
      return 'Latest month: ' + compose(month) + '. Cost categories, suppliers and unit prices are not connected.';
    }],
    [/^(\d{1,2})\s*月$/, function (_, month) { return EN_MONTHS[Number(month) - 1]; }],
    [/^总成本$/, function () { return 'Total cost'; }],
    [/^近\s*7\s*天无待处理缺货$/, function () { return 'No pending stock-outs in the last 7 days'; }],
    [/^今天内$/, function () { return 'Today'; }],
    [/^员工未打卡$/, function () { return 'Staff missing punch'; }],
    [/^未打卡会影响薪资核算与排班$/, function () { return 'Missing punches affect payroll and scheduling'; }],
    [/^拖延回复会流失潜在顾客$/, function () { return 'Delayed replies lose potential customers'; }],
    [/^问问\s*(.+?)…$/, function (_, name) { return 'Ask ' + name + '…'; }],
    [/^本日没有待复核记录$/, function () { return 'No items to review today'; }],
    [/^本日没有需重拍记录$/, function () { return 'No reshoots required today'; }],
    [/^本日暂无报损记录$/, function () { return 'No wastage records today'; }],
    [/^报损缺单价，金额暂未折算。早班备料收率、配方产出仍没有登记，未接入。$/, function () { return 'Wastage has no unit price, so amounts are not calculated. Morning prep yield and recipe output are not logged yet.'; }],
    [/^区域\s*×\s*班次矩阵、照片预览、复核人与标准照：PA 未提供。AI 结论、理由、拍摄人与时间取自当日拍摄记录；另有\s*(\d+)\s*条未审。$/, function (_, count) {
      return 'Area × shift matrix, photo preview, reviewer and reference photos: not provided by PA. AI verdicts, reasons, photographers and times come from today\'s shots; ' + count + ' more unreviewed.';
    }],
    [/^暂无真实待处理项$/, function () { return 'No real pending items'; }],
    [/^无待确认$/, function () { return 'Nothing to confirm'; }],
    [/^无待核验$/, function () { return 'Nothing to verify'; }],
    [/^按最近一次盘点计$/, function () { return 'Based on the latest stocktake'; }],
    [/^按库存流水单价折算$/, function () { return 'Calculated from inventory transaction unit prices'; }],
    [/^盘点不全，货值只含上面这部分食材$/, function () { return 'Stocktake incomplete. Inventory value covers only the ingredients listed above.'; }],
    [/^待核验\s*(\d+)\s*条$/, function (_, count) { return count + ' pending verification'; }],
    [/^(\d+)\s*批$/, function (_, count) { return count + (Number(count) === 1 ? ' batch' : ' batches'); }],
    [/^盘点\s*(\d+)\s*条待核验，核验后计入货值$/, function (_, count) { return count + ' stocktake entries pending verification; counted after verification.'; }],
    [/^首月盘点，货值只含已盘食材$/, function () { return 'First-month stocktake. Inventory value covers only counted ingredients.'; }],
    [/^备料登记记录实际投料与产出；配方没有登记应产量，收率暂不算。$/, function () { return 'Prep logs record actual inputs and output. The recipe does not log expected output, so yield is not calculated.'; }],
    [/^近\s*7\s*天无缺货上报$/, function () { return 'No stock-outs reported in the last 7 days'; }],
    [/^群通知没发出去$/, function () { return 'Group notice was not sent'; }],
    [/^正在写入…$/, function () { return 'Writing…'; }],
    [/^正在处理…$/, function () { return 'Processing…'; }],
    [/^上次没成功（(.+)），可以再点一次$/, function (_, error) { return 'Last attempt failed (' + error + '). You can try again.'; }],
    [/^已同步\s*(\d{1,2}:\d{2})$/, function (_, time) { return 'Synced ' + time; }],
    [/^(\d{1,2})月(\d{1,2})日\s*周(.)$/, function (_, month, day, weekday) {
      var index = '日一二三四五六'.indexOf(weekday);
      return EN_MONTHS[Number(month) - 1] + ' ' + Number(day) + (index >= 0 ? ' · ' + EN_WEEKDAYS[index] : '');
    }],
    [/^较昨日(同期)?\s*(.*)$/, function (_, same, value) { return 'vs. yesterday' + (same ? ' (same time)' : '') + (value ? ' ' + units(value) : ''); }],
    [/^较上月(同期)?\s*(.*)$/, function (_, same, value) { return 'vs. last month' + (same ? ' (same period)' : '') + ' ' + units(value); }],
    [/^[+\-−]?\d[\d,.]*\s*(单|项|笔|人|张|条|种|分钟|克)$/, function (value) { return units(value); }],
    [/^(.+?)迟到\s*(\d+)\s*分钟$/, function (_, name, minutes) { return name + ' late by ' + minutes + ' min'; }],
    [/^(.+?)缺卡$/, function (_, name) { return name + ' missing punch'; }],
    [/^班次\s*(.+)$/, function (_, shift) { return 'Shift: ' + (DICT[shift] || shift); }],
    [/^缺货\s*(\d+)\s*项待处理$/, function (_, count) { return count + ' stock-outs pending'; }],
    [/^紧急\s*(\d+)\s*项$/, function (_, count) { return 'Urgent: ' + count; }],
    [/^(.+) 已过上班时间仍未打卡，确认到岗$/, function (_, names) { return names + ' have not clocked in after shift start. Confirm attendance.'; }],
    [/^回复\s*(\d+)\s*条待处理评价(?:，其中差评\s*(\d+)\s*条)?$/, function (_, total, bad) {
      return 'Reply to ' + total + ' pending reviews' + (bad ? ', including ' + bad + ' negative' : '');
    }],
    [/^(\d+)\s*张报货单待确认，尽快处理$/, function (_, count) { return count + ' restock requests pending confirmation. Please review.'; }],
    [/^今日报损\s*(\d+)\s*笔$/, function (_, count) { return 'Wastage today: ' + count + ' entries'; }],
    [/^单\s*·\s*已完成\s*(.+)$/, function (_, value) { return 'Orders · Completed ' + units(value); }],
    [/^平均出餐\s*(.*?)\s*·\s*退款率\s*(.*?)\s*·\s*超时\s*(.*)$/, function (_, prep, refund, overdue) {
      return 'Avg prep ' + prep + ' · Refund rate ' + refund + ' · Overdue ' + overdue;
    }],
    [/^到岗\s*(\d+)\s*\/\s*(\d+)，迟到\s*(\d+)\s*人(?:（([^）]*)）)?，缺卡\s*(\d+)\s*人(?:（([^）]*)）)?(?:，未到点\s*(\d+)\s*人(?:（([^）]*)）)?)?$/, function (_, on, head, late, lateNames, miss, missNames, notYet, notYetNames) {
      var parts = ['On duty ' + on + ' / ' + head];
      parts.push('Late ' + late + (lateNames ? ' (' + lateNames.replace(/(\d+)\s*分/g, '$1 min') + ')' : ''));
      parts.push('Missing punch ' + miss + (missNames ? ' (' + missNames + ')' : ''));
      if (notYet) parts.push('Not yet due ' + notYet + (notYetNames ? ' (' + notYetNames + ')' : ''));
      return parts.join(' · ');
    }],
    [/^卫生\s*(\d+)\/(\d+)，(\d+)\s*个点位未拍(?:；待复核\s*(\d+)\s*个)?$/, function (_, done, total, pending, review) {
      return 'Inspection ' + done + '/' + total + ' · ' + pending + ' checkpoints not photographed' + (review ? ' · ' + review + ' to review' : '');
    }],
    [/^(\d+)\s*个点位未拍$/, function (_, count) { return count + ' checkpoints not photographed'; }],
    [/^未拍\s*(\d+)\s*个点位$/, function (_, count) { return count + ' checkpoints not photographed'; }],
    [/^最近盘点\s*(\d{2}-\d{2})?(?:\s*·\s*(\d+)\s*种食材有盘点数)?$/, function (_, date, count) {
      return (date ? 'Last stocktake ' + date : 'Latest stocktake') + (count ? ' · ' + count + ' ingredients counted' : '');
    }],
    [/^(\d+)\s*种食材有盘点数$/, function (_, count) { return count + ' ingredients counted'; }],
    [/^(\d+)\s*单待确认$/, function (_, count) { return count + (count === '1' ? ' restock request' : ' restock requests') + ' to confirm'; }],
    [/^今日\s*(\d+)\s*单(?:\s*·\s*(\d+)\s*单未填金额(?:：(.+))?)?$/, function (_, orders, unpriced, names) {
      return 'Today ' + unitOf(orders, 'order', 'orders') + (unpriced ? ' · ' + unitOf(unpriced, 'order', 'orders') + ' without amount' + (names ? ': ' + names : '') : '');
    }],
    [/^今日到货\s*(\d+)\s*单(?:\s*·\s*待到货\s*(\d+)\s*单)?$/, function (_, arrived, pending) {
      return 'Arrivals today: ' + arrived + (pending ? ' · ' + pending + ' pending' : '');
    }],
    [/^近\s*7\s*天报损\s*(\d+)\s*笔\s*·\s*待核验\s*(.+)$/, function (_, entries, pending) { return 'Wastage last 7 days: ' + entries + ' entries · ' + pending + ' to verify'; }],
    [/^报损\s*(\d+)\s*笔（近\s*7\s*天(?:，(.*?))?）$/, function (_, entries, amount) {
      return 'Wastage ' + entries + ' entries (last 7 days' + (amount ? ', ' + amount : '') + ')';
    }],
    [/^缺货\s*(\d+)\s*项（近\s*7\s*天上报）$/, function (_, count) { return count + ' stock-outs (reported in the last 7 days)'; }],
    [/^完整分析\s*·\s*待处理\s*(\d+)\s*项$/, function (_, count) { return 'Full analysis · ' + count + ' pending'; }],
    [/^(\d+)\s*人异常$/, function (_, count) { return count + ' staff exceptions'; }],
    [/^早班\s*(\d+)\s*·\s*晚班\s*(\d+)$/, function (_, early, late) { return 'Morning shift ' + early + ' · Evening shift ' + late; }],
    [/^券核销金额\s*·\s*核销率\s*(.+)$/, function (_, rate) { return 'Voucher redemption amount · Redemption rate ' + rate; }],
    [/^实收占比\s*·\s*单量未接入$/, function () { return 'Revenue share · Order count not connected'; }],
    [/^仅\s*(\d+)\/(\d+)\s*种有数(?:（(.+)）)?$/, function (_, own, total, note) {
      return 'Only ' + own + '/' + total + ' ingredients counted' + (note ? ' (' + (DICT[note] || compose(note)) + ')' : '');
    }],
    [/^(\d+)\s*项安排$/, function (_, count) { return count + ' upcoming items'; }],
    [/^已建\s*(\d+)\s*项任务(?: · (\d+)\s*项已存在，跳过)?(?: · (.+))?$/, function (_, created, skipped, notice) {
      return 'Created ' + created + ' tasks' + (skipped ? ' · ' + skipped + ' already existed, skipped' : '') + (notice ? ' · ' + (DICT[notice] || compose(notice)) : '');
    }],
    [/^近\s*(\d+)\s*天(.*)$/, function (_, n, rest) {
      var sub = String(rest || '').trim();
      if (!sub) return 'Last ' + n + ' days';
      var t = DICT[sub] || composeOrNull(sub) || units(sub);
      return 'Last ' + n + ' days ' + t;
    }],
    [/^(\d+)\s*星及以下$/, function (_, n) { return n + '★ & below'; }],
    [/^Veno\s*判断暂不可用(?:\s*·\s*(.+))?$/, function (_, reason) {
      var r = reason ? (DICT[reason.trim()] || (reason.trim() === '网络中断' ? 'Network offline' : composeOrNull(reason.trim()) || reason.trim())) : '';
      return 'Veno insight unavailable' + (r ? ' · ' + r : '');
    }],
    [/^查看依据(?:\s*·\s*(\d+)\s*个数据集)?$/, function (_, n) {
      return n ? ('View basis · ' + unitOf(n, 'dataset', 'datasets')) : 'View basis';
    }],
    [/^本次用到\s*(\d+)\s*个数据源$/, function (_, n) { return unitOf(n, 'data source', 'data sources') + ' used'; }],
    [/^展开全部\s*(\d+)\s*行$/, function (_, n) { return 'Show all ' + n + ' rows'; }],
    [/^收起，只看前\s*(\d+)\s*行\s*·\s*共\s*(\d+)\s*行$/, function (_, k, n) { return 'Collapse (' + k + ' of ' + n + ' rows)'; }],
    [/^昨天\s*·\s*(\d+)\s*个会话$/, function (_, n) { return 'Yesterday · ' + unitOf(n, 'chat', 'chats'); }],
    [/^本月\s*(\d+)\s*项安排$/, function (_, n) { return unitOf(n, 'item', 'items') + ' this month'; }],
    [/^(\d+)\s*人上班$/, function (_, n) { return n + ' on duty'; }],
    [/^(\d+)\s*个准备节点(同步平移)?$/, function (_, n, shift) { return unitOf(n, 'prep step', 'prep steps') + (shift ? ' shifted' : ''); }],
    [/^负责人\s+(.+)$/, function (_, name) { return 'Owner: ' + name; }],
    [/^截止\s+(.+)$/, function (_, d) { return 'Due ' + compose(d); }],
    [/^今日\s*(.*)$/, function (_, value) {
      var sub = String(value || '').trim();
      if (!sub) return 'Today';
      if (DICT['今日' + sub]) return DICT['今日' + sub];
      var t = DICT[sub] || units(sub);
      return /[\u4e00-\u9fa5]/.test(t) ? 'Today ' + (composeOrNull(sub) || sub) : 'Today ' + t;
    }],
    [/^本周\s*(.*)$/, function (_, value) {
      var sub = String(value || '').trim();
      var t = DICT[sub] || units(sub);
      return 'This week ' + (/[\u4e00-\u9fa5]/.test(t) ? (composeOrNull(sub) || sub) : t);
    }],
    [/^本月\s*(.*)$/, function (_, value) {
      var sub = String(value || '').trim();
      var t = DICT[sub] || units(sub);
      return 'This month ' + (/[\u4e00-\u9fa5]/.test(t) ? (composeOrNull(sub) || sub) : t);
    }],
    [/^近\s*7\s*天\s*(.*)$/, function (_, value) {
      var sub = String(value || '').trim();
      var t = DICT[sub] || units(sub);
      return 'Last 7 days ' + (/[\u4e00-\u9fa5]/.test(t) ? (composeOrNull(sub) || sub) : t);
    }],
    [/^(\d{1,2}):(\d{2})\s*更新$/, function (_, hh, mm) { return 'Updated ' + hh + ':' + mm; }],
    [/^(\d+(?:\.\d+)?)\s*万$/, function (_, n) { return (Number(n) * 10).toFixed(1) + 'k'; }],
  ];

  // 业务数据（菜名、巡检项、活动长描述）不做逐词替换，避免中英混杂；UI 短句才走组合翻译。
  function looksLikeData(text) {
    if (text.length > 48 && text.indexOf('·') === -1) return true;
    if (/。/.test(text)) return true;
    if (/[×✖]/.test(text) && /毫升|克|千克|升/.test(text)) return true;
    if (/[（(]/.test(text) && !/\d/.test(text)) return true;
    if (!/\d/.test(text) && text.indexOf('·') === -1) return true;
    return false;
  }

  function composeOrNull(value) {
    var text = String(value);
    if (!/[\u4e00-\u9fa5]/.test(text)) return text;
    var out = compose(text);
    return out !== text ? out : null;
  }

  function translate(input) {
    var s = String(input == null ? '' : input);
    if (lang !== 'en' || !s) return input;
    if (!FRAG_KEYS && (window.TOS_I18N_DICT || window.TOS_I18N_FRAG)) syncDictionaries();
    var t = s.trim();
    if (!t) return input;
    if (!/[\u4e00-\u9fa5]/.test(t)) return input;
    var hit = DICT[t];
    if (hit != null) {
      var dictValue = composeOrNull(hit) ?? String(hit);
      return s.replace(t, dictValue);
    }
    for (var i = 0; i < RULES.length; i += 1) {
      var m = RULES[i][0].exec(t);
      if (m) {
        var ruleValue = String(RULES[i][1].apply(null, m));
        if (/[\u4e00-\u9fa5]/.test(ruleValue)) ruleValue = composeOrNull(ruleValue) ?? ruleValue;
        return s.replace(t, ruleValue);
      }
    }
    var composed = looksLikeData(t) ? null : composeOrNull(t);
    if (composed != null) return s.replace(t, composed);
    if (window.TOS_I18N_AUDIT) {
      var miss = window.__tosI18nMissing || (window.__tosI18nMissing = {});
      miss[t] = (miss[t] || 0) + 1;
    }
    return input;
  }
  window.T = translate;

  function translateNode(node) {
    if (lang !== 'en' || !node) return;
    if (node.nodeType === 3) {
      var value = node.nodeValue;
      var next = translate(value);
      if (next !== value) node.nodeValue = next;
      return;
    }
    if (node.nodeType !== 1) return;
    var el = node;
    if (el.matches && el.matches('[data-i18n-skip]')) return;
    var tag = el.tagName;
    if (tag === 'SCRIPT' || tag === 'STYLE' || tag === 'NOSCRIPT') return;
    for (var i = 0; i < ATTRS.length; i += 1) {
      var attr = ATTRS[i];
      var raw = el.getAttribute && el.getAttribute(attr);
      if (!raw) continue;
      var translated = translate(raw);
      if (translated !== raw) el.setAttribute(attr, translated);
    }
    if (tag === 'TEXTAREA') return;
    var enText = el.getAttribute && el.getAttribute('data-i18n-en');
    if (enText && el.textContent !== enText) el.textContent = enText;
    if (enText) return;
    var child = el.firstChild;
    while (child) {
      var following = child.nextSibling;
      translateNode(child);
      child = following;
    }
  }

  var observer = null;
  function startObserver() {
    if (lang !== 'en' || !window.MutationObserver) return;
    observer = new MutationObserver(function (mutations) {
      for (var i = 0; i < mutations.length; i += 1) {
        var item = mutations[i];
        if (item.type === 'characterData') translateNode(item.target);
        else if (item.type === 'attributes') translateNode(item.target);
        else if (item.addedNodes) {
          for (var j = 0; j < item.addedNodes.length; j += 1) translateNode(item.addedNodes[j]);
        }
      }
    });
    observer.observe(document.body, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ATTRS });
  }

  function switchLang() {
    var next = lang === 'en' ? 'zh' : 'en';
    try { localStorage.setItem(STORE, next); } catch (e) {}
    var url = new URL(location.href);
    url.searchParams.set('lang', next);
    location.href = url.toString();
  }

  function hydrateInitialDates() {
    var dParam = params.get('date');
    var iso = (dParam && /^\d{4}-\d{2}-\d{2}$/.test(dParam))
      ? dParam
      : new Date(Date.now() + 5 * 3600e3).toISOString().slice(0, 10);
    var dt = new Date(iso + 'T12:00:00');
    var m = dt.getMonth() + 1;
    var day = dt.getDate();
    var wk = '日一二三四五六'[dt.getDay()];
    var fullText = lang === 'en'
      ? (EN_MONTHS[m - 1] + ' ' + day + ' · ' + EN_WEEKDAYS[dt.getDay()])
      : (m + '月' + day + '日 周' + wk);
    var shortText = iso.slice(5);
    var fullNodes = document.querySelectorAll('#periodLabel, [data-date-label], [data-init-date="full"]');
    for (var i = 0; i < fullNodes.length; i += 1) {
      var t = (fullNodes[i].textContent || '').trim();
      if (!t || t === '—') fullNodes[i].textContent = fullText;
    }
    var shortNodes = document.querySelectorAll('[data-date-short], [data-init-date="short"]');
    for (var j = 0; j < shortNodes.length; j += 1) {
      var st = (shortNodes[j].textContent || '').trim();
      if (!st || st === '—') shortNodes[j].textContent = shortText;
    }
  }

  function mountAccountMenu(trigger) {
    if (!trigger || trigger.getAttribute('data-acct-wired') === '1') return;
    trigger.setAttribute('data-acct-wired', '1');
    trigger.removeAttribute('onclick');
    var mask = document.createElement('div');
    mask.id = 'tosAcctMask';
    mask.style.cssText = 'position:fixed;inset:0;z-index:139;display:none;background:rgba(26,34,56,.10);';
    var menu = document.createElement('div');
    menu.id = 'tosAcctMenu';
    menu.setAttribute('data-i18n-skip', '');
    menu.style.cssText = 'position:fixed;right:14px;top:calc(env(safe-area-inset-top,0px) + 58px);z-index:140;width:196px;display:none;border-radius:18px;padding:6px;background:rgba(252,251,248,.96);backdrop-filter:blur(18px);-webkit-backdrop-filter:blur(18px);box-shadow:0 14px 36px -10px rgba(26,34,56,.28),0 0 0 1px rgba(26,34,56,.08);font-family:"PingFang SC","Microsoft YaHei",sans-serif;';
    var pushLabel = lang === 'en' ? 'Push notifications' : '消息提醒设置';
    var glossaryLabel = lang === 'en' ? 'Metric definitions' : '指标口径说明';
    var langLabel = lang === 'en' ? '切换为中文' : 'Switch to English';
    var refreshLabel = lang === 'en' ? 'Refresh page' : '刷新当前数据';
    var logoutLabel = lang === 'en' ? 'Sign out' : '退出登录';
    var headLabel = lang === 'en' ? 'Tévo Lounge · Owner' : 'Tévo Lounge · 老板端';
    menu.innerHTML = ''
      + '<div style="padding:8px 10px 6px;font-size:11px;color:#626777;border-bottom:1px solid rgba(221,220,213,.7);margin-bottom:4px;">' + headLabel + '</div>'
      + '<button type="button" data-acct-act="push" style="width:100%;display:flex;align-items:center;gap:9px;padding:10px;border:0;border-radius:12px;background:transparent;color:#1a2238;font-size:13px;font-weight:500;text-align:left;cursor:pointer;"><span class="material-symbols-outlined" style="font-size:18px;color:#b68f48">notifications_active</span><span>' + pushLabel + '</span></button>'
      + '<button type="button" data-acct-act="glossary" style="width:100%;display:flex;align-items:center;gap:9px;padding:10px;border:0;border-radius:12px;background:transparent;color:#1a2238;font-size:13px;font-weight:500;text-align:left;cursor:pointer;"><span class="material-symbols-outlined" style="font-size:18px;color:#626777">help_outline</span><span>' + glossaryLabel + '</span></button>'
      + '<button type="button" data-acct-act="lang" style="width:100%;display:flex;align-items:center;gap:9px;padding:10px;border:0;border-radius:12px;background:transparent;color:#1a2238;font-size:13px;font-weight:500;text-align:left;cursor:pointer;"><span class="material-symbols-outlined" style="font-size:18px;color:#626777">translate</span><span>' + langLabel + '</span></button>'
      + '<button type="button" data-acct-act="refresh" style="width:100%;display:flex;align-items:center;gap:9px;padding:10px;border:0;border-radius:12px;background:transparent;color:#1a2238;font-size:13px;font-weight:500;text-align:left;cursor:pointer;"><span class="material-symbols-outlined" style="font-size:18px;color:#626777">refresh</span><span>' + refreshLabel + '</span></button>'
      + '<button type="button" data-acct-act="logout" style="width:100%;display:flex;align-items:center;gap:9px;padding:10px;border:0;border-radius:12px;background:transparent;color:#9b4b38;font-size:13px;font-weight:500;text-align:left;cursor:pointer;"><span class="material-symbols-outlined" style="font-size:18px;color:#9b4b38">logout</span><span>' + logoutLabel + '</span></button>';
    function clearSwrCache() {
      [window.localStorage, window.sessionStorage].forEach(function (store) {
        if (!store) return;
        try {
          var keys = [];
          for (var i = 0; i < store.length; i += 1) {
            var k = store.key(i);
            if (k && k.indexOf('tos40.swr.v2:') === 0) keys.push(k);
          }
          keys.forEach(function (k) { store.removeItem(k); });
        } catch (e) {}
      });
    }
    function close() { mask.style.display = 'none'; menu.style.display = 'none'; }
    function toggle(e) {
      if (e) { e.preventDefault(); e.stopPropagation(); }
      var open = menu.style.display !== 'block';
      mask.style.display = open ? 'block' : 'none';
      menu.style.display = open ? 'block' : 'none';
    }
    trigger.addEventListener('click', toggle);
    mask.addEventListener('click', close);
    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape' && menu.style.display === 'block') close();
    });
    menu.addEventListener('click', function (e) {
      var btn = e.target && e.target.closest ? e.target.closest('[data-acct-act]') : null;
      if (!btn) return;
      var act = btn.getAttribute('data-acct-act');
      close();
      if (act === 'push') { if (window.TosPush && window.TosPush.openSheet) window.TosPush.openSheet(); }
      else if (act === 'glossary') location.href = '00-指标说明-手机.html';
      else if (act === 'lang') switchLang();
      else if (act === 'refresh') { clearSwrCache(); location.reload(); }
      else if (act === 'logout') location.href = location.pathname.indexOf('/owner/') === 0 ? '/owner/logout' : '/logout';
    });
    document.body.appendChild(mask);
    document.body.appendChild(menu);
  }

  function createLangButton() {
    var button = document.createElement('button');
    button.type = 'button';
    button.setAttribute('data-lang-toggle', '');
    button.setAttribute('data-i18n-skip', '');
    button.textContent = lang === 'en' ? '中文' : 'EN';
    button.setAttribute('aria-label', lang === 'en' ? '切换到中文' : 'Switch to English');
    button.style.cssText = 'height:28px;padding:0 9px;border-radius:999px;border:1px solid rgba(26,34,56,.14);background:rgba(255,255,255,.72);color:#1a2238;font:600 11px/1 "PingFang SC","Microsoft YaHei",sans-serif;display:inline-flex;align-items:center;justify-content:center;flex-shrink:0;cursor:pointer;';
    button.addEventListener('click', switchLang);
    return button;
  }

  function mountToggle() {
    if (document.querySelector('[data-lang-toggle]')) return;
    var acct = document.querySelector('header a[data-path="account-profile"], header a[aria-label="账户中心"], header a[aria-label*="Account" i]');
    if (acct) mountAccountMenu(acct);
    var button = createLangButton();
    var slot = document.querySelector('[data-lang-slot]');
    if (slot) {
      slot.appendChild(button);
      return;
    }
    if (acct && acct.parentNode) {
      if (acct.classList && acct.classList.contains('ml-auto')) {
        acct.classList.remove('ml-auto');
        button.style.marginLeft = 'auto';
      }
      acct.parentNode.insertBefore(button, acct);
      return;
    }
    var headerRow = document.querySelector('header > div');
    if (headerRow) {
      button.style.marginLeft = 'auto';
      headerRow.appendChild(button);
      return;
    }
    button.style.cssText += 'position:fixed;z-index:120;right:12px;bottom:calc(96px + env(safe-area-inset-bottom,0px));backdrop-filter:blur(8px);box-shadow:0 4px 12px rgba(26,34,56,.10);';
    (document.body || document.documentElement).appendChild(button);
  }

  // 只给应用内接口加语言头；第三方和静态资源不动。
  // 接口返回 401 说明登录态已失效：跳回登录页，并把当前页带过去，登录后原地返回。
  var nativeFetch = window.fetch;
  if (nativeFetch) {
    window.fetch = function (input, init) {
      var isApp = false;
      var options = init;
      try {
        var url = typeof input === 'string' ? input : (input && input.url);
        if (url && /\/v1\/|\/api\/owner-workbench\//.test(url)) {
          isApp = true;
          options = init || {};
          var headers = new Headers(options.headers || {});
          headers.set('x-tos-lang', lang);
          options.headers = headers;
        }
      } catch (e) {}
      var result = nativeFetch(input, options);
      if (!isApp) return result;
      return result.then(function (res) {
        if (res && res.status === 401 && location.pathname.indexOf('/owner/') === 0) {
          location.replace('/owner/login?next=' + encodeURIComponent(location.pathname + location.search));
        }
        return res;
      });
    };
  }

  // 外部小红书/点评蓝字链接的跨端跳转层：
  // - 桌面端保持 https 新标签打开；
  // - 手机端（含 iOS 主屏独立 PWA、Safari、Android、飞书，非微信）直走 xhsdiscover:// 原生深链（不带 target="_blank"），
  //   直接拉起小红书 App 看原帖或博主主页，彻底绕开 PWA 内置 SFSafariViewController 与网页登录/滑块拦截；
  // - 若 2.2 秒后页面未切后台（未装 App 或用户点了取消），底部弹出轻量兜底条提供「网页版查看 ↗ / 复制链接」，绝不打断 iOS 系统拉起弹窗；
  // - 微信内置浏览器自动去掉 target="_blank"，帖子走 H5 直开，主页自动复制链接并提示。
  (function initExternalLinks() {
    var ua = (typeof navigator !== 'undefined' && navigator.userAgent) ? navigator.userAgent : '';
    var platform = (typeof navigator !== 'undefined' && navigator.platform) ? navigator.platform : '';
    var touchPoints = (typeof navigator !== 'undefined' && navigator.maxTouchPoints) ? navigator.maxTouchPoints : 0;
    var isIos = /iphone|ipad|ipod/i.test(ua) || (platform === 'MacIntel' && touchPoints > 1);
    var isAndroid = /android|harmonyos|arkweb/i.test(ua);
    var isMobile = isIos || isAndroid;
    var isWeChat = /micromessenger/i.test(ua);

    function escAttr(s) {
      return String(s == null ? '' : s)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;');
    }

    function parseXhsTarget(rawUrl) {
      var u = String(rawUrl || '').trim();
      if (!/^https:\/\/(?:[a-z0-9-]+\.)*(?:xiaohongshu\.com|xhslink\.com|tevoai\.cn|dianping\.com|meituan\.com)(?:\/|$)/i.test(u)) {
        return null;
      }
      var noteMatch = u.match(/^https:\/\/(?:[a-z0-9-]+\.)*xiaohongshu\.com\/(?:explore|discovery\/item)\/([0-9a-fA-F]{16,32})(?:[/?#]|$)/i);
      if (noteMatch) {
        return { kind: 'xhs_note', id: noteMatch[1], scheme: 'xhsdiscover://item/' + noteMatch[1], web: u };
      }
      var userMatch = u.match(/^https:\/\/(?:[a-z0-9-]+\.)*xiaohongshu\.com\/user\/profile\/([0-9a-fA-F]{16,32})(?:[/?#]|$)/i);
      if (userMatch) {
        return { kind: 'xhs_user', id: userMatch[1], scheme: 'xhsdiscover://user/' + userMatch[1], web: u };
      }
      var dpDealMatch = u.match(/^https:\/\/(?:[a-z0-9-]+\.)*dianping\.com\/(?:tuan\/)?deal\/(\d+)(?:[/?#]|$)/i);
      if (dpDealMatch) {
        return { kind: 'dp_deal', id: dpDealMatch[1], scheme: 'dianping://tuandeal?id=' + dpDealMatch[1], web: u };
      }
      var dpShopMatch = u.match(/^https:\/\/(?:[a-z0-9-]+\.)*dianping\.com\/shop\/([A-Za-z0-9_-]{6,40})(?:[/?#]|$)/i);
      if (dpShopMatch) {
        var dpId = dpShopMatch[1];
        var dpScheme = /^\d+$/.test(dpId)
          ? 'dianping://shopinfo?id=' + dpId + '&shopid=' + dpId
          : 'dianping://shopinfo?shopuuid=' + encodeURIComponent(dpId);
        return { kind: 'dp_shop', id: dpId, scheme: dpScheme, web: u };
      }
      var dpSearchMatch = u.match(/^https:\/\/(?:[a-z0-9-]+\.)*dianping\.com\/shoplist\/\d+\/search\?[^#]*?(?:^|[?&])keyword=([^&#]+)/i);
      if (dpSearchMatch) {
        var rawKw = dpSearchMatch[1];
        var cleanKw = rawKw;
        try {
          cleanKw = encodeURIComponent(decodeURIComponent(rawKw).replace(/[（()）]+/g, ' ').replace(/\s+/g, ' ').trim());
        } catch (e) {}
        return { kind: 'dp_search', id: cleanKw, scheme: 'dianping://searchshoplist?keyword=' + cleanKw, web: u };
      }
      return { kind: 'web', id: '', scheme: '', web: u };
    }

    function anchorHtml(rawUrl, innerTextEscaped, opts) {
      var t = parseXhsTarget(rawUrl);
      if (!t) return innerTextEscaped;
      var cls = escAttr((opts && opts.className) || 'active:opacity-60');
      var style = escAttr((opts && opts.style) || 'color:#2563eb;font-weight:500;text-decoration:none;');
      if (!isMobile) {
        return '<a href="' + escAttr(t.web) + '" target="_blank" rel="noopener noreferrer" data-ext-web="' + escAttr(t.web) + '" class="' + cls + '" style="' + style + '">' + innerTextEscaped + '</a>';
      }
      if (!isWeChat && t.scheme) {
        return '<a href="' + escAttr(t.scheme) + '" data-ext-web="' + escAttr(t.web) + '" data-xhs-scheme="' + escAttr(t.scheme) + '" data-xhs-kind="' + escAttr(t.kind) + '" class="' + cls + '" style="' + style + '">' + innerTextEscaped + '</a>';
      }
      if (isWeChat) {
        var extra = t.kind === 'xhs_user' ? ' data-wechat-copy="1"' : '';
        return '<a href="' + escAttr(t.web) + '" data-ext-web="' + escAttr(t.web) + '" data-xhs-kind="' + escAttr(t.kind) + '"' + extra + ' class="' + cls + '" style="' + style + '">' + innerTextEscaped + '</a>';
      }
      return '<a href="' + escAttr(t.web) + '" target="_blank" rel="noopener noreferrer" data-ext-web="' + escAttr(t.web) + '" class="' + cls + '" style="' + style + '">' + innerTextEscaped + '</a>';
    }

    function copyUrlText(text) {
      if (typeof navigator !== 'undefined' && navigator.clipboard && navigator.clipboard.writeText) {
        return navigator.clipboard.writeText(text).catch(function () { fallbackCopyText(text); });
      }
      fallbackCopyText(text);
      return Promise.resolve();
    }

    function fallbackCopyText(text) {
      if (typeof document === 'undefined' || !document.body) return;
      var ta = document.createElement('textarea');
      ta.value = text;
      ta.setAttribute('readonly', '');
      ta.style.cssText = 'position:fixed;left:-9999px;top:0;opacity:0;font-size:16px;';
      document.body.appendChild(ta);
      ta.focus();
      ta.select();
      try { ta.setSelectionRange(0, text.length); } catch (e) {}
      try { document.execCommand('copy'); } catch (e) {}
      ta.remove();
    }

    var toastTimer = null;
    function hideFallbackToast() {
      if (toastTimer) { clearTimeout(toastTimer); toastTimer = null; }
      var old = typeof document !== 'undefined' ? document.getElementById('tosXhsFallbackToast') : null;
      if (old) old.remove();
    }

    function showFallbackToast(opts) {
      if (typeof document === 'undefined' || !document.body) return;
      hideFallbackToast();
      var webUrl = opts.webUrl || '';
      var kind = opts.kind || 'xhs_note';
      var isDp = kind.indexOf('dp_') === 0;
      var defaultMsg = isDp
        ? (lang === 'en' ? 'Dianping App not opened' : '未拉起大众点评 App')
        : (lang === 'en' ? 'Xiaohongshu App not opened' : '未拉起小红书 App');
      var message = opts.message || defaultMsg;
      var bar = document.createElement('div');
      bar.id = 'tosXhsFallbackToast';
      bar.setAttribute('data-i18n-skip', '');
      bar.style.cssText = 'position:fixed;left:14px;right:14px;bottom:calc(78px + env(safe-area-inset-bottom,0px));z-index:9999;display:flex;align-items:center;gap:8px;padding:10px 12px;border-radius:16px;background:rgba(26,34,56,.94);color:#fcfbf8;font:500 12.5px/1.4 -apple-system,"PingFang SC","Microsoft YaHei",sans-serif;box-shadow:0 12px 28px rgba(26,34,56,.32);';
      var canOpenWeb = (kind === 'xhs_note' || isDp) && webUrl;
      var openBtn = canOpenWeb
        ? '<a href="' + escAttr(webUrl) + '" target="_blank" rel="noopener noreferrer" data-toast-open="1" style="flex-shrink:0;padding:5px 10px;border-radius:999px;background:#b68f48;color:#fcfbf8;font-size:12px;font-weight:600;text-decoration:none;">' + (lang === 'en' ? 'Open web ↗' : '网页版查看 ↗') + '</a>'
        : '';
      var copyBtn = webUrl
        ? '<button type="button" data-toast-copy="1" style="flex-shrink:0;padding:5px 10px;border-radius:999px;border:1px solid rgba(252,251,248,.28);background:transparent;color:#fcfbf8;font-size:12px;font-weight:500;cursor:pointer;">' + (lang === 'en' ? 'Copy link' : '复制链接') + '</button>'
        : '';
      var closeBtn = '<button type="button" data-toast-close="1" aria-label="关闭" style="flex-shrink:0;width:24px;height:24px;border:0;border-radius:999px;background:rgba(255,255,255,.12);color:#fcfbf8;font-size:13px;line-height:1;cursor:pointer;">✕</button>';
      bar.innerHTML = '<span style="flex:1;min-width:0;">' + escAttr(message) + '</span>' + openBtn + copyBtn + closeBtn;
      bar.addEventListener('click', function (ev) {
        var el = ev.target && ev.target.closest ? ev.target.closest('[data-toast-open],[data-toast-copy],[data-toast-close]') : null;
        if (!el) return;
        if (el.hasAttribute('data-toast-open') || el.hasAttribute('data-toast-close')) {
          hideFallbackToast();
          return;
        }
        if (el.hasAttribute('data-toast-copy')) {
          copyUrlText(webUrl).then(function () {
            el.textContent = lang === 'en' ? 'Copied' : '已复制';
          });
        }
      });
      document.body.appendChild(bar);
      toastTimer = setTimeout(hideFallbackToast, 8000);
    }

    function upgradeAnchor(a) {
      if (!a || a.tagName !== 'A' || a.getAttribute('data-ext-web')) return;
      var rawHref = a.getAttribute('href') || '';
      if (!/^https:\/\/(?:[a-z0-9-]+\.)*(?:xiaohongshu|dianping)\.com\//i.test(rawHref)) return;
      var t = parseXhsTarget(rawHref);
      if (!t) return;
      a.setAttribute('data-ext-web', t.web);
      if (!isMobile) return;
      if (!isWeChat && t.scheme) {
        a.setAttribute('href', t.scheme);
        a.removeAttribute('target');
        a.removeAttribute('rel');
        a.setAttribute('data-xhs-scheme', t.scheme);
        a.setAttribute('data-xhs-kind', t.kind);
      } else if (isWeChat) {
        a.removeAttribute('target');
        a.setAttribute('data-xhs-kind', t.kind);
        if (t.kind === 'xhs_user') a.setAttribute('data-wechat-copy', '1');
      }
    }

    if (typeof document !== 'undefined') {
      var onPreTouch = function (e) {
        var a = e.target && e.target.closest ? e.target.closest('a[href]') : null;
        if (a) upgradeAnchor(a);
      };
      document.addEventListener('pointerdown', onPreTouch, true);
      document.addEventListener('touchstart', onPreTouch, { capture: true, passive: true });
      document.addEventListener('click', function (e) {
        var a = e.target && e.target.closest ? e.target.closest('a[href]') : null;
        if (!a) return;
        upgradeAnchor(a);
        if (isWeChat && a.getAttribute('data-wechat-copy') === '1') {
          var copyWeb = a.getAttribute('data-ext-web') || '';
          if (copyWeb) {
            e.preventDefault();
            copyUrlText(copyWeb).then(function () {
              showFallbackToast({
                webUrl: copyWeb,
                kind: 'xhs_user',
                message: lang === 'en'
                  ? 'WeChat blocks direct profile launch. Link copied.'
                  : '微信内限制直跳小红书主页，已复制主页链接'
              });
            });
          }
          return;
        }
        var scheme = a.getAttribute('data-xhs-scheme');
        if (!isMobile || isWeChat || !scheme) return;
        // 绝不调用 e.preventDefault()，让 WebKit 原生 .linkActivated 拉起小红书 App；
        // 2.2 秒后若页面仍在前台（未装 App 或用户点了取消），再给底部轻量兜底条。
        var webUrl = a.getAttribute('data-ext-web') || '';
        var kind = a.getAttribute('data-xhs-kind') || 'xhs_note';
        var appLeft = false;
        var markLeft = function () {
          if (document.hidden || document.visibilityState === 'hidden') appLeft = true;
        };
        var markBlur = function () { appLeft = true; };
        var cleanup = function () {
          document.removeEventListener('visibilitychange', markLeft);
          window.removeEventListener('pagehide', markBlur);
          window.removeEventListener('blur', markBlur);
        };
        document.addEventListener('visibilitychange', markLeft);
        window.addEventListener('pagehide', markBlur);
        window.addEventListener('blur', markBlur);
        setTimeout(function () {
          cleanup();
          if (!appLeft && document.visibilityState === 'visible') {
            showFallbackToast({ webUrl: webUrl, kind: kind });
          }
        }, 2200);
      });
    }

    window.TOSExternalLink = {
      isMobile: isMobile,
      isWeChat: isWeChat,
      parseXhsTarget: parseXhsTarget,
      anchorHtml: anchorHtml,
      upgradeAnchor: upgradeAnchor
    };
  })();

  window.TOSI18n = {
    lang: lang,
    ensureLoaded: ensureEnDictionaries
  };

  function boot() {
    hydrateInitialDates();
    mountToggle();
    if (lang === 'en') {
      ensureEnDictionaries().then(function () {
        document.title = translate(document.title);
        translateNode(document.body);
        startObserver();
      });
    }
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
})();
