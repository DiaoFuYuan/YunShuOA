"""
触客蓄水（sc_xcbj）API 路由
"""
from fastapi import APIRouter, Depends, Query, Request
from fastapi.responses import JSONResponse
from sqlalchemy.ext.asyncio import AsyncSession

from config.enums import BusinessType
from config.get_db import get_db
from module_admin.annotation.log_annotation import Log
from module_admin.aspect.interface_auth import CheckUserInterfaceAuth
from module_admin.aspect.business_scope import GetBusinessScope, guard_scoped_record, parse_digit_ids
from module_admin.service.sc_service.specialty_scope_guard import (
    record_add_in_specialty_scope,
    record_edit_move_ok,
    record_in_specialty_scope,
)
from module_admin.dao.sc_dao.sc_xcbj_dao import ScXcbjDao
from module_admin.entity.vo.sc_vo.sc_xcbj_vo import (
    DeleteScXcbjModel,
    ScXcbjCreateModel,
    ScXcbjPageQueryModel,
    ScXcbjUpdateModel,
)
from module_admin.service.sys_service.login_service import CurrentUserModel, LoginService
from module_admin.service.sc_service.sc_wifi_data_service import build_district_variants
from module_admin.service.sc_service.sc_xcbj_service import ScXcbjService
from utils.log_util import logger
from utils.page_util import PageResponseModel
from utils.request_timer import RequestTimer
from utils.response_util import ResponseUtil

scXcbjController = APIRouter(
    prefix="/system/sc_xcbj", dependencies=[Depends(LoginService.get_current_user)]
)


def _xcbj_specialty_params(scope):
    """从 scope 解包专业管理员（服务中心粒度）的过滤参数（xcbj 无提交人维度）。

    与 ckxs/qjgl 的差异：xcbj 没有 submitter 字段，归属只能靠 wifi_data_id 关联点位——
    - 回退场景（specialty_active=False，未挂第4级服务中心）：中心信息无效，
      wifi 归属判定不可用，且无归属人字段无法表达"仅本人" → block_all 列表恒空
      （记录即使能通过 wifi_data_id 关联到中心，fallback 时该判定也不可信，fail-closed）
    - 激活但中心短名/核心区县缺失（病态配置）→ 同样 block_all
    - 非 specialty 身份 → 全空，现有行为一字不变
    """
    if not (scope.apply_scope and scope.scope_level == 'specialty'):
        return None, False, None
    if not scope.specialty_active or not scope.specialty_center_name or not scope.core_district:
        return None, True, None
    return scope.specialty_center_name, False, build_district_variants(scope.core_district)


@scXcbjController.get(
    "/list",
    response_model=PageResponseModel,
    dependencies=[Depends(CheckUserInterfaceAuth("system:sc_xcbj:list"))],
)
async def get_sc_xcbj_list(
    request: Request,
    sc_xcbj_page_query: ScXcbjPageQueryModel = Query(),
    query_db: AsyncSession = Depends(get_db),
    scope=Depends(GetBusinessScope()),
):
    """分页查询触客蓄水记录列表"""
    timer = RequestTimer()
    timer.mark("auth")  # 认证+权限检查完成（FastAPI 依赖解析完成）

    # 专业管理员（服务中心粒度）：仅按"关联点位属本中心"过滤（xcbj 无提交人维度）；
    # 非 specialty 身份参数全空，行为不变；回退/病态场景 block_all（列表恒空）
    specialty_center, specialty_block_all, district_variants = _xcbj_specialty_params(scope)
    result = await ScXcbjService.get_sc_xcbj_list_services(
        query_db, sc_xcbj_page_query, is_page=True, timer=timer,
        specialty_center=specialty_center, specialty_block_all=specialty_block_all,
        district_variants=district_variants,
    )
    timer.mark("serialize")

    row_count = result.total if hasattr(result, "total") else len(result.rows) if hasattr(result, "rows") else 0
    timer.log_summary(logger, row_count=row_count)

    response = ResponseUtil.success(model_content=result)
    response.headers["Server-Timing"] = timer.build_server_timing()
    response.headers["X-Request-ID"] = timer.request_id
    return response


@scXcbjController.get(
    "/{row_id}",
    dependencies=[Depends(CheckUserInterfaceAuth("system:sc_xcbj:query"))],
)
async def get_sc_xcbj_detail(
    request: Request,
    row_id: int,
    query_db: AsyncSession = Depends(get_db),
    scope=Depends(GetBusinessScope()),
):
    """获取单条触客蓄水记录详情"""
    detail = await ScXcbjService.get_sc_xcbj_detail_services(query_db, row_id)
    # 专业管理员：xcbj 无提交人字段，只按关联点位归属守卫（回退场景恒拒绝）；其余身份不变
    if scope.apply_scope and scope.scope_level == 'specialty':
        guard_result = guard_scoped_record(
            detail if detail.id else None,
            await record_in_specialty_scope(query_db, scope, detail) if detail.id else False,
            missing_msg="记录不存在",
            forbidden_msg="无权查看其他服务中心的数据",
        )
        if guard_result:
            return guard_result
    return ResponseUtil.success(model_content=detail)


@scXcbjController.post(
    "",
    dependencies=[Depends(CheckUserInterfaceAuth("system:sc_xcbj:add"))],
)
@Log(title="客户信息管理", business_type=BusinessType.INSERT)
async def add_sc_xcbj(
    request: Request,
    add_data: ScXcbjCreateModel,
    query_db: AsyncSession = Depends(get_db),
    current_user: CurrentUserModel = Depends(LoginService.get_current_user),
    scope=Depends(GetBusinessScope()),
):
    """新增触客蓄水记录"""
    # 专业管理员：xcbj 无提交人字段 → 共享 add 校验自然退化为"关联点位必须属本中心"；
    # 回退场景无归属人维度可表达"仅本人"，一律拒绝新增（fail-closed）
    if scope.apply_scope and scope.scope_level == 'specialty':
        ok, err = await record_add_in_specialty_scope(query_db, scope, add_data)
        if not ok:
            return ResponseUtil.failure(msg=err)
    add_result = await ScXcbjService.add_sc_xcbj_services(request, query_db, add_data)
    logger.info(add_result.message)
    return ResponseUtil.success(msg=add_result.message)


@scXcbjController.put(
    "/{row_id}",
    dependencies=[Depends(CheckUserInterfaceAuth("system:sc_xcbj:edit"))],
)
@Log(title="客户信息管理", business_type=BusinessType.UPDATE)
async def edit_sc_xcbj(
    request: Request,
    row_id: int,
    edit_data: ScXcbjUpdateModel,
    query_db: AsyncSession = Depends(get_db),
    current_user: CurrentUserModel = Depends(LoginService.get_current_user),
    scope=Depends(GetBusinessScope()),
):
    """更新触客蓄水记录"""
    # 专业管理员：先按关联点位守卫记录归属（回退场景恒拒绝），
    # 再拦 wifi_data_id 搬移（新点位必须属本中心；xcbj 无 submitter 字段，该分支自动跳过）
    if scope.apply_scope and scope.scope_level == 'specialty':
        detail = await ScXcbjService.get_sc_xcbj_detail_services(query_db, row_id)
        guard_result = guard_scoped_record(
            detail if detail.id else None,
            await record_in_specialty_scope(query_db, scope, detail) if detail.id else False,
            missing_msg="记录不存在",
            forbidden_msg="无权操作其他服务中心的数据",
        )
        if guard_result:
            return guard_result
        ok, err = await record_edit_move_ok(query_db, scope, edit_data)
        if not ok:
            return ResponseUtil.failure(msg=err)
    edit_result = await ScXcbjService.edit_sc_xcbj_services(
        request, query_db, row_id, edit_data
    )
    if edit_result.is_success:
        logger.info(edit_result.message)
        return ResponseUtil.success(msg=edit_result.message)
    return ResponseUtil.failure(msg=edit_result.message)


@scXcbjController.delete(
    "/{ids}",
    dependencies=[Depends(CheckUserInterfaceAuth("system:sc_xcbj:remove"))],
)
@Log(title="客户信息管理", business_type=BusinessType.DELETE)
async def delete_sc_xcbj(
    request: Request,
    ids: str,
    query_db: AsyncSession = Depends(get_db),
    current_user: CurrentUserModel = Depends(LoginService.get_current_user),
    scope=Depends(GetBusinessScope()),
):
    """删除触客蓄水记录"""
    # 专业管理员：批量 ids 先取记录再逐条守卫（xcbj 只按关联点位归属判定）
    if scope.apply_scope and scope.scope_level == 'specialty':
        records = await ScXcbjDao.get_sc_xcbj_by_ids(query_db, parse_digit_ids(ids))
        for record in records:
            if not await record_in_specialty_scope(query_db, scope, record):
                return ResponseUtil.forbidden(msg="无权操作其他服务中心的数据")
    delete_model = DeleteScXcbjModel(ids=ids)
    delete_result = await ScXcbjService.delete_sc_xcbj_services(
        request, query_db, delete_model
    )
    if delete_result.is_success:
        logger.info(delete_result.message)
        return ResponseUtil.success(msg=delete_result.message)
    return ResponseUtil.failure(msg=delete_result.message)
