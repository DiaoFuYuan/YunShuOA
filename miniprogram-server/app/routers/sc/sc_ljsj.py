"""
蓝军收集（sc_ljsj）API 路由

对应《蓝军收集与取证收集-后端接口改造说明》第 5 节：
POST /sc_ljsj/、GET /sc_ljsj/、GET /sc_ljsj/{report_id}，
并补充本人更新/软删除能力（PUT/DELETE）。
"""
from typing import Optional

from fastapi import APIRouter, Depends, Header, Query, Response
from sqlalchemy.orm import Session

from ...core.database import get_biz_db as get_db
from ...models.user import User
from ...schemas.sc.sc_collection import DeleteResult
from ...schemas.sc.sc_ljsj import (
    ScLjsjCreate,
    ScLjsjOut,
    ScLjsjPageResponse,
    ScLjsjUpdate,
)
from ...services.auth_service import get_current_user
from ...services.sc.sc_ljsj.sc_ljsj_service import (
    create_record,
    delete_own_record,
    get_own_record,
    list_own_records,
    update_own_record,
)

router = APIRouter(
    prefix="/sc_ljsj",
    tags=["sc_ljsj"],
    responses={404: {"description": "Not found"}},
)


@router.post("/", response_model=ScLjsjOut, status_code=201)
def create_item(
    data: ScLjsjCreate,
    response: Response,
    x_idempotency_key: Optional[str] = Header(
        default=None, alias="X-Idempotency-Key", description="本次提交幂等键，重试时保持不变"
    ),
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """创建蓝军信息（需要 ljsj 应用授权）。"""
    record, replayed = create_record(db, current_user, data, x_idempotency_key)
    if replayed:
        response.status_code = 200
    return record


@router.get("/", response_model=ScLjsjPageResponse)
def read_list(
    page: int = Query(default=1, ge=1, description="页码"),
    page_size: int = Query(default=20, ge=1, le=100, description="每页条数"),
    keyword: Optional[str] = Query(default=None, description="信息名称/简述关键词"),
    status: Optional[str] = Query(default=None, description="submitted/reviewed"),
    start_at: Optional[str] = Query(default=None, description="提交时间起（含）"),
    end_at: Optional[str] = Query(default=None, description="提交时间止（含）"),
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """本人蓝军收集列表。"""
    return list_own_records(
        db,
        current_user,
        page=page,
        page_size=page_size,
        keyword=keyword,
        status=status,
        start_at=start_at,
        end_at=end_at,
    )


@router.get("/{record_id}", response_model=ScLjsjOut)
def read_item(
    record_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """本人蓝军收集详情。"""
    return get_own_record(db, current_user, record_id)


@router.put("/{record_id}", response_model=ScLjsjOut)
def update_item(
    record_id: int,
    data: ScLjsjUpdate,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """更新本人蓝军收集记录（已审查记录返回 409）。"""
    return update_own_record(db, current_user, record_id, data)


@router.delete("/{record_id}", response_model=DeleteResult)
def delete_item(
    record_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """软删除本人蓝军收集记录（已审查记录返回 409）。"""
    return delete_own_record(db, current_user, record_id)
