from datetime import datetime

from sqlalchemy import JSON, Column, Date, DateTime, Integer, String, Text

from ..core.database import BizBase as Base


class YwBgwh(Base):
    __tablename__ = "yw_bgwh"

    id = Column(Integer, primary_key=True, index=True, autoincrement=True)
    user_id = Column(Integer, index=True, nullable=False, comment="提交人用户ID")

    name = Column(String(50), nullable=False, comment="姓名")
    report_date = Column(Date, nullable=False, comment="日期")
    city_or_county = Column(String(100), nullable=True, comment="市/区县")
    office_location = Column(String(200), nullable=True, comment="办公地点")
    terminal_type = Column(String(50), nullable=True, comment="终端类型")
    terminal_system = Column(String(50), nullable=True, comment="终端系统")
    asset_number = Column(String(100), nullable=True, comment="资产编号")
    contact_phone = Column(String(30), nullable=True, comment="联系电话")
    fault_desc = Column(String(255), nullable=True, comment="故障描述")
    detail_desc = Column(Text, nullable=True, comment="详细描述")
    fault_images = Column(JSON, nullable=True, comment="故障图片")
    fault_videos = Column(JSON, nullable=True, comment="故障视频")
    flow_instance_id = Column(Integer, nullable=True, comment="流程实例ID")
    flow_status = Column(String(20), nullable=True, default="draft", comment="流程状态")

    created_at = Column(DateTime, default=datetime.utcnow, nullable=False, index=True)
    updated_at = Column(
        DateTime, default=datetime.utcnow, onupdate=datetime.utcnow, nullable=False
    )
