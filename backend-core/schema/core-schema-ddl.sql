-- =============================================================================
-- 汀梵茶集茶饮门店数字化管理系统（TOS）核心分层数据库 DDL 规范
-- 对应毕业论文第 4 章（表 4-2 至表 4-7）：
--   一、核心联机交易主库（MySQL 8.0 / InnoDB，线上共 89 张表，21 最小权限账号）
--   二、中央多租户门店管理库（SQLite WAL，共 19 张表，store_id 逻辑强隔离）
--   三、非侵入式经营投影库（SQLite read-model.db，共 6 张表，SHA-256 批次幂等）
--   四、SaaS AI 算力计量库（SQLite WAL metering.db，共 2 张表，量价解耦动态回填）
-- =============================================================================

-- -----------------------------------------------------------------------------
-- [一] 核心交易主库（MySQL 8.0 关键表节选）
-- -----------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS tables (
  id INT AUTO_INCREMENT PRIMARY KEY,
  table_number VARCHAR(32) NOT NULL UNIQUE,
  table_area VARCHAR(64) NOT NULL,
  capacity INT NOT NULL DEFAULT 4,
  status VARCHAR(20) NOT NULL DEFAULT 'available',
  current_round_id INT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS table_rounds (
  id INT AUTO_INCREMENT PRIMARY KEY,
  table_id INT NOT NULL,
  opened_at DATETIME(6) NOT NULL,
  closed_at DATETIME(6) NULL,
  party_size INT NOT NULL DEFAULT 2,
  status VARCHAR(20) NOT NULL DEFAULT 'open',
  CONSTRAINT fk_rounds_table FOREIGN KEY (table_id) REFERENCES tables(id),
  INDEX idx_table_status (table_id, status)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS members (
  id INT AUTO_INCREMENT PRIMARY KEY,
  openid VARCHAR(64) NOT NULL UNIQUE,
  phone VARCHAR(32) NULL UNIQUE,
  nickname VARCHAR(64) NULL,
  level VARCHAR(24) NOT NULL DEFAULT 'normal',
  points INT NOT NULL DEFAULT 0,
  status VARCHAR(16) NOT NULL DEFAULT 'active'
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS pos_dining_open_requests (
  id VARCHAR(36) PRIMARY KEY,
  store_id VARCHAR(64) NOT NULL,
  member_id INT NOT NULL,
  table_id INT NOT NULL,
  round_id INT NULL,
  request_id VARCHAR(64) NOT NULL,
  active_table_key VARCHAR(100) NULL UNIQUE,
  people INT NOT NULL DEFAULT 2 CHECK (people BETWEEN 1 AND 999),
  state VARCHAR(16) NOT NULL CHECK (state IN ('queued','executing','unknown','opened','rejected')),
  fingerprint VARCHAR(64) NOT NULL,
  generation INT NOT NULL,
  UNIQUE KEY uq_dining_open_member_request (member_id, request_id),
  CONSTRAINT fk_open_member FOREIGN KEY (member_id) REFERENCES members(id),
  CONSTRAINT fk_open_table FOREIGN KEY (table_id) REFERENCES tables(id),
  CONSTRAINT fk_open_round FOREIGN KEY (round_id) REFERENCES table_rounds(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS dining_shared_carts (
  round_id INT PRIMARY KEY,
  store_id VARCHAR(64) NOT NULL,
  table_id INT NOT NULL,
  version INT NOT NULL DEFAULT 0,
  state VARCHAR(16) NOT NULL DEFAULT 'open',
  items JSON NOT NULL,
  display JSON NOT NULL,
  order_id VARCHAR(50) NULL UNIQUE,
  payer_id INT NULL,
  frozen_version INT NULL,
  CONSTRAINT fk_sc_round FOREIGN KEY (round_id) REFERENCES table_rounds(id),
  CONSTRAINT fk_sc_payer FOREIGN KEY (payer_id) REFERENCES members(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS dining_shared_cart_operations (
  id INT AUTO_INCREMENT PRIMARY KEY,
  round_id INT NOT NULL,
  member_id INT NOT NULL,
  request_id VARCHAR(64) NOT NULL,
  fingerprint VARCHAR(64) NOT NULL,
  UNIQUE KEY uq_shared_cart_operation (round_id, member_id, request_id),
  CONSTRAINT fk_sco_cart FOREIGN KEY (round_id) REFERENCES dining_shared_carts(round_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS orders (
  id VARCHAR(50) PRIMARY KEY,
  member_id INT NOT NULL,
  round_id INT NULL,
  items JSON NOT NULL,
  subtotal DECIMAL(12,3) NOT NULL CHECK (subtotal >= 0),
  discount DECIMAL(12,3) NOT NULL DEFAULT 0.000,
  total DECIMAL(12,3) NOT NULL CHECK (total >= 0 AND total <= subtotal),
  status VARCHAR(20) NOT NULL,
  payment_status VARCHAR(20) NOT NULL,
  payment_method VARCHAR(50) NULL,
  wechat_transaction_id VARCHAR(100) NULL,
  table_number VARCHAR(20) NULL,
  is_takeaway BOOLEAN NOT NULL DEFAULT FALSE,
  refund_status VARCHAR(20) NOT NULL DEFAULT 'none',
  created_at DATETIME(6) NOT NULL,
  CONSTRAINT fk_orders_member FOREIGN KEY (member_id) REFERENCES members(id),
  INDEX idx_member_payment (member_id, payment_status),
  INDEX idx_status_payment_created (status, payment_status, created_at),
  INDEX idx_table_orders (table_number, created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS pos_device_queue_items (
  id INT AUTO_INCREMENT PRIMARY KEY,
  connector_id VARCHAR(64) NOT NULL,
  sequence INT NOT NULL,
  order_id VARCHAR(50) NOT NULL UNIQUE,
  state VARCHAR(16) NOT NULL,
  owner_released BOOLEAN NOT NULL DEFAULT FALSE,
  reason VARCHAR(255) NULL,
  UNIQUE KEY uq_pos_device_sequence (connector_id, sequence),
  CONSTRAINT fk_posq_order FOREIGN KEY (order_id) REFERENCES orders(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS points_transactions (
  id INT AUTO_INCREMENT PRIMARY KEY,
  member_id INT NOT NULL,
  order_id VARCHAR(50) NULL,
  reverses_id INT NULL UNIQUE,
  event_key VARCHAR(128) NOT NULL,
  `change` INT NOT NULL,
  balance_after INT NOT NULL,
  reason VARCHAR(64) NOT NULL,
  UNIQUE KEY uq_points_member_event (member_id, event_key),
  INDEX idx_points_member_id (member_id, id),
  CONSTRAINT fk_pt_member FOREIGN KEY (member_id) REFERENCES members(id),
  CONSTRAINT fk_pt_order FOREIGN KEY (order_id) REFERENCES orders(id),
  CONSTRAINT fk_pt_reverse FOREIGN KEY (reverses_id) REFERENCES points_transactions(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS tos_order_groupon_coupons (
  id INT AUTO_INCREMENT PRIMARY KEY,
  order_id VARCHAR(50) NOT NULL,
  member_id INT NOT NULL,
  coupon_code VARCHAR(64) NOT NULL,
  active_guard SMALLINT NULL,
  buy_price_fen INT NOT NULL,
  deduct_fen INT NOT NULL,
  state VARCHAR(24) NOT NULL,
  UNIQUE KEY uq_ogc_active_coupon (coupon_code, active_guard),
  CONSTRAINT fk_ogc_order FOREIGN KEY (order_id) REFERENCES orders(id),
  CONSTRAINT fk_ogc_member FOREIGN KEY (member_id) REFERENCES members(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- -----------------------------------------------------------------------------
-- [二] 中央多租户门店管理库（SQLite WAL 核心表节选，全库 19 表）
-- -----------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS stores (
  store_id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  brand_name TEXT NOT NULL,
  short_name TEXT NOT NULL,
  business_day_cutoff TEXT NOT NULL DEFAULT '05:00',
  fence_meters INTEGER NOT NULL DEFAULT 300,
  status TEXT NOT NULL DEFAULT 'active'
);

CREATE TABLE IF NOT EXISTS store_memberships (
  store_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('owner', 'manager', 'staff')),
  pay_scheme TEXT NOT NULL CHECK (pay_scheme IN ('hourly', 'monthly', 'commission')),
  base_pay_fen INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'active',
  PRIMARY KEY (store_id, user_id),
  FOREIGN KEY (store_id) REFERENCES stores(store_id)
);
CREATE INDEX IF NOT EXISTS idx_memberships_user ON store_memberships(user_id, status);

-- -----------------------------------------------------------------------------
-- [三] 非侵入式经营投影库（SQLite read-model.db，全库 6 表）
-- -----------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS ingest_batches (
  id TEXT PRIMARY KEY,           -- 规范 JSON 载荷 SHA-256 内容寻址主键
  store_id TEXT NOT NULL,
  source TEXT NOT NULL,
  dataset TEXT NOT NULL,
  observed_at TEXT NOT NULL,     -- 单调观测时钟防历史乱序重放
  imported_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS ingest_facts (
  id TEXT PRIMARY KEY,
  store_id TEXT NOT NULL,
  dataset TEXT NOT NULL,
  source_id TEXT NOT NULL,
  batch_id TEXT NOT NULL,
  payload TEXT NOT NULL,
  FOREIGN KEY (batch_id) REFERENCES ingest_batches(id)
);

-- -----------------------------------------------------------------------------
-- [四] SaaS AI 算力计量库（SQLite WAL metering.db，量价解耦双表）
-- -----------------------------------------------------------------------------
-- 完整可执行建表 DDL 与按店动态版本核算实现见 ../metering-store.mjs
