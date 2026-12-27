function daysInMonth(period) { const [y, m] = String(period || '').split('-').map(Number); return (y && m) ? new Date(y, m, 0).getDate() : 30; }

const isNum = (value) => typeof value === 'number' && Number.isFinite(value);
const fenOrNull = (value) => (isNum(value) ? Math.round(value) : null);

export function revenueReading(overview) {
  const metric = overview?.data?.metrics?.revenue_fen || {};
  const full = isNum(metric.value);
  const covered = isNum(metric.covered_value) ? metric.covered_value : null;
  const fen = full ? metric.value : covered;
  const completeness = overview?.completeness
    || (full ? 'complete' : fen !== null ? 'partial' : 'missing');
  return {
    fen: fenOrNull(fen),
    completeness,
    partial: !full,
    covered_days: isNum(overview?.data?.covered_days) ? overview.data.covered_days : null,
    data_through: overview?.data_through || null,
    basis: metric.basis || null,
    evidence_ids: Array.isArray(overview?.evidence_ids) ? overview.evidence_ids : [],
  };
}

export function ordersReading(overview) {
  const metric = overview?.data?.metrics?.orders || {};
  const value = isNum(metric.value) ? metric.value : isNum(metric.covered_value) ? metric.covered_value : null;
  return {value, basis: metric.basis || null};
}

export function channelReading(overview, breakdown, trend) {
  const revenue = revenueReading(overview);
  const channels = breakdown?.data?.revenue_channels;
  const valid = (value) => isNum(value);
  if (!revenue.partial && valid(channels?.store_revenue_fen) && valid(channels?.delivery_revenue_fen)) {
    return {
      store_fen: Math.round(channels.store_revenue_fen),
      delivery_fen: Math.round(channels.delivery_revenue_fen),
      status: 'ok',
    };
  }
  const points = (trend?.data?.points || []).filter((point) => valid(point.revenue_fen));
  if (
    !points.length
    || points.length !== revenue.covered_days
    || points.some((point) => !valid(point.store_revenue_fen) || !valid(point.delivery_revenue_fen) || point.business_date > revenue.data_through)
    || points.reduce((sum, point) => sum + point.revenue_fen, 0) !== revenue.fen
  ) {
    return {store_fen: null, delivery_fen: null, status: 'missing'};
  }
  const store = points.reduce((sum, point) => sum + point.store_revenue_fen, 0);
  const delivery = points.reduce((sum, point) => sum + point.delivery_revenue_fen, 0);
  if (store + delivery !== revenue.fen) return {store_fen: null, delivery_fen: null, status: 'missing'};
  return {store_fen: Math.round(store), delivery_fen: Math.round(delivery), status: 'ok'};
}

export function buildDaily(trend, procurement, period) {
  const map = new Map();
  const ensure = (date) => {
    if (!map.has(date)) {
      map.set(date, {
        date,
        revenue_fen: null,
        orders: null,
        store_fen: null,
        delivery_fen: null,
        purchase_fen: null,
        waste_fen: null,
        waste_count: null,
        pending_docs: null,
        reviewed_docs: null,
        reviewed_fen: null,
        revenue_status: null,
      });
    }
    return map.get(date);
  };

  for (const point of trend?.data?.points || []) {
    if (!point?.business_date || !point.business_date.startsWith(`${period}-`)) continue;
    const row = ensure(point.business_date);
    row.revenue_fen = isNum(point.revenue_fen) ? Math.round(point.revenue_fen) : null;
    row.orders = isNum(point.orders) ? point.orders : null;
    row.store_fen = isNum(point.store_revenue_fen) ? Math.round(point.store_revenue_fen) : null;
    row.delivery_fen = isNum(point.delivery_revenue_fen) ? Math.round(point.delivery_revenue_fen) : null;
    row.revenue_status = point.status || null;
  }

  if (procurement && (procurement.status === 'ok' || procurement.status === 'stale')) {
    const docs = Array.isArray(procurement.docs) ? procurement.docs : [];
    const waste = Array.isArray(procurement.waste) ? procurement.waste : [];
    if (docs.length || waste.length) {
      // 以单据与报损明细为准逐日归集：采购服务的 daily 汇总不含这些明细时会给出全 0。
      for (const doc of docs) {
        if (!doc?.date || !doc.date.startsWith(`${period}-`)) continue;
        const target = ensure(doc.date);
        if (isNum(doc.total_fen)) target.purchase_fen = (target.purchase_fen || 0) + Math.round(doc.total_fen);
        if (['pending', 'arrived'].includes(doc.status)) target.pending_docs = (target.pending_docs || 0) + 1;
        if (doc.status === 'reviewed') {
          target.reviewed_docs = (target.reviewed_docs || 0) + 1;
          if (isNum(doc.total_fen)) target.reviewed_fen = (target.reviewed_fen || 0) + Math.round(doc.total_fen);
        }
      }
      const byDate = new Map();
      for (const item of waste) {
        if (!item?.date || !item.date.startsWith(`${period}-`)) continue;
        const bucket = byDate.get(item.date) || {count: 0, fen: 0, priced: true};
        bucket.count += 1;
        if (isNum(item.amount_fen)) bucket.fen += Math.round(item.amount_fen);
        else bucket.priced = false;
        byDate.set(item.date, bucket);
      }
      for (const [date, bucket] of byDate) {
        const target = ensure(date);
        target.waste_count = bucket.count;
        target.waste_fen = bucket.priced ? bucket.fen : null;
      }
    } else {
      for (const row of procurement.daily || []) {
        if (!row?.date || !row.date.startsWith(`${period}-`)) continue;
        const target = ensure(row.date);
        target.purchase_fen = isNum(row.purchase_fen) ? Math.round(row.purchase_fen) : null;
        target.waste_fen = isNum(row.waste_fen) ? Math.round(row.waste_fen) : null;
        target.pending_docs = isNum(row.pending_docs) ? row.pending_docs : null;
        target.reviewed_docs = isNum(row.reviewed_docs) ? row.reviewed_docs : null;
        target.reviewed_fen = isNum(row.reviewed_fen) ? Math.round(row.reviewed_fen) : null;
      }
    }
  }

  return [...map.values()].sort((a, b) => a.date.localeCompare(b.date));
}

export function fixedFromCostItems(breakdown, fallback) {
  const items = (breakdown?.data?.cost_items || []).filter(
    (item) => item && item.basis === 'actual' && isNum(item.amount_fen),
  );
  const pick = (label) => items.find(
    (item) => item.category === 'fixed_expense'
      && String(item.description || '').trim() === label,
  ) || null;
  const rent = pick('房租');
  const wages = pick('工资');
  const utilities = pick('水电物业费');
  if (!rent || !wages || !utilities) return null;

  const marketing = items.find(
    (item) => item.category === 'operating_expense' && String(item.description || '').includes('营销'),
  ) || null;
  const month = rent.recognition_month || fallback.source_period;
  const fixedTotal = Math.round(rent.amount_fen) + Math.round(wages.amount_fen) + Math.round(utilities.amount_fen);

  return {
    source_period: month,
    source: 'Tevo_Cost 月度导入',
    rent_fen: Math.round(rent.amount_fen),
    wages_fen: Math.round(wages.amount_fen),
    utilities_fen: Math.round(utilities.amount_fen),
    marketing_fen: marketing ? Math.round(marketing.amount_fen) : fallback.marketing_fen,
    raw_materials_fen: fallback.raw_materials_fen,
    fixed_total_fen: fixedTotal,
    actual_fixed: true,
    actual_marketing: Boolean(marketing),
    cost_evidence: [rent.source_id, wages.source_id, utilities.source_id, marketing?.source_id].filter(Boolean),
    notes: [
      `房租/工资/水电取自 Tevo_Cost ${month} 月度导入，月末确认，不是付款流水。`,
      marketing
        ? '营销取自原月表“推广营销”列，是月度申报值，不是投放明细。'
        : '本期营销无导入值，沿用常量测算。',
      '原材料情景值仍为常量；实际耗用以采购台账库存流水为准。',
    ],
  };
}

export function applyFixed(fixed, {coveredDays, expectedDays}) {
  // 房租、工资、水电属于固定成本，按月全额计入，不随覆盖天数折算；
  // 原料与营销属于变动费用，按已覆盖天数折算（营销有月度实际导入时不折算）。
  const ratio = isNum(coveredDays) && isNum(expectedDays) && expectedDays > 0
    ? Math.max(0, Math.min(1, coveredDays / expectedDays))
    : 1;
  const marketingRatio = fixed.actual_marketing ? 1 : ratio;
  return {
    source_period: fixed.source_period,
    source: fixed.source,
    rent_fen: fixed.rent_fen,
    wages_fen: fixed.wages_fen,
    utilities_fen: fixed.utilities_fen,
    marketing_fen: fixed.marketing_fen,
    raw_materials_fen: fixed.raw_materials_fen,
    fixed_total_fen: fixed.fixed_total_fen,
    applied_fixed_fen: Math.round(fixed.fixed_total_fen),
    applied_marketing_fen: Math.round(fixed.marketing_fen * marketingRatio),
    raw_scenario_fen: Math.round(fixed.raw_materials_fen * ratio),
    actual_fixed: Boolean(fixed.actual_fixed),
    actual_marketing: Boolean(fixed.actual_marketing),
    cost_evidence: fixed.cost_evidence || [],
    fixed_full_month: true,
    ratio,
    notes: fixed.notes || [],
  };
}

export function computeProfit({revenue, procurement, fixed, period, ledgerMarketingFen = null, referenceRevenueFen = null, sopCostSummary = null}) {
  const stock = procurement?.stock || {};
  const completeStock = isNum(stock.items_consumed)
    ? stock.items_consumed >= stock.items_total
    : stock.items_priced >= stock.items_total;
  const rawActual = isNum(stock.consumption_fen)
    && stock.consumption_fen > 0
    && stock.items_total > 0
    && completeStock
    ? Math.round(stock.consumption_fen)
    : null;

  const revenueFen = revenue?.fen ?? null;
  const fixedFen = fixed.applied_fixed_fen;
  const marketingFen = fixed.applied_marketing_fen;
  const actual = revenueFen !== null && rawActual !== null
    ? revenueFen - rawActual - fixedFen - marketingFen
    : null;
  const scenario = revenueFen !== null
    ? revenueFen - fixed.raw_scenario_fen - fixedFen - marketingFen
    : null;
  const status = actual !== null ? 'actual' : scenario !== null ? 'scenario' : 'unavailable';
  // 统一为「情景测算」：原料和营销是变动成本，按 2026-10 的收入成本率 × 本月已采集收入估算，
  // 不再按天数摊绝对值；固定费用按已覆盖天数折算。本月实际数缺失时在页面明确标注。
  const ratio = isNum(fixed.ratio) ? Math.max(0, Math.min(1, fixed.ratio)) : 1;
  // 固定成本只有房租与工资；水电是按月总额做的估算，单独折算，不计入固定成本。
  const fixedBaseFen = isNum(fixed.rent_fen) || isNum(fixed.wages_fen)
    ? (isNum(fixed.rent_fen) ? fixed.rent_fen : 0) + (isNum(fixed.wages_fen) ? fixed.wages_fen : 0)
    : fixed.applied_fixed_fen;
  const utilitiesFen = isNum(fixed.utilities_fen) ? fixed.utilities_fen : 0;
  const fixedBaseToDate = Math.round(fixedBaseFen * ratio);
  const utilitiesToDate = Math.round(utilitiesFen * ratio);
  const fixedToDate = fixedBaseToDate + utilitiesToDate;
  const hasRef = isNum(referenceRevenueFen) && referenceRevenueFen > 0;
  const rawRate = hasRef && isNum(fixed.raw_materials_fen) ? fixed.raw_materials_fen / referenceRevenueFen : null;
  const marketingRate = hasRef && isNum(fixed.marketing_fen) ? fixed.marketing_fen / referenceRevenueFen : null;
  const sopRaw = sopCostSummary?.available && isNum(sopCostSummary.theoretical_cost_fen)
    ? Math.round(sopCostSummary.theoretical_cost_fen)
    : null;
  // 原料优先级：盘点实耗 > 单品成本 × 销量（理论耗用）> 10 月成本率估算。
  const rawToDate = rawActual !== null
    ? rawActual
    : sopRaw !== null
      ? sopRaw
      : rawRate !== null && revenueFen !== null
        ? Math.round(revenueFen * rawRate)
        : fixed.raw_scenario_fen;
  const rawBasis = rawActual !== null ? 'stock' : sopRaw !== null ? 'sales_sop' : 'revenue_rate';
  const marketingToDate = isNum(ledgerMarketingFen)
    ? Math.round(ledgerMarketingFen)
    : fixed.marketing_source === 'manual'
      ? Math.round(marketingFen * ratio)
      : marketingRate !== null && revenueFen !== null
        ? Math.round(revenueFen * marketingRate)
        : fixed.applied_marketing_fen;
  const toDate = revenueFen !== null && isNum(rawToDate) && isNum(marketingToDate)
    ? revenueFen - rawToDate - fixedToDate - marketingToDate
    : null;
  const estimated = [];
  if (rawBasis === 'revenue_rate') estimated.push('raw');
  if (!isNum(ledgerMarketingFen)) estimated.push('marketing');
  const coveredDays = revenue?.covered_days ?? null;

  return {
    status,
    revenue_fen: revenueFen,
    raw_material_fen: rawActual,
    raw_material_source: rawActual !== null
      ? '库存流水'
      : rawBasis === 'sales_sop'
        ? '单品成本 × 销量'
        : rawBasis === 'revenue_rate'
          ? '2026-10 成本率'
          : null,
    fixed_fen: fixedFen,
    marketing_fen: marketingFen,
    operating_profit_fen: actual,
    scenario_operating_profit_fen: scenario,
    display_profit_fen: actual ?? scenario,
    raw_to_date_fen: isNum(rawToDate) ? rawToDate : null,
    fixed_base_fen: fixedBaseFen,
    fixed_base_to_date_fen: fixedBaseToDate,
    utilities_fen: utilitiesFen,
    utilities_to_date_fen: utilitiesToDate,
    fixed_to_date_fen: fixedToDate,
    marketing_to_date_fen: isNum(marketingToDate) ? marketingToDate : null,
    operating_profit_to_date_fen: toDate,
    estimated_from_to_date: estimated,
    raw_cost_basis: rawBasis,
    sop_matched_rows: isNum(sopCostSummary?.matched_rows) ? sopCostSummary.matched_rows : null,
    sop_report_rows: isNum(sopCostSummary?.report_rows) ? sopCostSummary.report_rows : null,
    sop_unmatched_rows: isNum(sopCostSummary?.unmatched_rows) ? sopCostSummary.unmatched_rows : null,
    raw_estimate_rate: rawRate,
    marketing_estimate_rate: marketingRate,
    estimate_reference_revenue_fen: hasRef ? Math.round(referenceRevenueFen) : null,
    profit_per_day_fen: toDate !== null && isNum(coveredDays) && coveredDays > 0
      ? Math.round(toDate / coveredDays)
      : null,
    coverage_days: coveredDays,
    expected_days: daysInMonth(period),
  };
}

export function buildGaps({procurement, profit, fixed, revenue, products, wallet, reimbursements, period}) {
  const gaps = [];
  const add = (id, label, impact) => {
    if (!gaps.some((gap) => gap.id === id)) gaps.push({id, label, impact});
  };

  if (!procurement || procurement.status === 'unavailable') {
    add('procurement_unavailable', '采购/报损数据不可用', '采购、报损、耗用无法入账');
  }
  if (procurement?.status === 'stale') {
    add('procurement_stale', '采购数据为上次成功快照', '当期采购与报损可能未刷新');
  }
  if (procurement?.reviewed_docs > 0) {
    add('reviewed_purchases', '采购已核待财务入账', `已核 ${procurement.reviewed_docs} 单，金额 ¥${((procurement.reviewed_fen || 0) / 100).toFixed(2)}，等财务确认`);
  }
  if (procurement?.pending_docs > 0) {
    add('pending_purchases', '采购单据待确认', `待确认 ${procurement.pending_docs} 单，金额 ¥${((procurement.pending_fen || 0) / 100).toFixed(2)} 未计入已确认付款`);
  }
  if (procurement?.abnormal_docs > 0) {
    add('abnormal_purchases', '采购单据异常', `异常 ${procurement.abnormal_docs} 单，需核对`);
  }
  if (procurement?.stock?.pending_flow > 0) {
    add('pending_flows', '库存流水待核验', `待核验 ${procurement.stock.pending_flow} 条，耗用可能不完整`);
  }
  if (procurement?.stock?.items_total > 0 && procurement.stock.items_priced < procurement.stock.items_total) {
    add('ingredient_prices', '食材单价不完整', `有价 ${procurement.stock.items_priced} / 品项 ${procurement.stock.items_total}，报损与耗用金额会偏低`);
  }
  if (procurement && !(procurement.stock?.opening_fen > 0 && procurement.stock?.closing_fen > 0)) {
    add('stocktake_missing', '期初/期末盘点缺失', '结存、实际耗用、盘亏不可算');
  }
  if (profit.raw_material_fen === null) {
    add('actual_consumption_missing', '实际耗用不可算', profit.raw_cost_basis === 'sales_sop'
      ? '原料按单品成本 × 销量估算（理论耗用），不是盘点实际耗用'
      : '经营利润只能给情景测算（原料按 10 月成本率 × 本月收入估算），不能给实际数');
  }
  if (procurement?.waste_pending > 0) {
    add('waste_pending', '报损待核验', `待核验 ${procurement.waste_pending} 条，报损金额未定`);
  }
  if (reimbursements?.processing_count > 0) {
    add('reimbursements_processing', '员工报销待打款', `已核准 ${reimbursements.processing_count} 笔，金额 ¥${((reimbursements.processing_fen || 0) / 100).toFixed(2)} 待登记付款`);
  }
  if (reimbursements?.submitted_count > 0) {
    add('reimbursements_submitted', '员工报销待核对', `待核对 ${reimbursements.submitted_count} 笔，需在采购台账核定金额`);
  }
  if (!fixed.actual_fixed && fixed.source_period !== period) {
    add('fixed_stale', '固定费用未更新到本期', `沿用 ${fixed.source_period} 账，本月利润会被高估或低估`);
  }
  if (!fixed.actual_marketing) {
    add('marketing_actual', '营销费用按成本率估算', '未接当月投放明细，按 2026-10 营销率 × 本月收入测算');
  } else if (fixed.marketing_source === 'manual') {
    add('marketing_manual', '营销费用为手填值', '本月无营销推广流水，利润中的营销费用取自固定费用卡');
  }
  add(
    'payroll_actual',
    fixed.actual_fixed ? '工资为月度合计' : '工资为常量',
    fixed.actual_fixed
      ? '已接 Tevo_Cost 月度工资合计，仍未接工资单与实发'
      : '未接工资单与实发，工资差异无法反映',
  );
  add('cash_missing', '现金余额未接入', '无法做现金对账与资金安全线判断');
  add('settlement_missing', '结算到账未接入', '收入不等于到账，无法核对平台结算');
  if (wallet) {
    add('wallet_snapshot', '小荷包为历史快照', `快照 ${wallet.data_through || wallet.snapshot_date || '2026-10-15'}，未持续同步`);
  }
  if (products?.unmatched_rows > 0) {
    add('product_cost_unmatched', '部分商品未匹配成本', `${products.unmatched_rows} 个商品未匹配，参考毛利仅覆盖已匹配部分`);
  }
  if (revenue.fen === null) {
    add('revenue_missing', '收入未取到', '无法计算利润与费用率');
  }
  return gaps;
}

export function buildSummary({period, owner, procurement, fixed, marketing, expenses, referenceRevenueFen = null, sopCost = null}) {
  const overview = owner?.overview || null;
  const trend = owner?.trend || null;
  const breakdown = owner?.breakdown || null;
  const products = owner?.products || null;

  const revenue = revenueReading(overview);
  const orders = ordersReading(overview);
  const channels = channelReading(overview, breakdown, trend);
  const availableProcurement = procurement && (procurement.status === 'ok' || procurement.status === 'stale');
  const daily = buildDaily(trend, availableProcurement ? procurement : null, period);
  // 月度导入的房租/工资/水电/营销优先于常量；任一项缺失时整期回退，避免混用口径。
  const fixedSource = fixedFromCostItems(breakdown, fixed) || fixed;
  const fixedInfo = applyFixed(fixedSource, {
    coveredDays: revenue.covered_days,
    expectedDays: daysInMonth(period),
  });
  // 营销费用口径：本月「营销推广」类流水合计优先，其次财务手填值，最后回退固定费用常量。
  const ledgerMarketing = Array.isArray(expenses?.items)
    ? expenses.items.filter((item) => item.category === 'marketing' && isNum(item.amount_fen))
    : [];
  const ledgerMarketingFen = ledgerMarketing.reduce((sum, item) => sum + item.amount_fen, 0);
  if (ledgerMarketing.length > 0) {
    fixedInfo.marketing_fen = ledgerMarketingFen;
    fixedInfo.applied_marketing_fen = ledgerMarketingFen;
    fixedInfo.actual_marketing = true;
    fixedInfo.marketing_source = 'ledger';
    fixedInfo.marketing_ledger_fen = ledgerMarketingFen;
    fixedInfo.marketing_ledger_count = ledgerMarketing.length;
  } else if (marketing && isNum(marketing.marketing_fen) && marketing.marketing_fen >= 0) {
    fixedInfo.marketing_fen = marketing.marketing_fen;
    fixedInfo.applied_marketing_fen = marketing.marketing_fen;
    fixedInfo.actual_marketing = true;
    fixedInfo.marketing_source = 'manual';
    fixedInfo.marketing_updated_at = marketing.updated_at || null;
    fixedInfo.marketing_updated_by = marketing.updated_by || null;
  }
  const profit = computeProfit({
    revenue,
    procurement: availableProcurement ? procurement : null,
    fixed: fixedInfo,
    period,
    ledgerMarketingFen: ledgerMarketing.length > 0 ? ledgerMarketingFen : null,
    referenceRevenueFen,
    sopCostSummary: sopCost,
  });
  const sop = products?.data?.sop_cost_summary || (sopCost?.available ? sopCost : null);
  const wallet = breakdown?.data?.wallet_ledger || null;
  const productSummary = sop
    ? {
        matched_rows: isNum(sop.matched_rows) ? sop.matched_rows : null,
        report_rows: isNum(sop.report_rows) ? sop.report_rows : null,
        unmatched_rows: isNum(sop.unmatched_rows) ? sop.unmatched_rows : null,
        theoretical_cost_fen: fenOrNull(sop.theoretical_cost_fen),
        reference_gross_profit_fen: fenOrNull(sop.reference_gross_profit_fen),
        snapshot: sop.cost_snapshot || null,
        source_observed_at: sop.source_observed_at || null,
      }
    : {
        matched_rows: null,
        report_rows: null,
        unmatched_rows: null,
        theoretical_cost_fen: null,
        reference_gross_profit_fen: null,
        snapshot: null,
      };

  const rawReimb = availableProcurement && procurement?.reimbursements?.status === 'ok'
    ? procurement.reimbursements
    : null;
  const reimbursements = rawReimb
    ? {
        status: 'ok',
        paid_fen: fenOrNull(rawReimb.paid_fen),
        paid_count: isNum(rawReimb.paid_count) ? rawReimb.paid_count : 0,
        processing_fen: fenOrNull(rawReimb.processing_fen),
        processing_count: isNum(rawReimb.processing_count) ? rawReimb.processing_count : 0,
        submitted_fen: fenOrNull(rawReimb.submitted_fen),
        submitted_count: isNum(rawReimb.submitted_count) ? rawReimb.submitted_count : 0,
        rejected_count: isNum(rawReimb.rejected_count) ? rawReimb.rejected_count : 0,
        items: Array.isArray(rawReimb.items) ? rawReimb.items : [],
      }
    : {
        status: 'unavailable',
        paid_fen: null,
        paid_count: null,
        processing_fen: null,
        processing_count: null,
        submitted_fen: null,
        submitted_count: null,
        rejected_count: null,
        items: [],
      };

  const gaps = buildGaps({
    procurement,
    profit,
    fixed: fixedInfo,
    revenue,
    products: productSummary,
    wallet,
    reimbursements,
    period,
  });

  const ownerSources = owner?.sources || {};
  const statuses = Object.values(ownerSources).map((source) => source.status);
  const ownerStatus = statuses.length === 0
    ? 'unavailable'
    : statuses.every((status) => status === 'unavailable')
      ? 'unavailable'
      : statuses.some((status) => status === 'unavailable')
        ? 'partial'
        : statuses.some((status) => status === 'stale')
          ? 'stale'
          : 'ok';

  return {
    ok: true,
    period,
    store_id: 'tevo-lounge',
    generated_at: new Date().toISOString(),
    fixtures: Boolean(owner?.fixtures || procurement?.fixture),
    sources: {
      owner: {
        status: ownerStatus,
        read_at: ownerSources.overview?.readAt || null,
        error: ownerSources.overview?.error || null,
        details: ownerSources,
      },
      procurement: {
        status: procurement?.status || 'unavailable',
        read_at: procurement?.readAt || null,
        error: procurement?.error || null,
      },
    },
    revenue,
    orders,
    channels,
    daily,
    procurement: availableProcurement
      ? {
          status: procurement.status,
          confirmed_fen: fenOrNull(procurement.confirmed_fen),
          reviewed_fen: fenOrNull(procurement.reviewed_fen),
          arrived_fen: fenOrNull(procurement.arrived_fen),
          pending_fen: fenOrNull(procurement.pending_fen),
          abnormal_fen: fenOrNull(procurement.abnormal_fen),
          confirmed_docs: procurement.confirmed_docs ?? null,
          reviewed_docs: procurement.reviewed_docs ?? null,
          arrived_docs: procurement.arrived_docs ?? null,
          pending_docs: procurement.pending_docs ?? null,
          abnormal_docs: procurement.abnormal_docs ?? null,
          suppliers: procurement.suppliers || [],
          docs: procurement.docs || [],
          waste: procurement.waste || [],
          waste_pending: procurement.waste_pending ?? null,
          stock: procurement.stock || {},
        }
      : {
          status: 'unavailable',
          error: procurement?.error || null,
          confirmed_fen: null,
          reviewed_fen: null,
          arrived_fen: null,
          pending_fen: null,
          abnormal_fen: null,
          confirmed_docs: null,
          reviewed_docs: null,
          arrived_docs: null,
          pending_docs: null,
          abnormal_docs: null,
          suppliers: [],
          docs: [],
          waste: [],
          waste_pending: null,
          stock: {
            consumption_fen: null,
            opening_fen: null,
            closing_fen: null,
            waste_fen: null,
            pending_flow: null,
            verified_flow: null,
            items_total: null,
            items_priced: null,
            items_consumed: null,
          },
        },
    reimbursements,
    products: productSummary,
    wallet: wallet
      ? {
          status: wallet.status || null,
          data_through: wallet.data_through || null,
          summary: wallet.summary || null,
          limitations: wallet.limitations || null,
        }
      : null,
    fixed: fixedInfo,
    profit,
    gaps,
  };
}
