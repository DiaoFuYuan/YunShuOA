-- =========================================================
-- 迁移脚本：yw_dict → yw_yhzz（已执行于 2026-07-21）
-- 清空 yw_dict 数据 → 重命名备份 → 创建新表 → 删除备份
-- 目标数据库：biz_CoreData
-- =========================================================

-- 1. 清空 yw_dict 所有数据
DELETE FROM yw_dict;

-- 2. 重命名为备份表
RENAME TABLE yw_dict TO yw_yhzz_backup;

-- 3. 按隐患整治新 schema 创建表
CREATE TABLE yw_yhzz (
    id                          INT             NOT NULL AUTO_INCREMENT  COMMENT '主键ID',
    submitter_name              VARCHAR(50)     NULL                    COMMENT '填报人姓名',
    submitter_grid              VARCHAR(100)    NULL                    COMMENT '填报人所属网格',
    submitter_contact           VARCHAR(30)     NULL                    COMMENT '填报人联系方式',
    customer_name               VARCHAR(100)    NULL                    COMMENT '客户名称',
    dedicated_line_id           VARCHAR(100)    NULL                    COMMENT '专线标识',
    dedicated_line_category     VARCHAR(100)    NULL                    COMMENT '专线类别',
    hazard_location             VARCHAR(255)    NULL                    COMMENT '隐患位置',
    hazard_big_category         VARCHAR(100)    NULL                    COMMENT '隐患大类',
    hazard_category_1           VARCHAR(100)    NULL                    COMMENT '隐患一类',
    hazard_category_2           VARCHAR(100)    NULL                    COMMENT '隐患二类',
    hazard_category_3           VARCHAR(100)    NULL                    COMMENT '隐患三类',
    hazard_category_4           VARCHAR(100)    NULL                    COMMENT '隐患四类',
    protection_level            VARCHAR(50)     NULL                    COMMENT '保障等级',
    fault_frequency             VARCHAR(50)     NULL                    COMMENT '故障频次',
    hazard_cause                TEXT            NULL                    COMMENT '隐患问题原因',
    hazard_assessment           TEXT            NULL                    COMMENT '隐患评估',
    proposed_solution           TEXT            NULL                    COMMENT '拟定解决措施',
    hazard_receiver             VARCHAR(50)     NULL                    COMMENT '隐患接单人',
    hazard_receiver_contact     VARCHAR(30)     NULL                    COMMENT '隐患接单人联系方式',
    is_resolved                 INT             NULL    DEFAULT 0       COMMENT '是否解决（0否/1是）',
    site_check_in               VARCHAR(255)    NULL                    COMMENT '现场打卡',
    resolution_method           VARCHAR(255)    NULL                    COMMENT '解决方式',
    resolution_time             DATETIME        NULL                    COMMENT '解决时间',
    created_at                  DATETIME        NULL    DEFAULT CURRENT_TIMESTAMP COMMENT '创建时间',
    updated_at                  DATETIME        NULL    DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP COMMENT '更新时间',
    PRIMARY KEY (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='隐患整治追踪表';

-- 4. 删除备份表
DROP TABLE IF EXISTS yw_yhzz_backup;

-- 5. (2026-07-21) 新增 保障等级 字段
ALTER TABLE yw_yhzz ADD COLUMN protection_level VARCHAR(50) NULL COMMENT '保障等级' AFTER hazard_category_4;

-- 6. (2026-08-31) 新增 是否需要预算成本 字段
ALTER TABLE yw_yhzz ADD COLUMN need_budget_cost TINYINT(1) NULL COMMENT '是否需要预算成本（0否/1是）' AFTER fault_frequency;
