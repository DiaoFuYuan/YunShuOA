from sqlalchemy import Column, Integer, String, DateTime, LargeBinary
from ..core.database import SharedBase as Base
from datetime import datetime


class Notice(Base):
    __tablename__ = "sys_notice"

    notice_id = Column(Integer, primary_key=True, index=True)
    notice_title = Column(String(50), nullable=False)
    notice_type = Column(String(1), nullable=False)
    notice_content = Column(LargeBinary, nullable=True)
    status = Column(String(1), default="0")
    is_urgent = Column(Integer, default=0)
    create_by = Column(String(64), nullable=True)
    create_time = Column(DateTime, default=datetime.now)
    update_by = Column(String(64), nullable=True)
    update_time = Column(DateTime, default=datetime.now, onupdate=datetime.now)
    remark = Column(String(255), nullable=True)
