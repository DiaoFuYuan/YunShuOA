from datetime import datetime
from decimal import Decimal
from pydantic import AliasChoices, BaseModel, ConfigDict, Field
from typing import List, Optional


class JkSjxsBusinessModel(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: Optional[int] = Field(default=None, description='主键ID')
    operator_id: Optional[int] = Field(default=None, description='运营商ID')
    business_type: Optional[str] = Field(default=None, description='业务类型')
    path: Optional[str] = Field(default=None, description='办理路径')
    price: Optional[Decimal] = Field(default=None, description='资费价格')
    expire: Optional[str] = Field(default=None, description='合约到期时间')


class JkSjxsOperatorModel(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: Optional[int] = Field(default=None, description='主键ID')
    sjxs_id: Optional[int] = Field(default=None, description='商机ID')
    operator_type: Optional[str] = Field(default=None, description='运营商类型')
    operator_name: Optional[str] = Field(default=None, description='运营商名称')
    businesses: List[JkSjxsBusinessModel] = Field(default_factory=list, description='业务明细列表')


class JkSjxsModel(BaseModel):
    """
    商机线索表对应pydantic模型
    """

    model_config = ConfigDict(from_attributes=True)

    id: Optional[int] = Field(default=None, description='主键ID')
    user_id: Optional[int] = Field(default=None, description='用户ID')
    submitter: Optional[str] = Field(default=None, description='提交人名称（冗余字段，删用户后仍保留）')
    submitter_phone: Optional[str] = Field(default=None, description='提交人电话（冗余字段，删用户后仍保留）')
    work_order_no: Optional[str] = Field(default=None, description='关联工单编号')

    group_type: Optional[str] = Field(default=None, description='集团类型')
    specific_industry: Optional[str] = Field(default=None, description='具体行业')
    specific_scene: Optional[str] = Field(default=None, description='所属具体场景')
    group_code: Optional[str] = Field(default=None, description='集团编码')
    group_name: Optional[str] = Field(default=None, description='集团名称')
    belong_type: Optional[str] = Field(default=None, description='所属类型')
    product_type_number: Optional[str] = Field(default=None, description='产品类型/产品号')
    group_member_count: Optional[int] = Field(default=None, description='集团成员数量')

    current_business_requirements: Optional[str] = Field(
        default=None,
        description='当前业务需求',
        validation_alias=AliasChoices('current_business_requirements', 'current_own_business'),
    )
    current_other_business: Optional[str] = Field(default=None, description='异网运营商子表ID映射(JSON)')
    operators: List[JkSjxsOperatorModel] = Field(default_factory=list, description='运营商列表')

    customer_pain_points: Optional[str] = Field(default=None, description='当前客户痛点')
    potential_opportunity: Optional[str] = Field(default=None, description='潜在商机')
    potential_opportunity_amount: Optional[Decimal] = Field(default=None, description='潜在商机金额')

    contact_name: Optional[str] = Field(default=None, description='关键人姓名')
    contact_position: Optional[str] = Field(default=None, description='关键人职位')
    contact_phone: Optional[str] = Field(default=None, description='关键人联系电话')
    location: Optional[str] = Field(default=None, description='提交地点')
    is_closed_loop: Optional[bool] = Field(default=None, description='是否已闭环')
    dept_l1: Optional[str] = Field(default=None, description='一级部门（遂宁分公司）')
    dept_l2: Optional[str] = Field(default=None, description='二级部门（区县分公司）')
    dept_l3: Optional[str] = Field(default=None, description='三级部门')
    dept_l4: Optional[str] = Field(default=None, description='四级部门（班组）')

    create_time: Optional[datetime] = Field(default=None, description='创建时间')
    update_time: Optional[datetime] = Field(default=None, description='更新时间')


class JkSjxsPageQueryModel(BaseModel):
    """
    商机线索分页查询模型
    """

    page_num: int = Field(default=1, description='当前页码')
    page_size: int = Field(default=10, description='每页记录数')
    keyword: Optional[str] = Field(default=None, description='关键词（集团编码/集团名称/关键人/电话等）')


class DeleteJkSjxsModel(BaseModel):
    ids: str = Field(..., description='需要删除的主键ID列表，多个以逗号分隔')
