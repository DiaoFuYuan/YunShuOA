-- =============================================================================
-- 为 sc_ckxs / sc_qjgl 新增"退回原因"字段 return_reason
-- 工单被退回时记录原因，供提交人查看
-- 日期: 2026-08-26
-- 幂等性: 通过 information_schema 守卫，可安全重跑
-- 注意:   MySQL 8.0 不支持 ADD COLUMN IF NOT EXISTS（MariaDB 语法）
-- =============================================================================

-- ── 1. sc_ckxs ──
SET @col_exists := (
    SELECT COUNT(*) FROM information_schema.COLUMNS
    WHERE TABLE_SCHEMA = 'biz_CoreData' AND TABLE_NAME = 'sc_ckxs'
      AND COLUMN_NAME = 'return_reason'
);
SET @ddl := IF(@col_exists = 0,
    'ALTER TABLE sc_ckxs ADD COLUMN return_reason TEXT NULL COMMENT ''退回原因（工单被退回时的原因说明）'' AFTER work_order_status',
    'SELECT 1');
PREPARE stmt FROM @ddl;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

-- ── 2. sc_qjgl ──
SET @col_exists := (
    SELECT COUNT(*) FROM information_schema.COLUMNS
    WHERE TABLE_SCHEMA = 'biz_CoreData' AND TABLE_NAME = 'sc_qjgl'
      AND COLUMN_NAME = 'return_reason'
);
SET @ddl := IF(@col_exists = 0,
    'ALTER TABLE sc_qjgl ADD COLUMN return_reason TEXT NULL COMMENT ''退回原因（工单被退回时的原因说明）'' AFTER work_order_status',
    'SELECT 1');
PREPARE stmt FROM @ddl;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;
