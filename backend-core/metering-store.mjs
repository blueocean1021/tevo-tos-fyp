import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { randomUUID } from 'node:crypto';

// usage_events 只落 token / 图片张数；金额由 model_prices 在查询时按版本回填。
const MIGRATIONS = `
CREATE TABLE IF NOT EXISTS usage_events (
  request_id TEXT PRIMARY KEY,
  parent_request_id TEXT,
  turn_id TEXT,
  step_index INTEGER,
  store_id TEXT,
  channel TEXT NOT NULL,
  scene TEXT,
  actor_type TEXT,
  actor_id TEXT,
  provider TEXT NOT NULL,
  endpoint TEXT,
  model TEXT,
  prompt_tokens INTEGER NOT NULL DEFAULT 0,
  cached_tokens INTEGER NOT NULL DEFAULT 0,
  completion_tokens INTEGER NOT NULL DEFAULT 0,
  image_count INTEGER NOT NULL DEFAULT 0,
  estimated INTEGER NOT NULL DEFAULT 0,
  billable TEXT NOT NULL DEFAULT 'unknown',
  http_status INTEGER,
  latency_ms INTEGER,
  upstream_request_id TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_usage_events_created ON usage_events(created_at);
CREATE INDEX IF NOT EXISTS idx_usage_events_channel ON usage_events(channel, created_at);
CREATE INDEX IF NOT EXISTS idx_usage_events_turn ON usage_events(turn_id);
CREATE INDEX IF NOT EXISTS idx_usage_events_model ON usage_events(model, created_at);

CREATE TABLE IF NOT EXISTS model_prices (
  model TEXT NOT NULL,
  modality TEXT NOT NULL DEFAULT 'text',
  currency TEXT NOT NULL DEFAULT 'CNY',
  input_per_mtok REAL,
  cached_input_per_mtok REAL,
  output_per_mtok REAL,
  per_image REAL,
  effective_from TEXT NOT NULL,
  effective_to TEXT,
  note TEXT,
  created_at TEXT NOT NULL,
  PRIMARY KEY (model, effective_from)
);
CREATE INDEX IF NOT EXISTS idx_model_prices_model ON model_prices(model, effective_from);
`;

const STRING_FIELDS = [
  'parent_request_id', 'turn_id', 'store_id', 'scene', 'actor_type', 'actor_id',
  'provider', 'endpoint', 'model', 'billable', 'upstream_request_id',
];
const INT_FIELDS = [
  'step_index', 'prompt_tokens', 'cached_tokens', 'completion_tokens',
  'image_count', 'estimated', 'http_status', 'latency_ms',
];

function text(value) {
  if (value === null || value === undefined) return null;
  const out = String(value).trim();
  return out ? out.slice(0, 512) : null;
}

function integer(value, fallback = 0) {
  const n = Number(value);
  return Number.isFinite(n) ? Math.trunc(n) : fallback;
}

function err(code) {
  return Object.assign(new Error(code), { code });
}

export function normalizeEvent(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw err('EVENT_INVALID');
  const channel = text(input.channel);
  const provider = text(input.provider);
  if (!channel) throw err('CHANNEL_REQUIRED');
  if (!provider) throw err('PROVIDER_REQUIRED');
  const event = {
    request_id: text(input.request_id) ?? randomUUID(),
    channel,
    provider,
    billable: text(input.billable) ?? 'unknown',
    created_at: text(input.created_at) ?? new Date().toISOString(),
  };
  for (const field of STRING_FIELDS) {
    if (field === 'billable') continue;
    event[field] = text(input[field]);
  }
  for (const field of INT_FIELDS) {
    event[field] = input[field] === null || input[field] === undefined
      ? (field === 'step_index' || field === 'http_status' || field === 'latency_ms' ? null : 0)
      : integer(input[field]);
  }
  return event;
}

const GROUP_COLUMNS = {
  channel: 'e.channel',
  scene: 'e.scene',
  model: 'e.model',
  turn: 'e.turn_id',
  store: "COALESCE(e.store_id, 'unassigned')",
  // 报表按中国时区切天，避免晚上 8 点后算到前一天。
  day: "date(e.created_at, '+8 hours')",
};

// 事件发生时刻生效的单价；同一模型的价格版本首尾相接，不会命中多条。
const PRICE_JOIN = `LEFT JOIN model_prices p
  ON p.model = e.model
  AND e.created_at >= p.effective_from
  AND (p.effective_to IS NULL OR e.created_at < p.effective_to)`;

const COST_EXPR = `(
  (MAX(e.prompt_tokens - e.cached_tokens, 0) / 1000000.0) * COALESCE(p.input_per_mtok, 0)
  + (e.cached_tokens / 1000000.0) * COALESCE(p.cached_input_per_mtok, p.input_per_mtok, 0)
  + (e.completion_tokens / 1000000.0) * COALESCE(p.output_per_mtok, 0)
  + e.image_count * COALESCE(p.per_image, 0)
)`;

function isoBound(value) {
  const raw = String(value ?? '').trim();
  if (!raw) return null;
  if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) return `${raw}T00:00:00.000Z`;
  const parsed = new Date(raw);
  return Number.isNaN(parsed.getTime()) ? null : parsed.toISOString();
}

function rate(value) {
  if (value === null || value === undefined || value === '') return null;
  const n = Number(value);
  if (!Number.isFinite(n) || n < 0) throw err('PRICE_RATE_INVALID');
  return n;
}

function effectiveIso(value) {
  const raw = text(value) ?? new Date().toISOString();
  const parsed = new Date(raw);
  if (Number.isNaN(parsed.getTime())) throw err('PRICE_EFFECTIVE_INVALID');
  return parsed.toISOString();
}

export function createMeteringStore({ dbPath = ':memory:' } = {}) {
  if (dbPath !== ':memory:') mkdirSync(dirname(dbPath), { recursive: true });
  const db = new DatabaseSync(dbPath);
  db.exec('PRAGMA journal_mode = WAL;');
  db.exec('PRAGMA busy_timeout = 5000;');
  db.exec(MIGRATIONS);
  // 兼容已有旧版 metering.db：在线补齐 store_id 列后再建按店索引。
  const usageCols = db.prepare('PRAGMA table_info(usage_events)').all();
  if (!usageCols.some((col) => col.name === 'store_id')) {
    db.exec('ALTER TABLE usage_events ADD COLUMN store_id TEXT;');
  }
  db.exec('CREATE INDEX IF NOT EXISTS idx_usage_events_store ON usage_events(store_id, created_at);');

  const insert = db.prepare(`INSERT INTO usage_events (
    request_id, parent_request_id, turn_id, step_index, store_id, channel, scene, actor_type, actor_id,
    provider, endpoint, model, prompt_tokens, cached_tokens, completion_tokens, image_count,
    estimated, billable, http_status, latency_ms, upstream_request_id, created_at
  ) VALUES (
    ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?
  ) ON CONFLICT(request_id) DO NOTHING`);

  function record(input) {
    const event = normalizeEvent(input);
    const result = insert.run(
      event.request_id, event.parent_request_id, event.turn_id, event.step_index, event.store_id,
      event.channel, event.scene, event.actor_type, event.actor_id,
      event.provider, event.endpoint, event.model,
      event.prompt_tokens, event.cached_tokens, event.completion_tokens, event.image_count,
      event.estimated, event.billable, event.http_status, event.latency_ms,
      event.upstream_request_id, event.created_at,
    );
    const accepted = result.changes > 0;
    return { request_id: event.request_id, accepted, duplicated: !accepted };
  }

  function filter({ from, to, channel, model, store_id = null, storeId = null } = {}) {
    const where = [];
    const params = [];
    const fromIso = isoBound(from);
    const toIso = isoBound(to);
    const sid = text(store_id ?? storeId);
    if (fromIso) { where.push('e.created_at >= ?'); params.push(fromIso); }
    if (toIso) { where.push('e.created_at < ?'); params.push(toIso); }
    if (channel) { where.push('e.channel = ?'); params.push(String(channel)); }
    if (model) { where.push('e.model = ?'); params.push(String(model)); }
    if (sid) { where.push('e.store_id = ?'); params.push(sid); }
    return {
      sql: where.length ? `WHERE ${where.join(' AND ')}` : '',
      params,
      fromIso,
      toIso,
    };
  }

  function usage({ from, to, groupBy = 'channel', channel = null, model = null, store_id = null, storeId = null } = {}) {
    const group = GROUP_COLUMNS[groupBy] ? groupBy : 'channel';
    const column = GROUP_COLUMNS[group];
    const { sql: whereSql, params, fromIso, toIso } = filter({ from, to, channel, model, store_id, storeId });
    const sql = `SELECT ${column} AS key,
        COUNT(*) AS requests,
        COALESCE(SUM(e.prompt_tokens), 0) AS prompt_tokens,
        COALESCE(SUM(e.cached_tokens), 0) AS cached_tokens,
        COALESCE(SUM(e.completion_tokens), 0) AS completion_tokens,
        COALESCE(SUM(e.image_count), 0) AS image_count,
        COALESCE(SUM(CASE WHEN e.estimated = 1 THEN 1 ELSE 0 END), 0) AS estimated_requests,
        SUM(CASE WHEN p.model IS NOT NULL THEN ${COST_EXPR} ELSE 0 END) AS cost,
        SUM(CASE WHEN p.model IS NOT NULL THEN 1 ELSE 0 END) AS priced_requests,
        SUM(CASE WHEN p.model IS NULL THEN 1 ELSE 0 END) AS unpriced_requests
      FROM usage_events e
      ${PRICE_JOIN}
      ${whereSql}
      GROUP BY ${column}
      ORDER BY ${column}`;
    const rows = db.prepare(sql).all(...params);
    const summary = db.prepare(`SELECT
        SUM(CASE WHEN p.model IS NOT NULL THEN 1 ELSE 0 END) AS priced_requests,
        SUM(CASE WHEN p.model IS NULL THEN 1 ELSE 0 END) AS unpriced_requests
      FROM usage_events e ${PRICE_JOIN} ${whereSql}`).get(...params);
    const unpriced = db.prepare(`SELECT DISTINCT e.model AS model
      FROM usage_events e ${PRICE_JOIN}
      ${whereSql ? `${whereSql} AND` : 'WHERE'} e.model IS NOT NULL AND p.model IS NULL`)
      .all(...params)
      .map((row) => row.model);
    return {
      group_by: group,
      from: fromIso,
      to: toIso,
      rows,
      pricing: {
        currency: 'CNY',
        priced_requests: summary?.priced_requests || 0,
        unpriced_requests: summary?.unpriced_requests || 0,
        unpriced_models: unpriced,
      },
    };
  }

  function events({ limit = 50, channel = null, from, to, model = null, store_id = null, storeId = null } = {}) {
    const size = Math.min(Math.max(Number(limit) || 50, 1), 500);
    const { sql: whereSql, params } = filter({ from, to, channel, model, store_id, storeId });
    const rows = db.prepare(`SELECT
        e.request_id, e.turn_id, e.step_index, e.store_id, e.channel, e.scene, e.model,
        e.prompt_tokens, e.cached_tokens, e.completion_tokens, e.image_count,
        e.http_status, e.latency_ms, e.billable, e.created_at,
        CASE WHEN p.model IS NULL THEN 0 ELSE 1 END AS priced,
        ${COST_EXPR} AS cost
      FROM usage_events e
      ${PRICE_JOIN}
      ${whereSql}
      ORDER BY e.created_at DESC
      LIMIT ?`).all(...params, size);
    return { rows };
  }

  function models() {
    return {
      rows: db.prepare(`SELECT e.model, COUNT(*) AS requests, MAX(e.created_at) AS last_seen,
          (SELECT COUNT(*) FROM model_prices p WHERE p.model = e.model) > 0 AS priced
        FROM usage_events e
        WHERE e.model IS NOT NULL
        GROUP BY e.model
        ORDER BY last_seen DESC`).all(),
    };
  }

  function listPrices({ model = null } = {}) {
    const rows = model
      ? db.prepare('SELECT * FROM model_prices WHERE model = ? ORDER BY effective_from DESC').all(String(model))
      : db.prepare('SELECT * FROM model_prices ORDER BY model, effective_from DESC').all();
    return { currency: 'CNY', rows };
  }

  function getPrice(model, effectiveFrom) {
    return db.prepare('SELECT * FROM model_prices WHERE model = ? AND effective_from = ?')
      .get(model, effectiveFrom) || null;
  }

  function upsertPrice(input = {}) {
    const model = text(input.model);
    if (!model) throw err('PRICE_MODEL_REQUIRED');
    const modality = input.modality === 'image' ? 'image' : 'text';
    const inputPerMtok = rate(input.input_per_mtok);
    const cachedPerMtok = rate(input.cached_input_per_mtok);
    const outputPerMtok = rate(input.output_per_mtok);
    const perImage = rate(input.per_image);
    if ([inputPerMtok, cachedPerMtok, outputPerMtok, perImage].every((v) => v === null)) {
      throw err('PRICE_RATE_REQUIRED');
    }
    const effectiveFrom = effectiveIso(input.effective_from);
    const createdAt = new Date().toISOString();
    // 新版本接管之前所有未结束的旧版本，保证同一时刻只有一个价格生效。
    db.prepare(`UPDATE model_prices SET effective_to = ?
      WHERE model = ? AND effective_to IS NULL AND effective_from < ?`)
      .run(effectiveFrom, model, effectiveFrom);
    db.prepare(`INSERT INTO model_prices (
        model, modality, currency, input_per_mtok, cached_input_per_mtok, output_per_mtok,
        per_image, effective_from, effective_to, note, created_at
      ) VALUES (?, ?, 'CNY', ?, ?, ?, ?, ?, NULL, ?, ?)
      ON CONFLICT(model, effective_from) DO UPDATE SET
        modality = excluded.modality,
        input_per_mtok = excluded.input_per_mtok,
        cached_input_per_mtok = excluded.cached_input_per_mtok,
        output_per_mtok = excluded.output_per_mtok,
        per_image = excluded.per_image,
        note = excluded.note`)
      .run(model, modality, inputPerMtok, cachedPerMtok, outputPerMtok, perImage, effectiveFrom,
        text(input.note), createdAt);
    // 如果后面已经有更晚的版本，本版本自动止于它。
    const next = db.prepare(`SELECT effective_from FROM model_prices
      WHERE model = ? AND effective_from > ? ORDER BY effective_from LIMIT 1`).get(model, effectiveFrom);
    db.prepare('UPDATE model_prices SET effective_to = ? WHERE model = ? AND effective_from = ?')
      .run(next?.effective_from ?? null, model, effectiveFrom);
    return getPrice(model, effectiveFrom);
  }

  function deletePrice({ model, effectiveFrom } = {}) {
    const name = text(model);
    if (!name) throw err('PRICE_MODEL_REQUIRED');
    const from = effectiveIso(effectiveFrom);
    const result = db.prepare('DELETE FROM model_prices WHERE model = ? AND effective_from = ?').run(name, from);
    // 删掉最新一版后，把上一版的结束时间放开，避免出现没价格的空档。
    db.prepare(`UPDATE model_prices SET effective_to = NULL
      WHERE model = ? AND effective_from < ? AND effective_to = ?`)
      .run(name, from, from);
    return { model: name, effective_from: from, deleted: result.changes > 0 };
  }

  return {
    db,
    record,
    usage,
    events,
    models,
    listPrices,
    upsertPrice,
    deletePrice,
    close: () => db.close(),
  };
}
