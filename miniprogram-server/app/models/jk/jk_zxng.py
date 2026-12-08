from sqlalchemy import Column, DECIMAL, Integer, String

from ...core.database import BizBase as Base


class JkZxng(Base):
    """专线能管表 - 记录专线业务相关信息，包含区县、客户经理、集团信息、专线详情等"""
    __tablename__ = "jk_zxng"

    id = Column(Integer, primary_key=True, index=True, autoincrement=True, comment="主键ID")
    district = Column(String(50), nullable=True, comment="区县")
    customer_manager = Column(String(50), nullable=True, comment="客户经理")
    account_person_name = Column(String(50), nullable=True, comment="开户人员姓名")
    account_person_contact = Column(String(20), nullable=True, comment="开户人员联系方式")
    group_code = Column(String(20), nullable=True, comment="集团代码")
    group_name = Column(String(100), nullable=True, comment="集团名称")
    line_number = Column(String(50), nullable=True, comment="专线号码")
    line_type = Column(String(50), nullable=True, comment="专线分类")
    tariff_name = Column(String(100), nullable=True, comment="资费名称")
    is_annual_package = Column(String(10), nullable=True, comment="是否年套餐（是/否）")
    line_open_year = Column(Integer, nullable=True, comment="专线开户（年）")
    line_open_month = Column(Integer, nullable=True, comment="专线开户（月）")
    tariff_amount = Column(DECIMAL(20, 2), nullable=True, comment="资费金额")
    is_renewal = Column(String(10), nullable=True, comment="是否续签（是/否）")
    situation_description = Column(String(500), nullable=True, comment="情况说明")