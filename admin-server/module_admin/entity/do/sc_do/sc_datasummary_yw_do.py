"""
运营数据汇总表（sc_datasummary_yw）SQLAlchemy 模型
对应 biz_CoreData 数据库

物化表：由 module_task/datasummary_recalc_job.py 按脏标记后台重算，
接口只读不写。口径见 data/db_migration/2026-09-09_create_sc_datasummary_yw.sql。
"""
from sqlalchemy import BigInteger, Column, DateTime, Integer, String, text

from config.database import Base
from config.db_schema import BUSINESS_DB_SCHEMA, bind_table_schema


class ScDatasummaryYw(Base):
    __tablename__ = "sc_datasummary_yw"

    id = Column(BigInteger, primary_key=True, index=True, autoincrement=True, comment="主键ID")
    district = Column(String(50), nullable=False, unique=True, comment="区县（射洪县/安居区/大英县/船山区/蓬溪县/全市）")
    dispatch_count = Column(Integer, nullable=False, default=0, comment="派单量（点位去重）")
    dispatch_a_count = Column(Integer, nullable=False, default=0, comment="A类派单（电信）")
    dispatch_a_poor_count = Column(Integer, nullable=False, default=0, comment="其中A类质差（grid_id含C端差）")
    dispatch_b_count = Column(Integer, nullable=False, default=0, comment="B类派单（联通）")
    dispatch_b_poor_count = Column(Integer, nullable=False, default=0, comment="其中B类质差（grid_id含C端差）")
    checkin_count = Column(Integer, nullable=False, default=0, comment="已打卡量（task_progress_detail点位去重）")
    storage_count = Column(Integer, nullable=False, default=0, comment="蓄水量（sc_ckxs点位去重）")
    abandon_count = Column(Integer, nullable=False, default=0, comment="弃降量（sc_qjgl点位去重）")
    onsite_done_count = Column(Integer, nullable=False, default=0, comment="现场办结量（sc_xcbj点位去重）")
    created_at = Column(DateTime, nullable=False, server_default=text("CURRENT_TIMESTAMP"), comment="创建时间")
    updated_at = Column(
        DateTime,
        nullable=False,
        server_default=text("CURRENT_TIMESTAMP"),
        server_onupdate=text("CURRENT_TIMESTAMP"),
        comment="更新时间",
    )


bind_table_schema(ScDatasummaryYw, BUSINESS_DB_SCHEMA)
