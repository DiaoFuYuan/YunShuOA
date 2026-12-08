"""
WiFi数据（sc_wifi_data）业务逻辑层
"""
from typing import List, Optional

from fastapi import Request
from sqlalchemy.ext.asyncio import AsyncSession

from module_admin.dao.sc_dao.sc_wifi_data_dao import ScWifiDataDao
from module_admin.entity.vo.common_vo.common_vo import CrudResponseModel
from module_admin.entity.vo.sc_vo.sc_wifi_data_vo import (
    BulkImportErrorItem,
    DeleteScWifiDataModel,
    ScWifiDataBulkCreateModel,
    ScWifiDataBulkImportResponse,
    ScWifiDataCreateModel,
    ScWifiDataModel,
    ScWifiDataPageQueryModel,
    ScWifiDataUpdateModel,
    ScWifiPointOperatorModel,
    ScWifiPointOperatorResponse,
)
from utils.common_util import export_list2excel
from utils.sc_datasummary_util import mark_dirty
from utils.data_scope_util import strip_all_spaces
from utils.page_util import PageResponseModel
from utils.log_util import logger


def build_district_variants(core_district: Optional[str]) -> List[str]:
    """核心区县名 → 业务表 district 的标准存储变体（船山 → 船山/船山区/船山县/船山市）。

    WHY: 部门树产出的是核心名（如“船山”），而 sc_wifi_data.district 历史取值
    带“区/县/市”后缀，与 normalize_district_name 的归一化互逆；
    列表过滤与导入行校验共用这组变体，保证两个入口的区县口径一致。
    """
    core = str(core_district or '').strip()
    if not core:
        return []
    return list(dict.fromkeys([core, f'{core}区', f'{core}县', f'{core}市']))


def row_in_specialty_scope(row, specialty_center: Optional[str], district_variants: Optional[List[str]]) -> bool:
    """判定新增/导入行是否属于本服务中心（区县变体 + 中心短名双条件）。

    WHY:
    - 专业管理员只能写本中心数据；跨区县存在同名服务中心（如两区都有“永兴服务中心”），
      只比对中心短名会误放行，必须叠加区县条件。
    - 中心名与区县名比对均去除全部空格，容忍历史数据的杂乱空格存储。
    - 契约：specialty_center 为 None 表示未启用该校验（非 specialty 身份），恒 True；
      空串 '' 属病态参数（上游应产出中心名却拿到空），整行拒绝而非放行，
      与 falsy 恒放行的旧写法相反，防止中心名缺失时写校验形同虚设。
    """
    if specialty_center is None:
        return True
    if not specialty_center:
        return False
    district = strip_all_spaces(row.get('district'))
    center = strip_all_spaces(row.get('service_center'))
    variants = {strip_all_spaces(v) for v in (district_variants or [])}
    return district in variants and center == strip_all_spaces(specialty_center)


class ScWifiDataService:
    """WiFi数据服务层"""

    # Redis 缓存前缀与 TTL
    _CACHE_PREFIX = "sc_wifi:list:v1"
    _CACHE_TTL = 300       # 默认 5 分钟
    _CACHE_TTL_BBOX = 60   # bbox 查询 60 秒，防止地图拖动产生大量缓存键

    # 批量导入 upsert 时更新已存在记录需要保留（不覆盖）的字段：
    # - longitude/latitude：地图点位坐标，用户要求上传不更新经纬度
    # - task_status/finished_at：触客业务进度，导入模板无这两列，覆盖会重置蓄水/完结状态
    # - wifi_mac：匹配键本身
    _BULK_UPDATE_EXCLUDED_FIELDS = {"longitude", "latitude", "task_status", "finished_at", "wifi_mac"}

    @classmethod
    def _has_bbox(cls, query_object: ScWifiDataPageQueryModel) -> bool:
        """判断是否携带完整的地图视野范围参数"""
        return all(
            getattr(query_object, f, None) is not None
            for f in ("min_lng", "min_lat", "max_lng", "max_lat")
        )

    @classmethod
    def _build_cache_key(
        cls, query_object: ScWifiDataPageQueryModel, branch_name: str = "",
        specialty_center: Optional[str] = None,
    ) -> str:
        """根据查询参数构建 Redis 缓存键（bbox 坐标保留 5 位小数）"""
        parts = [
            (query_object.city or "").strip().rstrip("市"),
            (query_object.district or "").strip(),
            (query_object.service_center or "").strip(),
            (query_object.wifi_mac or "").strip(),
            (query_object.wifi_operator or "").strip(),
            (query_object.task_status or "").strip(),
            (query_object.date or "").strip(),
            f"p{query_object.page_num}",
            f"s{query_object.page_size}",
        ]
        # bbox 必须进入缓存键，保留 5 位小数避免坐标微小抖动产生过多 key
        if cls._has_bbox(query_object):
            for f in ("min_lng", "min_lat", "max_lng", "max_lat"):
                val = getattr(query_object, f, None)
                if val is not None:
                    parts.append(f"{round(val, 5):.5f}")
        if branch_name:
            parts.append(branch_name.replace("分公司", ""))
        if specialty_center:
            # 专业管理员与区县管理员的 branch_name 相同（如“船山分公司”），服务中心短名
            # 必须进缓存键，否则中心粒度用户会命中区县粒度缓存，拿到全区数据（越权）
            parts.append(f"sc:{strip_all_spaces(specialty_center)}")
        return f"{cls._CACHE_PREFIX}:" + "_".join(parts)

    @classmethod
    async def _flush_cache(cls, redis) -> None:
        """删除该表所有分页缓存（增/改/删后调用）"""
        try:
            pattern = f"{cls._CACHE_PREFIX}:*"
            cursor = 0
            while True:
                cursor, keys = await redis.scan(cursor, match=pattern, count=100)
                if keys:
                    await redis.delete(*keys)
                if cursor == 0:
                    break
        except Exception:
            logger.warning("Redis 缓存清理失败，忽略")

    @classmethod
    async def get_sc_wifi_data_list_services(
        cls, request: Request, query_db: AsyncSession,
        query_object: ScWifiDataPageQueryModel, is_page: bool = False,
        branch_name: str = "",
        specialty_center: Optional[str] = None, specialty_block_all: bool = False,
        district_variants: Optional[List[str]] = None,
    ):
        """获取WiFi数据列表（分页优先走 Redis 缓存，force_refresh 时跳过缓存）"""
        if is_page:
            redis = getattr(request.app.state, "redis", None)
            force_refresh = getattr(query_object, "force_refresh", False)
            ttl = cls._CACHE_TTL_BBOX if cls._has_bbox(query_object) else cls._CACHE_TTL

            # 专业管理员回退场景（列表恒空）：完全绕过缓存读写，
            # 避免读到或误删与区县管理员同键的区县粒度缓存
            if redis and not force_refresh and not specialty_block_all:
                cache_key = cls._build_cache_key(query_object, branch_name, specialty_center)
                try:
                    cached = await redis.get(cache_key)
                    if cached:
                        import json
                        logger.info(f"WiFi 列表命中缓存: {cache_key}")
                        data = json.loads(cached)
                        return PageResponseModel(**data)
                except Exception:
                    logger.warning(f"Redis 读取失败，降级查库: {cache_key}")

            result = await ScWifiDataDao.get_sc_wifi_data_list(
                query_db, query_object, is_page, branch_name=branch_name,
                specialty_center=specialty_center, specialty_block_all=specialty_block_all,
                district_variants=district_variants,
            )

            if redis and not specialty_block_all:
                try:
                    cache_key = cls._build_cache_key(query_object, branch_name, specialty_center)
                    import json
                    payload = result.model_dump() if hasattr(result, "model_dump") else result
                    if result.total == 0:
                        # 空结果：删除旧缓存（可能残留了脏数据）
                        await redis.delete(cache_key)
                    else:
                        await redis.setex(cache_key, ttl, json.dumps(payload, default=str))
                except Exception:
                    logger.warning(f"Redis 写入缓存失败: {cache_key}")
            return result

        return await ScWifiDataDao.get_sc_wifi_data_list(
            query_db, query_object, is_page, branch_name=branch_name,
            specialty_center=specialty_center, specialty_block_all=specialty_block_all,
            district_variants=district_variants,
        )

    @classmethod
    async def add_sc_wifi_data_services(
        cls, request: Request, query_db: AsyncSession, page_object: ScWifiDataCreateModel
    ):
        """新增WiFi数据记录"""
        try:
            payload = page_object.model_dump(exclude_unset=True)
            # 默认任务状态设为"待处理"
            if not payload.get("task_status"):
                payload["task_status"] = "待处理"
            dao_obj = ScWifiDataModel(**payload)
            await ScWifiDataDao.add_sc_wifi_data(query_db, dao_obj)
            await mark_dirty(query_db)
            await query_db.commit()
            await cls._flush_cache(request.app.state.redis)
            return CrudResponseModel(is_success=True, message="新增成功")
        except Exception as e:
            await query_db.rollback()
            raise e

    @classmethod
    async def delete_all_sc_wifi_data_services(
        cls, request: Request, query_db: AsyncSession
    ):
        """清空WiFi数据表所有记录"""
        try:
            deleted_count = await ScWifiDataDao.delete_all_sc_wifi_data(query_db)
            await mark_dirty(query_db)
            await query_db.commit()
            await cls._flush_cache(request.app.state.redis)
            logger.info(f"WiFi数据已清空，共删除 {deleted_count} 条记录")
            return CrudResponseModel(is_success=True, message=f"清空成功，共删除 {deleted_count} 条记录")
        except Exception as e:
            await query_db.rollback()
            logger.error(f"清空WiFi数据失败: {str(e)}")
            raise e

    @classmethod
    async def bulk_import_sc_wifi_data_services(
        cls, request: Request, query_db: AsyncSession, page_object: ScWifiDataBulkCreateModel,
        specialty_center: Optional[str] = None, district_variants: Optional[List[str]] = None,
    ) -> ScWifiDataBulkImportResponse:
        """批量导入WiFi数据记录（按 wifi_mac 匹配 upsert）

        1. 逐行校验，收集错误行
        2. 以 wifi_mac 为匹配键：
           - 库中已存在 → 更新除经纬度外的字段（经纬度保留库中原值，
             任务状态/完成时间同为业务进度字段，导入模板不含，同样保留）
           - 库中不存在 → 全量新增（含经纬度）
        3. 同一文件内重复的 wifi_mac 以最后一条为准，只落库一次
        4. 整个请求只提交一次事务，成功后只清理一次Redis缓存

        Args:
            request: FastAPI请求对象
            query_db: 数据库会话
            page_object: 批量导入请求模型，包含rows列表
            specialty_center: 专业管理员（服务中心粒度）的中心短名；
                传入时逐行校验归属，越权行拒绝并记入 errors（None 时行为不变）
            district_variants: specialty_center 对应的标准区县存储变体

        Returns:
            ScWifiDataBulkImportResponse: 包含total/success/failed/errors的统计结果
        """
        total = len(page_object.rows)
        valid_rows = []
        errors: List[BulkImportErrorItem] = []

        # 第一步：逐行校验，收集有效行和错误行
        for idx, row in enumerate(page_object.rows):
            try:
                payload = row.model_dump(exclude_unset=True)

                # 校验必填字段
                validation_errors = []
                if not payload.get("wifi_mac"):
                    validation_errors.append("WiFi Mac不能为空")
                if not payload.get("date"):
                    validation_errors.append("日期不能为空")
                if not payload.get("city"):
                    validation_errors.append("地市不能为空")
                if not payload.get("district"):
                    validation_errors.append("区县不能为空")

                if validation_errors:
                    errors.append(BulkImportErrorItem(
                        row_index=idx,
                        message="; ".join(validation_errors)
                    ))
                    continue

                # 专业管理员：逐行校验归属服务中心（区县变体 + 中心短名双条件），
                # 越权行拒绝并保留明细，沿用现有 errors 结构便于前端展示
                if specialty_center is not None and not row_in_specialty_scope(
                        payload, specialty_center, district_variants):
                    errors.append(BulkImportErrorItem(
                        row_index=idx,
                        message=f"仅允许导入本服务中心({specialty_center})的数据"
                    ))
                    continue

                # 设置默认值
                if not payload.get("task_status"):
                    payload["task_status"] = "待处理"

                valid_rows.append((idx, payload))
            except Exception as e:
                errors.append(BulkImportErrorItem(
                    row_index=idx,
                    message=f"数据解析失败: {str(e)}"
                ))

        # 第二步：文件内按 wifi_mac 去重（同一 MAC 以最后一条为准，避免同文件重复行重复落库）
        by_mac = {}
        for idx, payload in valid_rows:
            by_mac[payload["wifi_mac"]] = (idx, payload)

        # 第三步：查询库中已存在的 wifi_mac，拆分插入/更新两组
        mac_to_id = await ScWifiDataDao.get_sc_wifi_data_ids_by_macs(query_db, list(by_mac.keys()))
        insert_rows = []
        update_rows = []
        for mac, (_idx, payload) in by_mac.items():
            if mac in mac_to_id:
                update_payload = {
                    k: v for k, v in payload.items()
                    if k not in cls._BULK_UPDATE_EXCLUDED_FIELDS
                }
                if update_payload:
                    update_rows.append({"id": mac_to_id[mac], **update_payload})
            else:
                insert_rows.append(payload)

        # 第四步：单事务执行插入 + 更新
        success_count = 0
        if insert_rows or update_rows:
            try:
                if insert_rows:
                    await ScWifiDataDao.bulk_insert_sc_wifi_data(
                        query_db, insert_rows, batch_size=1000
                    )
                if update_rows:
                    await ScWifiDataDao.bulk_update_sc_wifi_data(query_db, update_rows)
                await mark_dirty(query_db)
                # 整个批次只提交一次事务
                await query_db.commit()
                success_count = len(valid_rows)
                logger.info(
                    f"WiFi数据批量导入成功: 新增{len(insert_rows)}行, 更新{len(update_rows)}行, "
                    f"有效行{len(valid_rows)}/{total}"
                )
            except Exception as e:
                # 数据库异常时回滚整个批次
                await query_db.rollback()
                logger.error(f"WiFi数据批量导入失败: {str(e)}")
                # 将所有有效行标记为失败
                for idx, _ in valid_rows:
                    errors.append(BulkImportErrorItem(
                        row_index=idx,
                        message=f"数据库写入失败: {str(e)}"
                    ))
                success_count = 0

        # 第五步：成功后清理Redis缓存（只清理一次）
        if success_count > 0:
            try:
                await cls._flush_cache(request.app.state.redis)
            except Exception as e:
                logger.warning(f"批量导入后清理Redis缓存失败: {str(e)}")

        return ScWifiDataBulkImportResponse(
            total=total,
            success=success_count,
            failed=total - success_count,
            errors=errors
        )

    @classmethod
    async def edit_sc_wifi_data_services(
        cls, request: Request, query_db: AsyncSession, row_id: int, page_object: ScWifiDataUpdateModel
    ):
        """更新WiFi数据记录"""
        try:
            existing = await ScWifiDataDao.get_sc_wifi_data_detail_by_id(query_db, row_id)
            if existing is None:
                return CrudResponseModel(is_success=False, message="修改失败，数据不存在")

            payload = page_object.model_dump(exclude_unset=True)
            logger.info(f'[edit_sc_wifi_data] row_id={row_id}, payload={payload}')
            if not payload:
                return CrudResponseModel(is_success=False, message="修改失败，无更新数据")

            await ScWifiDataDao.edit_sc_wifi_data(query_db, row_id, payload)
            await mark_dirty(query_db)
            await query_db.commit()
            await cls._flush_cache(request.app.state.redis)
            logger.info(f'[edit_sc_wifi_data] row_id={row_id} commit完成, payload={payload}')
            return CrudResponseModel(is_success=True, message="修改成功")
        except Exception as e:
            await query_db.rollback()
            raise e

    @classmethod
    async def delete_sc_wifi_data_services(
        cls, request: Request, query_db: AsyncSession, page_object: DeleteScWifiDataModel
    ):
        """删除WiFi数据记录"""
        if page_object.ids:
            try:
                ids = page_object.ids.split(",")
                await ScWifiDataDao.delete_sc_wifi_data(query_db, ids)
                await mark_dirty(query_db)
                await query_db.commit()
                await cls._flush_cache(request.app.state.redis)
                return CrudResponseModel(is_success=True, message="删除成功")
            except Exception as e:
                await query_db.rollback()
                raise e
        return CrudResponseModel(is_success=False, message="删除失败，ID为空")

    @classmethod
    async def get_sc_wifi_data_detail_services(cls, query_db: AsyncSession, row_id: int):
        """获取单条记录详情"""
        detail = await ScWifiDataDao.get_sc_wifi_data_detail_by_id(query_db, row_id)
        if detail:
            return ScWifiDataModel.model_validate(detail)
        return ScWifiDataModel()

    @classmethod
    async def get_wifi_point_operators_services(
        cls, query_db: AsyncSession, ids: List[int], max_ids: int = 500,
    ) -> ScWifiPointOperatorResponse:
        """按点位ID批量查询运营商（地图派单详情抽屉的 A/B 徽标用）

        WHY:
        - 抽屉此前只用「当前区县已加载的点位集合」反查运营商，任务点位跨区县时
          其他区县的点位查不到 → 没有 A/B 标识；且点位来自浏览器旧缓存时，
          id 在新库已不存在（清空重导后自增重置）→ 永远查不到。
        - 这里只返回 id/运营商/归属四项，不返回整行数据，泄露面最小。
        - 不做区县行级过滤：id 来自当前用户可见任务自己的 point_coords，
          若按区县过滤会把跨区县点位再次丢掉，等于没修。

        Args:
            ids: 点位ID列表（来自任务 point_coords）
            max_ids: 单次请求的ID上限，防止被用作全表探测
        """
        unique_ids = list(dict.fromkeys(int(i) for i in ids if isinstance(i, (int, float)) and int(i) > 0))
        if not unique_ids:
            return ScWifiPointOperatorResponse()
        if len(unique_ids) > max_ids:
            unique_ids = unique_ids[:max_ids]

        rows = await ScWifiDataDao.get_sc_wifi_data_operators_by_ids(query_db, unique_ids)
        found = {
            row_id: ScWifiPointOperatorModel(
                id=row_id, wifi_operator=operator, district=district, service_center=center,
            )
            for row_id, operator, district, center in rows
        }
        return ScWifiPointOperatorResponse(
            items=[found[i] for i in unique_ids if i in found],
            missing_ids=[i for i in unique_ids if i not in found],
        )

    @classmethod
    async def get_sync_meta_services(
        cls, request: Request, query_db: AsyncSession, city: str = "", district: str = "",
        branch_name: str = "",
        specialty_center: Optional[str] = None, specialty_block_all: bool = False,
        district_variants: Optional[List[str]] = None,
    ):
        """获取数据集摘要（total / max_id / max_updated_at），不做 Redis 缓存"""
        try:
            meta = await ScWifiDataDao.get_sync_meta(
                query_db, city, district, branch_name=branch_name,
                specialty_center=specialty_center, specialty_block_all=specialty_block_all,
                district_variants=district_variants,
            )
            return {"total": meta["total"], "max_id": meta["max_id"], "max_updated_at": meta["max_updated_at"]}
        except Exception as e:
            logger.error(f"获取 sync-meta 失败: {e}")
            raise

    @classmethod
    async def clear_cache_services(cls, request: Request) -> None:
        """清理所有 sc_wifi_data 列表 Redis 缓存"""
        redis = getattr(request.app.state, "redis", None)
        if redis:
            try:
                await cls._flush_cache(redis)
                logger.info("WiFi 数据 Redis 缓存已清理（手动触发）")
            except Exception as e:
                logger.warning(f"手动清理 Redis 缓存失败: {e}")
                raise

    @staticmethod
    async def export_sc_wifi_data_list_services(data_list: List):
        """导出WiFi数据为Excel"""
        columns = [
            "ID", "日期", "地市", "区县", "服务中心", "市场网格",
            "WiFi Mac", "WIFI运营商", "wifi设备经度", "wifi设备纬度",
            "归属楼宇ID", "归属物业点ID", "归属自然村ID", "所属自然村CH端质差分析", "WIFI设备覆盖分析",
            "连接手机数", "最强WIFI信号强度", "WIFI总采样点", "WIFI质差采样点(-70)", "WIFI质差采样点占比(-70)",
            "我宽异号数", "异宽我号数", "我宽我号数", "异宽异号数",
            "WIFI采样点数(8~13点)", "WIFI采样点数(13~18点)", "WIFI采样点数(18~23点)", "WIFI采样点数(其他时段)",
            "WIFI采样点占比(8~13点)", "WIFI采样点占比(13~18点)", "WIFI采样点占比(18~23点)", "WIFI采样点占比(其他时段)",
            "WIFI用户集中时段",
            "WIFI用户集中天数(8~13点)", "WIFI用户集中天数(13~18点)", "WIFI用户集中天数(18~23点)", "WIFI用户集中天数(其他时段)",
            "任务状态", "完成时间", "创建时间", "更新时间",
        ]
        new_data = []
        for item in (data_list or []):
            row = {
                "ID": item.get("id", ""),
                "日期": item.get("date", ""),
                "地市": item.get("city", ""),
                "区县": item.get("district", ""),
                "服务中心": item.get("service_center", ""),
                "市场网格": item.get("market_grid", ""),
                "WiFi Mac": item.get("wifi_mac", ""),
                "WIFI运营商": item.get("wifi_operator", ""),
                "wifi设备经度": item.get("longitude", ""),
                "wifi设备纬度": item.get("latitude", ""),
                "归属楼宇ID": item.get("building_id", ""),
                "归属物业点ID": item.get("property_id", ""),
                "归属自然村ID": item.get("village_id", ""),
                "所属自然村CH端质差分析": item.get("grid_id", ""),
                "WIFI设备覆盖分析": item.get("micro_grid_id", ""),
                "连接手机数": item.get("connected_devices", ""),
                "最强WIFI信号强度": item.get("strongest_signal", ""),
                "WIFI总采样点": item.get("total_samples", ""),
                "WIFI质差采样点(-70)": item.get("poor_samples", ""),
                "WIFI质差采样点占比(-70)": item.get("poor_sample_ratio", ""),
                "我宽异号数": item.get("my_broadband_other_number", ""),
                "异宽我号数": item.get("other_broadband_my_number", ""),
                "我宽我号数": item.get("my_broadband_my_number", ""),
                "异宽异号数": item.get("other_broadband_other_number", ""),
                "WIFI采样点数(8~13点)": item.get("samples_8_13", ""),
                "WIFI采样点数(13~18点)": item.get("samples_13_18", ""),
                "WIFI采样点数(18~23点)": item.get("samples_18_23", ""),
                "WIFI采样点数(其他时段)": item.get("samples_other", ""),
                "WIFI采样点占比(8~13点)": item.get("sample_ratio_8_13", ""),
                "WIFI采样点占比(13~18点)": item.get("sample_ratio_13_18", ""),
                "WIFI采样点占比(18~23点)": item.get("sample_ratio_18_23", ""),
                "WIFI采样点占比(其他时段)": item.get("sample_ratio_other", ""),
                "WIFI用户集中时段": item.get("concentration_period", ""),
                "WIFI用户集中天数(8~13点)": item.get("concentration_days_8_13", ""),
                "WIFI用户集中天数(13~18点)": item.get("concentration_days_13_18", ""),
                "WIFI用户集中天数(18~23点)": item.get("concentration_days_18_23", ""),
                "WIFI用户集中天数(其他时段)": item.get("concentration_days_other", ""),
                "任务状态": item.get("task_status", ""),
                "完成时间": item.get("finished_at", ""),
                "创建时间": item.get("created_at", ""),
                "更新时间": item.get("updated_at", ""),
            }
            new_data.append(row)
        return export_list2excel(columns, new_data)
