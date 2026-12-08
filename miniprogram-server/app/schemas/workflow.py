from datetime import datetime
from enum import Enum
from typing import Any, Dict, List, Optional

from pydantic import BaseModel


class NodeTypeEnum(str, Enum):
    start = "start"
    approve = "approve"
    cc = "cc"
    end = "end"


class ApprovalModeEnum(str, Enum):
    OR = "OR"
    AND = "AND"
    SEQUENCE = "SEQUENCE"


class ApproverTypeEnum(str, Enum):
    fixed_user = "fixed_user"
    role = "role"
    dept_leader = "dept_leader"
    submitter_leader = "submitter_leader"


class WfFlowNodeApproverBase(BaseModel):
    approver_type: ApproverTypeEnum
    ref_id: Optional[int] = None


class WfFlowNodeApproverCreate(WfFlowNodeApproverBase):
    pass


class WfFlowNodeApprover(WfFlowNodeApproverBase):
    id: int
    flow_node_id: int

    class Config:
        from_attributes = True


class WfFlowTransitionBase(BaseModel):
    from_node_id: int
    to_node_id: int
    condition_expr: Optional[Dict[str, Any]] = None


class WfFlowTransitionCreate(WfFlowTransitionBase):
    pass


class WfFlowTransition(WfFlowTransitionBase):
    id: int
    created_at: datetime

    class Config:
        from_attributes = True


class WfFlowNodeBase(BaseModel):
    name: str
    node_type: NodeTypeEnum
    sort_order: int = 0
    approval_mode: ApprovalModeEnum = ApprovalModeEnum.OR
    timeout_hours: Optional[int] = None
    reject_to_node_id: Optional[int] = None
    condition_expr: Optional[Dict[str, Any]] = None


class WfFlowNodeCreate(WfFlowNodeBase):
    approvers: List[WfFlowNodeApproverCreate] = []


class WfFlowNode(WfFlowNodeBase):
    id: int
    flow_definition_id: int
    created_at: datetime
    approvers: List[WfFlowNodeApprover] = []

    class Config:
        from_attributes = True


class WfFlowDefinitionBase(BaseModel):
    name: str
    biz_type: str
    biz_module: str
    version: int = 1
    is_active: bool = True
    description: Optional[str] = None


class WfFlowDefinitionCreate(WfFlowDefinitionBase):
    nodes: List[WfFlowNodeCreate] = []


class WfFlowDefinitionUpdate(BaseModel):
    name: Optional[str] = None
    is_active: Optional[bool] = None
    description: Optional[str] = None


class WfFlowDefinition(WfFlowDefinitionBase):
    id: int
    created_by: Optional[int] = None
    created_at: datetime
    updated_at: datetime
    nodes: List[WfFlowNode] = []

    class Config:
        from_attributes = True
