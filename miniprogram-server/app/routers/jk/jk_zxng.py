from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy.orm import Session

from ...core.database import get_biz_db as get_db
from ...models.user import User
from ...schemas.jk.jk_zxng import (
    JkZxng,
    JkZxngCreate,
    JkZxngPageResponse,
    JkZxngQuery,
    JkZxngUpdate,
)
from ...services.auth_service import get_current_user
from ...services.jk.jk_zxng.jk_zxng_service import (
    create_jk_zxng,
    delete_jk_zxng,
    get_jk_zxng,
    list_jk_zxng,
    update_jk_zxng,
)

router = APIRouter(
    prefix="/jk_zxng",
    tags=["jk_zxng"],
    responses={404: {"description": "Not found"}},
)


@router.get("/", response_model=JkZxngPageResponse, response_model_by_alias=False)
def read_jk_zxng(
    keyword: str | None = Query(default=None, description="关键词（区县/客户经理/集团/专线号码）"),
    district: str | None = Query(default=None, description="区县"),
    customer_manager: str | None = Query(default=None, description="客户经理"),
    group_code: str | None = Query(default=None, description="集团代码"),
    group_name: str | None = Query(default=None, description="集团名称"),
    line_type: str | None = Query(default=None, description="专线分类"),
    line_open_year: int | None = Query(default=None, description="专线开户年份"),
    line_open_month: int | None = Query(default=None, description="专线开户月份"),
    # 前端传入当前登录用户手机号，后端精确过滤，避免全库翻页
    account_person_contact: str | None = Query(default=None, description="开户人员联系方式（手机号）"),
    page_num: int = Query(default=1, ge=1, description="页码"),
    page_size: int = Query(default=20, ge=1, le=100, description="每页条数"),
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """分页查询专线能记录列表"""
    _ = current_user
    query = JkZxngQuery(
        keyword=keyword,
        district=district,
        customer_manager=customer_manager,
        group_code=group_code,
        group_name=group_name,
        line_type=line_type,
        line_open_year=line_open_year,
        line_open_month=line_open_month,
        account_person_contact=account_person_contact,
        page_num=page_num,
        page_size=page_size,
    )
    return list_jk_zxng(db, query)


@router.get("/{row_id}", response_model=JkZxng, response_model_by_alias=False)
def read_jk_zxng_item(
    row_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """根据ID获取单条专线能记录"""
    _ = current_user
    row = get_jk_zxng(db, row_id)
    if row is None:
        raise HTTPException(status_code=404, detail="jk_zxng not found")
    return row


@router.post("/", response_model=JkZxng, response_model_by_alias=False)
def create_jk_zxng_item(
    data: JkZxngCreate,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """创建专线能记录"""
    _ = current_user
    return create_jk_zxng(db, data)


@router.put("/{row_id}", response_model=JkZxng, response_model_by_alias=False)
def update_jk_zxng_item(
    row_id: int,
    data: JkZxngUpdate,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """更新专线能记录"""
    _ = current_user
    row = update_jk_zxng(db, row_id, data)
    if row is None:
        raise HTTPException(status_code=404, detail="jk_zxng not found")
    return row


@router.delete("/{row_id}")
def delete_jk_zxng_item(
    row_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """删除专线能记录"""
    _ = current_user
    if not delete_jk_zxng(db, row_id):
        raise HTTPException(status_code=404, detail="jk_zxng not found")
    return {"message": "删除成功"}
