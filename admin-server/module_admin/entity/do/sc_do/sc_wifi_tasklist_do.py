"""
WiFi任务列表表（sc_wifi_tasklist）SQLAlchemy 模型
对应 biz_CoreData 数据库
"""
from sqlalchemy import BigInteger, Column, DateTime, String, Text, text

from config.database import Base
from config.db_schema import BUSINESS_DB_SCHEMA, bind_table_schema


class ScWifiTasklist(Base):
    __tablename__ = "sc_wifi_tasklist"

    id = Column(BigInteger, primary_key=True, index=True, autoincrement=True, comment="主键ID")
    created_at = Column(DateTime, nullable=False, server_default=text("CURRENT_TIMESTAMP"), comment="创建时间")
    updated_at = Column(
        DateTime,
        nullable=False,
        server_default=text("CURRENT_TIMESTAMP"),
        server_onupdate=text("CURRENT_TIMESTAMP"),
        comment="更新时间",
    )
    task_name = Column(String(50), nullable=False, comment="任务名称")
    point_count = Column(BigInteger, nullable=False, comment="点位数量")
    # polygon_coords 和 point_coords 存储 JSON 格式的坐标数据，数据量可能较大
    polygon_coords = Column(Text, nullable=False, comment="多边形坐标（JSON格式）")
    point_coords = Column(Text, nullable=False, comment="点位坐标（JSON格式）")
    assigned_user_name = Column(String(50), nullable=True, comment="指派人姓名")
    assigned_user_phone = Column(String(20), nullable=True, comment="指派人电话")
    assigned_user_account = Column(String(50), nullable=True, comment="指派人账号")
    created_by_name = Column(String(50), nullable=True, comment="创建人姓名")
    created_by_phone = Column(String(20), nullable=True, comment="创建人联系方式")
    service_center = Column(String(100), nullable=True, comment="服务中心")
    status = Column(String(20), nullable=False, comment="任务状态")
    filter_conditions = Column(Text, nullable=True, comment="筛选条件（JSON格式）")
    task_progress_detail = Column(Text, nullable=True, comment="任务进度详情（JSON格式，记录触客次数）")
    finished_at = Column(DateTime, nullable=True, comment="完成时间")


bind_table_schema(ScWifiTasklist, BUSINESS_DB_SCHEMA)
