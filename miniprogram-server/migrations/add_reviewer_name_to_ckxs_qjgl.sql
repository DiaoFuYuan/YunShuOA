-- =============================================================================
-- 为 sc_ckxs / sc_qjgl 新增"审核人员"字段 reviewer_name
-- 数据报表展示「谁审核通过/拒绝」：
--   管理台人工审核 → 当前登录管理员姓名
--   小程序自动审核 → 「系统审核」
--   状态回到流程中（待处理/进行中/已完结）时置 NULL
-- 历史数据保持 NULL，不回填。
-- 日期: 2026-11-22
-- 幂等性: 通过 information_schema 守卫，可安全重跑
-- 注意:   MySQL 8.0 不支持 ADD COLUMN IF NOT EXISTS（MariaDB 语法）
-- =============================================================================

-- ── 1. sc_ckxs ──
SET @col_exists := (
    SELECT COUNT(*) FROM information_schema.COLUMNS
    WHERE TABLE_SCHEMA = 'biz_CoreData' AND TABLE_NAME = 'sc_ckxs'
      AND COLUMN_NAME = 'reviewer_name'
);
SET @ddl := IF(@col_exists = 0,
    'ALTER TABLE biz_CoreData.sc_ckxs ADD COLUMN reviewer_name VARCHAR(100) NULL COMMENT ''审核人员（管理台审核为管理员姓名，自动审核为「系统审核」）'' AFTER return_reason',
    'SELECT 1');
PREPARE stmt FROM @ddl;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

-- ── 2. sc_qjgl ──
SET @col_exists := (
    SELECT COUNT(*) FROM information_schema.COLUMNS
    WHERE TABLE_SCHEMA = 'biz_CoreData' AND TABLE_NAME = 'sc_qjgl'
      AND COLUMN_NAME = 'reviewer_name'
);
SET @ddl := IF(@col_exists = 0,
    'ALTER TABLE biz_CoreData.sc_qjgl ADD COLUMN reviewer_name VARCHAR(100) NULL COMMENT ''审核人员（管理台审核为管理员姓名，自动审核为「系统审核」）'' AFTER return_reason',
    'SELECT 1');
PREPARE stmt FROM @ddl;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;
