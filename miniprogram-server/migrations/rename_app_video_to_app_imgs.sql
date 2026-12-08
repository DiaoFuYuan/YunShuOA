-- 数据库迁移：sc_ckxs 表字段改造
-- 1. 将 app_video_path 重命名为 app_imgs_path（APP视频路径 → APP图片路径）
-- 2. 新增 new_customer_intent 字段（新增客户意向）
--
-- 执行环境：biz_CoreData 数据库

ALTER TABLE sc_ckxs
    CHANGE COLUMN app_video_path app_imgs_path VARCHAR(500) NULL COMMENT 'APP图片路径',
    ADD COLUMN new_customer_intent VARCHAR(500) NULL COMMENT '新增客户意向'
    AFTER supplementary_info;
