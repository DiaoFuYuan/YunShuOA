"""
WiFi数据（sc_wifi_data）API 路由
"""
from fastapi import APIRouter, Depends, Query, Request
from fastapi.responses import JSONResponse
from sqlalchemy.ext.asyncio import AsyncSession

from config.enums import BusinessType
from config.get_db import get_db
from module_admin.annotation.log_annotation import Log
from module_admin.aspect.business_scope import (
    GetBusinessScope,
    allow_if_district,
    allow_if_specialty_wifi,
    guard_scoped_batch_ids,
    guard_scoped_record,
)
from module_admin.aspect.interface_auth import CheckUserInterfaceAuth, CheckPermOrRoleAuth
from module_admin.entity.vo.sc_vo.sc_wifi_data_vo import (
    DeleteScWifiDataModel,
    ScWifiDataBulkCreateModel,
    ScWifiDataCreateModel,
    ScWifiDataPageQueryModel,
    ScWifiDataUpdateModel,
)
from module_admin.service.sys_service.login_service import CurrentUserModel, LoginService
from module_admin.service.sc_service.sc_wifi_data_service import (
    ScWifiDataService,
    build_district_variants,
    row_in_specialty_scope,
)
from utils.log_util import logger
from utils.page_util import PageResponseModel
from utils.response_util import ResponseUtil

scWifiDataController = APIRouter(
    prefix="/system/sc_wifi_data", dependencies=[Depends(LoginService.get_current_user)]
)


def _specialty_filter_params(scope):
    """从 scope 解包专业管理员（服务中心粒度）的过滤参数。

    WHY:
    - 只有 scope_level=='specialty' 时才产出非空参数，区县管理员/超管路径原样返回空，
      保证现有身份（market_admin 等 district 粒度）的行为一字不变。
    - 回退场景（specialty_active=False，未挂第4级服务中心）置 block_all：
      WiFi 数据没有归属人字段可按“仅本人”兜底，宁可置空也不能放全区数据。
    - core_district / specialty_center_name 缺失属防御分支：前者拦不住跨区县同名中心，
      后者会让 add/bulk 的写校验形同虚设（falsy center 恒放行），统一置空拒绝。
    """
    if not (scope.apply_scope and scope.scope_level == 'specialty'):
        return None, False, None
    if not scope.specialty_active or not scope.core_district or not scope.specialty_center_name:
        return None, True, None
    return scope.specialty_center_name, False, build_district_variants(scope.core_district)


def _merged_specialty_fields(edit_data, detail) -> dict:
    """合并编辑 payload 与记录现值的归属字段（未提供的字段沿用旧值）。

    WHY:
    - 专业管理员的 edit 校验与 add/导入口径对称：记录本身归属本中心还不够，
      还要防止把记录改挂到其他区县/服务中心（等于凭空搬运数据）。
    - 更新模型字段全部可选，service 用 exclude_unset 落库；这里用 None 表示
      “未提供”，与部分更新语义一致（显式传 null 也视为不改归属）。
    """
    return {
        'district': edit_data.district if edit_data.district is not None else detail.district,
        'service_center': edit_data.service_center if edit_data.service_center is not None else detail.service_center,
    }


@scWifiDataController.get(
    "/list",
    response_model=PageResponseModel,
    dependencies=[Depends(CheckPermOrRoleAuth("system:sc_wifi_data:list"))],
)
async def get_sc_wifi_data_list(
    request: Request,
    page_query: ScWifiDataPageQueryModel = Query(),
    query_db: AsyncSession = Depends(get_db),
    scope=Depends(GetBusinessScope()),
):
    """分页查询WiFi数据列表（force_refresh=true 时跳过Redis缓存）

    非超管/系统管理员自动按所属区县过滤数据。

    地图视野范围查询（bbox）：
      传递 min_lng / min_lat / max_lng / max_lat 四个参数时，仅返回视野内的点位。
      四个参数必须同时提供，缺少任意一个将返回 400 错误。
      不传 bbox 时保留原列表接口行为。
    """
    # ── bbox 校验：四个参数要么全传，要么全不传 ──
    bbox_fields = {
        "min_lng": page_query.min_lng,
        "min_lat": page_query.min_lat,
        "max_lng": page_query.max_lng,
        "max_lat": page_query.max_lat,
    }
    bbox_present = [k for k, v in bbox_fields.items() if v is not None]
    if bbox_present and len(bbox_present) != 4:
        missing = [k for k in bbox_fields if bbox_fields[k] is None]
        return ResponseUtil.failure(
            msg=f"地图视野参数不完整，请同时提供 min_lng、min_lat、max_lng、max_lat。缺少：{', '.join(missing)}"
        )

    branch_name = scope.branch_name if scope.apply_scope else ""
    # 专业管理员（服务中心粒度）：中心短名 + 区县变体双条件下发，
    # DAO 侧保证列表结果 = 本区县 AND 本服务中心；非 specialty 身份参数为空、行为不变
    specialty_center, specialty_block_all, district_variants = _specialty_filter_params(scope)
    result = await ScWifiDataService.get_sc_wifi_data_list_services(
        request, query_db, page_query, is_page=True, branch_name=branch_name,
        specialty_center=specialty_center, specialty_block_all=specialty_block_all,
        district_variants=district_variants,
    )

    # ── 注入 query_bbox（保留 5 位小数） ──
    if bbox_present:
        result.query_bbox = {k: round(bbox_fields[k], 5) for k in bbox_fields}

    logger.info("WiFi数据列表获取成功")
    return ResponseUtil.success(model_content=result)


# ⚠️ /sync-meta 必须在 /{row_id} 之前注册，否则 sync-meta 会被当作 row_id 导致 422
@scWifiDataController.get(
    "/sync-meta",
    dependencies=[Depends(CheckPermOrRoleAuth("system:sc_wifi_data:list"))],
)
async def get_sc_wifi_data_sync_meta(
    request: Request,
    city: str = Query(default="", description="城市过滤（可选）"),
    district: str = Query(default="", description="区县过滤（可选）"),
    query_db: AsyncSession = Depends(get_db),
    scope=Depends(GetBusinessScope()),
):
    """返回数据集摘要（total / max_id / max_updated_at），用于前端 IndexedDB 缓存校验
    不走 Redis、不走 HTTP 缓存"""
    branch_name = scope.branch_name if scope.apply_scope else ""
    # 专业管理员：与列表接口共用同一套中心过滤口径，防止借 sync-meta 扩大可查询范围
    specialty_center, specialty_block_all, district_variants = _specialty_filter_params(scope)
    meta = await ScWifiDataService.get_sync_meta_services(
        request, query_db, city, district, branch_name=branch_name,
        specialty_center=specialty_center, specialty_block_all=specialty_block_all,
        district_variants=district_variants,
    )
    return JSONResponse(
        content={
            "code": 200,
            "success": True,
            "message": "查询成功",
            "data": meta,
        },
        headers={
            "Cache-Control": "no-store, no-cache, must-revalidate",
            "Pragma": "no-cache",
            "Expires": "0",
        },
    )


@scWifiDataController.get(
    "/point-operators",
    dependencies=[Depends(CheckPermOrRoleAuth("system:sc_wifi_data:list"))],
)
async def get_sc_wifi_data_point_operators(
    request: Request,
    ids: str = Query(..., description="点位ID列表，多个以逗号分隔"),
    query_db: AsyncSession = Depends(get_db),
    scope=Depends(GetBusinessScope()),
):
    """按点位ID批量查询运营商（地图派单详情抽屉的 A/B 徽标）

    WHY:
    - 抽屉原实现只用「当前区县已加载的点位」反查运营商，任务点位跨区县时
      其他区县的点位拿不到运营商 → 不显示 A/B 标识。
    - 只返回 id/运营商/区县/服务中心，且 id 来自用户可见任务自己的 point_coords，
      因此不做行级区县过滤（否则跨区县点位仍会被丢掉，问题未解决）。
    """
    parsed: list[int] = []
    for item in (ids or "").split(","):
        item = item.strip()
        if not item:
            continue
        try:
            value = int(item)
        except ValueError:
            return ResponseUtil.failure(msg="ids 参数包含非数字内容")
        if value > 0:
            parsed.append(value)

    result = await ScWifiDataService.get_wifi_point_operators_services(query_db, parsed)
    return ResponseUtil.success(model_content=result)


@scWifiDataController.get(
    "/{row_id}",
    dependencies=[Depends(CheckPermOrRoleAuth("system:sc_wifi_data:query"))],
)
async def get_sc_wifi_data_detail(
    request: Request,
    row_id: int,
    query_db: AsyncSession = Depends(get_db),
    scope=Depends(GetBusinessScope()),
):
    """获取单条WiFi数据记录详情（非超管/系统管理员仅限本人归属区县）"""
    detail = await ScWifiDataService.get_sc_wifi_data_detail_services(query_db, row_id)
    # 专业管理员走“区县+服务中心”双条件（防跨区县同名中心，回退场景恒拒绝），
    # 其余身份保持既有区县口径不变
    is_specialty = scope.apply_scope and scope.scope_level == 'specialty'
    if detail.id:
        allowed = (
            allow_if_specialty_wifi(scope, detail.district, detail.service_center)
            if is_specialty else allow_if_district(scope, detail.district)
        )
    else:
        allowed = False
    guard_result = guard_scoped_record(
        detail if detail.id else None,
        allowed,
        missing_msg="记录不存在",
        forbidden_msg="无权查看其他服务中心的数据" if is_specialty else "无权查看其他区县的WiFi数据",
    )
    if guard_result:
        return guard_result
    return ResponseUtil.success(model_content=detail)


@scWifiDataController.post(
    "",
    dependencies=[Depends(CheckUserInterfaceAuth("system:sc_wifi_data:add"))],
)
@Log(title="WiFi数据管理", business_type=BusinessType.INSERT)
async def add_sc_wifi_data(
    request: Request,
    add_data: ScWifiDataCreateModel,
    query_db: AsyncSession = Depends(get_db),
    current_user: CurrentUserModel = Depends(LoginService.get_current_user),
    scope=Depends(GetBusinessScope()),
):
    """新增WiFi数据记录"""
    # 专业管理员只允许写本服务中心数据（区县+中心双条件）；回退场景不允许写
    specialty_center, specialty_block_all, district_variants = _specialty_filter_params(scope)
    if specialty_block_all:
        return ResponseUtil.forbidden(msg='专业管理员未挂接服务中心，不允许新增数据')
    if specialty_center is not None and not row_in_specialty_scope(
            add_data.model_dump(), specialty_center, district_variants):
        return ResponseUtil.failure(msg=f'仅允许新增本服务中心({specialty_center})的数据')
    add_result = await ScWifiDataService.add_sc_wifi_data_services(request, query_db, add_data)
    logger.info(add_result.message)
    return ResponseUtil.success(msg=add_result.message)


@scWifiDataController.post(
    "/bulk",
    dependencies=[Depends(CheckUserInterfaceAuth("system:sc_wifi_data:add"))],
)
@Log(title="WiFi数据管理", business_type=BusinessType.INSERT)
async def bulk_import_sc_wifi_data(
    request: Request,
    add_data: ScWifiDataBulkCreateModel,
    query_db: AsyncSession = Depends(get_db),
    current_user: CurrentUserModel = Depends(LoginService.get_current_user),
    scope=Depends(GetBusinessScope()),
):
    """批量导入WiFi数据记录

    一次接收一批数据，使用批量INSERT，整个请求只提交一次事务，只清理一次Redis缓存。

    请求示例:
    ```json
    {
        "rows": [
            {
                "date": "2026-06-01",
                "city": "遂宁市",
                "district": "船山区",
                "service_center": "XX服务中心",
                "wifi_mac": "AA:BB:CC:DD:EE:FF",
                "wifi_operator": "中国联通",
                "longitude": 105.123456,
                "latitude": 30.123456
            }
        ]
    }
    ```

    响应示例:
    ```json
    {
        "code": 200,
        "success": true,
        "data": {
            "total": 2000,
            "success": 1998,
            "failed": 2,
            "errors": [
                {
                    "row_index": 18,
                    "message": "WiFi Mac不能为空"
                }
            ]
        }
    }
    ```
    """
    # 专业管理员：回退场景（未挂第4级服务中心）整批拒绝——导入是写操作，不给写；
    # 正常场景的逐行归属校验在 service 内完成，越权行以现有 errors 结构返回明细
    specialty_center, specialty_block_all, district_variants = _specialty_filter_params(scope)
    if specialty_block_all:
        return ResponseUtil.forbidden(msg='专业管理员未挂接服务中心，不允许导入数据')
    result = await ScWifiDataService.bulk_import_sc_wifi_data_services(
        request, query_db, add_data,
        specialty_center=specialty_center, district_variants=district_variants,
    )
    logger.info(f"WiFi数据批量导入完成: 总计{result.total}行, 成功{result.success}行, 失败{result.failed}行")
    return ResponseUtil.success(model_content=result)


@scWifiDataController.put(
    "/{row_id}",
    dependencies=[Depends(CheckUserInterfaceAuth("system:sc_wifi_data:edit"))],
)
@Log(title="WiFi数据管理", business_type=BusinessType.UPDATE)
async def edit_sc_wifi_data(
    request: Request,
    row_id: int,
    edit_data: ScWifiDataUpdateModel,
    query_db: AsyncSession = Depends(get_db),
    current_user: CurrentUserModel = Depends(LoginService.get_current_user),
    scope=Depends(GetBusinessScope()),
):
    """更新WiFi数据记录"""
    # 专业管理员：先取记录做“区县+服务中心”双条件守卫（回退场景恒拒绝）；
    # 其余身份保持现状（现状无守卫，不新增）
    if scope.apply_scope and scope.scope_level == 'specialty':
        detail = await ScWifiDataService.get_sc_wifi_data_detail_services(query_db, row_id)
        guard_result = guard_scoped_record(
            detail if detail.id else None,
            allow_if_specialty_wifi(scope, detail.district, detail.service_center) if detail.id else False,
            missing_msg="记录不存在",
            forbidden_msg="无权操作其他服务中心的数据",
        )
        if guard_result:
            return guard_result
        # 与 add/导入口径对称：归属字段不允许改到其他区县/服务中心
        # （守卫通过后必为激活场景，合并现值 + payload 后整体复核归属）
        specialty_center, _, district_variants = _specialty_filter_params(scope)
        if not row_in_specialty_scope(
                _merged_specialty_fields(edit_data, detail), specialty_center, district_variants):
            return ResponseUtil.failure(
                msg=f'不允许修改归属区县/服务中心，仅允许本服务中心({specialty_center})的数据')
    edit_result = await ScWifiDataService.edit_sc_wifi_data_services(
        request, query_db, row_id, edit_data
    )
    if edit_result.is_success:
        logger.info(edit_result.message)
        return ResponseUtil.success(msg=edit_result.message)
    return ResponseUtil.failure(msg=edit_result.message)


@scWifiDataController.delete(
    "/{ids}",
    dependencies=[Depends(CheckUserInterfaceAuth("system:sc_wifi_data:remove"))],
)
@Log(title="WiFi数据管理", business_type=BusinessType.DELETE)
async def delete_sc_wifi_data(
    request: Request,
    ids: str,
    query_db: AsyncSession = Depends(get_db),
    current_user: CurrentUserModel = Depends(LoginService.get_current_user),
    scope=Depends(GetBusinessScope()),
):
    """删除WiFi数据记录"""
    # 专业管理员：批量 ids 逐条校验归属（区县+中心双条件；缺失记录跳过，与现有删除语义一致）
    if scope.apply_scope and scope.scope_level == 'specialty':
        async def _load_row(row_id: int):
            detail = await ScWifiDataService.get_sc_wifi_data_detail_services(query_db, row_id)
            return detail if detail.id else None

        guard_result = await guard_scoped_batch_ids(
            ids,
            _load_row,
            lambda record: allow_if_specialty_wifi(scope, record.district, record.service_center),
            missing_msg="记录不存在",
            forbidden_msg="无权操作其他服务中心的数据",
        )
        if guard_result:
            return guard_result
    delete_model = DeleteScWifiDataModel(ids=ids)
    delete_result = await ScWifiDataService.delete_sc_wifi_data_services(
        request, query_db, delete_model
    )
    if delete_result.is_success:
        logger.info(delete_result.message)
        return ResponseUtil.success(msg=delete_result.message)
    return ResponseUtil.failure(msg=delete_result.message)


@scWifiDataController.post(
    "/cache/clear",
    dependencies=[Depends(CheckUserInterfaceAuth("system:sc_wifi_data:edit"))],
)
async def clear_sc_wifi_data_cache(
    request: Request,
):
    """清理 WiFi 数据查询 Redis 缓存（不修改数据库）"""
    await ScWifiDataService.clear_cache_services(request)
    logger.info("WiFi数据缓存已手动清理")
    return ResponseUtil.success(msg="缓存已清理")


@scWifiDataController.delete(
    "",
    dependencies=[Depends(CheckUserInterfaceAuth("system:sc_wifi_data:remove"))],
)
@Log(title="WiFi数据管理", business_type=BusinessType.DELETE)
async def delete_all_sc_wifi_data(
    request: Request,
    query_db: AsyncSession = Depends(get_db),
    current_user: CurrentUserModel = Depends(LoginService.get_current_user),
    scope=Depends(GetBusinessScope()),
):
    """清空WiFi数据表所有记录（谨慎操作）"""
    # 专业管理员粒度只到服务中心，清空全表属越权破坏性操作，直接拒绝（含回退场景）
    if scope.apply_scope and scope.scope_level == 'specialty':
        return ResponseUtil.forbidden(msg='专业管理员不允许清空全部数据')
    delete_result = await ScWifiDataService.delete_all_sc_wifi_data_services(request, query_db)
    logger.info(delete_result.message)
    return ResponseUtil.success(msg=delete_result.message)
