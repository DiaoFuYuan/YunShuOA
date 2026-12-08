"""
隐患整治追踪表（yw_yhzz）SQLAlchemy 模型
对应 biz_CoreData 数据库
"""
from sqlalchemy import Boolean, Column, DateTime, Integer, String, Text

from config.database import Base
from config.db_schema import BUSINESS_DB_SCHEMA, bind_table_schema


class YwYhzz(Base):
    __tablename__ = "yw_yhzz"

    id = Column(Integer, primary_key=True, autoincrement=True, comment="主键ID")
    submitter_name = Column(String(50), comment="填报人姓名")
    submitter_grid = Column(String(100), comment="填报人所属网格")
    submitter_contact = Column(String(30), comment="填报人联系方式")
    customer_name = Column(String(100), comment="客户名称")
    dedicated_line_id = Column(String(100), comment="专线标识")
    dedicated_line_category = Column(String(100), comment="专线类别")
    hazard_location = Column(String(255), comment="隐患位置")
    hazard_big_category = Column(String(100), comment="隐患大类")
    hazard_category_1 = Column(String(100), comment="隐患一类")
    hazard_category_2 = Column(String(100), comment="隐患二类")
    hazard_category_3 = Column(String(100), comment="隐患三类")
    hazard_category_4 = Column(String(100), comment="隐患四类")
    protection_level = Column(String(50), comment="保障等级")
    fault_frequency = Column(String(50), comment="故障频次")
    need_budget_cost = Column(Boolean, comment="是否需要预算成本（0否/1是）")
    hazard_cause = Column(Text, comment="隐患问题原因")
    hazard_assessment = Column(Text, comment="隐患评估")
    proposed_solution = Column(Text, comment="拟定解决措施")
    hazard_receiver = Column(String(50), comment="隐患接单人")
    hazard_receiver_contact = Column(String(30), comment="隐患接单人联系方式")
    is_resolved = Column(Integer, default=0, comment="是否解决（0否/1是）")
    site_check_in = Column(String(255), comment="现场打卡")
    resolution_method = Column(String(255), comment="解决方式")
    resolution_time = Column(DateTime, comment="解决时间")
    created_at = Column(DateTime, comment="创建时间")
    updated_at = Column(DateTime, comment="更新时间")


bind_table_schema(YwYhzz, BUSINESS_DB_SCHEMA)
