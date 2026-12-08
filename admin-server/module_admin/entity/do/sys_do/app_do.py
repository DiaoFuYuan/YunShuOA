from sqlalchemy import Column, Integer, String
from config.database import Base
from config.db_schema import BUSINESS_DB_SCHEMA, SHARED_DB_SCHEMA, bind_table_schema


class SysApp(Base):
    """
    应用信息表
    """

    __tablename__ = 'sys_app'

    app_id = Column(String(50), primary_key=True, comment='应用ID')
    app_name = Column(String(100), nullable=False, comment='应用名称')
    category_id = Column(String(50), nullable=False, comment='分类ID')
    category_name = Column(String(100), nullable=False, comment='分类名称')
    icon = Column(String(255), nullable=True, comment='图标路径')
    tap_action = Column(String(100), nullable=True, comment='点击事件')
    sort = Column(Integer, default=0, comment='排序')

bind_table_schema(SysApp, SHARED_DB_SCHEMA)
