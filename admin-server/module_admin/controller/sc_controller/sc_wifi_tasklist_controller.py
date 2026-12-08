"""
WiFi任务列表（sc_wifi_tasklist）API 路由
"""
import json

from fastapi import APIRouter, Depends, Query, Request
from sqlalchemy.ext.asyncio import AsyncSession

from config.enums import BusinessType
from config.get_db import get_db
from exceptions.exception import BusinessPermissionException
from module_admin.annotation.log_annotation import Log
from module_admin.aspect.business_scope import (
    GetBusinessScope,
    allow_if_specialty_tasklist,
    guard_scoped_record,
    parse_digit_ids,
)
from module_admin.aspect.interface_auth import CheckFormActionAuth, CheckPermOrRoleAuth
from module_admin.dao.sc_dao.sc_wifi_tasklist_dao import ScWifiTasklistDao
from module_admin.entity.vo.sc_vo.sc_wifi_tasklist_vo import (
    DeleteScWifiTasklistModel,
    ScWifiTasklistCreateModel,
    ScWifiTasklistPageQueryModel,
    ScWifiTasklistPointsAddModel,
    ScWifiTasklistUpdateModel,
)
from module_admin.service.sys_service.login_service import CurrentUserModel, LoginService
from module_admin.service.sc_service.sc_wifi_tasklist_service import ScWifiTasklistService
from utils.data_scope_util import DISTRICT_TO_MAP_CARD_IDS, matches_service_center, strip_all_spaces
from utils.log_util import logger
from utils.page_util import PageResponseModel
from utils.response_util import ResponseUtil

scWifiTasklistController = APIRouter(
    prefix="/system/sc_wifi_tasklist", dependencies=[Depends(LoginService.get_current_user)]
)


def _tasklist_specialty_params(scope):
    """从 scope 解包专业管理员（服务中心粒度）的任务列表过滤参数。

    WHY:
    - 仅 scope_level=='specialty' 时产出非空参数，区县管理员/超管路径原样返回空，
      现有身份（market_admin 等 district 粒度）的列表行为一字不变。
    - 回退场景（specialty_active=False，未挂第4级服务中心）：任务表有归属人字段
      （创建人/指派人手机号），白名单已收敛为仅本人手机号，与激活场景共用同一套
      “短名行按归属人过滤”的 SQL 条件即可表达“仅本人数据”，无需 block_all。
    - 激活场景中心短名/全路径任一缺失属病态参数（前者短名行兜底失效、后者全路径行
      无法命中），统一置 block_all 拒绝，宁可少看不能越权。
    """
    if not (scope.apply_scope and scope.scope_level == 'specialty'):
        return None, None, None, False
    if not scope.specialty_active:
        return None, None, list(scope.allowed_phones or []), False
    if not scope.specialty_center_name or not scope.specialty_full_path:
        return None, None, None, True
    return scope.specialty_center_name, scope.specialty_full_path, list(scope.allowed_phones or []), False


def _specialty_center_edit_ok(payload_center, current_center, scope) -> bool:
    """专业管理员编辑任务时的 service_center 搬移校验（纯函数，便于单测）。

    语义：payload 未携带该字段 → 放行（部分更新语义，显式传 null 等同未携带处理，
    与 wifi_data edit 口径一致）；原值重写（容忍空格差异）→ 放行；
    值发生变化 → 激活场景仅允许改写为本中心的两种规范表示（短名/全路径，即格式归一），
    回退场景无中心可言、一律拒绝。与 Task 5 的 edit 搬移教训同口径：不许把任务改挂其他中心。
    """
    if payload_center is None:
        return True
    if strip_all_spaces(payload_center) == strip_all_spaces(current_center):
        return True
    return bool(scope.specialty_active and matches_service_center(payload_center, scope))


def _guard_specialty_task(scope, task) -> bool:
    """单条任务的 specialty 守卫：服务中心归属 + 创建人/指派人手机号兜底。"""
    return allow_if_specialty_tasklist(
        scope, getattr(task, 'service_center', None),
        owner_phones=(getattr(task, 'created_by_phone', None), getattr(task, 'assigned_user_phone', None)),
    )


@scWifiTasklistController.get(
    "/list",
    response_model=PageResponseModel,
    dependencies=[Depends(CheckPermOrRoleAuth("system:sc_wifi_tasklist:list"))],
)
async def get_sc_wifi_tasklist_list(
    request: Request,
    page_query: ScWifiTasklistPageQueryModel = Query(),
    query_db: AsyncSession = Depends(get_db),
    scope=Depends(GetBusinessScope()),
):
    """分页查询WiFi任务列表"""
    # 专业管理员（服务中心粒度）：全路径命中 或 短名命中且归属人在中心白名单；
    # 非 specialty 身份参数全空、行为不变（回退场景白名单=仅本人手机号 → 仅本人数据）
    specialty_center, specialty_full_path, specialty_owner_phones, specialty_block_all = (
        _tasklist_specialty_params(scope)
    )
    result = await ScWifiTasklistService.get_sc_wifi_tasklist_list_services(
        query_db, page_query, is_page=True,
        specialty_center=specialty_center, specialty_full_path=specialty_full_path,
        specialty_owner_phones=specialty_owner_phones, specialty_block_all=specialty_block_all,
    )
    logger.info("WiFi任务列表获取成功")
    return ResponseUtil.success(model_content=result)


@scWifiTasklistController.get(
    "/{row_id}",
    dependencies=[Depends(CheckPermOrRoleAuth("system:sc_wifi_tasklist:query"))],
)
async def get_sc_wifi_tasklist_detail(
    request: Request,
    row_id: int,
    query_db: AsyncSession = Depends(get_db),
    scope=Depends(GetBusinessScope()),
):
    """获取单条WiFi任务列表记录详情"""
    detail = await ScWifiTasklistService.get_sc_wifi_tasklist_detail_services(query_db, row_id)
    # 专业管理员：全路径/短名+归属人守卫（回退场景=仅本人创建或被指派）；其余身份不变
    if scope.apply_scope and scope.scope_level == 'specialty':
        guard_result = guard_scoped_record(
            detail if detail.id else None,
            _guard_specialty_task(scope, detail) if detail.id else False,
            missing_msg="记录不存在",
            forbidden_msg="无权操作其他服务中心的任务",
        )
        if guard_result:
            return guard_result
    return ResponseUtil.success(model_content=detail)


@scWifiTasklistController.get(
    "/{task_id}/wifi-data",
    dependencies=[Depends(CheckPermOrRoleAuth("system:sc_wifi_tasklist:query"))],
)
async def get_task_wifi_data(
    request: Request,
    task_id: int,
    query_db: AsyncSession = Depends(get_db),
    scope=Depends(GetBusinessScope()),
):
    """根据任务ID获取该任务下所有点位对应的WiFi采样数据"""
    # 专业管理员：点位集合由任务自身的 point_coords 定义（点位属于任务），
    # 任务守卫通过即放行点位，无需逐点位再校验 wifi_data 归属；其余身份不变
    if scope.apply_scope and scope.scope_level == 'specialty':
        task = await ScWifiTasklistDao.get_sc_wifi_tasklist_detail_by_id(query_db, task_id)
        guard_result = guard_scoped_record(
            task,
            _guard_specialty_task(scope, task) if task else False,
            missing_msg="任务不存在",
            forbidden_msg="无权操作其他服务中心的任务",
        )
        if guard_result:
            return guard_result
    result, err = await ScWifiTasklistService.get_task_wifi_data_services(query_db, task_id)
    if err:
        logger.warning(f"获取任务WiFi数据失败: {err}")
        return ResponseUtil.failure(msg=err)
    logger.info(f"任务 {task_id} 的WiFi数据获取成功，共 {len(result)} 条")
    return ResponseUtil.success(data=result)


@scWifiTasklistController.post(
    "",
    dependencies=[Depends(CheckFormActionAuth(
        tab_key="map_management",
        form_key="map_form",
        action="create",
        legacy_permission="system:sc_wifi_tasklist:add",
    ))],
)
@Log(title="WiFi任务列表管理", business_type=BusinessType.INSERT)
async def add_sc_wifi_tasklist(
    request: Request,
    add_data: ScWifiTasklistCreateModel,
    query_db: AsyncSession = Depends(get_db),
    current_user: CurrentUserModel = Depends(LoginService.get_current_user),
    scope=Depends(GetBusinessScope()),
):
    """新增WiFi任务列表记录"""
    # 专业管理员：激活时 service_center 强制写规范化全路径（格式治理，忽略前端传值——
    # 历史数据混存短名/双空格全路径两种格式，新建统一全路径）；
    # 回退场景（或全路径缺失的病态配置）拒绝创建；非 specialty 身份行为不变
    force_service_center = None
    if scope.apply_scope and scope.scope_level == 'specialty':
        if not scope.specialty_active or not scope.specialty_full_path:
            return ResponseUtil.forbidden(msg='专业管理员身份配置异常（未挂第4级服务中心），禁止创建任务')
        force_service_center = scope.specialty_full_path
    add_result = await ScWifiTasklistService.add_sc_wifi_tasklist_services(
        request, query_db, add_data, current_user, force_service_center=force_service_center
    )
    logger.info(add_result.message)
    return ResponseUtil.success(msg=add_result.message, data=add_result.result)


@scWifiTasklistController.put(
    "/{row_id}",
    dependencies=[Depends(CheckFormActionAuth(
        tab_key="map_management",
        form_key="map_form",
        action="edit",
        legacy_permission="system:sc_wifi_tasklist:edit",
    ))],
)
@Log(title="WiFi任务列表管理", business_type=BusinessType.UPDATE)
async def edit_sc_wifi_tasklist(
    request: Request,
    row_id: int,
    edit_data: ScWifiTasklistUpdateModel,
    query_db: AsyncSession = Depends(get_db),
    current_user: CurrentUserModel = Depends(LoginService.get_current_user),
    scope=Depends(GetBusinessScope()),
):
    """更新WiFi任务列表记录"""
    # 专业管理员：先守卫记录归属（回退场景=仅本人创建或被指派），
    # 再禁止把任务改挂到其他服务中心（原值重写/归一为本中心表示放行）；其余身份不变
    if scope.apply_scope and scope.scope_level == 'specialty':
        detail = await ScWifiTasklistService.get_sc_wifi_tasklist_detail_services(query_db, row_id)
        guard_result = guard_scoped_record(
            detail if detail.id else None,
            _guard_specialty_task(scope, detail) if detail.id else False,
            missing_msg="记录不存在",
            forbidden_msg="无权操作其他服务中心的任务",
        )
        if guard_result:
            return guard_result
        if not _specialty_center_edit_ok(edit_data.service_center, detail.service_center, scope):
            return ResponseUtil.failure(msg='不允许修改服务中心，任务不可改挂到其他服务中心')
    edit_result = await ScWifiTasklistService.edit_sc_wifi_tasklist_services(
        request, query_db, row_id, edit_data
    )
    if edit_result.is_success:
        logger.info(edit_result.message)
        return ResponseUtil.success(msg=edit_result.message, data=edit_result.result)
    return ResponseUtil.failure(msg=edit_result.message)


@scWifiTasklistController.delete(
    "/{ids}",
    dependencies=[Depends(CheckFormActionAuth(
        tab_key="map_management",
        form_key="map_form",
        action="delete",
        legacy_permission="system:sc_wifi_tasklist:remove",
    ))],
)
@Log(title="WiFi任务列表管理", business_type=BusinessType.DELETE)
async def delete_sc_wifi_tasklist(
    request: Request,
    ids: str,
    query_db: AsyncSession = Depends(get_db),
    current_user: CurrentUserModel = Depends(LoginService.get_current_user),
    scope=Depends(GetBusinessScope()),
):
    """删除WiFi任务列表记录（身份级表单权限 + 区县数据范围校验 + 创建人归属校验，任一越权整体拒绝）"""
    id_list = parse_digit_ids(ids)
    if not id_list:
        return ResponseUtil.failure(msg="删除失败，ID为空")

    tasks = await ScWifiTasklistDao.get_sc_wifi_tasklist_by_ids(query_db, id_list)
    found_ids = {int(task.id) for task in tasks}
    missing_ids = [task_id for task_id in id_list if task_id not in found_ids]
    if missing_ids:
        return ResponseUtil.failure(msg="任务不存在或已被删除，已取消本次删除")

    # ── 专业管理员：服务中心粒度逐条校验（含回退场景的归属人白名单=仅本人）──
    # tasks 已批量加载且缺失 id 已在上方整体拒绝，直接迭代即可（无需 loader 逐条重查）；
    # 其后的区县/创建人校验保持原样，specialty 守卫是叠加的最外层收敛
    if scope.apply_scope and scope.scope_level == 'specialty':
        for task in tasks:
            if not _guard_specialty_task(scope, task):
                return ResponseUtil.forbidden(msg="无权操作其他服务中心的任务")

    # ── 数据范围校验：批量删除时全部任务必须都属于本人归属区县 ──
    if scope.apply_scope and scope.core_district:
        allowed_card_ids = DISTRICT_TO_MAP_CARD_IDS.get(scope.core_district, [])
        for task in tasks:
            if not _task_in_district_scope(task, allowed_card_ids):
                raise BusinessPermissionException(
                    message="无权删除当前数据",
                    required_permission="map_form:delete",
                )

    # ── 归属校验：仅超级管理员（admin）/系统管理员可删除全部任务，其余用户只能删除自己创建的 ──
    if not (set(current_user.roles or []) & {'admin', 'system_admin'}):
        user = current_user.user
        creator_name = ((user.real_name or user.nick_name or user.user_name) if user else '').strip()
        creator_phone = (user.phonenumber if user else '').strip()
        for task in tasks:
            task_name = (task.created_by_name or '').strip()
            task_phone = (task.created_by_phone or '').strip()
            if not (
                (creator_phone and task_phone == creator_phone)
                or (creator_name and task_name == creator_name)
            ):
                raise BusinessPermissionException(
                    message="只能删除自己创建的任务",
                    required_permission="map_form:delete",
                )

    delete_model = DeleteScWifiTasklistModel(ids=ids)
    delete_result = await ScWifiTasklistService.delete_sc_wifi_tasklist_services(
        request, query_db, delete_model
    )
    if delete_result.is_success:
        logger.info(delete_result.message)
        return ResponseUtil.success(msg=delete_result.message)
    return ResponseUtil.failure(msg=delete_result.message)


def _task_in_district_scope(task, allowed_card_ids: list) -> bool:
    """任务必须明确落在当前用户允许的地图卡片内才能删除；无法确认归属时不放行。"""
    if not allowed_card_ids:
        return True
    raw = getattr(task, "filter_conditions", None)
    if not raw:
        return False
    try:
        conditions = json.loads(raw)
    except (TypeError, ValueError):
        return False
    districts = conditions.get("districts") if isinstance(conditions, dict) else None
    if not isinstance(districts, list) or not districts:
        return False
    return any(str(item) in allowed_card_ids for item in districts)


@scWifiTasklistController.put(
    "/{task_id}/progress",
    dependencies=[Depends(CheckFormActionAuth(
        tab_key="map_management",
        form_key="map_form",
        action="edit",
        legacy_permission="system:sc_wifi_tasklist:edit",
    ))],
)
@Log(title="WiFi任务列表管理", business_type=BusinessType.UPDATE)
async def update_task_progress_detail(
    request: Request,
    task_id: int,
    progress_data: dict,
    query_db: AsyncSession = Depends(get_db),
    current_user: CurrentUserModel = Depends(LoginService.get_current_user),
    scope=Depends(GetBusinessScope()),
):
    """
    更新任务进度详情（触客记录）

    请求体格式：
    {
        "point_id": "点位ID",
        "visit_count": "触客次数",
        "visit_status": "触客状态（如：不在家、已完成）"
    }
    """
    point_id = progress_data.get("point_id")
    visit_count = progress_data.get("visit_count")
    visit_status = progress_data.get("visit_status")

    if not point_id or not visit_count or not visit_status:
        return ResponseUtil.failure(msg="缺少必要参数：point_id, visit_count, visit_status")

    # 专业管理员：进度详情挂在任务上，任务归属守卫通过才可写（回退场景=仅本人）；其余身份不变
    if scope.apply_scope and scope.scope_level == 'specialty':
        task = await ScWifiTasklistDao.get_sc_wifi_tasklist_detail_by_id(query_db, task_id)
        guard_result = guard_scoped_record(
            task,
            _guard_specialty_task(scope, task) if task else False,
            missing_msg="任务不存在",
            forbidden_msg="无权操作其他服务中心的任务",
        )
        if guard_result:
            return guard_result

    edit_result = await ScWifiTasklistService.update_task_progress_detail_services(
        request, query_db, task_id, point_id, visit_count, visit_status
    )
    if edit_result.is_success:
        logger.info(edit_result.message)
        return ResponseUtil.success(msg=edit_result.message)
    return ResponseUtil.failure(msg=edit_result.message)


@scWifiTasklistController.get(
    "/{task_id}/progress",
    dependencies=[Depends(CheckPermOrRoleAuth("system:sc_wifi_tasklist:query"))],
)
async def get_task_progress_detail(
    request: Request,
    task_id: int,
    include_time: bool = Query(
        False, description="true 时每次触客返回 {visit_status, visit_time}，默认 false 保持状态字符串格式"
    ),
    query_db: AsyncSession = Depends(get_db),
    scope=Depends(GetBusinessScope()),
):
    """获取任务进度详情（触客记录）"""
    # 专业管理员：任务归属守卫（回退场景=仅本人）；其余身份不变
    if scope.apply_scope and scope.scope_level == 'specialty':
        task = await ScWifiTasklistDao.get_sc_wifi_tasklist_detail_by_id(query_db, task_id)
        guard_result = guard_scoped_record(
            task,
            _guard_specialty_task(scope, task) if task else False,
            missing_msg="任务不存在",
            forbidden_msg="无权操作其他服务中心的任务",
        )
        if guard_result:
            return guard_result
    progress_detail, err = await ScWifiTasklistService.get_task_progress_detail_services(
        query_db, task_id, include_time=include_time
    )
    if err:
        logger.warning(f"获取触客记录失败: {err}")
        return ResponseUtil.failure(msg=err)
    logger.info(f"任务 {task_id} 的触客记录获取成功")
    return ResponseUtil.success(data=progress_detail)


@scWifiTasklistController.post(
    "/{task_id}/points",
    dependencies=[Depends(CheckFormActionAuth(
        tab_key="map_management",
        form_key="map_form",
        action="edit",
        legacy_permission="system:sc_wifi_tasklist:edit",
    ))],
)
@Log(title="WiFi任务列表管理", business_type=BusinessType.UPDATE)
async def add_task_points(
    request: Request,
    task_id: int,
    add_data: ScWifiTasklistPointsAddModel,
    query_db: AsyncSession = Depends(get_db),
    current_user: CurrentUserModel = Depends(LoginService.get_current_user),
    scope=Depends(GetBusinessScope()),
):
    """向任务的点位坐标（point_coords）追加点位，按点位ID去重，并同步点位数量

    请求体格式：
    {
        "points": [
            {"id": 1212, "lat": 30.56, "lng": 105.60},
            ...
        ]
    }
    """
    # 专业管理员：点位属于任务，任务归属守卫通过才可写（回退场景=仅本人），
    # 与编辑接口同口径；其余身份不变
    if scope.apply_scope and scope.scope_level == 'specialty':
        task = await ScWifiTasklistDao.get_sc_wifi_tasklist_detail_by_id(query_db, task_id)
        guard_result = guard_scoped_record(
            task,
            _guard_specialty_task(scope, task) if task else False,
            missing_msg="任务不存在",
            forbidden_msg="无权操作其他服务中心的任务",
        )
        if guard_result:
            return guard_result
    add_result = await ScWifiTasklistService.add_task_points_services(
        query_db, task_id, add_data.points
    )
    if add_result.is_success:
        logger.info(add_result.message)
        return ResponseUtil.success(msg=add_result.message, data=add_result.result)
    return ResponseUtil.failure(msg=add_result.message)


@scWifiTasklistController.delete(
    "/{task_id}/points/{point_ids}",
    dependencies=[Depends(CheckFormActionAuth(
        tab_key="map_management",
        form_key="map_form",
        action="edit",
        legacy_permission="system:sc_wifi_tasklist:edit",
    ))],
)
@Log(title="WiFi任务列表管理", business_type=BusinessType.UPDATE)
async def delete_task_points(
    request: Request,
    task_id: int,
    point_ids: str,
    query_db: AsyncSession = Depends(get_db),
    current_user: CurrentUserModel = Depends(LoginService.get_current_user),
    scope=Depends(GetBusinessScope()),
):
    """从任务的点位坐标（point_coords）删除指定点位，并同步点位数量

    point_ids 为需要删除的点位ID，多个以逗号分隔。
    被删点位对应的触客进度（task_progress_detail）一并清理。
    """
    id_list = parse_digit_ids(point_ids)
    if not id_list:
        return ResponseUtil.failure(msg="删除失败，点位ID为空")
    # 专业管理员：点位属于任务，任务归属守卫通过才可写（回退场景=仅本人），
    # 与编辑接口同口径；其余身份不变
    if scope.apply_scope and scope.scope_level == 'specialty':
        task = await ScWifiTasklistDao.get_sc_wifi_tasklist_detail_by_id(query_db, task_id)
        guard_result = guard_scoped_record(
            task,
            _guard_specialty_task(scope, task) if task else False,
            missing_msg="任务不存在",
            forbidden_msg="无权操作其他服务中心的任务",
        )
        if guard_result:
            return guard_result
    delete_result = await ScWifiTasklistService.delete_task_points_services(
        query_db, task_id, id_list
    )
    if delete_result.is_success:
        logger.info(delete_result.message)
        return ResponseUtil.success(msg=delete_result.message, data=delete_result.result)
    return ResponseUtil.failure(msg=delete_result.message)
