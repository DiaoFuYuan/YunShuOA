from datetime import datetime

from sqlalchemy import (
    Boolean,
    Column,
    DateTime,
    ForeignKey,
    Integer,
    String,
    Text,
)
from sqlalchemy.orm import relationship

from ..core.database import WorkflowBase as Base


class WfBizBinding(Base):
    """业务流程绑定表 - 记录哪个业务类型使用哪个流程定义"""

    __tablename__ = "wf_biz_binding"
    __table_args__ = {"mysql_comment": "业务流程绑定表"}

    id = Column(Integer, primary_key=True, autoincrement=True, comment="主键ID")
    biz_type = Column(String(50), nullable=False, comment="业务类型标识（如: jk_sjxs, jk_workflow）")
    flow_definition_id = Column(
        Integer,
        ForeignKey("wf_flow_definition.id", ondelete="CASCADE"),
        nullable=False,
        comment="流程定义ID",
    )
    is_active = Column(Boolean, default=True, comment="是否启用")
    description = Column(Text, comment="绑定说明")
    created_at = Column(DateTime, default=datetime.utcnow, nullable=False, comment="创建时间")
    updated_at = Column(
        DateTime, default=datetime.utcnow, onupdate=datetime.utcnow, nullable=False, comment="更新时间"
    )

    flow_definition = relationship("WfFlowDefinition", backref="biz_bindings")


class WfInstance(Base):
    """流程实例表 - 记录每条业务记录的审核状态"""

    __tablename__ = "wf_instance"
    __table_args__ = {"mysql_comment": "流程实例表"}

    id = Column(Integer, primary_key=True, autoincrement=True, comment="主键ID")
    flow_definition_id = Column(
        Integer,
        ForeignKey("wf_flow_definition.id", ondelete="CASCADE"),
        nullable=False,
        comment="流程定义ID",
    )
    biz_type = Column(String(50), nullable=False, comment="业务类型标识")
    biz_id = Column(Integer, nullable=False, comment="业务记录ID")
    title = Column(String(200), comment="流程标题（如：工单号）")
    submitter_id = Column(Integer, nullable=False, comment="提交人ID")
    current_node_id = Column(
        Integer,
        ForeignKey("wf_flow_node.id", ondelete="SET NULL"),
        comment="当前节点ID",
    )
    status = Column(
        String(20),
        default="pending",
        comment="流程状态: pending=进行中, approved=已通过, rejected=已拒绝, cancelled=已取消",
    )
    created_at = Column(DateTime, default=datetime.utcnow, nullable=False, comment="创建时间")
    updated_at = Column(
        DateTime, default=datetime.utcnow, onupdate=datetime.utcnow, nullable=False, comment="更新时间"
    )

    flow_definition = relationship("WfFlowDefinition", backref="instances")
    current_node = relationship("WfFlowNode", backref="current_instances")
    records = relationship("WfInstanceRecord", back_populates="instance", cascade="all, delete-orphan")


class WfInstanceRecord(Base):
    """流程实例记录表 - 记录每一步的审核操作"""

    __tablename__ = "wf_instance_record"
    __table_args__ = {"mysql_comment": "流程实例记录表"}

    id = Column(Integer, primary_key=True, autoincrement=True, comment="主键ID")
    instance_id = Column(
        Integer,
        ForeignKey("wf_instance.id", ondelete="CASCADE"),
        nullable=False,
        comment="流程实例ID",
    )
    node_id = Column(
        Integer,
        ForeignKey("wf_flow_node.id", ondelete="CASCADE"),
        nullable=False,
        comment="节点ID",
    )
    approver_id = Column(Integer, nullable=False, comment="审批人ID")
    action = Column(
        String(20),
        nullable=False,
        comment="审批动作: approve=通过, reject=驳回, delegate=转办, cc=抄送",
    )
    comment = Column(Text, comment="审批意见")
    created_at = Column(DateTime, default=datetime.utcnow, nullable=False, comment="创建时间")

    instance = relationship("WfInstance", back_populates="records")
    node = relationship("WfFlowNode", backref="instance_records")
