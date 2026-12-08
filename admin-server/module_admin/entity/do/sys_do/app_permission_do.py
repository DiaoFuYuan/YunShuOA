from sqlalchemy import Column, DateTime, Integer, String, UniqueConstraint
from config.database import Base
from config.db_schema import BUSINESS_DB_SCHEMA, SHARED_DB_SCHEMA, bind_table_schema
from datetime import datetime


class SysAppPermission(Base):
    """
    用户应用权限表
    """

    __tablename__ = 'sys_app_permission'

    id = Column(Integer, primary_key=True, autoincrement=True, comment='主键ID')
    user_id = Column(Integer, nullable=False, comment='用户ID')
    app_id = Column(String(50), nullable=False, comment='应用ID')
    status = Column(String(1), default='0', comment='状态（0启用 1禁用）')
    create_time = Column(DateTime, default=datetime.now(), comment='创建时间')
    update_time = Column(DateTime, default=datetime.now(), comment='更新时间')

    __table_args__ = (UniqueConstraint('user_id', 'app_id', name='uk_user_app'),)


bind_table_schema(SysAppPermission, SHARED_DB_SCHEMA)
