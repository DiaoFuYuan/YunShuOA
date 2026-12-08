"""
话费账单 OCR 识别结果 API 路由

提供：
  POST   /                保存 OCR 结果（含查重）
  GET    /                分页列表
  GET    /{row_id}        单条详情
  DELETE /{row_id}        删除记录（级联删除查重明细）
"""
from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy.orm import Session

from ...core.database import get_biz_db as get_db
from ...models.user import User
from ...schemas.sc.sc_ckxs_ocr import (
    OcrPageResponse,
    OcrSaveConflict,
    OcrSaveRequest,
    OcrViewResponse,
)
from ...services.auth_service import get_current_user
from ...services.sc.sc_ckxs_ocr.sc_ckxs_ocr_service import (
    delete_ocr_result,
    get_ocr_result,
    list_ocr_results,
    save_ocr_result,
)

router = APIRouter(
    prefix="/sc_ckxs_ocr",
    tags=["sc_ckxs_ocr"],
    responses={404: {"description": "Not found"}},
)


# ──────────────────────────────── 保存 ────────────────────────────────

@router.post("/", response_model=OcrViewResponse, response_model_by_alias=False)
def create_ocr_result(
    data: OcrSaveRequest,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """
    保存一次 OCR 识别结果。

    流程：
      1. 查重（任意号码已存在则 409 冲突）
      2. 事务写入 sc_ckxs_ocrdata + sc_ckxs_ocrcheck
      3. 返回视图完整结果
    """
    _ = current_user

    try:
        result = save_ocr_result(db, data)
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))

    # 冲突 → 409
    if isinstance(result, OcrSaveConflict):
        raise HTTPException(
            status_code=409,
            detail=result.model_dump(),
        )

    return result


# ──────────────────────────────── 查询 ────────────────────────────────

@router.get("/", response_model=OcrPageResponse, response_model_by_alias=False)
def read_list(
    keyword: str | None = Query(default=None, description="关键词(登录号/手机号/宽带账号)"),
    page_num: int = Query(default=1, ge=1, description="页码"),
    page_size: int = Query(default=20, ge=1, le=100, description="每页条数"),
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """分页查询 OCR 识别结果列表"""
    return list_ocr_results(
        db,
        page_num=page_num,
        page_size=page_size,
        keyword=keyword,
    )


@router.get("/{row_id}", response_model=OcrViewResponse, response_model_by_alias=False)
def read_item(
    row_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """根据 ID 获取单条 OCR 结果"""
    _ = current_user
    row = get_ocr_result(db, row_id)
    if row is None:
        raise HTTPException(status_code=404, detail="记录不存在")
    return row


# ──────────────────────────────── 删除 ────────────────────────────────

@router.delete("/{row_id}")
def delete_item(
    row_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """
    删除 OCR 识别结果。

    外键 ON DELETE CASCADE 配置下，删除主表记录会自动级联删除
    sc_ckxs_ocrcheck 中所有关联的查重明细。
    """
    _ = current_user
    try:
        ok = delete_ocr_result(db, row_id)
    except Exception as e:
        db.rollback()
        raise HTTPException(status_code=400, detail=f"删除失败: {str(e)}")
    if not ok:
        raise HTTPException(status_code=404, detail="记录不存在")
    return {"message": "删除成功"}
