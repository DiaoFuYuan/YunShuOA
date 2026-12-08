from typing import List

from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy.orm import Session

from ...core.database import get_biz_db as get_db
from ...models.user import User
from ...schemas.jk.jk_jkyw import (
    JkJkyw as JkJkywSchema,
    JkJkywCompanySummaryItem,
    JkJkywPageResponse,
    JkJkywQuery,
    JkJkywSummaryItem,
)
from ...services.auth_service import get_current_user
from ...services.jk.jk_jkyw.jk_jkyw_service import (
    get_jk_jkyw,
    get_jk_jkyw_company_summary,
    get_jk_jkyw_summary,
    list_jk_jkyw,
)

router = APIRouter(
    prefix="/jk_jkyw",
    tags=["jk_jkyw"],
    responses={404: {"description": "Not found"}},
)


@router.get("/", response_model=JkJkywPageResponse, response_model_by_alias=False)
def read_jk_jkyw(
    keyword: str | None = Query(default=None, description="关键词（客户经理/集团/号码/区县）"),
    user_district: str | None = Query(default=None, description="客户经理所属区县"),
    user_phonenumber: str | None = Query(default=None, description="客户经理号码"),
    user_code: str | None = Query(default=None, description="客户经理工号"),
    user_name: str | None = Query(default=None, description="客户经理名称"),
    group_code: str | None = Query(default=None, description="集团编码"),
    group_name: str | None = Query(default=None, description="集团名称"),
    group_level: str | None = Query(default=None, description="集团等级"),
    all_data: bool = Query(default=False, description="是否返回全部匹配数据"),
    page_num: int = Query(default=1, ge=1, description="页码"),
    page_size: int = Query(default=20, ge=1, le=100, description="每页条数"),
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    _ = current_user
    query = JkJkywQuery(
        keyword=keyword,
        user_district=user_district,
        user_phonenumber=user_phonenumber,
        user_code=user_code,
        user_name=user_name,
        group_code=group_code,
        group_name=group_name,
        group_level=group_level,
        all_data=all_data,
        page_num=page_num,
        page_size=page_size,
    )
    return list_jk_jkyw(db, query)


@router.get("/summary", response_model=List[JkJkywSummaryItem], response_model_by_alias=False)
def read_jk_jkyw_summary(
    keyword: str | None = Query(default=None, description="关键词（客户经理/集团/号码/区县）"),
    user_district: str | None = Query(default=None, description="客户经理所属区县"),
    user_phonenumber: str | None = Query(default=None, description="客户经理号码"),
    user_code: str | None = Query(default=None, description="客户经理工号"),
    user_name: str | None = Query(default=None, description="客户经理名称"),
    group_code: str | None = Query(default=None, description="集团编码"),
    group_name: str | None = Query(default=None, description="集团名称"),
    group_level: str | None = Query(default=None, description="集团等级"),
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    _ = current_user
    query = JkJkywQuery(
        keyword=keyword,
        user_district=user_district,
        user_phonenumber=user_phonenumber,
        user_code=user_code,
        user_name=user_name,
        group_code=group_code,
        group_name=group_name,
        group_level=group_level,
    )
    return get_jk_jkyw_summary(db, query)


@router.get("/company-summary", response_model=List[JkJkywCompanySummaryItem], response_model_by_alias=False)
def read_jk_jkyw_company_summary(
    keyword: str | None = Query(default=None, description="关键词（客户经理/集团/号码/区县）"),
    user_district: str | None = Query(default=None, description="客户经理所属区县"),
    user_phonenumber: str | None = Query(default=None, description="客户经理号码"),
    user_code: str | None = Query(default=None, description="客户经理工号"),
    user_name: str | None = Query(default=None, description="客户经理名称"),
    group_code: str | None = Query(default=None, description="集团编码"),
    group_name: str | None = Query(default=None, description="集团名称"),
    group_level: str | None = Query(default=None, description="集团等级"),
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    _ = current_user
    query = JkJkywQuery(
        keyword=keyword,
        user_district=user_district,
        user_phonenumber=user_phonenumber,
        user_code=user_code,
        user_name=user_name,
        group_code=group_code,
        group_name=group_name,
        group_level=group_level,
    )
    return get_jk_jkyw_company_summary(db, query)


@router.get("/{row_id}", response_model=JkJkywSchema, response_model_by_alias=False)
def read_jk_jkyw_item(
    row_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    _ = current_user
    row = get_jk_jkyw(db, row_id)
    if row is None:
        raise HTTPException(status_code=404, detail="jk_jkyw not found")
    return row
