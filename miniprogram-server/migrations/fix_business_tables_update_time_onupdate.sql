-- =============================================================================
-- 批量修复业务表的 update_time 缺少 ON UPDATE 子句
-- 日期: 2026-09-23
-- 幂等性: 逐表用 information_schema 的 EXTRA 守卫，可安全重跑
--
-- 背景（同 sc_ckxs，见 fix_ckxs_update_time_onupdate.sql）:
--   ORM 模型普遍声明的 `server_onupdate=text("CURRENT_TIMESTAMP")` 只是 SQLAlchemy
--   的客户端提示，**不会**生成 MySQL 的 ON UPDATE CURRENT_TIMESTAMP。
--   实测 biz_CoreData 下同类表状态不一致：有的碰巧有（jk_sjxs / jk_zxng / sc_xcbj
--   等），多数没有 → update_time 永远等于 create_time，按时间排序/筛选失真。
--
-- 覆盖范围（仅本服务自有的业务表，3 张）:
--   sc_qjgl                 弃降管理登记表
--   jk_workflow             集客工单流程
--   sc_file_cleanup_queue   附件清理队列（调度用独立的 next_retry_at，
--                           update_time 无特殊语义，可安全加 ON UPDATE）
--
-- ⚠️ 未覆盖（有意为之）:
--   sys_AppData 下 13 张管理台表（sys_user / sys_role / sys_menu / sys_dept /
--   sys_config / sys_dict_* / sys_job / sys_notice / sys_post / sys_admin_*）
--   归属 Dash-FastAPI-Admin 管理台，改动会影响其写行为，需由其维护方评估。
--
-- 注意: MySQL 8.0 不支持 ADD/MODIFY COLUMN IF NOT EXISTS，故用守卫变量拼 DDL。
-- =============================================================================

-- ── sc_qjgl ──
SET @e := (SELECT EXTRA FROM information_schema.COLUMNS
           WHERE TABLE_SCHEMA='biz_CoreData' AND TABLE_NAME='sc_qjgl' AND COLUMN_NAME='update_time');
SET @ddl := IF(@e LIKE '%on update%',
  'SELECT ''sc_qjgl.update_time 已含 ON UPDATE，跳过'' AS result',
  'ALTER TABLE sc_qjgl MODIFY COLUMN update_time DATETIME NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP COMMENT ''更新时间''');
PREPARE s FROM @ddl; EXECUTE s; DEALLOCATE PREPARE s;

-- ── jk_workflow ──
SET @e := (SELECT EXTRA FROM information_schema.COLUMNS
           WHERE TABLE_SCHEMA='biz_CoreData' AND TABLE_NAME='jk_workflow' AND COLUMN_NAME='update_time');
SET @ddl := IF(@e LIKE '%on update%',
  'SELECT ''jk_workflow.update_time 已含 ON UPDATE，跳过'' AS result',
  'ALTER TABLE jk_workflow MODIFY COLUMN update_time DATETIME NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP COMMENT ''更新时间''');
PREPARE s FROM @ddl; EXECUTE s; DEALLOCATE PREPARE s;

-- ── sc_file_cleanup_queue ──
SET @e := (SELECT EXTRA FROM information_schema.COLUMNS
           WHERE TABLE_SCHEMA='biz_CoreData' AND TABLE_NAME='sc_file_cleanup_queue' AND COLUMN_NAME='update_time');
SET @ddl := IF(@e LIKE '%on update%',
  'SELECT ''sc_file_cleanup_queue.update_time 已含 ON UPDATE，跳过'' AS result',
  'ALTER TABLE sc_file_cleanup_queue MODIFY COLUMN update_time DATETIME NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP COMMENT ''更新时间''');
PREPARE s FROM @ddl; EXECUTE s; DEALLOCATE PREPARE s;
