"""
触客蓄水表（sc_xcbj）SQLAlchemy 模型
"""
from sqlalchemy import BigInteger, Column, DateTime, Integer, String, text

from ...core.database import BizBase as Base


class ScXcbj(Base):
    """触客蓄水表 - 记录客户姓名和电话号码"""
    __tablename__ = "sc_xcbj"

    id = Column(Integer, primary_key=True, index=True, autoincrement=True, comment="主键ID")
    customer_name = Column(String(100), nullable=False, comment="客户姓名")
    phone_number = Column(String(50), nullable=False, comment="电话号码(11位号码,或'本网号码/异网号码'双号码格式,如18900000000/15300000000)")
    wifi_data_id = Column(BigInteger, nullable=True, comment="关联sc_wifi_data表ID")
    site_address = Column(String(255), nullable=True, comment="点位地址")
    create_time = Column(DateTime, nullable=True, server_default=text("CURRENT_TIMESTAMP"), comment="创建时间")
    update_time = Column(
        DateTime,
        nullable=True,
        server_default=text("CURRENT_TIMESTAMP"),
        server_onupdate=text("CURRENT_TIMESTAMP"),
        comment="更新时间",
    )
