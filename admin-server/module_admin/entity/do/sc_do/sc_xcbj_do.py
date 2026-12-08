"""
sc_xcbj 表 SQLAlchemy 模型
对应 biz_CoreData 数据库
"""
from sqlalchemy import BigInteger, Column, DateTime, Integer, String, text

from config.database import Base
from config.db_schema import BUSINESS_DB_SCHEMA, bind_table_schema


class ScXcbj(Base):
    __tablename__ = "sc_xcbj"

    id = Column(Integer, primary_key=True, index=True, autoincrement=True, comment="主键ID")
    customer_name = Column(String(100), nullable=False, comment="客户姓名")
    phone_number = Column(String(20), nullable=False, comment="电话号码")
    wifi_data_id = Column(BigInteger, nullable=True, index=True, comment="关联sc_wifi_data表ID")
    site_address = Column(String(255), nullable=True, comment="点位地址")
    create_time = Column(DateTime, nullable=True, server_default=text("CURRENT_TIMESTAMP"), comment="创建时间")
    update_time = Column(
        DateTime,
        nullable=True,
        server_default=text("CURRENT_TIMESTAMP"),
        server_onupdate=text("CURRENT_TIMESTAMP"),
        comment="更新时间",
    )


bind_table_schema(ScXcbj, BUSINESS_DB_SCHEMA)
