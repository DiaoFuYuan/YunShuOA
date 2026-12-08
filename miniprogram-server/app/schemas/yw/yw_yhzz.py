"""
隐患整治追踪（yw_yhzz）Pydantic 模式
"""
from datetime import datetime
from typing import Optional

from pydantic import BaseModel, ConfigDict


class YwYhzzBase(BaseModel):
    """隐患整治 - 基础字段"""
    submitter_name: Optional[str] = None
    submitter_grid: Optional[str] = None
    submitter_contact: Optional[str] = None
    customer_name: Optional[str] = None
    dedicated_line_id: Optional[str] = None
    dedicated_line_category: Optional[str] = None
    hazard_location: Optional[str] = None
    hazard_big_category: Optional[str] = None
    hazard_category_1: Optional[str] = None
    hazard_category_2: Optional[str] = None
    hazard_category_3: Optional[str] = None
    hazard_category_4: Optional[str] = None
    protection_level: Optional[str] = None
    fault_frequency: Optional[str] = None
    need_budget_cost: Optional[bool] = None
    hazard_cause: Optional[str] = None
    hazard_assessment: Optional[str] = None
    proposed_solution: Optional[str] = None
    hazard_receiver: Optional[str] = None
    hazard_receiver_contact: Optional[str] = None
    is_resolved: Optional[int] = None
    site_check_in: Optional[str] = None
    resolution_method: Optional[str] = None
    resolution_time: Optional[datetime] = None


class YwYhzzCreate(YwYhzzBase):
    """创建请求"""
    pass


class YwYhzzUpdate(BaseModel):
    """更新请求 - 所有字段可选"""
    submitter_name: Optional[str] = None
    submitter_grid: Optional[str] = None
    submitter_contact: Optional[str] = None
    customer_name: Optional[str] = None
    dedicated_line_id: Optional[str] = None
    dedicated_line_category: Optional[str] = None
    hazard_location: Optional[str] = None
    hazard_big_category: Optional[str] = None
    hazard_category_1: Optional[str] = None
    hazard_category_2: Optional[str] = None
    hazard_category_3: Optional[str] = None
    hazard_category_4: Optional[str] = None
    protection_level: Optional[str] = None
    fault_frequency: Optional[str] = None
    need_budget_cost: Optional[bool] = None
    hazard_cause: Optional[str] = None
    hazard_assessment: Optional[str] = None
    proposed_solution: Optional[str] = None
    hazard_receiver: Optional[str] = None
    hazard_receiver_contact: Optional[str] = None
    is_resolved: Optional[int] = None
    site_check_in: Optional[str] = None
    resolution_method: Optional[str] = None
    resolution_time: Optional[datetime] = None


class YwYhzz(YwYhzzBase):
    """响应模型"""
    id: int
    created_at: Optional[datetime] = None
    updated_at: Optional[datetime] = None

    model_config = ConfigDict(from_attributes=True)
