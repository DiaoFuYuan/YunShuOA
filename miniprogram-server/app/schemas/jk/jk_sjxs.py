from datetime import datetime
from decimal import Decimal
from typing import List, Literal, Optional

from pydantic import AliasChoices, BaseModel, ConfigDict, Field


JkSjxsBusinessType = Literal[
    "zhuanxian",
    "kuandai",  # 宽带类
    "gongyouyun",
    "wulianwang",
    "idc",
    "ftto",
    "qianliyan",
    "duancai",
    "其它",
    "其他",
    "other",
]


class JkSjxsBusinessBase(BaseModel):
    business_type: JkSjxsBusinessType
    path: Optional[str] = None
    price: Optional[Decimal] = None
    expire: Optional[str] = None


class JkSjxsBusinessCreate(JkSjxsBusinessBase):
    pass


class JkSjxsBusiness(JkSjxsBusinessBase):
    id: int
    operator_id: int
    create_time: Optional[datetime] = None
    update_time: Optional[datetime] = None

    model_config = ConfigDict(from_attributes=True)


class JkSjxsOperatorBase(BaseModel):
    operator_type: Literal["telecom", "unicom", "guangdian", "other"]
    operator_name: Optional[str] = None


class JkSjxsOperatorCreate(JkSjxsOperatorBase):
    businesses: List[JkSjxsBusinessCreate] = []


class JkSjxsOperator(JkSjxsOperatorBase):
    id: int
    sjxs_id: int
    businesses: List[JkSjxsBusiness] = []
    create_time: Optional[datetime] = None
    update_time: Optional[datetime] = None

    model_config = ConfigDict(from_attributes=True)


class JkSjxsBase(BaseModel):
    group_type: Optional[str] = None
    specific_industry: Optional[str] = None
    specific_scene: Optional[str] = None
    group_code: Optional[str] = None
    group_name: Optional[str] = None
    belong_type: Optional[str] = None
    product_type_number: Optional[str] = None
    group_member_count: Optional[int] = None

    current_business_requirements: Optional[str] = Field(
        default=None,
        validation_alias=AliasChoices("current_business_requirements", "current_own_business"),
    )

    customer_pain_points: Optional[str] = None
    potential_opportunity: Optional[str] = None
    potential_opportunity_amount: Optional[Decimal] = None

    contact_name: Optional[str] = None
    contact_position: Optional[str] = None
    contact_phone: Optional[str] = None
    location: Optional[str] = None
    is_closed_loop: Optional[bool] = None
    dept_l1: Optional[str] = None
    dept_l2: Optional[str] = None
    dept_l3: Optional[str] = None
    dept_l4: Optional[str] = None


class JkSjxsCreate(JkSjxsBase):
    work_order_no: Optional[str] = None
    operators: List[JkSjxsOperatorCreate] = []


class JkSjxsUpdate(BaseModel):
    group_type: Optional[str] = None
    specific_industry: Optional[str] = None
    specific_scene: Optional[str] = None
    group_code: Optional[str] = None
    group_name: Optional[str] = None
    work_order_no: Optional[str] = None
    belong_type: Optional[str] = None
    product_type_number: Optional[str] = None
    group_member_count: Optional[int] = None

    current_business_requirements: Optional[str] = Field(
        default=None,
        validation_alias=AliasChoices("current_business_requirements", "current_own_business"),
    )

    customer_pain_points: Optional[str] = None
    potential_opportunity: Optional[str] = None
    potential_opportunity_amount: Optional[Decimal] = None

    contact_name: Optional[str] = None
    contact_position: Optional[str] = None
    contact_phone: Optional[str] = None
    location: Optional[str] = None
    is_closed_loop: Optional[bool] = None

    operators: Optional[List[JkSjxsOperatorCreate]] = None


class UserInfo(BaseModel):
    user_id: int
    user_name: Optional[str] = None
    nick_name: Optional[str] = None
    real_name: Optional[str] = None
    phonenumber: Optional[str] = None
    avatar: Optional[str] = None
    sex: Optional[str] = None
    email: Optional[str] = None
    department: Optional[str] = None
    dept_id: Optional[int] = None
    dept_name: Optional[str] = None
    dept_full_name: Optional[str] = None


class JkSjxs(JkSjxsBase):
    id: int
    user_id: int
    work_order_no: Optional[str] = None
    current_other_business: Optional[str] = None
    operators: List[JkSjxsOperator] = []
    user_info: Optional[UserInfo] = None
    flow_instance_id: Optional[int] = None
    flow_status: Optional[str] = None
    create_time: Optional[datetime] = None
    update_time: Optional[datetime] = None

    model_config = ConfigDict(from_attributes=True)
