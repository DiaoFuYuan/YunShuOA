from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.orm import Session
from typing import List
from ..core.database import get_shared_db as get_db
from ..schemas.notice import Notice as NoticeSchema
from ..services.notice_service import get_notice as get_notice_item
from ..services.notice_service import list_enabled_notices

router = APIRouter(
    prefix="/notices",
    tags=["notices"],
)


@router.get("/", response_model=List[NoticeSchema])
def get_notices(db: Session = Depends(get_db)):
    return list_enabled_notices(db)


@router.get("/{notice_id}", response_model=NoticeSchema)
def get_notice(notice_id: int, db: Session = Depends(get_db)):
    notice = get_notice_item(db, notice_id)
    if not notice:
        raise HTTPException(status_code=404, detail="Notice not found")
    return notice
