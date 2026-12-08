from __future__ import annotations

import os
import secrets
import time
from datetime import date
from typing import Any, Dict, List, Optional

from fastapi import HTTPException, UploadFile
from sqlalchemy.orm import Session

from ..models.yw_bgwh import YwBgwh as YwBgwhModel


BGWH_IMG_DIR = "/root/diaofuyuan/backend/Dash-FastAPI-Admin-master/data/bgwh/imgs"
BGWH_VIDEO_DIR = "/root/diaofuyuan/backend/Dash-FastAPI-Admin-master/data/bgwh/video"
BGWH_IMG_URL_PREFIX = "/data/bgwh/imgs"
BGWH_VIDEO_URL_PREFIX = "/data/bgwh/video"


def ensure_bgwh_storage_dirs() -> None:
    os.makedirs(BGWH_IMG_DIR, exist_ok=True)
    os.makedirs(BGWH_VIDEO_DIR, exist_ok=True)


def _normalize_report_date(value: Any) -> date:
    if isinstance(value, date):
        return value
    raise HTTPException(status_code=400, detail="Invalid report_date")


def list_bgwh(
    db: Session, user_id: int, skip: int = 0, limit: int = 100
) -> List[YwBgwhModel]:
    return (
        db.query(YwBgwhModel)
        .filter(YwBgwhModel.user_id == user_id)
        .order_by(YwBgwhModel.id.desc())
        .offset(skip)
        .limit(limit)
        .all()
    )


def get_bgwh(db: Session, user_id: int, row_id: int) -> Optional[YwBgwhModel]:
    return (
        db.query(YwBgwhModel)
        .filter(YwBgwhModel.user_id == user_id, YwBgwhModel.id == row_id)
        .first()
    )


def create_bgwh(db: Session, user_id: int, payload: Dict[str, Any]) -> YwBgwhModel:
    if "report_date" in payload:
        payload["report_date"] = _normalize_report_date(payload["report_date"])
    row = YwBgwhModel(user_id=user_id, **payload)
    db.add(row)
    db.commit()
    db.refresh(row)
    return row


def update_bgwh(
    db: Session, user_id: int, row_id: int, payload: Dict[str, Any]
) -> Optional[YwBgwhModel]:
    row = get_bgwh(db, user_id, row_id)
    if row is None:
        return None
    if "report_date" in payload and payload["report_date"] is not None:
        payload["report_date"] = _normalize_report_date(payload["report_date"])
    for key, value in payload.items():
        setattr(row, key, value)
    db.add(row)
    db.commit()
    db.refresh(row)
    return row


def delete_bgwh(db: Session, user_id: int, row_id: int) -> bool:
    row = get_bgwh(db, user_id, row_id)
    if row is None:
        return False
    db.delete(row)
    db.commit()
    return True


def _ext_for_image(content_type: str) -> str:
    if content_type == "image/jpeg":
        return ".jpg"
    if content_type == "image/png":
        return ".png"
    if content_type == "image/webp":
        return ".webp"
    if content_type == "image/gif":
        return ".gif"
    return ""


def _ext_for_video(content_type: str) -> str:
    if content_type == "video/mp4":
        return ".mp4"
    if content_type == "video/quicktime":
        return ".mov"
    if content_type == "video/x-msvideo":
        return ".avi"
    if content_type == "video/x-matroska":
        return ".mkv"
    return ""


async def store_bgwh_image(file: UploadFile) -> str:
    if not file or not file.filename:
        raise HTTPException(status_code=400, detail="Missing image file")
    content_type = (file.content_type or "").lower()
    if not content_type.startswith("image/"):
        raise HTTPException(status_code=400, detail="Invalid image type")
    ensure_bgwh_storage_dirs()
    ext = os.path.splitext(file.filename)[1].lower() or _ext_for_image(content_type)
    if not ext:
        raise HTTPException(status_code=400, detail="Unsupported image type")
    filename = f"{int(time.time())}_{secrets.token_hex(6)}{ext}"
    file_path = os.path.join(BGWH_IMG_DIR, filename)
    data = await file.read()
    if not data:
        raise HTTPException(status_code=400, detail="Empty image file")
    with open(file_path, "wb") as target:
        target.write(data)
    return f"{BGWH_IMG_URL_PREFIX}/{filename}"


async def store_bgwh_video(file: UploadFile) -> str:
    if not file or not file.filename:
        raise HTTPException(status_code=400, detail="Missing video file")
    content_type = (file.content_type or "").lower()
    if not content_type.startswith("video/"):
        raise HTTPException(status_code=400, detail="Invalid video type")
    ensure_bgwh_storage_dirs()
    ext = os.path.splitext(file.filename)[1].lower() or _ext_for_video(content_type)
    if not ext:
        raise HTTPException(status_code=400, detail="Unsupported video type")
    filename = f"{int(time.time())}_{secrets.token_hex(6)}{ext}"
    file_path = os.path.join(BGWH_VIDEO_DIR, filename)
    data = await file.read()
    if not data:
        raise HTTPException(status_code=400, detail="Empty video file")
    with open(file_path, "wb") as target:
        target.write(data)
    return f"{BGWH_VIDEO_URL_PREFIX}/{filename}"
