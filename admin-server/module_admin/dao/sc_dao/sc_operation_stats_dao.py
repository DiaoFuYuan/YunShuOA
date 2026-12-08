"""
运营数据看板统计（场景化 / 非场景化）数据访问层

口径说明
--------
- 场景化点位：`sc_ckxs` / `sc_qjgl` 中 `wifi_data_id` 非空，能关联到
  `sc_wifi_data`，因此具备区县、服务中心、派单等维度。
- 非场景化记录：`wifi_data_id` 为空，无法关联 `sc_wifi_data`，
  只有上传/审核结果（成功、失败、待审批）等自身字段，
  区县与服务中心信息取自 `branch_name`
  （形如 `遂宁分公司 / 射洪分公司 / 市场部 / 平安服务中心`）。

与 `sc_datasummary_agg.py` 一致，业务表 SQL 必须带 `biz_CoreData` 库名前缀。
"""
from datetime import date, datetime, timedelta
from typing import Dict, List, Optional, Tuple

from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from module_admin.dao.sc_dao.sc_collection_dao import parse_time_bound

# 未指定开始/结束时间时使用的哨兵值（MySQL DATETIME 允许范围）
FULL_RANGE_BEGIN = datetime(1970, 1, 1)
FULL_RANGE_END = datetime(9999, 12, 31, 23, 59, 59)

# 各类工单状态的归类口径（与前端 WORK_ORDER_STATUSES 保持一致）
SUCCESS_STATUS_SQL = "('已蓄水', '已弃降', '已通过', '已完结')"
FAIL_STATUS_SQL = "('已拒绝', '重复拒绝')"
PENDING_STATUS_SQL = "('待处理', '进行中')"
AUDIT_STATUS_SQL = "('待管理员审批')"

_UNKNOWN_BRANCH = "未归属"

# 非场景化记录的并集（触客蓄水 + 弃降），order_type 用于分开统计两类工单
_NON_SCENARIO_UNION = """
SELECT 'ckxs' AS order_type, branch_name, work_order_status, create_time
FROM biz_CoreData.sc_ckxs
WHERE wifi_data_id IS NULL
  AND create_time >= :begin_at AND create_time <= :end_at
UNION ALL
SELECT 'qjgl' AS order_type, branch_name, work_order_status, create_time
FROM biz_CoreData.sc_qjgl
WHERE wifi_data_id IS NULL
  AND create_time >= :begin_at AND create_time <= :end_at
"""


def resolve_range(
    begin_raw: Optional[str], end_raw: Optional[str]
) -> Tuple[datetime, datetime]:
    """解析统计区间；两端都为空时返回全量区间。"""
    begin_at = parse_time_bound(begin_raw)
    end_at = parse_time_bound(end_raw, is_end=True)
    if begin_at is None and end_at is None:
        return FULL_RANGE_BEGIN, FULL_RANGE_END
    return begin_at or FULL_RANGE_BEGIN, end_at or FULL_RANGE_END


def _non_scenario_where(district: Optional[str]) -> Tuple[str, Dict[str, object]]:
    if not district:
        return "", {}
    return " AND t.branch_name LIKE :district_like", {"district_like": f"%{district}%"}


def _to_int(value) -> int:
    if value is None:
        return 0
    try:
        return int(value)
    except (TypeError, ValueError):
        return 0


def _normalize_rows(rows) -> List[Dict[str, object]]:
    """把 decimal/日期等类型统一成前端可直接消费的 int / str。"""
    items: List[Dict[str, object]] = []
    for row in rows:
        item = dict(row)
        for key, value in list(item.items()):
            if isinstance(value, (datetime, date)):
                item[key] = value.strftime("%Y-%m-%d")
            elif key in ("order_type", "branch_name", "latest_time"):
                continue
            else:
                item[key] = _to_int(value)
        items.append(item)
    return items


class ScOperationStatsDao:
    """运营数据看板统计数据访问层"""

    # ────────────────── 非场景化 ──────────────────

    @classmethod
    async def fetch_non_scenario_branch_rows(
        cls,
        db: AsyncSession,
        begin_at: datetime,
        end_at: datetime,
        district: Optional[str] = None,
    ) -> List[Dict[str, object]]:
        """非场景化：按工单类型 + 归属路径（区县 / 服务中心）汇总上传与审核结果。"""
        where_sql, extra_params = _non_scenario_where(district)
        sql = f"""
        SELECT
          t.order_type AS order_type,
          COALESCE(NULLIF(TRIM(t.branch_name), ''), '{_UNKNOWN_BRANCH}') AS branch_name,
          COUNT(*) AS upload_count,
          COALESCE(SUM(t.work_order_status IN {SUCCESS_STATUS_SQL}), 0) AS success_count,
          COALESCE(SUM(t.work_order_status IN {FAIL_STATUS_SQL}), 0) AS fail_count,
          COALESCE(SUM(t.work_order_status IN {PENDING_STATUS_SQL}), 0) AS pending_count,
          COALESCE(SUM(t.work_order_status IN {AUDIT_STATUS_SQL}), 0) AS audit_count,
          MAX(t.create_time) AS latest_time
        FROM ({_NON_SCENARIO_UNION}) t
        WHERE 1 = 1{where_sql}
        GROUP BY
          t.order_type,
          COALESCE(NULLIF(TRIM(t.branch_name), ''), '{_UNKNOWN_BRANCH}')
        ORDER BY t.order_type, upload_count DESC, branch_name
        """
        params = {"begin_at": begin_at, "end_at": end_at, **extra_params}
        result = await db.execute(text(sql), params)
        return _normalize_rows(result.mappings().all())

    @classmethod
    async def fetch_non_scenario_daily_rows(
        cls,
        db: AsyncSession,
        begin_at: datetime,
        end_at: datetime,
        district: Optional[str] = None,
    ) -> List[Dict[str, object]]:
        """非场景化：按工单类型 + 天汇总上传量与成功 / 失败量。"""
        where_sql, extra_params = _non_scenario_where(district)
        sql = f"""
        SELECT
          t.order_type AS order_type,
          DATE(t.create_time) AS stat_date,
          COUNT(*) AS upload_count,
          COALESCE(SUM(t.work_order_status IN {SUCCESS_STATUS_SQL}), 0) AS success_count,
          COALESCE(SUM(t.work_order_status IN {FAIL_STATUS_SQL}), 0) AS fail_count,
          COALESCE(SUM(t.work_order_status IN {AUDIT_STATUS_SQL}), 0) AS audit_count
        FROM ({_NON_SCENARIO_UNION}) t
        WHERE 1 = 1{where_sql}
        GROUP BY t.order_type, DATE(t.create_time)
        ORDER BY t.order_type, stat_date
        """
        params = {"begin_at": begin_at, "end_at": end_at, **extra_params}
        result = await db.execute(text(sql), params)
        return _normalize_rows(result.mappings().all())

    # ────────────────── 场景化 ──────────────────

    @classmethod
    async def _fetch_dispatch_daily(
        cls,
        db: AsyncSession,
        begin_at: datetime,
        end_at: datetime,
        district: Optional[str] = None,
    ) -> List[Dict[str, object]]:
        """场景化：每天派单去重点位量与 A / B 类构成。"""
        join_sql, extra_params = "", {}
        if district:
            join_sql = "WHERE w.district LIKE :district_like"
            extra_params["district_like"] = f"%{district}%"
        sql = f"""
        SELECT
          DATE(p.first_at) AS stat_date,
          COUNT(*) AS dispatch_count,
          COALESCE(SUM(w.wifi_operator = '电信'), 0) AS dispatch_a_count,
          COALESCE(SUM(w.wifi_operator = '电信' AND w.grid_id LIKE '%C端差%'), 0)
            AS dispatch_a_poor_count,
          COALESCE(SUM(w.wifi_operator = '联通'), 0) AS dispatch_b_count,
          COALESCE(SUM(w.wifi_operator = '联通' AND w.grid_id LIKE '%C端差%'), 0)
            AS dispatch_b_poor_count
        FROM (
          SELECT j.id AS wifi_data_id, j.lat, j.lng,
                 MIN(t.created_at) AS first_at
          FROM biz_CoreData.sc_wifi_tasklist t
          JOIN JSON_TABLE(t.point_coords, '$[*]'
                          COLUMNS (id BIGINT PATH '$.id',
                                   lat DOUBLE PATH '$.lat',
                                   lng DOUBLE PATH '$.lng')) j
          WHERE t.created_at >= :begin_at AND t.created_at <= :end_at
          GROUP BY j.id, j.lat, j.lng
        ) p
        JOIN biz_CoreData.sc_wifi_data w ON w.id = p.wifi_data_id
          AND (p.lat IS NULL OR p.lng IS NULL
               OR (ABS(w.latitude - p.lat) <= 0.0015
                   AND ABS(w.longitude - p.lng) <= 0.0015))
        {join_sql}
        GROUP BY DATE(p.first_at)
        ORDER BY stat_date
        """
        params = {"begin_at": begin_at, "end_at": end_at, **extra_params}
        result = await db.execute(text(sql), params)
        return _normalize_rows(result.mappings().all())

    @classmethod
    async def _fetch_checkin_daily(
        cls,
        db: AsyncSession,
        begin_at: datetime,
        end_at: datetime,
        district: Optional[str] = None,
    ) -> List[Dict[str, object]]:
        """场景化：每天已打卡去重点位量（无触客时间时退回任务创建时间）。"""
        join_sql, extra_params = "", {}
        if district:
            join_sql = (
                "JOIN biz_CoreData.sc_wifi_data w ON w.id = p.wifi_data_id "
                "WHERE w.district LIKE :district_like"
            )
            extra_params["district_like"] = f"%{district}%"
        sql = f"""
        SELECT p.stat_date AS stat_date, COUNT(*) AS checkin_count
        FROM (
          SELECT CAST(jk.pid AS UNSIGNED) AS wifi_data_id,
                 DATE(COALESCE(v.visit_time, t.created_at)) AS stat_date
          FROM biz_CoreData.sc_wifi_tasklist t
          JOIN JSON_TABLE(JSON_KEYS(t.task_progress_detail), '$[*]'
                          COLUMNS (pid VARCHAR(50) PATH '$')) jk
          LEFT JOIN biz_CoreData.sc_task_progress_visit v
            ON v.task_id = t.id
           AND CAST(v.point_id AS UNSIGNED) = CAST(jk.pid AS UNSIGNED)
          WHERE t.task_progress_detail IS NOT NULL
            AND COALESCE(v.visit_time, t.created_at) >= :begin_at
            AND COALESCE(v.visit_time, t.created_at) <= :end_at
          GROUP BY CAST(jk.pid AS UNSIGNED),
                   DATE(COALESCE(v.visit_time, t.created_at))
        ) p
        {join_sql}
        GROUP BY p.stat_date
        ORDER BY p.stat_date
        """
        params = {"begin_at": begin_at, "end_at": end_at, **extra_params}
        result = await db.execute(text(sql), params)
        return _normalize_rows(result.mappings().all())

    @classmethod
    async def _fetch_table_daily(
        cls,
        db: AsyncSession,
        table: str,
        column: str,
        begin_at: datetime,
        end_at: datetime,
        district: Optional[str] = None,
    ) -> List[Dict[str, object]]:
        """场景化：按天汇总 sc_ckxs / sc_qjgl / sc_xcbj 的去重点位量。"""
        join_sql, extra_params = "", {}
        if district:
            join_sql = (
                "JOIN biz_CoreData.sc_wifi_data w ON w.id = p.wifi_data_id "
                "WHERE w.district LIKE :district_like"
            )
            extra_params["district_like"] = f"%{district}%"
        sql = f"""
        SELECT p.stat_date AS stat_date, COUNT(*) AS {column}
        FROM (
          SELECT DISTINCT wifi_data_id, DATE(create_time) AS stat_date
          FROM biz_CoreData.{table}
          WHERE wifi_data_id IS NOT NULL
            AND create_time >= :begin_at AND create_time <= :end_at
        ) p
        {join_sql}
        GROUP BY p.stat_date
        ORDER BY p.stat_date
        """
        params = {"begin_at": begin_at, "end_at": end_at, **extra_params}
        result = await db.execute(text(sql), params)
        return _normalize_rows(result.mappings().all())

    @classmethod
    async def fetch_scenario_daily_rows(
        cls,
        db: AsyncSession,
        begin_at: datetime,
        end_at: datetime,
        district: Optional[str] = None,
    ) -> List[Dict[str, object]]:
        """场景化：把 5 类指标的按天序列合并成一行一天。"""
        dispatch_rows = await cls._fetch_dispatch_daily(db, begin_at, end_at, district)
        checkin_rows = await cls._fetch_checkin_daily(db, begin_at, end_at, district)
        storage_rows = await cls._fetch_table_daily(
            db, "sc_ckxs", "storage_count", begin_at, end_at, district
        )
        abandon_rows = await cls._fetch_table_daily(
            db, "sc_qjgl", "abandon_count", begin_at, end_at, district
        )
        onsite_rows = await cls._fetch_table_daily(
            db, "sc_xcbj", "onsite_done_count", begin_at, end_at, district
        )

        merged: Dict[str, Dict[str, object]] = {}

        def bucket(stat_date: str) -> Dict[str, object]:
            if stat_date not in merged:
                merged[stat_date] = {
                    "stat_date": stat_date,
                    "dispatch_count": 0,
                    "dispatch_a_count": 0,
                    "dispatch_a_poor_count": 0,
                    "dispatch_b_count": 0,
                    "dispatch_b_poor_count": 0,
                    "checkin_count": 0,
                    "storage_count": 0,
                    "abandon_count": 0,
                    "onsite_done_count": 0,
                }
            return merged[stat_date]

        for row in dispatch_rows:
            target = bucket(str(row["stat_date"]))
            for key in (
                "dispatch_count",
                "dispatch_a_count",
                "dispatch_a_poor_count",
                "dispatch_b_count",
                "dispatch_b_poor_count",
            ):
                target[key] = row.get(key, 0)
        for row in checkin_rows:
            bucket(str(row["stat_date"]))["checkin_count"] = row.get(
                "checkin_count", 0
            )
        for row in storage_rows:
            bucket(str(row["stat_date"]))["storage_count"] = row.get(
                "storage_count", 0
            )
        for row in abandon_rows:
            bucket(str(row["stat_date"]))["abandon_count"] = row.get(
                "abandon_count", 0
            )
        for row in onsite_rows:
            bucket(str(row["stat_date"]))["onsite_done_count"] = row.get(
                "onsite_done_count", 0
            )

        if not merged:
            return []

        return [
            merged[key]
            for key in sorted(merged.keys())
        ]


def fill_date_gaps(
    rows: List[Dict[str, object]], max_days: int = 400
) -> List[Dict[str, object]]:
    """把缺失日期补 0，保证折线图 x 轴连续。"""
    if not rows:
        return rows
    by_date = {str(row["stat_date"]): row for row in rows}
    first = datetime.strptime(str(rows[0]["stat_date"]), "%Y-%m-%d")
    last = datetime.strptime(str(rows[-1]["stat_date"]), "%Y-%m-%d")
    span = (last - first).days
    if span < 0 or span > max_days:
        return rows

    filled: List[Dict[str, object]] = []
    sample = rows[0]
    template_keys = [key for key in sample.keys() if key != "stat_date"]
    cursor = first
    while cursor <= last:
        key = cursor.strftime("%Y-%m-%d")
        existing = by_date.get(key)
        if existing is not None:
            filled.append(existing)
        else:
            blank = {"stat_date": key}
            for template_key in template_keys:
                # 维度类字符串字段（如 order_type）沿用同组取值，指标补 0
                sample_value = sample.get(template_key)
                blank[template_key] = (
                    sample_value if isinstance(sample_value, str) else 0
                )
            filled.append(blank)
        cursor += timedelta(days=1)
    return filled
