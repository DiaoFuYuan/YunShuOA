"""
WiFi任务列表（sc_wifi_tasklist）业务逻辑层
"""
import json
from typing import List, Optional

from fastapi import Request
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from module_admin.dao.sc_dao.sc_wifi_tasklist_dao import ScWifiTasklistDao
from module_admin.dao.sc_dao.sc_wifi_data_dao import ScWifiDataDao
from module_admin.entity.do.sc_do.sc_task_progress_visit_do import ScTaskProgressVisit  # noqa: F401  # 注册建表模型
from module_admin.entity.vo.common_vo.common_vo import CrudResponseModel
from module_admin.entity.vo.sc_vo.sc_wifi_tasklist_vo import (
    DeleteScWifiTasklistModel,
    ScWifiTasklistCreateModel,
    ScWifiTasklistModel,
    ScWifiTasklistPageQueryModel,
    ScWifiTasklistPointModel,
    ScWifiTasklistUpdateModel,
)
from module_admin.entity.vo.sc_vo.sc_wifi_data_vo import ScWifiDataModel
from module_admin.service.sys_service.login_service import CurrentUserModel
from utils.common_util import export_list2excel, SqlalchemyUtil
from utils.sc_datasummary_util import mark_dirty
from utils.data_scope_util import get_level4_full_path_by_phone
from utils.sc_visit_time_util import (
    VISIT_UPSERT_SQL,
    format_visit_time,
    visit_upsert_params,
)


class ScWifiTasklistService:
    """WiFi任务列表服务层"""

    @classmethod
    async def get_sc_wifi_tasklist_list_services(
        cls, query_db: AsyncSession, query_object: ScWifiTasklistPageQueryModel, is_page: bool = False,
        specialty_center: Optional[str] = None, specialty_full_path: Optional[str] = None,
        specialty_owner_phones: Optional[List[str]] = None, specialty_block_all: bool = False,
    ):
        """获取WiFi任务列表（分页或不分页）

        specialty_* 参数仅由 controller 在 scope_level=='specialty' 时下发；
        本服务无 Redis 缓存（列表实时查库），不存在缓存键隔离问题。
        """
        return await ScWifiTasklistDao.get_sc_wifi_tasklist_list(
            query_db, query_object, is_page,
            specialty_center=specialty_center, specialty_full_path=specialty_full_path,
            specialty_owner_phones=specialty_owner_phones, specialty_block_all=specialty_block_all,
        )

    @classmethod
    async def add_sc_wifi_tasklist_services(
        cls, request: Request, query_db: AsyncSession, page_object: ScWifiTasklistCreateModel,
        current_user: CurrentUserModel = None, force_service_center: Optional[str] = None
    ):
        """新增WiFi任务列表记录"""
        try:
            payload = page_object.model_dump(exclude_unset=True)
            if not payload.get("status"):
                payload["status"] = "待处理"
            # 专业管理员（激活）强制写规范化全路径：历史数据混存短名/双空格全路径两种格式，
            # 新建统一全路径（格式治理），忽略前端传值
            if force_service_center:
                payload["service_center"] = force_service_center
            # 创建人信息：优先取请求传入值，未提供时按当前登录用户自动填入
            user = current_user.user if current_user else None
            if not payload.get("created_by_name") and user:
                payload["created_by_name"] = user.real_name or user.nick_name or user.user_name
            if not payload.get("created_by_phone") and user:
                payload["created_by_phone"] = user.phonenumber
            # 非专业管理员：前端只传第4级短名（或未传），统一按指派人→创建人手机号
            # 反查部门树，把 service_center 自动补全为 4 级全路径；查不到则保持原值
            if not force_service_center:
                resolved = (
                    await get_level4_full_path_by_phone(query_db, payload.get("assigned_user_phone"))
                    or await get_level4_full_path_by_phone(query_db, payload.get("created_by_phone"))
                )
                if resolved:
                    payload["service_center"] = resolved
            dao_obj = ScWifiTasklistModel(**payload)
            db_obj = await ScWifiTasklistDao.add_sc_wifi_tasklist(query_db, dao_obj)
            await mark_dirty(query_db)
            await query_db.commit()
            result = SqlalchemyUtil.base_to_dict(db_obj)
            return CrudResponseModel(is_success=True, message="新增成功", result=result)
        except Exception as e:
            await query_db.rollback()
            raise e

    @classmethod
    async def edit_sc_wifi_tasklist_services(
        cls, request: Request, query_db: AsyncSession, row_id: int, page_object: ScWifiTasklistUpdateModel
    ):
        """更新WiFi任务列表记录"""
        try:
            existing = await ScWifiTasklistDao.get_sc_wifi_tasklist_detail_by_id(query_db, row_id)
            if existing is None:
                return CrudResponseModel(is_success=False, message="修改失败，数据不存在")
            payload = page_object.model_dump(exclude_unset=True)
            if not payload:
                return CrudResponseModel(is_success=False, message="修改失败，无更新数据")
            # 派发/改服务中心时自动补全 4 级全路径：前端只传被指派人短名，
            # 按指派人→创建人手机号反查部门树（查不到则保持前端原值）
            if payload.get("assigned_user_phone") or payload.get("service_center"):
                resolved = (
                    await get_level4_full_path_by_phone(query_db, payload.get("assigned_user_phone"))
                    or await get_level4_full_path_by_phone(query_db, payload.get("created_by_phone"))
                )
                if resolved:
                    payload["service_center"] = resolved
            await ScWifiTasklistDao.edit_sc_wifi_tasklist(query_db, row_id, payload)
            await mark_dirty(query_db)
            await query_db.commit()
            updated = await ScWifiTasklistDao.get_sc_wifi_tasklist_detail_by_id(query_db, row_id)
            updated_dict = ScWifiTasklistModel.model_validate(updated).model_dump() if updated else None
            return CrudResponseModel(is_success=True, message="修改成功", result=updated_dict)
        except Exception as e:
            await query_db.rollback()
            raise e

    @classmethod
    async def delete_sc_wifi_tasklist_services(
        cls, request: Request, query_db: AsyncSession, page_object: DeleteScWifiTasklistModel
    ):
        """删除WiFi任务列表记录"""
        if page_object.ids:
            try:
                ids = page_object.ids.split(",")
                await ScWifiTasklistDao.delete_sc_wifi_tasklist(query_db, ids)
                await mark_dirty(query_db)
                await query_db.commit()
                return CrudResponseModel(is_success=True, message="删除成功")
            except Exception as e:
                await query_db.rollback()
                raise e
        return CrudResponseModel(is_success=False, message="删除失败，ID为空")

    @classmethod
    async def get_sc_wifi_tasklist_detail_services(cls, query_db: AsyncSession, row_id: int):
        """获取单条记录详情"""
        detail = await ScWifiTasklistDao.get_sc_wifi_tasklist_detail_by_id(query_db, row_id)
        if detail:
            return ScWifiTasklistModel.model_validate(detail)
        return ScWifiTasklistModel()

    @classmethod
    async def get_task_wifi_data_services(cls, query_db: AsyncSession, task_id: int):
        """根据任务ID获取该任务下所有点位对应的WiFi采样数据"""
        # 1. 查询任务记录
        task = await ScWifiTasklistDao.get_sc_wifi_tasklist_detail_by_id(query_db, task_id)
        if not task:
            return None, "任务不存在"

        # 2. 解析 point_coords JSON，提取点位ID列表
        try:
            point_coords = json.loads(task.point_coords) if isinstance(task.point_coords, str) else task.point_coords
        except (json.JSONDecodeError, TypeError):
            return None, "任务点位坐标数据格式异常"

        if not point_coords:
            return [], None

        point_ids = [p["id"] for p in point_coords if "id" in p]
        if not point_ids:
            return [], None

        # 3. 根据点位ID批量查询 sc_wifi_data
        data_records = await ScWifiDataDao.get_sc_wifi_data_by_ids(query_db, point_ids)

        # 4. 转换为视图模型列表
        result = [ScWifiDataModel.model_validate(r).model_dump() for r in data_records]
        return result, None

    @staticmethod
    def _parse_point_coords(raw):
        """解析任务 point_coords JSON 为点位列表，返回 (列表, 错误信息)。"""
        try:
            parsed = json.loads(raw) if isinstance(raw, str) else raw
        except (json.JSONDecodeError, TypeError):
            return None, "任务点位坐标数据格式异常"
        if parsed is None:
            parsed = []
        if not isinstance(parsed, list):
            return None, "任务点位坐标数据格式异常"
        return parsed, None

    @staticmethod
    def _point_id(point) -> Optional[int]:
        """提取点位ID（容忍字符串形式），无法转换时返回 None。"""
        raw_id = point.get("id") if isinstance(point, dict) else None
        try:
            return int(raw_id) if raw_id is not None else None
        except (TypeError, ValueError):
            return None

    @classmethod
    async def add_task_points_services(
        cls, query_db: AsyncSession, task_id: int, points: List[ScWifiTasklistPointModel]
    ):
        """向任务 point_coords 追加点位（按点位ID去重），同步维护 point_count。"""
        try:
            task = await ScWifiTasklistDao.get_sc_wifi_tasklist_detail_by_id(query_db, task_id)
            if not task:
                return CrudResponseModel(is_success=False, message="任务不存在")
            existing, err = cls._parse_point_coords(task.point_coords)
            if err:
                return CrudResponseModel(is_success=False, message=err)
            existing_ids = {cls._point_id(p) for p in existing} - {None}
            added = 0
            for point in points:
                payload = point.model_dump(exclude_none=True)
                point_id = payload.get("id")
                if point_id is None or int(point_id) in existing_ids:
                    continue
                existing.append(payload)
                existing_ids.add(int(point_id))
                added += 1
            if added == 0:
                return CrudResponseModel(is_success=False, message="新增失败，点位ID为空或均已存在于任务中")
            await ScWifiTasklistDao.edit_sc_wifi_tasklist(
                query_db, task_id,
                {
                    "point_coords": json.dumps(existing, ensure_ascii=False),
                    "point_count": len(existing),
                },
            )
            await mark_dirty(query_db)
            await query_db.commit()
            return CrudResponseModel(
                is_success=True,
                message=f"新增成功，追加 {added} 个点位",
                result={"added": added, "point_count": len(existing), "point_coords": existing},
            )
        except Exception as e:
            await query_db.rollback()
            raise e

    @classmethod
    async def delete_task_points_services(
        cls, query_db: AsyncSession, task_id: int, point_ids: List[int]
    ):
        """从任务 point_coords 删除指定点位，同步清理触客进度并维护 point_count。"""
        try:
            task = await ScWifiTasklistDao.get_sc_wifi_tasklist_detail_by_id(query_db, task_id)
            if not task:
                return CrudResponseModel(is_success=False, message="任务不存在")
            existing, err = cls._parse_point_coords(task.point_coords)
            if err:
                return CrudResponseModel(is_success=False, message=err)
            target_ids = {int(pid) for pid in point_ids}
            kept = []
            removed = 0
            for point in existing:
                if cls._point_id(point) in target_ids:
                    removed += 1
                else:
                    kept.append(point)
            if removed == 0:
                return CrudResponseModel(is_success=False, message="删除失败，任务中未找到匹配的点位")
            payload = {
                "point_coords": json.dumps(kept, ensure_ascii=False),
                "point_count": len(kept),
            }
            # 被删点位的触客进度一并清理，避免进度视图残留已不存在的点位
            if task.task_progress_detail:
                try:
                    progress = json.loads(task.task_progress_detail)
                except (json.JSONDecodeError, TypeError):
                    progress = None
                if isinstance(progress, dict):
                    changed = False
                    for pid in target_ids:
                        if str(pid) in progress:
                            del progress[str(pid)]
                            changed = True
                    if changed:
                        payload["task_progress_detail"] = json.dumps(progress, ensure_ascii=False)
            await ScWifiTasklistDao.edit_sc_wifi_tasklist(query_db, task_id, payload)
            await mark_dirty(query_db)
            await query_db.commit()
            return CrudResponseModel(
                is_success=True,
                message=f"删除成功，移除 {removed} 个点位",
                result={"removed": removed, "point_count": len(kept), "point_coords": kept},
            )
        except Exception as e:
            await query_db.rollback()
            raise e

    # 注意：当前无路由暴露此导出（死代码保留）；未来如暴露导出端点，
    # 必须应用 specialty 过滤并与列表接口口径一致，防止借导出绕过服务中心数据范围
    @staticmethod
    async def export_sc_wifi_tasklist_list_services(data_list: List):
        """导出WiFi任务列表为Excel"""
        columns = [
            "ID", "任务名称", "点位数量", "多边形坐标", "点位坐标",
            "指派人姓名", "指派人电话", "指派人账号", "创建人姓名", "创建人联系方式", "服务中心", "状态",
            "完成时间", "创建时间", "更新时间",
        ]
        new_data = []
        for item in (data_list or []):
            row = {
                "ID": item.get("id", ""),
                "任务名称": item.get("task_name", ""),
                "点位数量": item.get("point_count", ""),
                "多边形坐标": item.get("polygon_coords", ""),
                "点位坐标": item.get("point_coords", ""),
                "指派人姓名": item.get("assigned_user_name", ""),
                "指派人电话": item.get("assigned_user_phone", "") or "-",
                "指派人账号": item.get("assigned_user_account", ""),
                "创建人姓名": item.get("created_by_name", "") or "-",
                "创建人联系方式": item.get("created_by_phone", "") or "-",
                "服务中心": item.get("service_center", ""),
                "状态": item.get("status", ""),
                "完成时间": item.get("finished_at", ""),
                "创建时间": item.get("created_at", ""),
                "更新时间": item.get("updated_at", ""),
            }
            new_data.append(row)
        return export_list2excel(columns, new_data)

    @classmethod
    async def update_task_progress_detail_services(
        cls, request: Request, query_db: AsyncSession, task_id: int,
        point_id: str, visit_count: str, visit_status: str
    ):
        """
        更新任务进度详情（触客记录）

        参数：
        - task_id: 任务ID
        - point_id: 点位ID
        - visit_count: 触客次数（如："第一次"、"第二次"）
        - visit_status: 触客状态（如："不在家"、"已完成"）
        """
        try:
            # 1. 查询任务记录
            task = await ScWifiTasklistDao.get_sc_wifi_tasklist_detail_by_id(query_db, task_id)
            if not task:
                return CrudResponseModel(is_success=False, message="任务不存在")

            # 2. 解析现有的 task_progress_detail
            existing_progress = {}
            if task.task_progress_detail:
                try:
                    existing_progress = json.loads(task.task_progress_detail)
                except (json.JSONDecodeError, TypeError):
                    existing_progress = {}

            # 3. 更新指定点位的触客记录
            if point_id not in existing_progress:
                existing_progress[point_id] = {}

            existing_progress[point_id][visit_count] = visit_status

            # 4. 保存更新后的 task_progress_detail；触客时间与状态在同一事务中落库。
            #    重复同步同一条记录（同 task_id+point_id+visit_count）时 upsert 不覆盖原时间。
            updated_progress = json.dumps(existing_progress, ensure_ascii=False)
            await ScWifiTasklistDao.edit_sc_wifi_tasklist(
                query_db, task_id, {"task_progress_detail": updated_progress}
            )
            await query_db.execute(
                VISIT_UPSERT_SQL,
                visit_upsert_params(task_id, point_id, visit_count),
            )
            await mark_dirty(query_db)
            await query_db.commit()

            return CrudResponseModel(
                is_success=True,
                message=f"触客记录更新成功：点位{point_id} - {visit_count} - {visit_status}"
            )
        except Exception as e:
            await query_db.rollback()
            raise e

    @classmethod
    async def get_task_progress_detail_services(
        cls, query_db: AsyncSession, task_id: int, include_time: bool = False
    ):
        """获取任务进度详情

        include_time=False（默认）保持既有「次数 -> 状态字符串」结构；
        include_time=True 时每次的值变为 {"visit_status": ..., "visit_time": ...}，
        老记录无可靠时间时 visit_time 为 null。
        """
        task = await ScWifiTasklistDao.get_sc_wifi_tasklist_detail_by_id(query_db, task_id)
        if not task:
            return None, "任务不存在"

        if not task.task_progress_detail:
            return {}, None

        try:
            progress_detail = json.loads(task.task_progress_detail)
        except (json.JSONDecodeError, TypeError):
            return {}, None

        if not include_time:
            return progress_detail, None

        # 合并触客时间：仅按 JSON 中的键返回，表里没有的行 → visit_time 为 null（老记录）
        rows = await query_db.execute(
            text(
                "SELECT point_id, visit_count, visit_time FROM biz_CoreData.sc_task_progress_visit "
                "WHERE task_id = :task_id"
            ),
            {"task_id": task_id},
        )
        visit_times = {(str(r[0]), str(r[1])): r[2] for r in rows.fetchall()}

        result = {}
        for point_id, records in progress_detail.items():
            if isinstance(records, dict):
                result[point_id] = {
                    visit_count: {
                        "visit_status": visit_status,
                        "visit_time": format_visit_time(
                            visit_times.get((str(point_id), str(visit_count)))
                        ),
                    }
                    for visit_count, visit_status in records.items()
                }
            else:
                result[point_id] = records
        return result, None
