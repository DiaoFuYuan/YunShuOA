"""
触客记录时间明细表（sc_task_progress_visit）SQLAlchemy 模型
对应 biz_CoreData 数据库

仅用于 create_all 建表与结构声明；业务读写统一走 utils/sc_visit_time_util.py 的
原生 SQL upsert（唯一键冲突时不覆盖 visit_time，保留首次触客时间）。
"""
from sqlalchemy import BigInteger, Column, DateTime, Index, String, text

from config.database import Base
from config.db_schema import BUSINESS_DB_SCHEMA, bind_table_schema


class ScTaskProgressVisit(Base):
    __tablename__ = "sc_task_progress_visit"
    __table_args__ = (
        Index("uk_task_point_count", "task_id", "point_id", "visit_count", unique=True),
        Index("idx_task_id", "task_id"),
    )

    id = Column(BigInteger, primary_key=True, index=True, autoincrement=True, comment="主键ID")
    task_id = Column(BigInteger, nullable=False, comment="任务ID（sc_wifi_tasklist.id）")
    point_id = Column(String(50), nullable=False, comment="点位ID（与任务进度JSON的键一致）")
    visit_count = Column(String(50), nullable=False, comment="触客次数（如：第一次）")
    visit_time = Column(DateTime, nullable=False, comment="本次触客记录创建时间（服务端生成）")
    created_at = Column(DateTime, nullable=False, server_default=text("CURRENT_TIMESTAMP"), comment="创建时间")
    updated_at = Column(
        DateTime,
        nullable=False,
        server_default=text("CURRENT_TIMESTAMP"),
        server_onupdate=text("CURRENT_TIMESTAMP"),
        comment="更新时间",
    )


bind_table_schema(ScTaskProgressVisit, BUSINESS_DB_SCHEMA)
