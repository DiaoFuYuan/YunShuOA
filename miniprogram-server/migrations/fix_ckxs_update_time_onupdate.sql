-- =============================================================================
-- 修复 sc_ckxs.update_time 不随更新变化
-- 日期: 2026-09-23
-- 幂等性: 通过 information_schema 的 EXTRA 守卫，可安全重跑
--
-- 背景:
--   原表 update_time 只有 DEFAULT CURRENT_TIMESTAMP，没有 ON UPDATE 子句。
--   ORM 模型里写的 `server_onupdate=text("CURRENT_TIMESTAMP")` 只是 SQLAlchemy 的
--   客户端提示，**不会**生成 MySQL 的 ON UPDATE CURRENT_TIMESTAMP（实测 EXTRA 为
--   DEFAULT_GENERATED；同库的 sc_xcbj 才有 on update CURRENT_TIMESTAMP）。
--
--   后果：任何 UPDATE（包括 OCR 审核回填 work_order_status）都不会更新
--   update_time，其值永远等于 create_time。例如工单 2026-09-03 创建、
--   2026-09-23 被自动审核拒绝，update_time 仍是 2026-09-03。
--   影响：管理台按时间排序/筛选失真；无法判断工单何时被处理。
--
-- 作用:
--   补上 DB 级 ON UPDATE，覆盖所有写入路径 —— 本服务 ORM、Dash 管理台 ORM、
--   以及任何原生 SQL。
--
-- 注意: MySQL 8.0 不支持 ADD/MODIFY COLUMN IF NOT EXISTS，故用守卫变量拼 DDL。
-- =============================================================================

SET @cur_extra := (
    SELECT EXTRA FROM information_schema.COLUMNS
    WHERE TABLE_SCHEMA = 'biz_CoreData'
      AND TABLE_NAME = 'sc_ckxs'
      AND COLUMN_NAME = 'update_time'
);

SET @ddl := IF(
    @cur_extra LIKE '%on update%',
    'SELECT ''sc_ckxs.update_time 已含 ON UPDATE，跳过'' AS result',
    'ALTER TABLE sc_ckxs MODIFY COLUMN update_time DATETIME NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP COMMENT ''更新时间'''
);
PREPARE stmt FROM @ddl;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;
