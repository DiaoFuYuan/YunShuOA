from __future__ import annotations

import asyncio
import os
from datetime import datetime, timedelta
from typing import Iterable, List, Tuple

from sqlalchemy.orm import Session

from ..core.database import SharedSessionLocal as SessionLocal
from ..models.chat_message import ChatMessage
from ..models.chat_operation_log import ChatOperationLog
from ..models.chat_session import ChatSession


def _chunked(values: List[int], size: int) -> Iterable[List[int]]:
    for i in range(0, len(values), size):
        yield values[i : i + size]


def cleanup_expired_messages(
    db: Session,
    *,
    retention_days: int,
    batch_size: int = 1000,
    delete_chunk_size: int = 500,
) -> int:
    retention_days = int(retention_days)
    if retention_days <= 0:
        return 0

    cutoff = datetime.utcnow() - timedelta(days=retention_days)

    rows = (
        db.query(ChatMessage.id, ChatMessage.conversation_id, ChatMessage.receiver_id)
        .filter(ChatMessage.created_at < cutoff)
        .order_by(ChatMessage.created_at.asc(), ChatMessage.id.asc())
        .limit(int(batch_size))
        .all()
    )
    if not rows:
        return 0

    message_ids = [int(r[0]) for r in rows]
    affected_pairs: List[Tuple[int, int]] = [
        (int(r[1]), int(r[2])) for r in rows if r[1] is not None and r[2] is not None
    ]

    for ids in _chunked(message_ids, int(delete_chunk_size)):
        (
            db.query(ChatOperationLog)
            .filter(ChatOperationLog.message_id.in_(ids))
            .delete(synchronize_session=False)
        )

    for ids in _chunked(message_ids, int(delete_chunk_size)):
        (
            db.query(ChatSession)
            .filter(ChatSession.last_message_id.in_(ids))
            .update(
                {"last_message_id": None, "last_message_preview": None},
                synchronize_session=False,
            )
        )

    for ids in _chunked(message_ids, int(delete_chunk_size)):
        (
            db.query(ChatMessage)
            .filter(ChatMessage.id.in_(ids))
            .delete(synchronize_session=False)
        )

    unique_pairs = sorted(set(affected_pairs))
    for conversation_id, user_id in unique_pairs:
        session = (
            db.query(ChatSession)
            .filter(
                ChatSession.conversation_id == int(conversation_id),
                ChatSession.user_id == int(user_id),
                ChatSession.del_flag == "0",
            )
            .first()
        )
        if not session:
            continue
        unread_count = (
            db.query(ChatMessage)
            .filter(
                ChatMessage.conversation_id == int(conversation_id),
                ChatMessage.receiver_id == int(user_id),
                ChatMessage.is_read.is_(False),
                ChatMessage.is_revoked.is_(False),
                ChatMessage.receiver_deleted.is_(False),
            )
            .count()
        )
        session.unread_count = int(unread_count or 0)
        db.add(session)

    return len(message_ids)


async def retention_loop() -> None:
    retention_days = int(os.getenv("CHAT_MESSAGE_RETENTION_DAYS") or 30)
    interval_seconds = int(os.getenv("CHAT_MESSAGE_RETENTION_INTERVAL_SECONDS") or (6 * 3600))
    batch_size = int(os.getenv("CHAT_MESSAGE_RETENTION_BATCH_SIZE") or 1000)

    while True:
        try:
            db = SessionLocal()
            try:
                total_deleted = 0
                while True:
                    deleted = cleanup_expired_messages(
                        db, retention_days=retention_days, batch_size=batch_size
                    )
                    if deleted <= 0:
                        break
                    total_deleted += deleted
                    db.commit()
                if total_deleted:
                    db.commit()
            except Exception:
                db.rollback()
            finally:
                db.close()
        except Exception:
            pass

        await asyncio.sleep(max(60, interval_seconds))

