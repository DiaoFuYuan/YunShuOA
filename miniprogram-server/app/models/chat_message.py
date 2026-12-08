from datetime import datetime

from sqlalchemy import BigInteger, Boolean, Column, DateTime, ForeignKey, Integer, Text

from ..core.database import SharedBase as Base


class ChatMessage(Base):
    __tablename__ = "wx_chat_messages"

    id = Column(Integer, primary_key=True, index=True)
    conversation_id = Column(
        Integer, ForeignKey("wx_chat_conversations.id"), index=True, nullable=False
    )

    sender_id = Column(
        BigInteger, ForeignKey("sys_user.user_id"), index=True, nullable=False
    )
    receiver_id = Column(
        BigInteger, ForeignKey("sys_user.user_id"), index=True, nullable=False
    )

    content = Column(Text, nullable=False)
    masked_content = Column(Text, nullable=True)
    is_sensitive = Column(Boolean, default=False, nullable=False)
    receiver_visible = Column(Boolean, default=True, nullable=False)

    is_read = Column(Boolean, default=False, index=True, nullable=False)
    read_at = Column(DateTime, nullable=True)

    is_revoked = Column(Boolean, default=False, index=True, nullable=False)
    revoked_at = Column(DateTime, nullable=True)

    sender_deleted = Column(Boolean, default=False, nullable=False)
    receiver_deleted = Column(Boolean, default=False, nullable=False)

    archived = Column(Boolean, default=False, index=True, nullable=False)
    created_at = Column(DateTime, default=datetime.utcnow, index=True, nullable=False)
