-- 附件物理文件清理队列表（sc_file_cleanup_queue）
-- 数据库：biz_CoreData（业务库）
-- 说明：工单（sc_ckxs / sc_qjgl）删除或重新提交时，同一事务内登记待删除的物理文件；
--       事务提交后立即删除，失败的文件由后台补偿循环按指数退避重试，防止孤儿文件堆积。

CREATE TABLE IF NOT EXISTS `sc_file_cleanup_queue` (
    `id`             INT           NOT NULL AUTO_INCREMENT COMMENT '主键ID',
    -- 溯源信息（仅用于日志排查，不设外键）
    `biz_type`       VARCHAR(32)   NOT NULL                COMMENT '业务类型: ckxs/qjgl',
    `work_order_id`  INT           NOT NULL                COMMENT '原工单记录ID（仅日志追溯）',
    `work_order_no`  VARCHAR(100)  DEFAULT NULL            COMMENT '原工单号（仅日志追溯）',
    `wifi_data_id`   BIGINT        DEFAULT NULL            COMMENT '关联sc_wifi_data表ID（仅日志追溯）',
    -- 文件信息
    `url_path`       VARCHAR(500)  NOT NULL                COMMENT 'DB 中存储的原始相对 URL',
    `file_path`      VARCHAR(500)  NOT NULL                COMMENT '解析后的服务器物理文件路径',
    -- 清理状态
    `status`         VARCHAR(16)   NOT NULL DEFAULT 'pending' COMMENT 'pending/done/failed',
    `attempts`       INT           NOT NULL DEFAULT 0      COMMENT '已尝试删除次数',
    `max_attempts`   INT           NOT NULL DEFAULT 5      COMMENT '最大尝试次数，超过后标记 failed',
    `next_retry_at`  DATETIME      DEFAULT NULL            COMMENT '下次重试时间，NULL 表示可立即处理',
    `last_error`     VARCHAR(500)  DEFAULT NULL            COMMENT '最近一次删除失败原因',
    `deleted_at`     DATETIME      DEFAULT NULL            COMMENT '物理删除成功时间',
    -- 时间戳
    `create_time`    DATETIME      DEFAULT CURRENT_TIMESTAMP COMMENT '创建时间',
    `update_time`    DATETIME      DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP COMMENT '更新时间',
    PRIMARY KEY (`id`),
    KEY `idx_work_order_id` (`work_order_id`),
    KEY `idx_status` (`status`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='附件物理文件清理队列表';
