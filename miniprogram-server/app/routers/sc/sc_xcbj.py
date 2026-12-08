"""
触客蓄水(sc_xcbj)API 路由
提供 CRUD 接口,对接微信小程序前端
"""
from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy.orm import Session

from ...core.database import get_biz_db as get_db
from ...models.user import User
from ...schemas.sc.sc_xcbj import (
    ScXcbj as ScXcbjSchema,
    ScXcbjCreate,
    ScXcbjPageResponse,
    ScXcbjUpdate,
)
from ...services.auth_service import get_current_user
from ...services.sc.sc_xcbj.sc_xcbj_service import (
    create_sc_xcbj,
    delete_sc_xcbj,
    get_sc_xcbj,
    list_sc_xcbj,
    update_sc_xcbj,
)


router = APIRouter(
    prefix="/sc_xcbj",
    tags=["sc_xcbj"],
    responses={404: {"description": "Not found"}},
)


# ──────────────────────────────── 查询 ────────────────────────────────

@router.get("/", response_model=ScXcbjPageResponse, response_model_by_alias=False)
def read_list(
    keyword: str | None = Query(default=None, description="关键词(客户姓名/电话号码)"),
    page_num: int = Query(default=1, ge=1, description="页码"),
    page_size: int = Query(default=20, ge=1, le=100, description="每页条数"),
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """分页查询触客蓄水记录列表"""
    return list_sc_xcbj(
        db,
        page_num=page_num,
        page_size=page_size,
        keyword=keyword,
    )


@router.get("/{row_id}", response_model=ScXcbjSchema, response_model_by_alias=False)
def read_item(
    row_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """根据ID获取单条记录"""
    _ = current_user
    row = get_sc_xcbj(db, row_id)
    if row is None:
        raise HTTPException(status_code=404, detail="记录不存在")
    return row


# ──────────────────────────────── 新增 / 修改 / 删除 ────────────────────────────────

@router.post("/", response_model=ScXcbjSchema, response_model_by_alias=False)
def create_item(
    data: ScXcbjCreate,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """创建触客蓄水记录"""
    try:
        return create_sc_xcbj(db, data)
    except Exception as e:
        db.rollback()
        raise HTTPException(status_code=400, detail=f"创建失败: {str(e)}")


@router.put("/{row_id}", response_model=ScXcbjSchema, response_model_by_alias=False)
def update_item(
    row_id: int,
    data: ScXcbjUpdate,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """更新触客蓄水记录(支持部分字段)"""
    existing = get_sc_xcbj(db, row_id)
    if existing is None:
        raise HTTPException(status_code=404, detail="记录不存在")

    try:
        row = update_sc_xcbj(db, row_id, data)
    except Exception as e:
        db.rollback()
        raise HTTPException(status_code=400, detail=f"更新失败: {str(e)}")
    if row is None:
        raise HTTPException(status_code=404, detail="记录不存在")
    return row


@router.delete("/{row_id}")
def delete_item(
    row_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """删除触客蓄水记录"""
    existing = get_sc_xcbj(db, row_id)
    if existing is None:
        raise HTTPException(status_code=404, detail="记录不存在")

    try:
        ok = delete_sc_xcbj(db, row_id)
    except Exception as e:
        db.rollback()
        raise HTTPException(status_code=400, detail=f"删除失败: {str(e)}")
    if not ok:
        raise HTTPException(status_code=404, detail="记录不存在")
    return {"message": "删除成功"}
