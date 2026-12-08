from sqlalchemy import Boolean, Column, DateTime, DECIMAL, Integer, String, Text, text
from sqlalchemy.orm import relationship

from ...core.database import BizBase as Base


class JkSjxs(Base):
    __tablename__ = "jk_sjxs"

    id = Column(Integer, primary_key=True, index=True, autoincrement=True, comment="主键ID")
    user_id = Column(Integer, index=True, nullable=False, comment="用户ID")
    # 冗余存储提交人名称/电话，避免删用户后显示为空
    submitter = Column(String(100), nullable=True, comment="提交人名称（冗余字段）")
    submitter_phone = Column(String(20), nullable=True, comment="提交人电话（冗余字段）")
    work_order_no = Column(String(100), nullable=True, unique=True, comment="关联工单编号")

    group_type = Column(String(100), nullable=True, comment="集团类型")
    specific_industry = Column(String(100), nullable=True, comment="具体行业")
    specific_scene = Column(String(100), nullable=True, comment="所属具体场景")
    group_code = Column(String(100), nullable=True, comment="集团编码")
    group_name = Column(String(255), nullable=True, comment="集团名称")
    belong_type = Column(String(100), nullable=True, comment="所属类型")
    product_type_number = Column(String(255), nullable=True, comment="产品类型/产品号")
    group_member_count = Column(Integer, nullable=True, default=0, comment="集团成员数量")

    current_business_requirements = Column(Text, nullable=True, comment="当前业务需求")
    current_other_business = Column(Text, nullable=True, comment="异网运营商子表ID映射(JSON)")

    customer_pain_points = Column(Text, nullable=True, comment="当前客户痛点")
    potential_opportunity = Column(Text, nullable=True, comment="潜在商机")
    potential_opportunity_amount = Column(DECIMAL(15, 2), nullable=True, comment="潜在商机金额")

    contact_name = Column(String(100), nullable=True, comment="关键人姓名")
    contact_position = Column(String(100), nullable=True, comment="关键人职位")
    contact_phone = Column(String(20), nullable=True, comment="关键人联系电话")
    location = Column(String(255), nullable=True, comment="提交地点")
    is_closed_loop = Column(Boolean, nullable=False, server_default=text("0"), comment="是否已闭环")
    dept_l1 = Column(String(100), nullable=True, comment="一级部门（遂宁分公司）")
    dept_l2 = Column(String(100), nullable=True, comment="二级部门（区县分公司）")
    dept_l3 = Column(String(100), nullable=True, comment="三级部门")
    dept_l4 = Column(String(100), nullable=True, comment="四级部门（班组）")
    flow_instance_id = Column(Integer, nullable=True, comment="流程实例ID")
    flow_status = Column(String(20), nullable=True, server_default="draft", comment="流程状态")

    create_time = Column(DateTime, nullable=True, server_default=text("CURRENT_TIMESTAMP"), comment="创建时间")
    update_time = Column(
        DateTime,
        nullable=True,
        server_default=text("CURRENT_TIMESTAMP"),
        server_onupdate=text("CURRENT_TIMESTAMP"),
        comment="更新时间",
    )

    operators = relationship("JkSjxsOperator", backref="jk_sjxs", cascade="all, delete-orphan", lazy="selectin")
