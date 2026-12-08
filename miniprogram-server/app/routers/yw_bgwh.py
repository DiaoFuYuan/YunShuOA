from typing import List

from fastapi import APIRouter, Depends, File, HTTPException, UploadFile
from sqlalchemy.orm import Session

from ..core.database import get_biz_db as get_db
from ..models.user import User
from ..schemas.yw_bgwh import YwBgwh as YwBgwhSchema
from ..schemas.yw_bgwh import YwBgwhCreate, YwBgwhUpdate
from ..services.auth_service import get_current_user
from ..services.yw_bgwh_service import (
    create_bgwh as create_bgwh_item,
    delete_bgwh as delete_bgwh_item,
    get_bgwh as get_bgwh_item,
    list_bgwh as list_bgwh_items,
    store_bgwh_image,
    store_bgwh_video,
    update_bgwh as update_bgwh_item,
)

router = APIRouter(
    prefix="/bgwh",
    tags=["bgwh"],
    responses={404: {"description": "Not found"}},
)


@router.get("/", response_model=List[YwBgwhSchema])
def list_bgwh(
    skip: int = 0,
    limit: int = 100,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    return list_bgwh_items(db, user_id=int(current_user.id), skip=skip, limit=limit)


@router.get("/{row_id}", response_model=YwBgwhSchema)
def get_bgwh(
    row_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    row = get_bgwh_item(db, user_id=int(current_user.id), row_id=row_id)
    if row is None:
        raise HTTPException(status_code=404, detail="bgwh not found")
    return row


@router.post("/", response_model=YwBgwhSchema)
def create_bgwh(
    payload: YwBgwhCreate,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    try:
        return create_bgwh_item(db, user_id=int(current_user.id), payload=payload.model_dump())
    except HTTPException:
        db.rollback()
        raise
    except Exception as e:
        db.rollback()
        raise HTTPException(status_code=400, detail=f"bgwh create failed: {str(e)}")


@router.put("/{row_id}", response_model=YwBgwhSchema)
def update_bgwh(
    row_id: int,
    payload: YwBgwhUpdate,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    try:
        row = update_bgwh_item(
            db,
            user_id=int(current_user.id),
            row_id=row_id,
            payload=payload.model_dump(exclude_unset=True),
        )
    except HTTPException:
        db.rollback()
        raise
    except Exception as e:
        db.rollback()
        raise HTTPException(status_code=400, detail=f"bgwh update failed: {str(e)}")
    if row is None:
        raise HTTPException(status_code=404, detail="bgwh not found")
    return row


@router.delete("/{row_id}")
def delete_bgwh(
    row_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    try:
        ok = delete_bgwh_item(db, user_id=int(current_user.id), row_id=row_id)
    except HTTPException:
        db.rollback()
        raise
    except Exception as e:
        db.rollback()
        raise HTTPException(status_code=400, detail=f"bgwh delete failed: {str(e)}")
    if not ok:
        raise HTTPException(status_code=404, detail="bgwh not found")
    return {"message": "bgwh deleted successfully"}


@router.post("/upload/image")
async def upload_bgwh_image(
    file: UploadFile = File(...),
    _user: User = Depends(get_current_user),
):
    url = await store_bgwh_image(file)
    return {"url": url}


@router.post("/upload/video")
async def upload_bgwh_video(
    file: UploadFile = File(...),
    _user: User = Depends(get_current_user),
):
    url = await store_bgwh_video(file)
    return {"url": url}
