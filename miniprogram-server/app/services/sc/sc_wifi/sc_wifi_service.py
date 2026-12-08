"""
WiFi 任务/数据 服务层（只读查询）
"""
import json
from datetime import datetime
from typing import Optional
from zoneinfo import ZoneInfo

from sqlalchemy import text
from sqlalchemy.orm import Session

from app.models.sc.sc_wifi import ScWifiTasklist, ScWifiData
from app.models.sc.sc_ckxs import ScCkxs

# 触客时间统一按 Asia/Shanghai 生成与解读；入库 DATETIME 存本地时间（naive），
# 出参时补 +08:00 时区信息，避免依赖服务器/MySQL 的时区配置。
VISIT_TIME_TZ = ZoneInfo("Asia/Shanghai")


def _now_visit_time() -> datetime:
    """服务端生成触客记录创建时间（Asia/Shanghai 本地时间，naive，直接存 DATETIME）"""
    return datetime.now(VISIT_TIME_TZ).replace(tzinfo=None)


def _format_visit_time(visit_time: Optional[datetime]) -> Optional[str]:
    """DATETIME（按 Asia/Shanghai 解释）→ ISO8601 带时区字符串，如 2026-09-01T10:12:30+08:00"""
    if visit_time is None:
        return None
    return visit_time.replace(tzinfo=VISIT_TIME_TZ).isoformat(timespec="seconds")


def list_sc_wifi_tasklist(
    db: Session,
    page_num: int = 1,
    page_size: int = 20,
    task_name: Optional[str] = None,
    status: Optional[str] = None,
    service_center: Optional[str] = None,
    assigned_user_account: Optional[str] = None,
):
    """分页查询WiFi任务列表（只读）"""
    query = db.query(ScWifiTasklist)

    if task_name:
        query = query.filter(ScWifiTasklist.task_name.like(f"%{task_name}%"))
    if status:
        query = query.filter(ScWifiTasklist.status == status)
    if service_center:
        query = query.filter(ScWifiTasklist.service_center == service_center)
    if assigned_user_account:
        query = query.filter(ScWifiTasklist.assigned_user_account == assigned_user_account)

    total = query.count()
    rows = (
        query.order_by(ScWifiTasklist.id.desc())
        .offset((page_num - 1) * page_size)
        .limit(page_size)
        .all()
    )

    return {"rows": rows, "total": total, "page_num": page_num, "page_size": page_size}


def get_sc_wifi_tasklist_detail(db: Session, task_id: int):
    """获取单条WiFi任务详情（只读）"""
    return db.query(ScWifiTasklist).filter(ScWifiTasklist.id == task_id).first()


def get_task_wifi_data(db: Session, task_id: int):
    """
    根据任务ID获取该任务下所有点位对应的WiFi采样数据（只读）

    逻辑：
    1. 查询 sc_wifi_tasklist 获取任务记录
    2. 解析 point_coords JSON，提取点位ID列表
    3. 根据点位ID批量查询 sc_wifi_data
    4. 返回完整采样数据列表
    """
    task = db.query(ScWifiTasklist).filter(ScWifiTasklist.id == task_id).first()
    if not task:
        return None, "任务不存在"

    try:
        point_coords = json.loads(task.point_coords) if isinstance(task.point_coords, str) else task.point_coords
    except (json.JSONDecodeError, TypeError):
        return None, "任务点位坐标数据格式异常"

    if not point_coords:
        return [], {}, None

    point_ids = [p["id"] for p in point_coords if "id" in p]
    if not point_ids:
        return [], {}, None

    data_records = (
        db.query(ScWifiData)
        .filter(ScWifiData.id.in_(point_ids))
        .all()
    )

    ckxs_status_map = _get_ckxs_status_map(db, point_ids)
    return data_records, ckxs_status_map, None
def _get_ckxs_status_map(db: Session, wifi_data_ids: list[int]) -> dict[int, str | None]:
    """获取各 WiFi 数据点对应的最新 CKXS 工单状态

    规则：同一 wifi_data_id 存在多条 CKXS 时，取 update_time 最新的一条；
         时间相同时取 id 最大的一条。无关联记录时返回 None。
    """
    if not wifi_data_ids:
        return {}

    # 按 wifi_data_id 分组取最新一条（先按 update_time DESC，再按 id DESC）
    ckxs_records = (
        db.query(ScCkxs)
        .filter(ScCkxs.wifi_data_id.in_(wifi_data_ids))
        .order_by(
            ScCkxs.wifi_data_id,
            ScCkxs.update_time.desc(),
            ScCkxs.id.desc(),
        )
        .all()
    )

    result: dict[int, str | None] = {}
    for record in ckxs_records:
        if record.wifi_data_id not in result:
            result[record.wifi_data_id] = record.work_order_status

    # 补齐无关联记录的 ID → None
    for wid in wifi_data_ids:
        if wid not in result:
            result[wid] = None

    return result



def list_map_points(
    db: Session,
    page_num: int = 1,
    page_size: int = 500,
    city: str = "",
    district: str = "",
):
    """
    地图点位查询（只读）—— 返回有经纬度的 WiFi 采样记录
    用于用户侧地图渲染，不做权限校验（由路由层鉴权）
    """
    query = db.query(ScWifiData).filter(
        ScWifiData.latitude.isnot(None),
        ScWifiData.longitude.isnot(None),
    )
    if city:
        query = query.filter(ScWifiData.city == city)
    if district:
        query = query.filter(ScWifiData.district == district)

    total = query.count()
    rows = (
        query.order_by(ScWifiData.id.desc())
        .offset((page_num - 1) * page_size)
        .limit(page_size)
        .all()
    )
    return {"rows": rows, "total": total, "page_num": page_num, "page_size": page_size}


def get_wifi_data_by_id(db: Session, data_id: int):
    """根据点位ID获取单条WiFi采样数据（只读）"""
    return db.query(ScWifiData).filter(ScWifiData.id == data_id).first()


def update_wifi_data_task_status(db: Session, data_id: int, task_status: str):
    """
    更新单条 sc_wifi_data 的 task_status 字段

    返回: (updated_record_or_None, error_message_or_None)
    """
    record = db.query(ScWifiData).filter(ScWifiData.id == data_id).first()
    if not record:
        return None, "WiFi数据记录不存在"
    record.task_status = task_status
    db.commit()
    db.refresh(record)
    return record, None


def get_task_progress_detail(db: Session, task_id: int, include_time: bool = False):
    """
    获取任务触客记录

    参数：
    - include_time: False（默认）保持既有「次数 -> 状态字符串」结构，不影响已上线客户端；
                    True 时每次的值变为 {"visit_status": ..., "visit_time": ...}，
                    老记录无可靠时间时 visit_time 为 null。

    返回: (progress_detail_dict, error_message_or_None)
    """
    task = db.query(ScWifiTasklist).filter(ScWifiTasklist.id == task_id).first()
    if not task:
        return None, "任务不存在"

    if not task.task_progress_detail:
        return {}, None

    try:
        progress_detail = json.loads(task.task_progress_detail)
    except (json.JSONDecodeError, TypeError):
        return {}, None

    if not include_time:
        return progress_detail, None

    # 合并触客时间：仅按 JSON 中的键返回，表里没有的行 → visit_time 为 null（老记录）
    visit_times = _load_visit_times(db, task_id)
    result = {}
    for point_id, records in progress_detail.items():
        if isinstance(records, dict):
            result[point_id] = {
                visit_count: {
                    "visit_status": visit_status,
                    "visit_time": _format_visit_time(
                        visit_times.get((str(point_id), str(visit_count)))
                    ),
                }
                for visit_count, visit_status in records.items()
            }
        else:
            result[point_id] = records
    return result, None


def _load_visit_times(db: Session, task_id: int) -> dict[tuple[str, str], datetime]:
    """读取任务下所有触客记录的时间：{(point_id, visit_count): visit_time}"""
    rows = db.execute(
        text(
            "SELECT point_id, visit_count, visit_time FROM sc_task_progress_visit "
            "WHERE task_id = :task_id"
        ),
        {"task_id": task_id},
    ).fetchall()
    return {(str(r[0]), str(r[1])): r[2] for r in rows}


def _upsert_visit_time(db: Session, task_id: int, point_id: str, visit_count: str, visit_time: datetime) -> None:
    """保存触客时间。唯一键冲突（重复同步同一条记录）时不更新 visit_time，保留首次时间。"""
    db.execute(
        text(
            "INSERT INTO sc_task_progress_visit (task_id, point_id, visit_count, visit_time) "
            "VALUES (:task_id, :point_id, :visit_count, :visit_time) "
            "ON DUPLICATE KEY UPDATE visit_time = visit_time"
        ),
        {
            "task_id": task_id,
            "point_id": str(point_id),
            "visit_count": str(visit_count),
            "visit_time": visit_time,
        },
    )


def _normalize_visit_status(db: Session, point_id: str, visit_status: str) -> str:
    """触客状态归一化：'已蓄水'/'已弃降' 按点位当前审核状态区分

    - 点位 task_status == '已蓄水'（工单已审核通过）→ '已蓄水（审核通过）'
    - 点位 task_status == '已弃降'（工单已审核通过）→ '已弃降'
    - 其他（待处理/任务进行中等，工单未通过或不存在）→ '已蓄水（审核中）' / '已弃降（待审核）'

    WHY: 小程序提交触客蓄水/弃降时写入的进度需要体现审核状态——工单未通过时
    显示"审核中/待审核"，审核通过后由同步逻辑升级（见 ckxs/qjgl 服务）。
    """
    if visit_status not in ("已蓄水", "已弃降"):
        return visit_status
    try:
        point_id_int = int(point_id)
    except (TypeError, ValueError):
        return "已蓄水（审核中）" if visit_status == "已蓄水" else "已弃降（待审核）"
    wifi = db.query(ScWifiData).filter(ScWifiData.id == point_id_int).first()
    if wifi and wifi.task_status == "已蓄水":
        return "已蓄水（审核通过）"
    if wifi and wifi.task_status == "已弃降":
        return "已弃降"
    return "已蓄水（审核中）" if visit_status == "已蓄水" else "已弃降（待审核）"


def set_task_progress_detail(
    db: Session,
    task_id: int,
    point_id: str,
    visit_count: str,
    visit_status: str,
):
    """
    设置任务触客记录（追加单条）

    参数：
    - task_id: 任务ID
    - point_id: 点位ID
    - visit_count: 触客次数（如："第一次"、"第二次"）
    - visit_status: 触客状态（如："不在家"、"已完成"、"已蓄水"）

    返回: (success_bool, error_message_or_None)
    """
    task = db.query(ScWifiTasklist).filter(ScWifiTasklist.id == task_id).first()
    if not task:
        return False, "任务不存在"

    # 解析现有的 task_progress_detail
    existing_progress = {}
    if task.task_progress_detail:
        try:
            existing_progress = json.loads(task.task_progress_detail)
        except (json.JSONDecodeError, TypeError):
            existing_progress = {}

    # 追加指定点位的触客记录（已蓄水按审核状态归一化）
    visit_status = _normalize_visit_status(db, point_id, visit_status)
    if point_id not in existing_progress:
        existing_progress[point_id] = {}

    existing_progress[point_id][visit_count] = visit_status

    # 保存更新后的 task_progress_detail；触客时间与状态在同一事务中落库。
    # 重复同步同一条记录（同 task_id+point_id+visit_count）时 upsert 不覆盖原时间。
    task.task_progress_detail = json.dumps(existing_progress, ensure_ascii=False)
    _upsert_visit_time(db, task_id, point_id, visit_count, _now_visit_time())
    db.commit()

    return True, None


def replace_task_progress_detail(
    db: Session,
    task_id: int,
    progress_detail: dict,
):
    """
    整体替换任务进度详情

    参数：
    - task_id: 任务ID
    - progress_detail: 完整的进度对象，格式: {"point_id": {"visit_count": "visit_status", ...}, ...}

    返回: (success_bool, error_message_or_None)
    """
    task = db.query(ScWifiTasklist).filter(ScWifiTasklist.id == task_id).first()
    if not task:
        return False, "任务不存在"

    # 整体替换同样按审核状态归一化（'已蓄水' → 审核中/审核通过）
    normalized = {}
    for point_id, records in (progress_detail or {}).items():
        if not isinstance(records, dict):
            normalized[point_id] = records
            continue
        normalized[point_id] = {
            k: _normalize_visit_status(db, str(point_id), v)
            for k, v in records.items()
        }

    task.task_progress_detail = json.dumps(normalized, ensure_ascii=False)
    # 新增的触客次数保存服务端时间；已存在的次数保留原时间（upsert 不覆盖）
    for point_id, records in normalized.items():
        if isinstance(records, dict):
            for visit_count in records:
                _upsert_visit_time(db, task_id, str(point_id), visit_count, _now_visit_time())
    db.commit()

    return True, None


def clear_task_progress_detail(
    db: Session,
    task_id: int,
):
    """
    清空任务进度详情

    返回: (success_bool, error_message_or_None)
    """
    task = db.query(ScWifiTasklist).filter(ScWifiTasklist.id == task_id).first()
    if not task:
        return False, "任务不存在"

    task.task_progress_detail = None
    # 进度已清空，同步删除该任务的触客时间明细，避免残留孤儿记录
    db.execute(
        text("DELETE FROM sc_task_progress_visit WHERE task_id = :task_id"),
        {"task_id": task_id},
    )
    db.commit()

    return True, None
