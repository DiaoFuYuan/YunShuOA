from sqlalchemy import Boolean, Column, DateTime, ForeignKey, Integer, String, Text, text
from config.database import WorkflowBase as Base
from config.db_schema import WORKFLOW_DB_SCHEMA, bind_table_schema


class WfBizBinding(Base):
    """
    业务流程绑定表
    """

    __tablename__ = 'wf_biz_binding'

    id = Column(Integer, primary_key=True, index=True, autoincrement=True, comment='主键ID')
    biz_type = Column(String(50), nullable=False, comment='业务类型标识（如: jk_sjxs, jk_workflow）')
    flow_definition_id = Column(Integer, ForeignKey('wf_flow_definition.id', ondelete='CASCADE'), nullable=False, comment='流程定义ID')
    is_active = Column(Boolean, default=True, comment='是否启用')
    description = Column(Text, nullable=True, comment='绑定说明')
    created_at = Column(DateTime, nullable=True, server_default=text('CURRENT_TIMESTAMP'), comment='创建时间')
    updated_at = Column(
        DateTime,
        nullable=True,
        server_default=text('CURRENT_TIMESTAMP'),
        server_onupdate=text('CURRENT_TIMESTAMP'),
        comment='更新时间',
    )


# 该绑定表与工作流定义表强关联，必须落在同一个 workflow schema 下，避免跨库外键与查询异常。
bind_table_schema(WfBizBinding, WORKFLOW_DB_SCHEMA)
