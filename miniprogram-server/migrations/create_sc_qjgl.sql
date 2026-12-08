-- 弃降管理登记表（sc_qjgl）
-- 数据库：biz_CoreData（业务库）
-- 说明：记录本网号码、异网号码、客户身份信息、现场影像资料、工单状态等弃降业务数据

CREATE TABLE IF NOT EXISTS `sc_qjgl` (
    `id`                INT          NOT NULL AUTO_INCREMENT  COMMENT '主键ID',
    -- 工单基础信息
    `work_order_no`     VARCHAR(100) DEFAULT NULL             COMMENT '工单号',
    `local_number`      VARCHAR(20)  DEFAULT NULL             COMMENT '本网号码',
    `submitter_name`    VARCHAR(100) DEFAULT NULL             COMMENT '提交人姓名',
    `submitter_phone`   VARCHAR(20)  DEFAULT NULL             COMMENT '提交人联系方式',
    -- 异网信息
    `remote_number`      VARCHAR(20)  DEFAULT NULL             COMMENT '异网号码',
    `remote_attribution` VARCHAR(100) DEFAULT NULL             COMMENT '异网归属（异网运营商/区域）',
    -- 办理与客户信息
    `handling_entity`    VARCHAR(100) DEFAULT NULL             COMMENT '办理主体',
    `customer_name`      VARCHAR(100) DEFAULT NULL             COMMENT '客户姓名',
    `id_number`          VARCHAR(18)  DEFAULT NULL             COMMENT '身份证号',
    `address`            VARCHAR(255) DEFAULT NULL             COMMENT '住址',
    `gender`             VARCHAR(10)  DEFAULT NULL             COMMENT '性别',
    `ethnicity`          VARCHAR(50)  DEFAULT NULL             COMMENT '民族',
    -- 工单状态
    `work_order_status`  VARCHAR(50)  DEFAULT NULL             COMMENT '工单状态',
    -- 现场影像资料（DB 存相对 URL 路径，物理文件在 xcx_data/sc/qjgl/ 下）
    `video_path`         VARCHAR(500) DEFAULT NULL             COMMENT '上传视频路径（相对URL）',
    `image_paths`        TEXT         DEFAULT NULL             COMMENT '上传现场其它照片路径（JSON数组URL列表）',
    -- WiFi关联
    `wifi_data_id`      BIGINT       DEFAULT NULL             COMMENT '关联sc_wifi_data表ID',
    -- 补充信息
    `supplementary_info` TEXT         DEFAULT NULL             COMMENT '补充信息',
    `new_customer_intent` VARCHAR(500) DEFAULT NULL            COMMENT '新增客户意向',
    -- 时间戳
    `create_time`        DATETIME     DEFAULT CURRENT_TIMESTAMP COMMENT '创建时间',
    `update_time`        DATETIME     DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP COMMENT '更新时间',
    PRIMARY KEY (`id`),
    UNIQUE KEY `uk_work_order_no` (`work_order_no`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='弃降管理登记表';
