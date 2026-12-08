"""
WiFi数据表（sc_wifi_data）SQLAlchemy 模型
对应 biz_CoreData 数据库
"""
import json
import logging

from sqlalchemy import BigInteger, Column, Date, DateTime, Double, Index, String, event, text
from sqlalchemy.orm.attributes import get_history

from config.database import Base
from config.db_schema import BUSINESS_DB_SCHEMA, bind_table_schema
from utils.sc_datasummary_util import mark_dirty_sync
from utils.sc_visit_time_util import VISIT_UPSERT_SQL, visit_upsert_params

logger = logging.getLogger(__name__)


class ScWifiData(Base):
    __tablename__ = "sc_wifi_data"
    # 现网库已有同名列索引；此处声明防止新环境 create_all 建表缺索引
    # （专业管理员按“区县+服务中心”双条件过滤，命中该索引可避免全表扫描）
    __table_args__ = (
        Index('idx_district_service_center', 'district', 'service_center'),
    )

    id = Column(BigInteger, primary_key=True, index=True, autoincrement=True, comment="主键ID")
    created_at = Column(DateTime, nullable=False, server_default=text("CURRENT_TIMESTAMP"), comment="创建时间")
    updated_at = Column(
        DateTime,
        nullable=False,
        server_default=text("CURRENT_TIMESTAMP"),
        server_onupdate=text("CURRENT_TIMESTAMP"),
        comment="更新时间",
    )
    date = Column(Date, nullable=False, index=True, comment="日期")
    city = Column(String(100), nullable=False, index=True, comment="地市")
    district = Column(String(100), nullable=False, comment="区县")
    service_center = Column(String(100), nullable=False, comment="服务中心")
    market_grid = Column(String(100), nullable=True, comment="市场网格")
    wifi_mac = Column(String(200), nullable=False, index=True, comment="WiFi Mac")
    wifi_operator = Column(String(100), nullable=False, comment="WIFI运营商")
    longitude = Column(Double, nullable=True, comment="wifi设备经度")
    latitude = Column(Double, nullable=True, comment="wifi设备纬度")
    building_id = Column(String(50), nullable=True, comment="归属楼宇ID")
    property_id = Column(String(50), nullable=True, comment="归属物业点ID")
    village_id = Column(String(50), nullable=True, comment="归属自然村ID")
    grid_id = Column(String(50), nullable=True, comment="所属自然村CH端质差分析")
    micro_grid_id = Column(String(50), nullable=True, comment="WIFI设备覆盖分析")
    connected_devices = Column(BigInteger, nullable=True, comment="连接手机数")
    strongest_signal = Column(Double, nullable=True, comment="最强WIFI信号强度")
    total_samples = Column(BigInteger, nullable=True, comment="WIFI总采样点")
    poor_samples = Column(BigInteger, nullable=True, comment="WIFI质差采样点(-70)")
    poor_sample_ratio = Column(Double, nullable=True, comment="WIFI质差采样点占比(-70)")
    my_broadband_other_number = Column(BigInteger, nullable=True, comment="我宽异号数")
    other_broadband_my_number = Column(BigInteger, nullable=True, comment="异宽我号数")
    my_broadband_my_number = Column(BigInteger, nullable=True, comment="我宽我号数")
    other_broadband_other_number = Column(BigInteger, nullable=True, comment="异宽异号数")
    samples_8_13 = Column(BigInteger, nullable=True, comment="WIFI采样点数(8~13点)")
    samples_13_18 = Column(BigInteger, nullable=True, comment="WIFI采样点数(13~18点)")
    samples_18_23 = Column(BigInteger, nullable=True, comment="WIFI采样点数(18~23点)")
    samples_other = Column(BigInteger, nullable=True, comment="WIFI采样点数(其他时段)")
    sample_ratio_8_13 = Column(Double, nullable=True, comment="WIFI采样点占比(8~13点)")
    sample_ratio_13_18 = Column(Double, nullable=True, comment="WIFI采样点占比(13~18点)")
    sample_ratio_18_23 = Column(Double, nullable=True, comment="WIFI采样点占比(18~23点)")
    sample_ratio_other = Column(Double, nullable=True, comment="WIFI采样点占比(其他时段)")
    concentration_period = Column(String(20), nullable=True, comment="WIFI用户集中时段")
    concentration_days_8_13 = Column(BigInteger, nullable=True, comment="WIFI用户集中天数(8~13点)")
    concentration_days_13_18 = Column(BigInteger, nullable=True, comment="WIFI用户集中天数(13~18点)")
    concentration_days_18_23 = Column(BigInteger, nullable=True, comment="WIFI用户集中天数(18~23点)")
    concentration_days_other = Column(BigInteger, nullable=True, comment="WIFI用户集中天数(其他时段)")
    task_status = Column(String(20), nullable=False, server_default=text("'待处理'"), comment="任务状态")
    finished_at = Column(DateTime, nullable=True, comment="完成时间")


bind_table_schema(ScWifiData, BUSINESS_DB_SCHEMA)


# ── 中文数字转换（1→一, 11→十一, 99→九十九） ──
_CN_DIGITS = ["零", "一", "二", "三", "四", "五", "六", "七", "八", "九", "十"]


def _number_to_cn(n: int) -> str:
    """阿拉伯数字 → 中文数字（支持 1~99，超出退回原数字字符串）"""
    if n <= 0:
        return "零"
    if n <= 10:
        return _CN_DIGITS[n]
    if n < 20:
        return "十" + _CN_DIGITS[n - 10]
    if n < 100:
        tens = n // 10
        ones = n % 10
        if ones == 0:
            return _CN_DIGITS[tens] + "十"
        return _CN_DIGITS[tens] + "十" + _CN_DIGITS[ones]
    return str(n)


# ── ORM 事件：task_status 变更自动追加 task_progress_detail ──
@event.listens_for(ScWifiData, "before_update", propagate=False)
def _append_tasklist_progress_on_wifi_status_change(mapper, connection, target):
    """当 sc_wifi_data.task_status 变为「已蓄水」或「已完结」时，
    在对应任务的 task_progress_detail 中追加一条「第N次: 状态」记录。

    纯追加、不覆盖，多次触发会产生多条记录。
    使用 connection.execute() 避免 flush 期间 session.query() 的 2014 错误。
    """
    # 仅当 task_status 字段确实发生了变化
    history = get_history(target, "task_status")
    if not history.has_changes():
        return

    new_status = target.task_status
    if new_status not in ("已蓄水", "已完结"):
        return

    # 任务进度明细将被追加/升级，运营数据汇总（已打卡量）随之变化，同事务标记重算
    mark_dirty_sync(connection)

    wifi_data_id = target.id
    point_id_str = str(wifi_data_id)

    # 使用 JSON_CONTAINS 查找包含该点位的所有任务
    result = connection.execute(
        text(
            "SELECT id, task_progress_detail FROM biz_CoreData.sc_wifi_tasklist "
            "WHERE JSON_CONTAINS(point_coords, JSON_OBJECT('id', :wifi_data_id))"
        ),
        {"wifi_data_id": wifi_data_id},
    )
    tasks = result.fetchall()

    for task_row in tasks:
        task_id = task_row[0]
        progress = {}
        if task_row[1]:
            try:
                progress = json.loads(task_row[1])
            except (json.JSONDecodeError, TypeError):
                pass

        point_progress = progress.get(point_id_str)

        # 审核通过升级：点位变「已蓄水」且进度里已有「已蓄水（审核中）」时，
        # 把同一条升级为「已蓄水（审核通过）」，不追加新记录（避免重复）
        if (
            new_status == "已蓄水"
            and isinstance(point_progress, dict)
            and any(v == "已蓄水（审核中）" for v in point_progress.values())
        ):
            for k, v in point_progress.items():
                if v == "已蓄水（审核中）":
                    point_progress[k] = "已蓄水（审核通过）"
            connection.execute(
                text(
                    "UPDATE biz_CoreData.sc_wifi_tasklist "
                    "SET task_progress_detail = :detail "
                    "WHERE id = :task_id"
                ),
                {
                    "detail": json.dumps(progress, ensure_ascii=False),
                    "task_id": task_id,
                },
            )
            logger.info(
                "WiFi task_status → task_progress_detail upgraded: "
                "wifi_data_id=%s task_id=%s 已蓄水（审核中）→已蓄水（审核通过）",
                wifi_data_id, task_id,
            )
            continue

        # 统计该点位已有的记录条数，计算下一次是「第N次」
        existing = progress.get(point_id_str, {})
        next_index = len(existing) + 1
        next_key = "第" + _number_to_cn(next_index) + "次"

        if point_id_str not in progress:
            progress[point_id_str] = {}
        progress[point_id_str][next_key] = new_status

        connection.execute(
            text(
                "UPDATE biz_CoreData.sc_wifi_tasklist "
                "SET task_progress_detail = :detail "
                "WHERE id = :task_id"
            ),
            {
                "detail": json.dumps(progress, ensure_ascii=False),
                "task_id": task_id,
            },
        )
        # 自动追加的触客记录同样保存服务端生成时间；
        # 唯一键冲突（同一条记录重复追加）时不覆盖 visit_time，保留首次时间。
        connection.execute(
            VISIT_UPSERT_SQL,
            visit_upsert_params(task_id, point_id_str, next_key),
        )

    logger.info(
        "WiFi task_status → task_progress_detail appended: "
        "wifi_data_id=%s, status=%s, affected_tasks=%d",
        wifi_data_id, new_status, len(tasks),
    )
