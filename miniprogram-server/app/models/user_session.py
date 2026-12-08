from datetime import datetime
from sqlalchemy import Column, DateTime, ForeignKey, Integer, String, Boolean, Text

from ..core.database import SharedBase as Base


class UserSession(Base):
    __tablename__ = "sys_user_sessions"

    id = Column(Integer, primary_key=True, index=True)
    user_id = Column(
        Integer, ForeignKey("sys_user.user_id"), index=True, nullable=False
    )

    token = Column(String(255), nullable=False)

    # 存储 Refresh Token 的哈希值 (sha256)
    refresh_token_hash = Column(String(64), unique=True, index=True, nullable=False)

    # 会话元数据
    device_id = Column(String(100), index=True, nullable=True)
    user_agent = Column(Text, nullable=True)
    ip_address = Column(String(50), nullable=True)

    # 状态控制
    revoked = Column(Boolean, default=False, nullable=False)
    # 安全：记录吊销时间与原因，用于审计追溯
    revoked_at = Column(DateTime, nullable=True, comment="吊销时间")
    revoked_reason = Column(String(100), nullable=True, comment="吊销原因")

    # 时间戳
    issued_at = Column(DateTime, default=datetime.utcnow, nullable=False)
    expires_at = Column(DateTime, index=True, nullable=False)
    last_used_at = Column(
        DateTime, default=datetime.utcnow, onupdate=datetime.utcnow, nullable=False
    )
    created_at = Column(DateTime, default=datetime.utcnow, nullable=False)
