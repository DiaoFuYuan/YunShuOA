-- =============================================================================
-- sc_ckxs_ocrcheck.identifier_type 放开取值 3（图片哈希查重）
-- 日期: 2026-09-23
-- 幂等性: 通过 information_schema.CHECK_CONSTRAINTS 守卫，可安全重跑
--
-- 背景:
--   需要「在 OCR 之前先判断同一张图片是否上传过」的能力：
--     1. 账单页面对号码打码（191****6218 / 0825S**********），号码查重命中率低；
--     2. 同一张图可能被配上不同表单反复提交 —— 实测 id 869/870/872/873 为同一张图
--        （MD5 完全相同），4 份不同表单，3 份被放行。
--   改按图片内容 SHA-256 查重，可在 OCR 前就拦住，跳过约 13 秒的推理开销。
--
-- 设计:
--   复用 sc_ckxs_ocrcheck 现有唯一索引 uk_sc_ckxs_ocr_identifier
--   (page_title, identifier_type, identifier_value) 实现哈希去重，
--   无需新增列或索引，仅放开 CHECK 约束。
--   十六进制哈希为纯 ASCII，与 identifier_value 的 ascii_bin 列天然兼容。
--
-- 取值约定:
--   1 = 手机号    2 = 宽带账号    3 = 图片哈希(SHA-256)
--
-- 注意: MySQL 8.0 不支持 DROP CHECK IF EXISTS，故用 information_schema 守卫。
-- =============================================================================

-- ── 1. 删除旧约束（仅允许 1,2） ──
SET @c := (
    SELECT COUNT(*) FROM information_schema.CHECK_CONSTRAINTS
    WHERE CONSTRAINT_SCHEMA = 'biz_CoreData'
      AND CONSTRAINT_NAME = 'chk_sc_ckxs_identifier_type'
);
SET @ddl := IF(@c > 0,
    'ALTER TABLE sc_ckxs_ocrcheck DROP CHECK chk_sc_ckxs_identifier_type',
    'SELECT 1');
PREPARE stmt FROM @ddl;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

-- ── 2. 重建约束，允许 1=手机号 / 2=宽带账号 / 3=图片哈希 ──
SET @c := (
    SELECT COUNT(*) FROM information_schema.CHECK_CONSTRAINTS
    WHERE CONSTRAINT_SCHEMA = 'biz_CoreData'
      AND CONSTRAINT_NAME = 'chk_sc_ckxs_identifier_type'
);
SET @ddl := IF(@c = 0,
    'ALTER TABLE sc_ckxs_ocrcheck ADD CONSTRAINT chk_sc_ckxs_identifier_type CHECK (identifier_type IN (1,2,3))',
    'SELECT 1');
PREPARE stmt FROM @ddl;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

-- ── 3. 同步列注释 ──
ALTER TABLE sc_ckxs_ocrcheck
    MODIFY COLUMN identifier_type TINYINT UNSIGNED NOT NULL
    COMMENT '号码类型：1=手机号，2=宽带账号，3=图片哈希(SHA-256)';
