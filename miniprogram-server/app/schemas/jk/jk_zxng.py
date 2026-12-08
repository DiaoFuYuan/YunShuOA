from decimal import Decimal
from typing import Optional

from pydantic import BaseModel, ConfigDict


class JkZxngQuery(BaseModel):
    """专线能管查询参数"""
    keyword: Optional[str] = None
    district: Optional[str] = None
    customer_manager: Optional[str] = None
    group_code: Optional[str] = None
    group_name: Optional[str] = None
    line_type: Optional[str] = None
    line_open_year: Optional[int] = None
    line_open_month: Optional[int] = None
    # 前端传入当前登录用户的手机号，后端做 DB 层精确过滤，避免全库翻页
    account_person_contact: Optional[str] = None
    page_num: int = 1
    page_size: int = 20


class JkZxngBase(BaseModel):
    """专线能管基础模型"""
    district: Optional[str] = None
    customer_manager: Optional[str] = None
    account_person_name: Optional[str] = None
    account_person_contact: Optional[str] = None
    group_code: Optional[str] = None
    group_name: Optional[str] = None
    line_number: Optional[str] = None
    line_type: Optional[str] = None
    tariff_name: Optional[str] = None
    is_annual_package: Optional[str] = None
    line_open_year: Optional[int] = None
    line_open_month: Optional[int] = None
    tariff_amount: Optional[Decimal] = None
    is_renewal: Optional[str] = None
    situation_description: Optional[str] = None


class JkZxngCreate(JkZxngBase):
    """创建专线能记录"""
    pass


class JkZxngUpdate(JkZxngBase):
    """更新专线能记录"""
    pass


class JkZxng(JkZxngBase):
    """专线能响应模型"""
    id: int

    model_config = ConfigDict(from_attributes=True)


class JkZxngPageResponse(BaseModel):
    """分页响应"""
    rows: list[JkZxng]
    total: int
    page_num: int
    page_size: int
