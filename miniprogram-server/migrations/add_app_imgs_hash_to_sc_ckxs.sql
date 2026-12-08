-- =============================================================================
-- sc_ckxs 增加 app_imgs_hash（图片指纹），紧邻 app_imgs_path 右侧
-- 日期: 2026-09-23
-- 幂等性: 通过 information_schema 守卫，可安全重跑
--
-- 作用:
--   把「现场照片」的内容指纹（SHA-256）直接存在工单行上，便于：
--     1. 提交新工单时立即比对，无需 OCR（毫秒级）；
--     2. 直接看出某工单的图片是否与他人重复（无需 JOIN 查重表）。
--
-- 与 sc_ckxs_ocrcheck（identifier_type=3）的关系 —— 双层存储，缺一不可:
--   活跃层  sc_ckxs.app_imgs_hash   随工单存在。工单被删除（用户重新提交）时
--                                   本列一并消失，因此**不能作为唯一依据**。
--   持久层  sc_ckxs_ocrcheck         永久的指纹清单，工单删除后依然保留，
--                                   用于拦住「已删工单曾用过的图」再次提交。
--   比对时取两层的并集。
--
-- 不加外键、不设 NOT NULL：历史工单无指纹（当时未记录），只能为 NULL。
--
-- 注意: MySQL 8.0 不支持 ADD COLUMN IF NOT EXISTS，故用守卫变量拼 DDL。
-- =============================================================================

-- ── 1. 加列（放在 app_imgs_path 右侧） ──
SET @col_exists := (
    SELECT COUNT(*) FROM information_schema.COLUMNS
    WHERE TABLE_SCHEMA = 'biz_CoreData'
      AND TABLE_NAME = 'sc_ckxs'
      AND COLUMN_NAME = 'app_imgs_hash'
);
SET @ddl := IF(@col_exists = 0,
    'ALTER TABLE sc_ckxs ADD COLUMN app_imgs_hash VARCHAR(64) NULL COMMENT ''现场照片指纹(SHA-256)，用于图片重复提交检测'' AFTER app_imgs_path',
    'SELECT ''sc_ckxs.app_imgs_hash 已存在，跳过'' AS result');
PREPARE stmt FROM @ddl;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

-- ── 2. 加索引（比对时要按指纹查全表，无索引会全表扫描） ──
SET @idx_exists := (
    SELECT COUNT(*) FROM information_schema.STATISTICS
    WHERE TABLE_SCHEMA = 'biz_CoreData'
      AND TABLE_NAME = 'sc_ckxs'
      AND INDEX_NAME = 'idx_sc_ckxs_app_imgs_hash'
);
SET @ddl := IF(@idx_exists = 0,
    'ALTER TABLE sc_ckxs ADD INDEX idx_sc_ckxs_app_imgs_hash (app_imgs_hash)',
    'SELECT ''idx_sc_ckxs_app_imgs_hash 已存在，跳过'' AS result');
PREPARE stmt FROM @ddl;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;
