-- =============================================================================
-- 为 sc_qjgl 新增「打标资源」三字段（选填）
--   resource_primary   一级科目名称      例：终端类
--   resource_secondary 二级科目名称      例：终端类目标库-30金币免预存
--   resource_tertiary  目标库编号(字符串) 例："99114929"
-- 前端未选择一级科目时整体省略；只选一级科目时后两个字段为 ""
-- 日期: 2026-11-19
-- 幂等性: 通过 information_schema 守卫，可安全重跑
-- 注意:   MySQL 8.0 不支持 ADD COLUMN IF NOT EXISTS（MariaDB 语法）
-- =============================================================================

-- ── 1. resource_primary ──
SET @col_exists := (
    SELECT COUNT(*) FROM information_schema.COLUMNS
    WHERE TABLE_SCHEMA = 'biz_CoreData' AND TABLE_NAME = 'sc_qjgl'
      AND COLUMN_NAME = 'resource_primary'
);
SET @ddl := IF(@col_exists = 0,
    'ALTER TABLE sc_qjgl ADD COLUMN resource_primary VARCHAR(100) NULL COMMENT ''打标资源-一级科目名称'' AFTER new_customer_intent',
    'SELECT 1');
PREPARE stmt FROM @ddl;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

-- ── 2. resource_secondary ──
SET @col_exists := (
    SELECT COUNT(*) FROM information_schema.COLUMNS
    WHERE TABLE_SCHEMA = 'biz_CoreData' AND TABLE_NAME = 'sc_qjgl'
      AND COLUMN_NAME = 'resource_secondary'
);
SET @ddl := IF(@col_exists = 0,
    'ALTER TABLE sc_qjgl ADD COLUMN resource_secondary VARCHAR(200) NULL COMMENT ''打标资源-二级科目名称'' AFTER resource_primary',
    'SELECT 1');
PREPARE stmt FROM @ddl;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

-- ── 3. resource_tertiary ──
SET @col_exists := (
    SELECT COUNT(*) FROM information_schema.COLUMNS
    WHERE TABLE_SCHEMA = 'biz_CoreData' AND TABLE_NAME = 'sc_qjgl'
      AND COLUMN_NAME = 'resource_tertiary'
);
SET @ddl := IF(@col_exists = 0,
    'ALTER TABLE sc_qjgl ADD COLUMN resource_tertiary VARCHAR(50) NULL COMMENT ''打标资源-目标库编号'' AFTER resource_secondary',
    'SELECT 1');
PREPARE stmt FROM @ddl;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;
