from sqlalchemy import Column, DateTime, Integer, String, ForeignKey, text
from sqlalchemy.orm import relationship

from ...core.database import BizBase as Base


class JkSjxsOperator(Base):
    __tablename__ = "jk_sjxs_operator"

    id = Column(Integer, primary_key=True, index=True, autoincrement=True, comment="主键ID")
    sjxs_id = Column(Integer, ForeignKey("jk_sjxs.id", ondelete="CASCADE"), nullable=False, index=True, comment="商机ID")
    operator_type = Column(String(20), nullable=False, comment="运营商类型: telecom/unicom/guangdian/other")
    operator_name = Column(String(100), nullable=True, comment="运营商名称(仅other类型必填)")
    create_time = Column(DateTime, nullable=True, server_default=text("CURRENT_TIMESTAMP"), comment="创建时间")
    update_time = Column(
        DateTime,
        nullable=True,
        server_default=text("CURRENT_TIMESTAMP"),
        server_onupdate=text("CURRENT_TIMESTAMP"),
        comment="更新时间",
    )

    businesses = relationship("JkSjxsBusiness", backref="operator", cascade="all, delete-orphan", lazy="selectin")
