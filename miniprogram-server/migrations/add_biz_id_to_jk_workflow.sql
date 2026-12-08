-- ============================================================================
-- 给 jk_workflow 表添加 biz_id 和 flow_instance_id 字段
-- 说明: 用于精确关联业务记录和流程实例，替代 remark 字段的模糊匹配
-- 数据库: biz_db
-- ============================================================================

ALTER TABLE jk_workflow
  ADD COLUMN biz_id INT DEFAULT NULL COMMENT '业务记录ID' AFTER business_type,
  ADD COLUMN flow_instance_id INT DEFAULT NULL COMMENT '流程实例ID' AFTER biz_id,
  ADD INDEX idx_biz_id (biz_id),
  ADD INDEX idx_flow_instance_id (flow_instance_id);

-- 从 remark 字段中提取流程实例ID，回填 flow_instance_id
UPDATE jk_workflow
SET flow_instance_id = CAST(SUBSTRING_INDEX(SUBSTRING_INDEX(remark, '流程实例ID:', -1), ',', 1) AS UNSIGNED)
WHERE remark LIKE '%流程实例ID:%'
  AND flow_instance_id IS NULL;
