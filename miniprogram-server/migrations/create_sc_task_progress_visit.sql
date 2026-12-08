-- 触客记录时间明细表（sc_task_progress_visit）
-- 数据库：biz_CoreData（业务库）
-- 说明：为每条触客记录保存服务端生成的触客时间 visit_time。
--       task_progress_detail JSON 列保持原有「次数 -> 状态字符串」结构不变，
--       时间独立存放在本表，按 (task_id, point_id, visit_count) 精确关联。
--       重复同步同一条记录时（唯一键冲突）不更新 visit_time，保留首次时间。
--       本迁移不包含任何数据回填：老记录无可靠时间时查询返回 null。
--
-- 兼容性：新环境无需手工执行（Functions_web / Dash 后端启动时 create_all 会建表），
--         存量环境执行一次本文件即可；语句幂等（IF NOT EXISTS）。

CREATE TABLE IF NOT EXISTS `sc_task_progress_visit` (
    `id`           BIGINT      NOT NULL AUTO_INCREMENT COMMENT '主键ID',
    `task_id`      BIGINT      NOT NULL COMMENT '任务ID（sc_wifi_tasklist.id）',
    `point_id`     VARCHAR(50) NOT NULL COMMENT '点位ID（与任务进度JSON的键一致）',
    `visit_count`  VARCHAR(50) NOT NULL COMMENT '触客次数（如：第一次）',
    `visit_time`   DATETIME    NOT NULL COMMENT '本次触客记录创建时间（服务端生成，Asia/Shanghai 本地时间）',
    `created_at`   DATETIME    DEFAULT CURRENT_TIMESTAMP COMMENT '创建时间',
    `updated_at`   DATETIME    DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP COMMENT '更新时间',
    PRIMARY KEY (`id`),
    UNIQUE KEY `uk_task_point_count` (`task_id`, `point_id`, `visit_count`),
    KEY `idx_task_id` (`task_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='触客记录时间明细表（每次触客独立一条，重复同步保留首次时间）';
