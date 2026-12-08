from datetime import datetime

from sqlalchemy import BigInteger, Column, DateTime, ForeignKey, Integer, UniqueConstraint

from ..core.database import SharedBase as Base


class ChatConversation(Base):
    __tablename__ = "wx_chat_conversations"
    __table_args__ = (
        UniqueConstraint("user_a_id", "user_b_id", name="uq_chat_conversation_pair"),
    )

    id = Column(Integer, primary_key=True, index=True)
    user_a_id = Column(
        BigInteger, ForeignKey("sys_user.user_id"), index=True, nullable=False
    )
    user_b_id = Column(
        BigInteger, ForeignKey("sys_user.user_id"), index=True, nullable=False
    )
    created_at = Column(DateTime, default=datetime.utcnow, nullable=False)
