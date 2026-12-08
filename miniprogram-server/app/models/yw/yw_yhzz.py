"""
隐患整治追踪表（yw_yhzz）SQLAlchemy 模型
"""
from datetime import datetime

from sqlalchemy import Boolean, Column, DateTime, Integer, String, Text

from ...core.database import BizBase as Base


class YwYhzz(Base):
    __tablename__ = "yw_yhzz"

    id = Column(Integer, primary_key=True, index=True, autoincrement=True, comment="主键ID")
    submitter_name = Column(String(50), nullable=True, comment="填报人姓名")
    submitter_grid = Column(String(100), nullable=True, comment="填报人所属网格")
    submitter_contact = Column(String(30), nullable=True, comment="填报人联系方式")
    customer_name = Column(String(100), nullable=True, comment="客户名称")
    dedicated_line_id = Column(String(100), nullable=True, comment="专线标识")
    dedicated_line_category = Column(String(100), nullable=True, comment="专线类别")
    hazard_location = Column(String(255), nullable=True, comment="隐患位置")
    hazard_big_category = Column(String(100), nullable=True, comment="隐患大类")
    hazard_category_1 = Column(String(100), nullable=True, comment="隐患一类")
    hazard_category_2 = Column(String(100), nullable=True, comment="隐患二类")
    hazard_category_3 = Column(String(100), nullable=True, comment="隐患三类")
    hazard_category_4 = Column(String(100), nullable=True, comment="隐患四类")
    protection_level = Column(String(50), nullable=True, comment="保障等级")
    fault_frequency = Column(String(50), nullable=True, comment="故障频次")
    need_budget_cost = Column(Boolean, nullable=True, comment="是否需要预算成本（0否/1是）")
    hazard_cause = Column(Text, nullable=True, comment="隐患问题原因")
    hazard_assessment = Column(Text, nullable=True, comment="隐患评估")
    proposed_solution = Column(Text, nullable=True, comment="拟定解决措施")
    hazard_receiver = Column(String(50), nullable=True, comment="隐患接单人")
    hazard_receiver_contact = Column(String(30), nullable=True, comment="隐患接单人联系方式")
    is_resolved = Column(Integer, nullable=True, default=0, comment="是否解决（0否/1是）")
    site_check_in = Column(String(255), nullable=True, comment="现场打卡")
    resolution_method = Column(String(255), nullable=True, comment="解决方式")
    resolution_time = Column(DateTime, nullable=True, comment="解决时间")
    created_at = Column(DateTime, default=datetime.utcnow, nullable=False, comment="创建时间")
    updated_at = Column(
        DateTime, default=datetime.utcnow, onupdate=datetime.utcnow, nullable=False, comment="更新时间"
    )
