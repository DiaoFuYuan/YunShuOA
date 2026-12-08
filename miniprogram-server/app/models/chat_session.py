from datetime import datetime

from sqlalchemy import BigInteger, Column, DateTime, ForeignKey, Integer, String, UniqueConstraint

from ..core.database import SharedBase as Base


class ChatSession(Base):
    __tablename__ = "wx_chat_sessions"
    __table_args__ = (UniqueConstraint("user_id", "peer_id", name="uq_chat_session_user_peer"),)

    id = Column(Integer, primary_key=True, index=True)
    user_id = Column(BigInteger, ForeignKey("sys_user.user_id"), index=True, nullable=False)
    peer_id = Column(BigInteger, ForeignKey("sys_user.user_id"), index=True, nullable=False)
    conversation_id = Column(
        Integer, ForeignKey("wx_chat_conversations.id"), index=True, nullable=False
    )

    last_message_id = Column(Integer, index=True, nullable=True)
    last_message_preview = Column(String(200), nullable=True)
    unread_count = Column(Integer, default=0, nullable=False)

    del_flag = Column(String(1), default="0", nullable=False)
    created_at = Column(DateTime, default=datetime.utcnow, nullable=False)
    updated_at = Column(
        DateTime, default=datetime.utcnow, onupdate=datetime.utcnow, nullable=False
    )
