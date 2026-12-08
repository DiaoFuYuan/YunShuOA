-- 在 jk_sjxs 表新增 submitter / submitter_phone 冗余字段
-- 目的：删用户后提交人名称不丢失
-- 执行方式：在目标数据库直接执行此 SQL

ALTER TABLE jk_sjxs
    ADD COLUMN submitter VARCHAR(100) NULL COMMENT '提交人名称（冗余字段）' AFTER user_id,
    ADD COLUMN submitter_phone VARCHAR(20) NULL COMMENT '提交人电话（冗余字段）' AFTER submitter;

-- 从 sys_user 回填已有的 jk_sjxs 数据
UPDATE jk_sjxs s
    INNER JOIN sys_user u ON u.user_id = s.user_id
SET
    s.submitter = COALESCE(u.real_name, u.nick_name, u.user_name),
    s.submitter_phone = u.phonenumber
WHERE s.submitter IS NULL;
