-- ============================================================
-- 回填 sc_ckxs 中 branch_name 为空的记录
-- 通过 submitter_phone 反查 sys_user + sys_dept 获取完整部门路径
-- 与 scripts/backfill_branch_name.sql（回填 sc_qjgl）保持一致的口径
-- ============================================================

UPDATE biz_CoreData.sc_ckxs q
JOIN sys_AppData.sys_user u
  ON u.phonenumber COLLATE utf8mb4_unicode_ci = q.submitter_phone AND u.del_flag = '0'
JOIN sys_AppData.sys_dept d
  ON u.dept_id = d.dept_id AND d.del_flag = '0'
SET q.branch_name = d.dept_full_name
WHERE (q.branch_name IS NULL OR q.branch_name = '')
  AND q.submitter_phone IS NOT NULL
  AND q.submitter_phone != '';

-- 查看回填结果（应显示 0 条）
SELECT
  q.id,
  q.work_order_no,
  q.submitter_phone,
  q.branch_name,
  q.create_time
FROM biz_CoreData.sc_ckxs q
WHERE q.branch_name IS NULL OR q.branch_name = ''
ORDER BY q.id DESC;
