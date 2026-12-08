"""
触客时间（sc_task_progress_visit）共享工具

- 时间统一按 Asia/Shanghai 生成与解读；入库 DATETIME 存本地时间（naive），
  出参时补 +08:00 时区信息，避免依赖服务器/MySQL 的时区配置。
- upsert 语句在唯一键 (task_id, point_id, visit_count) 冲突时不更新 visit_time，
  保证重复同步同一条触客记录时保留首次时间。
"""
from datetime import datetime
from typing import Optional
from zoneinfo import ZoneInfo

from sqlalchemy import text

VISIT_TIME_TZ = ZoneInfo("Asia/Shanghai")

# Dash 异步引擎默认库是 sys_AppData，业务表必须显式带 biz_CoreData 库名前缀
# （与 sc_wifi_data_do.py ORM 事件中访问 sc_wifi_tasklist 的写法保持一致）。
VISIT_UPSERT_SQL = text(
    "INSERT INTO biz_CoreData.sc_task_progress_visit (task_id, point_id, visit_count, visit_time) "
    "VALUES (:task_id, :point_id, :visit_count, :visit_time) "
    "ON DUPLICATE KEY UPDATE visit_time = visit_time"
)


def now_visit_time() -> datetime:
    """服务端生成触客记录创建时间（Asia/Shanghai 本地时间，naive，直接存 DATETIME）"""
    return datetime.now(VISIT_TIME_TZ).replace(tzinfo=None)


def visit_upsert_params(task_id: int, point_id, visit_count, visit_time: Optional[datetime] = None) -> dict:
    """构造 upsert 参数（visit_time 缺省取当前服务端时间）"""
    return {
        "task_id": task_id,
        "point_id": str(point_id),
        "visit_count": str(visit_count),
        "visit_time": visit_time if visit_time is not None else now_visit_time(),
    }


def format_visit_time(visit_time: Optional[datetime]) -> Optional[str]:
    """DATETIME（按 Asia/Shanghai 解释）→ ISO8601 带时区字符串，如 2026-09-01T10:12:30+08:00"""
    if visit_time is None:
        return None
    return visit_time.replace(tzinfo=VISIT_TIME_TZ).isoformat(timespec="seconds")
