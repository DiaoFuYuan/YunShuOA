from datetime import datetime
from decimal import Decimal
from typing import Optional

from pydantic import BaseModel, ConfigDict, Field


class JkZxngModel(BaseModel):
    """
    专线纳管表Pydantic模型
    """

    model_config = ConfigDict(from_attributes=True)

    id: Optional[int] = Field(default=None, description='主键ID')
    district: Optional[str] = Field(default=None, description='区县')
    customer_manager: Optional[str] = Field(default=None, description='客户经理')
    account_person_name: Optional[str] = Field(default=None, description='开户人员姓名')
    account_person_contact: Optional[str] = Field(default=None, description='开户人员联系方式')
    group_code: Optional[str] = Field(default=None, description='集团代码')
    group_name: Optional[str] = Field(default=None, description='集团名称')
    line_number: Optional[str] = Field(default=None, description='专线号码')
    line_type: Optional[str] = Field(default=None, description='专线分类')
    tariff_name: Optional[str] = Field(default=None, description='资费名称')
    is_annual_package: Optional[str] = Field(default=None, description='是否年套餐')
    line_open_year: Optional[int] = Field(default=None, description='专线开户（年）')
    line_open_month: Optional[int] = Field(default=None, description='专线开户（月）')
    tariff_amount: Optional[Decimal] = Field(default=None, description='资费金额')
    is_renewal: Optional[str] = Field(default=None, description='是否续签')
    situation_description: Optional[str] = Field(default=None, description='情况说明')
    create_time: Optional[datetime] = Field(default=None, description='创建时间')
    update_time: Optional[datetime] = Field(default=None, description='更新时间')


class JkZxngPageQueryModel(BaseModel):
    """
    专线纳管分页查询模型
    """

    page_num: int = Field(default=1, description='当前页码')
    page_size: int = Field(default=20, description='每页记录数')
    keyword: Optional[str] = Field(default=None, description='关键词（区县/客户经理/集团/专线号码）')
