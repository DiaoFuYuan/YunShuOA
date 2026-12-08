from datetime import datetime

from sqlalchemy import (
    Boolean,
    Column,
    DateTime,
    Enum,
    ForeignKey,
    Integer,
    JSON,
    String,
    Text,
)
from sqlalchemy.orm import relationship

from ..core.database import WorkflowBase as Base


class WfFlowDefinition(Base):
    __tablename__ = "wf_flow_definition"
    __table_args__ = {"mysql_comment": "工作流流程定义表"}

    id = Column(Integer, primary_key=True, autoincrement=True, comment="主键ID")
    name = Column(String(100), nullable=False, comment="流程名称")
    biz_type = Column(String(50), nullable=False, comment="业务类型标识")
    biz_module = Column(String(50), nullable=False, comment="业务模块名")
    version = Column(Integer, default=1, comment="版本号")
    is_active = Column(Boolean, default=True, comment="是否启用")
    description = Column(Text, comment="流程描述")
    created_by = Column(Integer, comment="创建人ID")
    created_at = Column(DateTime, default=datetime.utcnow, nullable=False, comment="创建时间")
    updated_at = Column(
        DateTime, default=datetime.utcnow, onupdate=datetime.utcnow, nullable=False, comment="更新时间"
    )

    nodes = relationship("WfFlowNode", back_populates="flow_definition", cascade="all, delete-orphan")


class WfFlowNode(Base):
    __tablename__ = "wf_flow_node"
    __table_args__ = {"mysql_comment": "工作流节点定义表"}

    id = Column(Integer, primary_key=True, autoincrement=True, comment="主键ID")
    flow_definition_id = Column(
        Integer,
        ForeignKey("wf_flow_definition.id", ondelete="CASCADE"),
        nullable=False,
        comment="流程定义ID",
    )
    name = Column(String(100), nullable=False, comment="节点名称")
    node_type = Column(
        Enum("start", "approve", "cc", "end", name="node_type_enum"),
        nullable=False,
        comment="节点类型: start=发起, approve=审批, cc=抄送, end=结束",
    )
    sort_order = Column(Integer, default=0, comment="节点排序")
    approval_mode = Column(
        Enum("OR", "AND", "SEQUENCE", name="approval_mode_enum"),
        default="OR",
        comment="审批模式: OR=或签, AND=会签, SEQUENCE=依次审批",
    )
    timeout_hours = Column(Integer, comment="超时小时数")
    reject_to_node_id = Column(Integer, comment="驳回跳转节点ID")
    condition_expr = Column(JSON, comment="条件表达式JSON")
    created_at = Column(DateTime, default=datetime.utcnow, nullable=False, comment="创建时间")

    flow_definition = relationship("WfFlowDefinition", back_populates="nodes")
    approvers = relationship("WfFlowNodeApprover", back_populates="flow_node", cascade="all, delete-orphan")
    transitions_from = relationship(
        "WfFlowTransition",
        foreign_keys="WfFlowTransition.from_node_id",
        back_populates="from_node",
        passive_deletes=True,
    )
    transitions_to = relationship(
        "WfFlowTransition",
        foreign_keys="WfFlowTransition.to_node_id",
        back_populates="to_node",
        passive_deletes=True,
    )


class WfFlowNodeApprover(Base):
    __tablename__ = "wf_flow_node_approver"
    __table_args__ = {"mysql_comment": "工作流节点审批人配置表"}

    id = Column(Integer, primary_key=True, autoincrement=True, comment="主键ID")
    flow_node_id = Column(
        Integer,
        ForeignKey("wf_flow_node.id", ondelete="CASCADE"),
        nullable=False,
        comment="节点ID",
    )
    approver_type = Column(
        Enum("fixed_user", "role", "dept_leader", "submitter_leader", name="approver_type_enum"),
        nullable=False,
        comment="审批人类型: fixed_user=指定人员, role=角色, dept_leader=部门主管, submitter_leader=提交人上级",
    )
    ref_id = Column(Integer, comment="关联ID（用户ID/角色ID）")

    flow_node = relationship("WfFlowNode", back_populates="approvers")


class WfFlowTransition(Base):
    __tablename__ = "wf_flow_transition"
    __table_args__ = {"mysql_comment": "工作流流转条件表"}

    id = Column(Integer, primary_key=True, autoincrement=True, comment="主键ID")
    from_node_id = Column(
        Integer,
        ForeignKey("wf_flow_node.id", ondelete="CASCADE"),
        nullable=False,
        comment="起始节点ID",
    )
    to_node_id = Column(
        Integer,
        ForeignKey("wf_flow_node.id", ondelete="CASCADE"),
        nullable=False,
        comment="目标节点ID",
    )
    condition_expr = Column(JSON, comment="流转条件JSON")
    created_at = Column(DateTime, default=datetime.utcnow, nullable=False, comment="创建时间")

    from_node = relationship("WfFlowNode", foreign_keys=[from_node_id], back_populates="transitions_from")
    to_node = relationship("WfFlowNode", foreign_keys=[to_node_id], back_populates="transitions_to")