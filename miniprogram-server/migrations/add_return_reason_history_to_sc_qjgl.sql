-- =============================================================================
-- 为 sc_qjgl 新增「历史退回原因」字段 return_reason_history（JSON 数组字符串）
-- 目的: return_reason 只保存最近一次原因（重新提交会清空、再次驳回会覆盖），
--       管理台无法回看历次驳回原因。
-- 日期: 2026-12-02
-- 幂等性: 建列通过 information_schema 守卫；回填只处理「历史为空」的行，可重跑
-- 注意:   MySQL 8.0 不支持 ADD COLUMN IF NOT EXISTS（MariaDB 语法）
-- =============================================================================

-- ── 1. 建列 ──
USE biz_CoreData;

SET @col_exists := (
    SELECT COUNT(*) FROM information_schema.COLUMNS
    WHERE TABLE_SCHEMA = 'biz_CoreData' AND TABLE_NAME = 'sc_qjgl'
      AND COLUMN_NAME = 'return_reason_history'
);
SET @ddl := IF(@col_exists = 0,
    'ALTER TABLE sc_qjgl ADD COLUMN return_reason_history TEXT NULL COMMENT ''历史退回原因（JSON数组：time/reason/reviewer/status/source）'' AFTER return_reason',
    'SELECT 1');
PREPARE stmt FROM @ddl;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;


-- ── 2. 存量回填：把当前退回原因写成历史第 1 条 ──
UPDATE sc_qjgl
SET return_reason_history = JSON_ARRAY(JSON_OBJECT(
        'time',     DATE_FORMAT(COALESCE(update_time, create_time, NOW()), '%Y-%m-%d %H:%i:%s'),
        'reason',   return_reason,
        'reviewer', COALESCE(reviewer_name, '系统审核'),
        'status',   COALESCE(work_order_status, '已拒绝'),
        'source',   'history'
    ))
WHERE return_reason IS NOT NULL
  AND TRIM(return_reason) <> ''
  AND (return_reason_history IS NULL OR return_reason_history = '');

-- ── 3. 校验 ──
SELECT COUNT(*) AS total,
       SUM(return_reason_history IS NOT NULL) AS with_history
FROM sc_qjgl;
