// 澳门城市大学本科毕业设计（TOS 老板端 4.0 PWA）静态沙箱演示适配器
// 仅在无后端静态托管环境（如 GitHub Pages / 本地静态预览）拦截 /owner/v1/* 与 /watchdog/* 请求，
// 返回结构完整、口径自洽的脱敏示例数据，并在顶部显式标注「静态沙箱演示（示例数据）」。
(function () {
  if (typeof window === 'undefined' || typeof window.fetch !== 'function') return;
  if (window.__TOS_SANDBOX_DEMO_INSTALLED__) return;
  window.__TOS_SANDBOX_DEMO_INSTALLED__ = true;

  var origFetch = window.fetch.bind(window);
  var now = new Date();
  function fmtDate(d) {
    return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
  }
  function shiftDays(delta) {
    var d = new Date(now.getTime() + delta * 86400000);
    return fmtDate(d);
  }
  var todayStr = fmtDate(now);
  var curMonth = todayStr.slice(0, 7);

  function prevMonthStr(ym, offset) {
    var parts = ym.split('-').map(Number);
    var d = new Date(parts[0], parts[1] - 1 - offset, 1);
    return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0');
  }

  // 构造近 14 天脱敏示例趋势（明确为毕设静态沙箱样本）
  var trendBase = [412000, 389000, 465000, 528000, 614000, 682000, 594000, 428000, 405000, 479000, 542000, 636000, 704000, 568400];
  var trendPoints = trendBase.map(function (val, idx) {
    var dt = shiftDays(idx - 13);
    return { date: dt, label: dt.slice(5).replace('-', '/'), value: val };
  });
  var trendAvg = Math.round(trendBase.reduce(function (a, b) { return a + b; }, 0) / trendBase.length);

  var SAMPLE_DAILY = {
    code: 0,
    msg: 'ok',
    meta: { storeId: 'tevo-lounge-demo', updatedAt: now.toISOString(), degraded: [], sandbox: true },
    data: {
      date: todayStr,
      kpis: {
        revenue: 568400,
        gross: 618000,
        discount: 49600,
        orders: 86,
        validOrders: 86,
        aov: 6609,
        grossMarginPct: 68.4,
        grossMarginDeltaPt: 1.3,
        prevDayRevenue: 518000,
        prevDayOrders: 80,
        ordersDelta: 6,
        wowPct: 9.7,
        sameDay4WeekAvg: 521000,
        sameTime: { pct: 9.7, cutoffHour: Math.min(22, Math.max(12, now.getHours())), label: '较昨日同期' }
      },
      orderFlow: { dinein: 62, delivery: 14, takeaway: 10, refunded: 1, dineinPct: 72, deliveryPct: 16 },
      veno: {
        date: todayStr,
        isToday: true,
        reportState: 'ready',
        reportId: 'VR-SANDBOX-01',
        pendingTodoCount: 3,
        metrics: [
          { key: 'revenue', label: '营业实收', value: 568400, delta: 9.7, unit: 'fen' },
          { key: 'orders', label: '有效订单', value: 86, delta: 6, unit: 'count' },
          { key: 'margin', label: '理论毛利率', value: 68.4, delta: 1.3, unit: 'pct' }
        ],
        trend: { points: trendPoints, average: trendAvg, partial: true },
        forecast: { projectedFen: 642000, projectedRevenueFen: 642000, vsAvgPct: 11.4, asOf: '19:30', completedPct: 88 },
        rank: { position: 3, days: 14, percentile: 82, basis: 'forecast' },
        drivers: [
          { label: '堂食同桌加单', impact: '+¥480', tone: 'positive' },
          { label: '私域小程序复购', impact: '占比 34%', tone: 'positive' },
          { label: '鲜果原料涨价预警', impact: '+7.5%', tone: 'risk' }
        ],
        summaryLines: [
          { label: '经营数据', text: '沙箱实收 ¥5,684（较同星期均值 +9.7%），堂食占 72%，客单价 ¥66.09 稳中有升' },
          { label: '对内管理', text: '采购 OCR 识别 1 笔原料涨幅 +7.5%（超 5% 红警线），建议核价；围栏考勤全员正常' },
          { label: '对外营销', text: '小程序私域复购率提升至 34%，建议下架 1 款毛利倒挂引流团购券止损' }
        ]
      },
      storeSummary: {
        onDuty: 5,
        headcount: 6,
        inspectionDone: 5,
        inspectionTotal: 5,
        todoCount: 3,
        stockAlertCount: 1,
        weeklyPurchase: 1486000,
        lateStaff: [],
        missingClock: []
      },
      opsSummary: {
        exposure: 18420,
        visits: 1640,
        ordersFromPlatform: 24,
        pendingReviews: 2,
        badReviews: 0,
        notesThisMonth: 8,
        videoPlays: 12400,
        grouponRedeemed: 168000,
        grouponOrders: 24,
        adSpend: 0,
        roi: null
      }
    }
  };

  var SAMPLE_MONTHS = [5, 4, 3, 2, 1, 0].map(function (off, i) {
    var m = prevMonthStr(curMonth, off);
    var rev = [18400000, 19200000, 20600000, 21400000, 22800000, 19850000][i];
    var raw = Math.round(rev * 0.31);
    var wages = 4200000;
    var rent = 3600000;
    var util = 680000;
    var mkt = 540000;
    var totalCost = raw + wages + rent + util + mkt;
    return {
      month: m,
      revenue_fen: rev,
      raw_materials_fen: raw,
      wages_fen: wages,
      rent_fen: rent,
      utilities_fen: util,
      marketing_fen: mkt,
      total_cost_fen: totalCost,
      net_profit_fen: rev - totalCost,
      orders: [2840, 2960, 3150, 3260, 3410, 2980][i],
      complete: off > 0,
      is_current: off === 0,
      is_estimate: off === 0,
      prorated: off === 0,
      raw_cost_basis: off === 0 ? 'sales_sop' : 'stock'
    };
  });

  var SAMPLE_FINANCE = {
    code: 0,
    msg: 'ok',
    meta: { sandbox: true, updatedAt: now.toISOString() },
    data: {
      months: SAMPLE_MONTHS,
      latest: SAMPLE_MONTHS[SAMPLE_MONTHS.length - 1],
      latestActual: SAMPLE_MONTHS[SAMPLE_MONTHS.length - 2]
    }
  };

  var SAMPLE_CHANNELS_MONTH = {
    code: 0,
    msg: 'ok',
    data: {
      total: 19850000,
      totalGross: 21480000,
      items: [
        { channel: 'dinein', label: '堂食扫码 / POS', amount: 14292000, orders: 2110, pct: 72.0 },
        { channel: 'delivery', label: '外带自提 / 外卖', amount: 3176000, orders: 510, pct: 16.0 },
        { channel: 'groupon', label: '团购核销', amount: 2382000, orders: 360, pct: 12.0 }
      ]
    }
  };

  var SAMPLE_CHANNELS_6M = {
    code: 0,
    msg: 'ok',
    data: {
      months: SAMPLE_MONTHS.map(function (m) {
        return {
          month: m.month,
          total: m.revenue_fen,
          dinein: Math.round(m.revenue_fen * 0.72),
          delivery: Math.round(m.revenue_fen * 0.16),
          qrDirect: Math.round(m.revenue_fen * 0.12)
        };
      })
    }
  };

  var SAMPLE_RHYTHM = {
    code: 0,
    msg: 'ok',
    data: {
      weekDays: 7,
      hourly: [
        { hour: 10, today: 18400 }, { hour: 11, today: 32600 }, { hour: 12, today: 48200 },
        { hour: 13, today: 54000 }, { hour: 14, today: 62800 }, { hour: 15, today: 71200 },
        { hour: 16, today: 64500 }, { hour: 17, today: 46800 }, { hour: 18, today: 39400 },
        { hour: 19, today: 58600 }, { hour: 20, today: 79400 }, { hour: 21, today: 84200 },
        { hour: 22, today: 52600 }
      ],
      weekAvgHourly: [
        { hour: 10, today: 16000 }, { hour: 11, today: 29000 }, { hour: 12, today: 45000 },
        { hour: 13, today: 51000 }, { hour: 14, today: 59000 }, { hour: 15, today: 66000 },
        { hour: 16, today: 60000 }, { hour: 17, today: 44000 }, { hour: 18, today: 37000 },
        { hour: 19, today: 54000 }, { hour: 20, today: 73000 }, { hour: 21, today: 78000 },
        { hour: 22, today: 48000 }
      ]
    }
  };

  var SAMPLE_STORE_TODAY = {
    code: 0,
    msg: 'ok',
    data: {
      date: todayStr,
      attendance: { onDuty: 5, headcount: 6, lateCount: 0, outOfFenceCount: 0, records: [] },
      hygiene: { done: 5, total: 5, pendingReview: 0, rework: 0 },
      procurement: { todayOrders: 2, totalFen: 246000, priceAlertCount: 1, alerts: [{ item: '鲜榨西柚原浆', prevFen: 2000, curFen: 2150, pct: 7.5 }] },
      stock: { alertCount: 1 }
    }
  };

  var SAMPLE_TASKS = {
    code: 0,
    msg: 'ok',
    data: {
      items: [
        { id: 'T-01', title: '核查西柚原浆供应商涨价 7.5% 送货单', status: 'pending', priority: 'high', owner: '店长', dueDate: todayStr },
        { id: 'T-02', title: '复核本月低毛利引流团购券下架方案', status: 'pending', priority: 'medium', owner: '店长', dueDate: todayStr },
        { id: 'T-03', title: '晚班 5 处卫生样板双图初审已通过', status: 'done', priority: 'normal', owner: '值班组', dueDate: todayStr }
      ]
    }
  };

  var SAMPLE_CATALOG = {
    code: 0,
    msg: 'ok',
    data: {
      total: 67,
      counts: { available: 65, soldOutToday: 2, offShelf: 0 },
      items: [
        { id: 1024, name: '冷萃茉莉', priceFen: 4800, memberPriceFen: 3800, status: 'available' },
        { id: 1104, name: '啤啤黄油茉莉', priceFen: 5800, memberPriceFen: 4800, status: 'available' },
        { id: 1042, name: '青梧特调', priceFen: 5800, memberPriceFen: 4800, status: 'sold_out_today' }
      ]
    }
  };

  var SAMPLE_MINIPROGRAM_OVERVIEW = {
    code: 0,
    msg: 'ok',
    data: {
      consumption: { paid_order_count: 34, paying_member_count: 29, net_paid_fen: 194200, avg_order_net_fen: 5712 },
      members: { total_members: 486, new_members_in_period: 18 },
      points: { scope: 'tevo_miniprogram_consumption_only', period_earned: 1942, period_reversed: 48, all_time_consumption_balance: 14280 }
    }
  };

  var SAMPLE_GROUPON = {
    code: 0,
    msg: 'ok',
    data: {
      groupon: {
        redeemedFen: 168000,
        orders: 24,
        items: [
          { title: '午后双人招牌茶歇套餐', priceFen: 12800, count: 11, revenueFen: 140800, marginPct: 64.2 },
          { title: '单人招牌特调尝鲜券', priceFen: 4800, count: 13, revenueFen: 62400, marginPct: 58.6 }
        ]
      }
    }
  };

  var SAMPLE_REVIEWS = {
    code: 0,
    msg: 'ok',
    data: {
      pending: 2,
      badCount: 0,
      avgScore: 4.9,
      items: [
        { id: 'R-01', platform: 'dianping', score: 5, author: '茶客样本 A', date: todayStr, content: '同桌扫码一起点单很顺滑，啤啤黄油茉莉层次感很好。', replied: false },
        { id: 'R-02', platform: 'meituan', score: 5, author: '茶客样本 B', date: todayStr, content: '团购核销很快，积分还能直接换单杯券。', replied: true }
      ]
    }
  };

  function jsonResp(obj) {
    return new Response(JSON.stringify(obj), {
      status: 200,
      headers: { 'Content-Type': 'application/json; charset=utf-8', 'X-TOS-Sandbox': '1' }
    });
  }

  function matchSandbox(urlStr, opts) {
    if (!urlStr) return null;
    if (urlStr.indexOf('/_auth') >= 0) return jsonResp({ ok: true, user: { name: '梁智生 (毕设演示)', role: 'owner' } });
    if (urlStr.indexOf('/watchdog/board') >= 0) return jsonResp({ code: 0, data: { items: [{ title: '采购单价预警：西柚原浆 +7.5%', status: 'watching' }], source: 'sandbox' } });
    if (urlStr.indexOf('/owner/v1/') < 0 && urlStr.indexOf('/api/workbench/') < 0) return null;

    if (urlStr.indexOf('/dashboard/daily') >= 0) return jsonResp(SAMPLE_DAILY);
    if (urlStr.indexOf('/veno/daily-report') >= 0) return jsonResp({ code: 0, data: SAMPLE_DAILY.data.veno });
    if (urlStr.indexOf('/finance/monthly') >= 0) return jsonResp(SAMPLE_FINANCE);
    if (urlStr.indexOf('/metrics/channels') >= 0) {
      return jsonResp(urlStr.indexOf('range=6m') >= 0 ? SAMPLE_CHANNELS_6M : SAMPLE_CHANNELS_MONTH);
    }
    if (urlStr.indexOf('/metrics/rhythm') >= 0) return jsonResp(SAMPLE_RHYTHM);
    if (urlStr.indexOf('/store/today') >= 0) return jsonResp(SAMPLE_STORE_TODAY);
    if (urlStr.indexOf('/tasks') >= 0) return jsonResp(SAMPLE_TASKS);
    if (urlStr.indexOf('/miniprogram/catalog') >= 0) return jsonResp(SAMPLE_CATALOG);
    if (urlStr.indexOf('/miniprogram/overview') >= 0) return jsonResp(SAMPLE_MINIPROGRAM_OVERVIEW);
    if (urlStr.indexOf('/operations/groupon') >= 0) return jsonResp(SAMPLE_GROUPON);
    if (urlStr.indexOf('/reviews') >= 0) return jsonResp(SAMPLE_REVIEWS);
    if (urlStr.indexOf('/veno/assignee') >= 0) return jsonResp({ code: 0, data: { name: '门店值班店长（演示）' } });
    if (urlStr.indexOf('/veno/assign') >= 0) return jsonResp({ code: 0, data: { ok: true, id: 'DEMO-ASSIGN-1' } });
    if (urlStr.indexOf('/workbench/') >= 0 || urlStr.indexOf('/chat') >= 0) {
      return jsonResp({
        code: 0,
        data: {
          reply: '【毕设静态沙箱演示】当前为 GitHub Pages 无后端静态预览模式。完整生产环境通过 Node.js + 50 个只读数据集 + 四层确定性算术护栏实时诊断；您可在仓库运行 `npm test` 验证 Veno 无 eval() 算术核验护栏、CFO 三级利润桥与多租户 AI Token 计量引擎。',
          guardrail: { passed: true, arithmeticChecked: true }
        }
      });
    }
    return jsonResp({ code: 0, msg: 'ok', meta: { sandbox: true }, data: { items: [], summary: {} } });
  }

  window.fetch = function (input, init) {
    var urlStr = typeof input === 'string' ? input : (input && input.url ? input.url : '');
    var mocked = matchSandbox(urlStr, init);
    if (mocked) return Promise.resolve(mocked);
    return origFetch(input, init);
  };

  // 在顶部渲染显式、不遮挡操作的静态沙箱横幅（严守学术诚信：明确区分演示数据与实盘账本）
  function mountBanner() {
    if (document.getElementById('tos-fyp-sandbox-pill')) return;
    var bar = document.createElement('div');
    bar.id = 'tos-fyp-sandbox-pill';
    bar.style.cssText = 'position:fixed;right:12px;bottom:86px;z-index:9999;padding:6px 12px;border-radius:999px;background:rgba(96,0,0,0.92);color:#F6F1E9;font:500 11px/1.3 -apple-system,"PingFang SC",sans-serif;box-shadow:0 6px 18px rgba(0,0,0,.18);display:flex;align-items:center;gap:6px;backdrop-filter:blur(8px);';
    bar.innerHTML = '<span>🎓 毕设静态沙箱演示（示例数据）</span><a href="../index.html" style="color:#E7CFA2;text-decoration:underline;">返回总览</a>';
    document.body && document.body.appendChild(bar);
  }
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', mountBanner);
  } else {
    mountBanner();
  }
})();
