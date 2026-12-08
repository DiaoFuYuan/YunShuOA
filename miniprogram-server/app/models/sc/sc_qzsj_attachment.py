"""
取证收集附件关联表（sc_qzsj_attachment）

小程序先调用文件服务上传附件拿到 ``file_id``，提交取证时以
``attachments: [{"file_id": "..."}]`` 引用，本表保存取证记录与附件的绑定关系。

- ``evidence_id`` → ``sc_qzsj.id``
- ``file_id``     → ``sc_collection_file.file_id``

同一 (evidence_id, file_id) 组合唯一；同时 file_id 单列唯一，
保证一个附件只能绑定到一条取证记录。
"""
from sqlalchemy import Column, DateTime, Index, Integer, String, UniqueConstraint, text

from ...core.database import BizBase as Base


class ScQzsjAttachment(Base):
    """取证收集附件关联表"""

    __tablename__ = "sc_qzsj_attachment"
    __table_args__ = (
        UniqueConstraint(
            "evidence_id", "file_id", name="uk_sc_qzsj_attachment_evidence_file"
        ),
        Index("ix_sc_qzsj_attachment_file", "file_id", unique=True),
    )

    id = Column(Integer, primary_key=True, index=True, autoincrement=True, comment="主键ID")
    evidence_id = Column(
        Integer, nullable=False, index=True, comment="取证记录ID（sc_qzsj.id）"
    )
    file_id = Column(
        String(36), nullable=False, comment="附件ID（sc_collection_file.file_id）"
    )
    created_at = Column(
        DateTime, nullable=True, server_default=text("CURRENT_TIMESTAMP"),
        comment="绑定时间",
    )
