-- 说明:
-- 1. 该脚本用于统一 jk_sjxs_business.business_type 的历史别名。
-- 2. 当前后端已兼容 `其它/其他/other`，此脚本用于把历史别名最终收口为 `其它`。
-- 3. 建议先在低峰期执行，并先看执行前统计结果。

-- 执行前统计
SELECT business_type, COUNT(*) AS cnt
FROM jk_sjxs_business
GROUP BY business_type
ORDER BY cnt DESC, business_type;

START TRANSACTION;

UPDATE jk_sjxs_business
SET business_type = '其它'
WHERE TRIM(business_type) IN ('其他', 'other', 'OTHER', 'Other');

COMMIT;

-- 执行后统计
SELECT business_type, COUNT(*) AS cnt
FROM jk_sjxs_business
GROUP BY business_type
ORDER BY cnt DESC, business_type;
