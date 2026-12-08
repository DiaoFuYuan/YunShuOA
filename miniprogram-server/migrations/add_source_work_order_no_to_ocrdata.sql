-- =============================================================================
-- sc_ckxs_ocrdata 增加来源工单号（source_work_order_no）
-- 日期: 2026-09-23
-- 幂等性: 通过 information_schema 守卫，可安全重跑
--
-- 背景:
--   图片指纹查重只能回答「这张图提交过吗」，**无法回答「与哪个工单重复」**：
--   sc_ckxs_ocrdata 与 sc_ckxs 之间原本没有任何连接键（两表互不引用）。
--   因此管理员看到「重复拒绝」时，无法追溯首次提交来源。
--
-- 作用:
--   记录产生该指纹/号码的工单号，使查重明细可反查到来源工单，例如：
--     SELECT c.identifier_value AS 指纹, d.source_work_order_no AS 来源工单, d.created_at
--     FROM sc_ckxs_ocrcheck c JOIN sc_ckxs_ocrdata d ON d.id = c.ocr_result_id
--     WHERE c.identifier_type = 3 AND c.identifier_value = '<指纹>';
--
-- 注意:
--   1. 历史数据为 NULL —— 当时未记录，无法回溯。
--   2. 本列仅对「审核通过时落库」的记录有效（未通过的图不落哈希）。
--   3. 不加外键约束：工单可被重新提交而删除，外键会导致删除失败。
--
-- 注意: MySQL 8.0 不支持 ADD COLUMN IF NOT EXISTS，故用守卫变量拼 DDL。
-- =============================================================================

SET @col_exists := (
    SELECT COUNT(*) FROM information_schema.COLUMNS
    WHERE TABLE_SCHEMA = 'biz_CoreData'
      AND TABLE_NAME = 'sc_ckxs_ocrdata'
      AND COLUMN_NAME = 'source_work_order_no'
);

SET @ddl := IF(@col_exists = 0,
    'ALTER TABLE sc_ckxs_ocrdata ADD COLUMN source_work_order_no VARCHAR(100) NULL COMMENT ''来源工单号（首次提交该图片/号码的工单，用于追溯）'' AFTER current_login_number',
    'SELECT ''sc_ckxs_ocrdata.source_work_order_no 已存在，跳过'' AS result');
PREPARE stmt FROM @ddl;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

-- 索引：按来源工单反查（例如「这个工单当年提交了多少张图」）
SET @idx_exists := (
    SELECT COUNT(*) FROM information_schema.STATISTICS
    WHERE TABLE_SCHEMA = 'biz_CoreData'
      AND TABLE_NAME = 'sc_ckxs_ocrdata'
      AND INDEX_NAME = 'idx_sc_ckxs_ocrdata_source_wo'
);
SET @ddl := IF(@idx_exists = 0,
    'ALTER TABLE sc_ckxs_ocrdata ADD INDEX idx_sc_ckxs_ocrdata_source_wo (source_work_order_no)',
    'SELECT ''idx_sc_ckxs_ocrdata_source_wo 已存在，跳过'' AS result');
PREPARE stmt FROM @ddl;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;
