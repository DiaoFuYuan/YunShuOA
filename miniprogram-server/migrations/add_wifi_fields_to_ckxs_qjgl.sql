-- =============================================================================
-- 为 sc_ckxs / sc_qjgl 新增 wifi_operator/longitude/latitude/grid_id/micro_grid_id
-- 这些字段根据 wifi_data_id 自动从 sc_wifi_data 表匹配填充
-- 日期: 2026-07-22
-- =============================================================================

-- ── 1. DDL: 新增字段 ──

ALTER TABLE sc_ckxs
    ADD COLUMN IF NOT EXISTS wifi_operator VARCHAR(100) NULL COMMENT 'WIFI运营商',
    ADD COLUMN IF NOT EXISTS longitude DOUBLE NULL COMMENT 'wifi设备经度',
    ADD COLUMN IF NOT EXISTS latitude DOUBLE NULL COMMENT 'wifi设备纬度',
    ADD COLUMN IF NOT EXISTS grid_id VARCHAR(50) NULL COMMENT '所属网格ID',
    ADD COLUMN IF NOT EXISTS micro_grid_id VARCHAR(50) NULL COMMENT '微网格ID';

ALTER TABLE sc_qjgl
    ADD COLUMN IF NOT EXISTS wifi_operator VARCHAR(100) NULL COMMENT 'WIFI运营商',
    ADD COLUMN IF NOT EXISTS longitude DOUBLE NULL COMMENT 'wifi设备经度',
    ADD COLUMN IF NOT EXISTS latitude DOUBLE NULL COMMENT 'wifi设备纬度',
    ADD COLUMN IF NOT EXISTS grid_id VARCHAR(50) NULL COMMENT '所属网格ID',
    ADD COLUMN IF NOT EXISTS micro_grid_id VARCHAR(50) NULL COMMENT '微网格ID';

-- ── 2. 存量数据回填 ──
-- 对已有 wifi_data_id 但新字段为 NULL 的记录，从 sc_wifi_data 回填

UPDATE sc_ckxs AS t
    INNER JOIN sc_wifi_data AS w ON t.wifi_data_id = w.id
SET
    t.wifi_operator = w.wifi_operator,
    t.longitude = w.longitude,
    t.latitude = w.latitude,
    t.grid_id = w.grid_id,
    t.micro_grid_id = w.micro_grid_id
WHERE
    t.wifi_data_id IS NOT NULL
    AND t.wifi_operator IS NULL;

UPDATE sc_qjgl AS t
    INNER JOIN sc_wifi_data AS w ON t.wifi_data_id = w.id
SET
    t.wifi_operator = w.wifi_operator,
    t.longitude = w.longitude,
    t.latitude = w.latitude,
    t.grid_id = w.grid_id,
    t.micro_grid_id = w.micro_grid_id
WHERE
    t.wifi_data_id IS NOT NULL
    AND t.wifi_operator IS NULL;
