"""
运营数据汇总脏标记表（sc_datasummary_dirty）SQLAlchemy 模型
对应 biz_CoreData 数据库

单行表（id 恒为 1）：
- dirty_seq          每次业务写入自增 1（事务内 UPDATE，与业务写入同 commit）
- last_processed_seq 后台重算任务已处理的序号；两者不等表示需要重算
- last_recalc_at     最近一次成功重算时间，用于 10 分钟兜底强制重算

仅用于 create_all 建表与结构声明；业务读写统一走
module_admin/service/sc_service/sc_datasummary_service.py 的原生 SQL。
"""
from sqlalchemy import BigInteger, Column, DateTime, Integer, text

from config.database import Base
from config.db_schema import BUSINESS_DB_SCHEMA, bind_table_schema


class ScDatasummaryDirty(Base):
    __tablename__ = "sc_datasummary_dirty"

    id = Column(Integer, primary_key=True, comment="主键ID（恒为1，单行表）")
    dirty_seq = Column(BigInteger, nullable=False, server_default=text("0"), comment="脏数据序号（每次业务写入自增1）")
    last_processed_seq = Column(BigInteger, nullable=False, server_default=text("0"), comment="最近一次成功重算已处理的序号")
    last_recalc_at = Column(DateTime, nullable=True, comment="最近一次成功重算时间（兜底强制重算用）")
    created_at = Column(DateTime, nullable=False, server_default=text("CURRENT_TIMESTAMP"), comment="创建时间")
    updated_at = Column(
        DateTime,
        nullable=False,
        server_default=text("CURRENT_TIMESTAMP"),
        server_onupdate=text("CURRENT_TIMESTAMP"),
        comment="更新时间",
    )


bind_table_schema(ScDatasummaryDirty, BUSINESS_DB_SCHEMA)
