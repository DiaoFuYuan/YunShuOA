-- =============================================================================
-- sc_ckxs 增加 inquiry_comparison_hash（问查算比单指纹）
-- 日期: 2026-09-23
-- 幂等性: 通过 information_schema 守卫，可安全重跑
--
-- 背景:
--   一个工单有 2 个图片字段，都需要参与重复提交检测：
--     app_imgs_path           现场照片     → app_imgs_hash          （已有）
--     inquiry_comparison_path 问查算比单   → inquiry_comparison_hash（本次新增）
--
--   比对规则：**任一字段的指纹命中已存在的记录，即判定为重复**（存在一个就不合格）。
--
--   因此本列同样是双层存储的一员：
--     活跃层 sc_ckxs.*_hash      随工单存在
--     持久层 sc_ckxs_ocrcheck    永久清单（工单删除后仍可拦住）
--
-- 注意: MySQL 8.0 不支持 ADD COLUMN IF NOT EXISTS，故用守卫变量拼 DDL。
-- =============================================================================

-- ── 1. 加列（放在 inquiry_comparison_path 右侧） ──
SET @col_exists := (
    SELECT COUNT(*) FROM information_schema.COLUMNS
    WHERE TABLE_SCHEMA = 'biz_CoreData'
      AND TABLE_NAME = 'sc_ckxs'
      AND COLUMN_NAME = 'inquiry_comparison_hash'
);
SET @ddl := IF(@col_exists = 0,
    'ALTER TABLE sc_ckxs ADD COLUMN inquiry_comparison_hash VARCHAR(64) NULL COMMENT ''问查算比单指纹(SHA-256)，用于图片重复提交检测'' AFTER inquiry_comparison_path',
    'SELECT ''sc_ckxs.inquiry_comparison_hash 已存在，跳过'' AS result');
PREPARE stmt FROM @ddl;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

-- ── 2. 加索引（比对需按指纹查全表） ──
SET @idx_exists := (
    SELECT COUNT(*) FROM information_schema.STATISTICS
    WHERE TABLE_SCHEMA = 'biz_CoreData'
      AND TABLE_NAME = 'sc_ckxs'
      AND INDEX_NAME = 'idx_sc_ckxs_inquiry_hash'
);
SET @ddl := IF(@idx_exists = 0,
    'ALTER TABLE sc_ckxs ADD INDEX idx_sc_ckxs_inquiry_hash (inquiry_comparison_hash)',
    'SELECT ''idx_sc_ckxs_inquiry_hash 已存在，跳过'' AS result');
PREPARE stmt FROM @ddl;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;
