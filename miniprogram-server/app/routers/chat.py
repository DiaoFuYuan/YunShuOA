from datetime import datetime
from typing import Optional

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.orm import Session

from ..core.database import get_shared_db as get_db
from ..models.user import User
from ..schemas.chat import (
    MessageRevokeRequest,
    MessageSendRequest,
    MessagesPageResponse,
    SessionsPageResponse,
)
from ..services.auth_service import get_current_user
from ..services.message_service import list_messages, revoke_message, send_message, soft_delete_message
from ..services.session_service import get_or_create_session, list_sessions, soft_delete_session


router = APIRouter(prefix="/chat", tags=["chat"])


@router.post("/messages", response_model=dict)
async def post_message(
    payload: MessageSendRequest,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    return await send_message(db, current_user, payload.to_user_id, payload.content)


@router.get("/messages", response_model=MessagesPageResponse)
async def get_messages(
    session_id: Optional[int] = None,
    peer_id: Optional[int] = None,
    page: int = 1,
    size: int = 20,
    start_time: Optional[datetime] = None,
    end_time: Optional[datetime] = None,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    data = await list_messages(
        db,
        current_user,
        session_id=session_id,
        peer_id=peer_id,
        page=page,
        size=size,
        start_time=start_time,
        end_time=end_time,
    )
    return MessagesPageResponse(**data)


@router.post("/messages/{message_id}/revoke")
async def post_revoke_message(
    message_id: int,
    payload: MessageRevokeRequest,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    await revoke_message(db, current_user, message_id, payload.reason)
    return {"success": True}


@router.delete("/messages/{message_id}")
async def delete_message(
    message_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    await soft_delete_message(db, current_user, message_id)
    return {"success": True}


@router.get("/sessions", response_model=SessionsPageResponse)
async def get_sessions(
    page: int = 1,
    size: int = 20,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    data = await list_sessions(db, int(current_user.id), page=page, size=size)
    return SessionsPageResponse(**data)


@router.post("/sessions/{peer_id}", response_model=dict)
async def post_session(
    peer_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    peer = db.query(User).filter(User.id == int(peer_id), User.del_flag == "0").first()
    if not peer:
        raise HTTPException(status_code=404, detail="Peer not found")
    session = get_or_create_session(db, int(current_user.id), int(peer_id))
    db.commit()
    return {"id": int(session.id)}


@router.delete("/sessions/{session_id}", response_model=dict)
async def delete_session(
    session_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    soft_delete_session(db, int(current_user.id), int(session_id))
    db.commit()
    return {"success": True}
