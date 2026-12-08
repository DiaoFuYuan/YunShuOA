"""
隐患整治追踪（yw_yhzz）Pydantic 视图模型
"""
from datetime import datetime
from typing import Optional

from pydantic import BaseModel, ConfigDict, Field


class YwYhzzModel(BaseModel):
    """隐患整治追踪Pydantic模型"""
    model_config = ConfigDict(from_attributes=True)

    id: Optional[int] = Field(default=None, description="主键ID")
    submitter_name: Optional[str] = Field(default=None, description="填报人姓名")
    submitter_grid: Optional[str] = Field(default=None, description="填报人所属网格")
    submitter_contact: Optional[str] = Field(default=None, description="填报人联系方式")
    customer_name: Optional[str] = Field(default=None, description="客户名称")
    dedicated_line_id: Optional[str] = Field(default=None, description="专线标识")
    dedicated_line_category: Optional[str] = Field(default=None, description="专线类别")
    hazard_location: Optional[str] = Field(default=None, description="隐患位置")
    hazard_big_category: Optional[str] = Field(default=None, description="隐患大类")
    hazard_category_1: Optional[str] = Field(default=None, description="隐患一类")
    hazard_category_2: Optional[str] = Field(default=None, description="隐患二类")
    hazard_category_3: Optional[str] = Field(default=None, description="隐患三类")
    hazard_category_4: Optional[str] = Field(default=None, description="隐患四类")
    protection_level: Optional[str] = Field(default=None, description="保障等级")
    fault_frequency: Optional[str] = Field(default=None, description="故障频次")
    need_budget_cost: Optional[bool] = Field(default=None, description="是否需要预算成本（true/false）")
    hazard_cause: Optional[str] = Field(default=None, description="隐患问题原因")
    hazard_assessment: Optional[str] = Field(default=None, description="隐患评估")
    proposed_solution: Optional[str] = Field(default=None, description="拟定解决措施")
    hazard_receiver: Optional[str] = Field(default=None, description="隐患接单人")
    hazard_receiver_contact: Optional[str] = Field(default=None, description="隐患接单人联系方式")
    is_resolved: Optional[int] = Field(default=None, description="是否解决（0否/1是）")
    site_check_in: Optional[str] = Field(default=None, description="现场打卡")
    resolution_method: Optional[str] = Field(default=None, description="解决方式")
    resolution_time: Optional[datetime] = Field(default=None, description="解决时间")
    created_at: Optional[datetime] = Field(default=None, description="创建时间")
    updated_at: Optional[datetime] = Field(default=None, description="更新时间")


class YwYhzzPageQueryModel(BaseModel):
    """隐患整治分页查询模型"""
    page_num: int = Field(default=1, description="当前页码")
    page_size: int = Field(default=20, description="每页记录数")
    keyword: Optional[str] = Field(default=None, description="关键词（填报人/客户/隐患位置）")
