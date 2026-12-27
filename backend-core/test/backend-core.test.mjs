import test from 'node:test';
import assert from 'node:assert/strict';

import { computeProfit } from '../finance-model.mjs';
import { createMeteringStore } from '../metering-store.mjs';
import { evalSimpleArithmeticExpr, assertArithmeticConsistency } from '../veno-arithmetic-guard.mjs';

test('CFO 利润桥：严格执行盘点实耗(stock) > 单品配方(sales_sop) > 基准成本率(revenue_rate)三级确定性回退', () => {
  const basePeriod = { month: '2026-12', covered_days: 15, expected_days: 30 };
  const baseFixed = { ratio: 0.5, rent_fen: 3600000, wages_fen: 4200000, utilities_fen: 600000, raw_materials_fen: 6400000, raw_scenario_fen: 5000000 };

  // 1. 全覆盖盘点实耗命中 stock
  const tier1 = computeProfit({
    revenue: { fen: 10000000 },
    procurement: { stock: { items_total: 20, items_consumed: 20, consumption_fen: 3100000 } },
    fixed: baseFixed,
    period: basePeriod,
    ledgerMarketingFen: 200000,
    referenceRevenueFen: 20000000,
    sopCostSummary: { available: true, theoretical_cost_fen: 3250000 },
  });
  assert.equal(tier1.raw_cost_basis, 'stock');
  assert.equal(tier1.raw_to_date_fen, 3100000);
  assert.equal(tier1.fixed_to_date_fen, 4200000);
  assert.equal(tier1.operating_profit_to_date_fen, 10000000 - 3100000 - 4200000 - 200000);

  // 2. 盘点覆盖不全时自动回退单品配方理论耗用 sales_sop
  const tier2 = computeProfit({
    revenue: { fen: 10000000 },
    procurement: { stock: { items_total: 20, items_consumed: 12, consumption_fen: 1900000 } },
    fixed: baseFixed,
    period: basePeriod,
    ledgerMarketingFen: 200000,
    referenceRevenueFen: 20000000,
    sopCostSummary: { available: true, theoretical_cost_fen: 3250000 },
  });
  assert.equal(tier2.raw_cost_basis, 'sales_sop');
  assert.equal(tier2.raw_to_date_fen, 3250000);

  // 3. 缺盘点且无配方销量时回退基准期原料成本率 revenue_rate (6400000/20000000 = 32%)
  const tier3 = computeProfit({
    revenue: { fen: 10000000 },
    procurement: { stock: { items_total: 0, items_consumed: 0, consumption_fen: 0 } },
    fixed: baseFixed,
    period: basePeriod,
    ledgerMarketingFen: 200000,
    referenceRevenueFen: 20000000,
    sopCostSummary: null,
  });
  assert.equal(tier3.raw_cost_basis, 'revenue_rate');
  assert.equal(tier3.raw_to_date_fen, 3200000);
});

test('SaaS AI 算力计量引擎：幂等去重、动态版本价格区间闭合与按店成本精确聚合', () => {
  const store = createMeteringStore({ dbPath: ':memory:' });
  try {
    // 维护两个历史价格版本，新版本自动闭合前版本区间
    store.upsertPrice({
      model: 'veno-chat-v4',
      input_per_mtok: 4.0,
      cached_input_per_mtok: 1.0,
      output_per_mtok: 12.0,
      effective_from: '2026-01-01T00:00:00.000Z',
    });
    store.upsertPrice({
      model: 'veno-chat-v4',
      input_per_mtok: 2.0,
      cached_input_per_mtok: 0.5,
      output_per_mtok: 8.0,
      effective_from: '2026-06-01T00:00:00.000Z',
    });

    const first = store.record({
      request_id: 'req-store-a-1',
      store_id: 'tevo-huasui',
      channel: 'owner-workbench',
      provider: 'llm-gateway',
      model: 'veno-chat-v4',
      prompt_tokens: 1_000_000,
      cached_tokens: 500_000,
      completion_tokens: 250_000,
      created_at: '2026-02-15T08:00:00.000Z', // 命中 1 月价：0.5*4 + 0.5*1 + 0.25*12 = 5.5 元
    });
    assert.equal(first.accepted, true);

    // 同 request_id 重放必须幂等去重
    const dup = store.record({
      request_id: 'req-store-a-1',
      store_id: 'tevo-huasui',
      channel: 'owner-workbench',
      provider: 'llm-gateway',
      model: 'veno-chat-v4',
      prompt_tokens: 9_999_999,
      created_at: '2026-02-15T08:00:00.000Z',
    });
    assert.equal(dup.duplicated, true);

    store.record({
      request_id: 'req-store-b-1',
      store_id: 'partner-store-02',
      channel: 'owner-workbench',
      provider: 'llm-gateway',
      model: 'veno-chat-v4',
      prompt_tokens: 1_000_000,
      cached_tokens: 0,
      completion_tokens: 500_000,
      created_at: '2026-07-01T08:00:00.000Z', // 命中 6 月价：1.0*2 + 0.5*8 = 6.0 元
    });

    const summary = store.usage({ groupBy: 'store' });
    const rowA = summary.rows.find((r) => r.key === 'tevo-huasui');
    const rowB = summary.rows.find((r) => r.key === 'partner-store-02');
    assert.ok(Math.abs(rowA.cost - 5.5) < 1e-6);
    assert.ok(Math.abs(rowB.cost - 6.0) < 1e-6);
    assert.equal(summary.pricing.unpriced_requests, 0);
  } finally {
    store.close();
  }
});

test('Veno 4.0 确定性算术护栏：无 eval() 递归求值正确拦截错账等式与成本明细合计偏差', () => {
  assert.ok(Math.abs(evalSimpleArithmeticExpr('¥98 × (1 - 6%) - ¥35.07') - 57.05) < 1e-6);
  // 非法脚本注入字符串直接返回 null，绝不执行
  assert.equal(evalSimpleArithmeticExpr('process.exit(1)'), null);

  // 正确等式与正确明细表通过核验
  const validText = [
    '套餐净毛利核算：¥98 × (1 - 6%) - ¥35.07 = ¥57.05。',
    '| 原料 | 用量 | 单杯成本 |',
    '| --- | --- | --- |',
    '| 茉莉茶汤 | 180ml | ¥2.40（按整桶折算） |',
    '| 鲜奶基底 | 120ml | ¥4.12 |',
    '| 糖浆辅料 | 25g | ¥2.00 |',
    '| 单杯原料合计 | — | ¥8.52 |',
  ].join('\n');
  assert.equal(assertArithmeticConsistency(validText), validText);

  // 错账等式必须抛出 MODEL_ARITHMETIC_MISMATCH
  assert.throws(
    () => assertArithmeticConsistency('套餐原料核算为 ¥4.27 × 2 + ¥17.00 = ¥30.00'),
    (err) => err.code === 'MODEL_ARITHMETIC_MISMATCH',
  );

  // 明细求和 ¥8.52 却汇总写 ¥10.20 必须拦截
  const badTable = [
    '| 原料 | 用量 | 单杯成本 |',
    '| --- | --- | --- |',
    '| 茉莉茶汤 | 180ml | ¥2.40 |',
    '| 鲜奶基底 | 120ml | ¥4.12 |',
    '| 糖浆辅料 | 25g | ¥2.00 |',
    '| 单杯原料合计 | — | ¥10.20 |',
  ].join('\n');
  assert.throws(
    () => assertArithmeticConsistency(badTable),
    (err) => err.code === 'MODEL_ARITHMETIC_MISMATCH',
  );
});
