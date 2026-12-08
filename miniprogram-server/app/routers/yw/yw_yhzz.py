"""
隐患整治追踪（yw_yhzz）API 路由
"""
import os
import secrets
import time
from typing import List

from fastapi import APIRouter, Depends, File, HTTPException, UploadFile
from fastapi.responses import FileResponse, JSONResponse
from sqlalchemy.orm import Session

from ...core.database import get_biz_db as get_db
from ...models.user import User
from ...schemas.yw.yw_yhzz import YwYhzz as YwYhzzSchema
from ...schemas.yw.yw_yhzz import YwYhzzCreate, YwYhzzUpdate
from ...services.auth_service import get_current_user
from ...services.yw.yw_yhzz_service import (
    create_yhzz as create_yhzz_item,
    delete_yhzz as delete_yhzz_item,
    get_yhzz as get_yhzz_item,
    list_yhzz as list_yhzz_items,
    update_yhzz as update_yhzz_item,
)

YHZZ_IMAGE_DIR = "/opt/yunshuoa/xcx_data/yw/yhzz"
ALLOWED_IMAGE_TYPES = {"image/jpeg", "image/png", "image/webp"}

router = APIRouter(
    prefix="/yw_yhzz",
    tags=["yw_yhzz"],
    responses={404: {"description": "Not found"}},
)


@router.get("/", response_model=List[YwYhzzSchema], response_model_by_alias=False)
def read_yhzz_list(
    skip: int = 0,
    limit: int = 100,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    return list_yhzz_items(db, skip=skip, limit=limit)


@router.get("/{yhzz_id}", response_model=YwYhzzSchema, response_model_by_alias=False)
def read_yhzz(
    yhzz_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    row = get_yhzz_item(db, yhzz_id)
    if row is None:
        raise HTTPException(status_code=404, detail="隐患整治记录不存在")
    return row


@router.post("/", response_model=YwYhzzSchema, response_model_by_alias=False)
def create_yhzz(
    payload: YwYhzzCreate,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    try:
        return create_yhzz_item(db, payload.model_dump(exclude_unset=True))
    except Exception:
        db.rollback()
        raise HTTPException(status_code=400, detail="隐患整治记录创建失败")


@router.put("/{yhzz_id}", response_model=YwYhzzSchema, response_model_by_alias=False)
def update_yhzz(
    yhzz_id: int,
    payload: YwYhzzUpdate,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    try:
        row = update_yhzz_item(db, yhzz_id, payload.model_dump(exclude_unset=True))
    except Exception:
        db.rollback()
        raise HTTPException(status_code=400, detail="隐患整治记录更新失败")
    if row is None:
        raise HTTPException(status_code=404, detail="隐患整治记录不存在")
    return row


@router.delete("/{yhzz_id}", response_model_by_alias=False)
def delete_yhzz(
    yhzz_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    ok = delete_yhzz_item(db, yhzz_id)
    if not ok:
        raise HTTPException(status_code=404, detail="隐患整治记录不存在")
    return {"deleted": True, "id": yhzz_id}


@router.post("/uploadImage")
def upload_yhzz_image(
    file: UploadFile = File(...),
    current_user: User = Depends(get_current_user),
):
    """上传现场打卡图片，自动压缩至2MB以内"""
    if file.content_type not in ALLOWED_IMAGE_TYPES:
        return JSONResponse(
            status_code=400,
            content={"detail": "仅支持 JPG/PNG/WebP 格式图片"},
        )

    raw_bytes = file.file.read()
    if len(raw_bytes) == 0:
        return JSONResponse(status_code=400, content={"detail": "上传文件为空"})

    # 服务端压缩
    try:
        from PIL import Image
        import io as _io

        img = Image.open(_io.BytesIO(raw_bytes))
        w, h = img.size
        max_dim = 2048
        if max(w, h) > max_dim:
            ratio = max_dim / max(w, h)
            img = img.resize((int(w * ratio), int(h * ratio)), Image.LANCZOS)

        if img.mode in ('RGBA', 'P', 'LA'):
            bg = Image.new('RGB', img.size, (255, 255, 255))
            if img.mode == 'P':
                img = img.convert('RGBA')
            bg.paste(img, mask=img.split()[-1] if img.mode == 'RGBA' else None)
            img = bg

        for quality in (85, 70, 50):
            buf = _io.BytesIO()
            img.save(buf, format='JPEG', quality=quality, optimize=True)
            compressed = buf.getvalue()
            if len(compressed) <= 2 * 1024 * 1024:
                break
    except Exception:
        compressed = raw_bytes

    os.makedirs(YHZZ_IMAGE_DIR, exist_ok=True)
    ext = "jpg"
    filename = f"{int(time.time())}_{secrets.token_hex(6)}.{ext}"
    filepath = os.path.join(YHZZ_IMAGE_DIR, filename)
    with open(filepath, "wb") as f:
        f.write(compressed)

    url = f"/xcx_data/yw/yhzz/{filename}"
    return {"url": url, "filename": filename}


@router.get("/images/{filename}")
def get_yhzz_image(
    filename: str,
    current_user: User = Depends(get_current_user),
):
    """查看现场打卡图片（鉴权）"""
    import re
    safe_name = re.sub(r'[^a-zA-Z0-9_.-]', '', filename)
    filepath = os.path.join(YHZZ_IMAGE_DIR, safe_name)
    if not os.path.isfile(filepath):
        raise HTTPException(status_code=404, detail="图片不存在")
    return FileResponse(filepath)
