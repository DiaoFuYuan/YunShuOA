from datetime import datetime

from sqlalchemy import Boolean, Column, DateTime, Enum, ForeignKey, Integer, JSON, String, Text, text
from sqlalchemy.orm import relationship

from config.database import WorkflowBase as Base
from config.db_schema import WORKFLOW_DB_SCHEMA, bind_table_schema


class WfFlowDefinition(Base):
    __tablename__ = 'wf_flow_definition'
    __table_args__ = {'mysql_comment': '工作流流程定义表'}

    id = Column(Integer, primary_key=True, autoincrement=True, comment='主键ID')
    name = Column(String(100), nullable=False, comment='流程名称')
    biz_type = Column(String(50), nullable=False, comment='业务类型标识')
    biz_module = Column(String(50), nullable=False, comment='业务模块名')
    version = Column(Integer, default=1, comment='版本号')
    is_active = Column(Boolean, default=True, comment='是否启用')
    description = Column(Text, comment='流程描述')
    created_by = Column(Integer, comment='创建人ID')
    created_at = Column(DateTime, default=datetime.utcnow, nullable=False, comment='创建时间')
    updated_at = Column(DateTime, default=datetime.utcnow, onupdate=datetime.utcnow, nullable=False, comment='更新时间')

    nodes = relationship('WfFlowNode', back_populates='flow_definition', cascade='all, delete-orphan')


class WfFlowNode(Base):
    __tablename__ = 'wf_flow_node'
    __table_args__ = {'mysql_comment': '工作流节点定义表'}

    id = Column(Integer, primary_key=True, autoincrement=True, comment='主键ID')
    flow_definition_id = Column(Integer, ForeignKey('wf_flow_definition.id', ondelete='CASCADE'), nullable=False, comment='流程定义ID')
    name = Column(String(100), nullable=False, comment='节点名称')
    node_type = Column(Enum('start', 'approve', 'cc', 'end', name='node_type_enum'), nullable=False, comment='节点类型: start=发起, approve=审批, cc=抄送, end=结束')
    sort_order = Column(Integer, default=0, comment='节点排序')
    approval_mode = Column(Enum('OR', 'AND', 'SEQUENCE', name='approval_mode_enum'), default='OR', comment='审批模式: OR=或签, AND=会签, SEQUENCE=依次审批')
    timeout_hours = Column(Integer, comment='超时小时数')
    reject_to_node_id = Column(Integer, comment='驳回跳转节点ID')
    condition_expr = Column(JSON, comment='条件表达式JSON')
    pos_x = Column(Integer, default=0, comment='画布X坐标')
    pos_y = Column(Integer, default=0, comment='画布Y坐标')
    created_at = Column(DateTime, default=datetime.utcnow, nullable=False, comment='创建时间')

    flow_definition = relationship('WfFlowDefinition', back_populates='nodes')
    approvers = relationship('WfFlowNodeApprover', back_populates='flow_node', cascade='all, delete-orphan')


class WfFlowNodeApprover(Base):
    __tablename__ = 'wf_flow_node_approver'
    __table_args__ = {'mysql_comment': '工作流节点审批人配置表'}

    id = Column(Integer, primary_key=True, autoincrement=True, comment='主键ID')
    flow_node_id = Column(Integer, ForeignKey('wf_flow_node.id', ondelete='CASCADE'), nullable=False, comment='节点ID')
    approver_type = Column(Enum('fixed_user', 'role', 'dept_leader', 'submitter_leader', name='approver_type_enum'), nullable=False, comment='审批人类型: fixed_user=指定人员, role=角色, dept_leader=部门主管, submitter_leader=提交人上级')
    ref_id = Column(Integer, comment='关联ID（用户ID/角色ID）')

    flow_node = relationship('WfFlowNode', back_populates='approvers')


class WfFlowTransition(Base):
    __tablename__ = 'wf_flow_transition'
    __table_args__ = {'mysql_comment': '工作流流转条件表'}

    id = Column(Integer, primary_key=True, autoincrement=True, comment='主键ID')
    from_node_id = Column(Integer, ForeignKey('wf_flow_node.id', ondelete='CASCADE'), nullable=False, comment='起始节点ID')
    to_node_id = Column(Integer, ForeignKey('wf_flow_node.id', ondelete='CASCADE'), nullable=False, comment='目标节点ID')
    condition_expr = Column(JSON, comment='条件表达式JSON')
    sort_order = Column(Integer, default=0, comment='排序')
    created_at = Column(DateTime, default=datetime.utcnow, nullable=False, comment='创建时间')


class WfInstance(Base):
    __tablename__ = 'wf_instance'
    __table_args__ = {'mysql_comment': '工作流实例表'}

    id = Column(Integer, primary_key=True, autoincrement=True, comment='主键ID')
    flow_definition_id = Column(Integer, ForeignKey('wf_flow_definition.id', ondelete='CASCADE'), nullable=False, comment='流程定义ID')
    biz_type = Column(String(50), nullable=False, comment='业务类型')
    biz_id = Column(String(100), nullable=False, comment='业务记录ID')
    biz_data = Column(JSON, comment='业务数据快照')
    title = Column(String(200), comment='流程标题')
    status = Column(Enum('running', 'approved', 'rejected', 'cancelled', name='instance_status_enum'), default='running', comment='流程状态')
    current_node_id = Column(Integer, comment='当前节点ID')
    submitter_id = Column(Integer, nullable=False, comment='提交人ID')
    submitted_at = Column(DateTime, default=datetime.utcnow, nullable=False, comment='提交时间')
    completed_at = Column(DateTime, comment='完成时间')
    created_at = Column(DateTime, default=datetime.utcnow, nullable=False, comment='创建时间')
    updated_at = Column(DateTime, default=datetime.utcnow, onupdate=datetime.utcnow, nullable=False, comment='更新时间')

    nodes = relationship('WfInstanceNode', back_populates='instance', cascade='all, delete-orphan')
    logs = relationship('WfInstanceLog', back_populates='instance', cascade='all, delete-orphan')


class WfInstanceNode(Base):
    __tablename__ = 'wf_instance_node'
    __table_args__ = {'mysql_comment': '工作流实例节点表'}

    id = Column(Integer, primary_key=True, autoincrement=True, comment='主键ID')
    instance_id = Column(Integer, ForeignKey('wf_instance.id', ondelete='CASCADE'), nullable=False, comment='实例ID')
    flow_node_id = Column(Integer, ForeignKey('wf_flow_node.id', ondelete='CASCADE'), nullable=False, comment='节点定义ID')
    status = Column(Enum('pending', 'approved', 'rejected', 'skipped', name='instance_node_status_enum'), default='pending', comment='节点状态')
    approver_user_id = Column(Integer, comment='审批人ID')
    approved_at = Column(DateTime, comment='审批时间')
    comment = Column(Text, comment='审批意见')
    created_at = Column(DateTime, default=datetime.utcnow, nullable=False, comment='创建时间')

    instance = relationship('WfInstance', back_populates='nodes')


class WfInstanceLog(Base):
    __tablename__ = 'wf_instance_log'
    __table_args__ = {'mysql_comment': '工作流操作日志表'}

    id = Column(Integer, primary_key=True, autoincrement=True, comment='主键ID')
    instance_id = Column(Integer, ForeignKey('wf_instance.id', ondelete='CASCADE'), nullable=False, comment='实例ID')
    instance_node_id = Column(Integer, comment='操作节点ID')
    operator_id = Column(Integer, nullable=False, comment='操作人ID')
    action = Column(Enum('submit', 'approve', 'reject', 'return', 'cc', 'cancel', name='log_action_enum'), nullable=False, comment='操作类型')
    comment = Column(Text, comment='操作意见')
    attachments = Column(JSON, comment='附件')
    created_at = Column(DateTime, default=datetime.utcnow, nullable=False, comment='操作时间')

    instance = relationship('WfInstance', back_populates='logs')


class WfTodo(Base):
    __tablename__ = 'wf_todo'
    __table_args__ = {'mysql_comment': '工作流待办表'}

    id = Column(Integer, primary_key=True, autoincrement=True, comment='主键ID')
    instance_id = Column(Integer, ForeignKey('wf_instance.id', ondelete='CASCADE'), nullable=False, comment='实例ID')
    instance_node_id = Column(Integer, ForeignKey('wf_instance_node.id', ondelete='CASCADE'), nullable=False, comment='实例节点ID')
    user_id = Column(Integer, nullable=False, index=True, comment='待办人ID')
    biz_type = Column(String(50), nullable=False, comment='业务类型')
    biz_id = Column(String(100), nullable=False, comment='业务ID')
    title = Column(String(200), comment='待办标题')
    status = Column(Enum('pending', 'processed', name='todo_status_enum'), default='pending', comment='待办状态')
    created_at = Column(DateTime, default=datetime.utcnow, nullable=False, comment='创建时间')
    processed_at = Column(DateTime, comment='处理时间')


bind_table_schema(WfFlowDefinition, WORKFLOW_DB_SCHEMA)
bind_table_schema(WfFlowNode, WORKFLOW_DB_SCHEMA)
bind_table_schema(WfFlowNodeApprover, WORKFLOW_DB_SCHEMA)
bind_table_schema(WfFlowTransition, WORKFLOW_DB_SCHEMA)
bind_table_schema(WfInstance, WORKFLOW_DB_SCHEMA)
bind_table_schema(WfInstanceNode, WORKFLOW_DB_SCHEMA)
bind_table_schema(WfInstanceLog, WORKFLOW_DB_SCHEMA)
bind_table_schema(WfTodo, WORKFLOW_DB_SCHEMA)
