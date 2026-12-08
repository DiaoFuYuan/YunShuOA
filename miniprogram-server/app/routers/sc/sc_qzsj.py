"""
取证收集（sc_qzsj）API 路由

对应《蓝军收集与取证收集-后端接口改造说明》第 5 节：
POST /sc_qzsj/、GET /sc_qzsj/、GET /sc_qzsj/{report_id}，
并补充本人更新/软删除能力（PUT/DELETE）。
"""
from typing import Optional

from fastapi import APIRouter, Depends, Header, Query, Response
from sqlalchemy.orm import Session

from ...core.database import get_biz_db as get_db
from ...models.user import User
from ...schemas.sc.sc_collection import DeleteResult
from ...schemas.sc.sc_qzsj import (
    ScQzsjCreate,
    ScQzsjOut,
    ScQzsjPageResponse,
    ScQzsjUpdate,
)
from ...services.auth_service import get_current_user
from ...services.sc.sc_qzsj.sc_qzsj_service import (
    create_record,
    delete_own_record,
    get_own_record,
    list_own_records,
    update_own_record,
)

router = APIRouter(
    prefix="/sc_qzsj",
    tags=["sc_qzsj"],
    responses={404: {"description": "Not found"}},
)


@router.post("/", response_model=ScQzsjOut, status_code=201)
def create_item(
    data: ScQzsjCreate,
    response: Response,
    x_idempotency_key: Optional[str] = Header(
        default=None, alias="X-Idempotency-Key", description="本次提交幂等键，重试时保持不变"
    ),
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """创建取证记录（宣传/办理/违规，需要 qzsj 应用授权）。"""
    record, replayed = create_record(db, current_user, data, x_idempotency_key)
    if replayed:
        response.status_code = 200
    return record


@router.get("/", response_model=ScQzsjPageResponse)
def read_list(
    page: int = Query(default=1, ge=1, description="页码"),
    page_size: int = Query(default=20, ge=1, le=100, description="每页条数"),
    keyword: Optional[str] = Query(default=None, description="取证点/举报问题/地点关键词"),
    status: Optional[str] = Query(default=None, description="submitted/reviewed"),
    type: Optional[str] = Query(default=None, description="propaganda/handling/violation"),
    start_at: Optional[str] = Query(default=None, description="提交时间起（含）"),
    end_at: Optional[str] = Query(default=None, description="提交时间止（含）"),
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """本人取证收集列表。"""
    return list_own_records(
        db,
        current_user,
        page=page,
        page_size=page_size,
        keyword=keyword,
        status=status,
        evidence_type=type,
        start_at=start_at,
        end_at=end_at,
    )


@router.get("/{record_id}", response_model=ScQzsjOut)
def read_item(
    record_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """本人取证收集详情。"""
    return get_own_record(db, current_user, record_id)


@router.put("/{record_id}", response_model=ScQzsjOut)
def update_item(
    record_id: int,
    data: ScQzsjUpdate,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """更新本人取证记录（已审查记录返回 409）。"""
    return update_own_record(db, current_user, record_id, data)


@router.delete("/{record_id}", response_model=DeleteResult)
def delete_item(
    record_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """软删除本人取证记录（已审查记录返回 409）。"""
    return delete_own_record(db, current_user, record_id)
