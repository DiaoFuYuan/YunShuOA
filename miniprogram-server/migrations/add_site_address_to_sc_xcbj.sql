-- Migration: 为 sc_xcbj 表新增"点位地址"字段 + wifi_data_id 索引
-- 执行日期: 2026-07-18
-- 数据库:   biz_CoreData

-- 1. 新增点位地址列
ALTER TABLE sc_xcbj
    ADD COLUMN site_address VARCHAR(255) NULL COMMENT '点位地址'
    AFTER wifi_data_id;

-- 2. wifi_data_id 加索引（LEFT JOIN sc_wifi_data 性能优化）
CREATE INDEX idx_sc_xcbj_wifi_data_id ON sc_xcbj(wifi_data_id);
