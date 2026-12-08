"""
触客蓄水信息登记（sc_ckxs）业务逻辑层
"""
import os
from datetime import datetime
from typing import List, Optional

from fastapi import Request
from sqlalchemy import select, text, update as sql_update
from sqlalchemy.ext.asyncio import AsyncSession

from exceptions.exception import ServiceException
from module_admin.dao.sc_dao.sc_ckxs_dao import ScCkxsDao
from module_admin.entity.do.sc_do.sc_ckxs_do import ScCkxs
from module_admin.entity.do.sc_do.sc_wifi_data_do import ScWifiData
from module_admin.entity.vo.common_vo.common_vo import CrudResponseModel
from module_admin.entity.vo.sc_vo.sc_ckxs_vo import (
    DeleteScCkxsModel,
    ScCkxsCreateModel,
    ScCkxsModel,
    ScCkxsPageQueryModel,
    ScCkxsUpdateModel,
)
from module_admin.entity.vo.sys_vo.user_vo import CurrentUserModel
from utils.common_util import export_list2excel
from utils.log_util import logger
from utils.sc_datasummary_util import mark_dirty
from utils.user_events import on_user_changed, UserChangedEvent

# 「成功态」工单状态：人工改为这些状态时需清空 return_reason
# WHY (2026-09-24): 自动审核判「已拒绝」会写入退回原因；管理员核实后手工改为
#   「已蓄水」时，该原因即过期，会导致管理台/小程序仍显示「未通过」。
_SUCCESS_STATUSES = frozenset({"已蓄水"})

# ── 审核人员（reviewer_name） ──
# WHY (2026-11-22): 数据报表需要展示「谁审核通过/拒绝」。
#   管理台人工审核 → 写入当前登录管理员姓名；小程序自动审核 → 写入「系统审核」。
#   状态回到流程中（待处理/进行中/已完结）时清空，避免陈旧结论误导。
_AUDIT_REJECTED_STATUSES = frozenset({"已拒绝"})
_STATUSES_WITHOUT_REVIEWER = frozenset({"待处理", "进行中", "已完结"})
SYSTEM_REVIEWER_NAME = "系统审核"


def resolve_operator_name(current_user: Optional[CurrentUserModel]) -> Optional[str]:
    """取当前登录管理员的展示名（与收集模块口径一致：真实姓名优先）"""
    user = getattr(current_user, "user", None)
    if user is None:
        return None
    return user.real_name or user.nick_name or user.user_name

# ════════════════════ 媒体文件清理（2026-11-19） ════════════════════
# WHY: 管理端删除工单此前只删数据库行，绑定的 APP 截图 / 问查算比单仍留在硬盘上，
#      长期累积占用磁盘，且属于「已删除但仍可访问」的数据残留。
#      小程序端（Functions_web）删除时本来就会清理，管理端此前漏了。
#
# 与 Functions_web 上传服务共用同一存储目录（同机部署），
# 数据库里存的是前端可直接访问的相对 URL：
#   app_imgs_path           → /sc_ckxs/files/app_imgs/{filename}
#   inquiry_comparison_path → /sc_ckxs/files/wcsb_imgs/{filename}
_CKXS_MEDIA_ROOT = (
    os.getenv("SC_CKXS_MEDIA_ROOT") or "/opt/yunshuoa/xcx_data/sc/ckxs"
).rstrip("/")
_CKXS_APP_IMGS_PREFIX = "/sc_ckxs/files/app_imgs/"
_CKXS_WCSB_IMGS_PREFIX = "/sc_ckxs/files/wcsb_imgs/"


def _resolve_media_path(url, prefix: str, subdir: str) -> Optional[str]:
    """把数据库中的相对 URL 解析为绝对路径；不合法返回 None。

    安全（路径穿越防护）：
    · 必须以上述模块专属前缀开头，避免脏数据指向其它模块的文件；
    · 取出的文件名必须与 basename 完全一致，即不允许出现任何目录分隔符、
      ``.`` 或 ``..``；否则视为脏数据跳过，绝不参与删除。
    """
    raw = str(url or "").strip()
    if not raw.startswith(prefix):
        return None
    name = raw[len(prefix):]
    if not name or name in (".", "..") or os.path.basename(name) != name:
        return None
    return os.path.join(_CKXS_MEDIA_ROOT, subdir, name)


def _purge_media_files(app_imgs_path, inquiry_comparison_path) -> tuple:
    """物理删除工单绑定的 APP 截图与问查算比单，返回 (成功数, 失败数)。

    调用时机：必须在记录删除事务 commit 成功之后。
    单个文件删除失败只记日志，不回滚数据库——记录已删，重试无意义。
    """
    targets: List[str] = []
    app_abs = _resolve_media_path(app_imgs_path, _CKXS_APP_IMGS_PREFIX, "app_imgs")
    if app_abs:
        targets.append(app_abs)
    wcsb_abs = _resolve_media_path(
        inquiry_comparison_path, _CKXS_WCSB_IMGS_PREFIX, "wcsb_imgs"
    )
    if wcsb_abs:
        targets.append(wcsb_abs)

    removed = failed = 0
    for abs_path in targets:
        try:
            if os.path.isfile(abs_path):
                os.remove(abs_path)
                removed += 1
            # 文件本就不存在 → 视为已清理，不计失败
        except OSError:
            failed += 1
            logger.warning(f"sc_ckxs_media_remove_failed path={abs_path}")
    return removed, failed


async def _resolve_branch_name_from_phone(db: AsyncSession, phone: str) -> str | None:
    """根据提交人手机号反查其所属完整部门路径（含服务中心级别）"""
    if not phone or not phone.strip():
        return None
    result = await db.execute(
        text("""
            SELECT d.dept_full_name
            FROM sys_AppData.sys_user u
            JOIN sys_AppData.sys_dept d ON u.dept_id = d.dept_id AND d.del_flag = '0'
            WHERE u.phonenumber = :phone AND u.del_flag = '0'
            LIMIT 1
        """),
        {"phone": phone.strip()},
    )
    row = result.fetchone()
    return row[0] if row else None


# ── CKXS 工单状态 → WiFi 任务状态映射 ──
CKXS_TO_WIFI_TASK_STATUS = {
    "待处理": "任务进行中",
    "待管理员审批": "任务进行中",
    "已拒绝": "任务进行中",
    "已蓄水": "已蓄水",
}


async def _populate_wifi_fields(db: AsyncSession, payload: dict) -> None:
    """如果 payload 中提供了 wifi_data_id，从 sc_wifi_data 查询并自动回填
    wifi_operator / longitude / latitude / grid_id / micro_grid_id / village_id 六个字段。

    使用 setdefault：仅当字段未显式传入时才自动填充，
    允许前端在未来手动覆盖自动值（兼容手动修正场景）。
    """
    wifi_data_id = payload.get("wifi_data_id")
    if not wifi_data_id:
        return
    result = await db.execute(select(ScWifiData).where(ScWifiData.id == wifi_data_id))
    wifi = result.scalars().first()
    if not wifi:
        logger.warning("_populate_wifi_fields: sc_wifi_data id=%s not found", wifi_data_id)
        return
    payload.setdefault("wifi_operator", wifi.wifi_operator)
    payload.setdefault("longitude", wifi.longitude)
    payload.setdefault("latitude", wifi.latitude)
    payload.setdefault("grid_id", wifi.grid_id)
    payload.setdefault("micro_grid_id", wifi.micro_grid_id)
    payload.setdefault("village_id", wifi.village_id)


async def _sync_wifi_task_status(db: AsyncSession, wifi_data_id: int | None, work_order_status: str | None) -> None:
    """根据 CKXS 工单状态同步更新关联的 sc_wifi_data.task_status

    同步规则：
    - work_order_status = '已蓄水'  → task_status = '已蓄水'
    - 其他状态                        → task_status = '任务进行中'

    使用 ORM 方式更新（load → assign → flush），确保 before_update 事件正常触发，
    从而自动联动 task_progress_detail。
    本函数不执行 commit，由调用方管理事务。
    """
    if not wifi_data_id:
        logger.debug("_sync_wifi_task_status: skip (wifi_data_id is None), work_order_status=%s", work_order_status)
        return

    mapped_status = CKXS_TO_WIFI_TASK_STATUS.get(work_order_status, "任务进行中")
    result = await db.execute(select(ScWifiData).where(ScWifiData.id == wifi_data_id))
    wifi = result.scalars().first()
    if wifi is None:
        logger.warning("_sync_wifi_task_status: wifi_data_id=%s not found", wifi_data_id)
        return
    wifi.task_status = mapped_status
    await db.flush()
    logger.info(
        "_sync_wifi_task_status: wifi_data_id=%s work_order_status=%s → task_status=%s",
        wifi_data_id, work_order_status, mapped_status,
    )


class ScCkxsService:
    """触客蓄水信息登记服务层"""

    @classmethod
    async def get_sc_ckxs_list_services(
        cls, query_db: AsyncSession, query_object: ScCkxsPageQueryModel, is_page: bool = False,
        branch_name: str = "",
        specialty_center: Optional[str] = None, specialty_block_all: bool = False,
        district_variants: Optional[List[str]] = None, allowed_phones: Optional[List[str]] = None,
        data_scope: Optional[str] = None,
    ):
        """获取登记记录列表（分页或不分页），非管理员按区县过滤；
        专业管理员叠加服务中心口径（默认参数不生效，现有身份行为不变）"""
        return await ScCkxsDao.get_sc_ckxs_list(
            query_db, query_object, is_page, branch_name=branch_name,
            specialty_center=specialty_center, specialty_block_all=specialty_block_all,
            district_variants=district_variants, allowed_phones=allowed_phones,
            data_scope=data_scope,
        )

    @classmethod
    async def add_sc_ckxs_services(
        cls, request: Request, query_db: AsyncSession, page_object: ScCkxsCreateModel
    ):
        """新增登记记录"""
        try:
            payload = page_object.model_dump(exclude_unset=True)
            if not payload.get("work_order_status"):
                payload["work_order_status"] = "待处理"  # 默认状态
            # 根据 submitter_phone 自动填入区县分公司
            submitter_phone = payload.get("submitter_phone", "")
            if submitter_phone and not payload.get("branch_name"):
                payload["branch_name"] = await _resolve_branch_name_from_phone(query_db, submitter_phone)
            # 根据 wifi_data_id 自动回填 WiFi 冗余字段
            await _populate_wifi_fields(query_db, payload)
            dao_obj = ScCkxsModel(**payload)
            await ScCkxsDao.add_sc_ckxs(query_db, dao_obj)

            # 新建记录时若带有 wifi_data_id，同步更新关联的 sc_wifi_data.task_status
            if dao_obj.wifi_data_id:
                await _sync_wifi_task_status(query_db, dao_obj.wifi_data_id, dao_obj.work_order_status)

            await mark_dirty(query_db)
            await query_db.commit()
            return CrudResponseModel(is_success=True, message="新增成功")
        except Exception as e:
            await query_db.rollback()
            raise e

    @classmethod
    async def edit_sc_ckxs_services(
        cls,
        request: Request,
        query_db: AsyncSession,
        row_id: int,
        page_object: ScCkxsUpdateModel,
        current_user: Optional[CurrentUserModel] = None,
    ):
        """更新登记记录（部分字段更新）

        若 work_order_status 发生变化，同步更新关联的 sc_wifi_data.task_status。
        审核通过/拒绝时记录当前操作管理员为审核人员。
        """
        try:
            existing = await ScCkxsDao.get_sc_ckxs_detail_by_id(query_db, row_id)
            if existing is None:
                return CrudResponseModel(is_success=False, message="修改失败，数据不存在")

            payload = page_object.model_dump(exclude_unset=True)
            if not payload:
                return CrudResponseModel(is_success=False, message="修改失败，无更新数据")

            # 若提供了 wifi_data_id，自动回填 WiFi 冗余字段
            if "wifi_data_id" in payload:
                await _populate_wifi_fields(query_db, payload)

            # 若修改了 submitter_phone，重新计算区县分公司
            if "submitter_phone" in payload and not payload.get("branch_name"):
                new_phone = payload["submitter_phone"]
                if new_phone:
                    payload["branch_name"] = await _resolve_branch_name_from_phone(query_db, new_phone)

            # 记录旧状态用于判断是否真正变化
            old_work_order_status = existing.work_order_status

            # 人工把状态改为成功态时，清空自动审核留下的退回原因。
            # WHY (2026-09-24): 自动审核判「已拒绝」会写入 return_reason（含「未通过」
            #   等文案）。管理员核实后手工改为「已蓄水」时，该原因即成为过期信息，
            #   会让管理台与小程序仍显示「未通过」，与实际状态矛盾。
            if payload.get("work_order_status") in _SUCCESS_STATUSES:
                payload["return_reason"] = None

            # 审核人员：仅在工单状态真正变化时维护
            if (
                "work_order_status" in payload
                and payload["work_order_status"] != old_work_order_status
            ):
                new_status = payload["work_order_status"]
                if new_status in _SUCCESS_STATUSES or new_status in _AUDIT_REJECTED_STATUSES:
                    payload["reviewer_name"] = resolve_operator_name(current_user)
                elif new_status in _STATUSES_WITHOUT_REVIEWER:
                    payload["reviewer_name"] = None

            await ScCkxsDao.edit_sc_ckxs(query_db, row_id, payload)

            # 若修改了 work_order_status，同步更新关联的 sc_wifi_data.task_status
            if "work_order_status" in payload:
                new_status = payload["work_order_status"]
                # 优先使用 payload 中的 wifi_data_id，否则回退到数据库已有值
                wifi_data_id = payload.get("wifi_data_id")
                if not wifi_data_id:
                    wifi_data_id = existing.wifi_data_id
                if wifi_data_id:
                    logger.info(
                        "edit_sc_ckxs: row_id=%s work_order_status %s→%s, syncing wifi_data_id=%s",
                        row_id, old_work_order_status, new_status, wifi_data_id,
                    )
                    await _sync_wifi_task_status(query_db, wifi_data_id, new_status)
                else:
                    logger.warning(
                        "edit_sc_ckxs: row_id=%s work_order_status changed %s→%s but wifi_data_id is None, skip sync",
                        row_id, old_work_order_status, new_status,
                    )

            await mark_dirty(query_db)
            await query_db.commit()
            return CrudResponseModel(is_success=True, message="修改成功")
        except Exception as e:
            await query_db.rollback()
            raise e

    @classmethod
    async def delete_sc_ckxs_services(
        cls, request: Request, query_db: AsyncSession, page_object: DeleteScCkxsModel
    ):
        """删除登记记录，并清理绑定的 APP 截图 / 问查算比单物理文件。

        顺序（WHY）：
        1. 先查出待删记录快照 —— commit 后 ORM 对象失效，且需要拿到媒体路径；
        2. 数据库删除 + commit —— 只有库状态落定，才允许动文件；
           反过来「先删文件后删库」一旦事务回滚，就是不可恢复的数据丢失；
        3. commit 成功后逐个删除物理文件 —— 单文件失败只记日志，不回滚。
        """
        if page_object.ids:
            try:
                ids = [item.strip() for item in page_object.ids.split(",") if item.strip()]
                # 快照：APP 截图 + 问查算比单（commit 后无法再从 ORM 对象读取）
                records = await ScCkxsDao.get_sc_ckxs_by_ids(query_db, ids)
                media_snapshots = [
                    (row.app_imgs_path, row.inquiry_comparison_path) for row in records
                ]

                await ScCkxsDao.delete_sc_ckxs(query_db, ids)
                await mark_dirty(query_db)
                await query_db.commit()
            except Exception as e:
                await query_db.rollback()
                raise e

            # 事务已提交，此时才清理物理文件；失败文件仅留日志，不影响接口结果
            media_removed = media_failed = 0
            for app_imgs_path, inquiry_comparison_path in media_snapshots:
                removed, failed = _purge_media_files(
                    app_imgs_path, inquiry_comparison_path
                )
                media_removed += removed
                media_failed += failed
            logger.info(
                f"sc_ckxs_delete ids={ids} db_rows={len(records)} "
                f"media_removed={media_removed} media_failed={media_failed}"
            )
            return CrudResponseModel(is_success=True, message="删除成功")
        return CrudResponseModel(is_success=False, message="删除失败，ID为空")

    @classmethod
    async def get_sc_ckxs_detail_services(cls, query_db: AsyncSession, row_id: int):
        """获取单条记录详情"""
        detail = await ScCkxsDao.get_sc_ckxs_detail_by_id(query_db, row_id)
        if detail:
            return ScCkxsModel.model_validate(detail)
        return ScCkxsModel()

    @staticmethod
    async def export_sc_ckxs_list_services(data_list: List):
        """导出登记记录为Excel"""
        columns = [
            "ID",
            "工单号",
            "关键人姓名",
            "关键人手机号",
            "关键人住址",
            "具体单元门牌号",
            "号码归属",
            "套餐档次",
            "实际消费",
            "宽带成员数",
            "预约下次办理时间",
            "备注预约套餐",
            "APP图片路径",
            "问查算比单路径",
            "补充信息",
            "新增客户意向",
            "工单状态",
            "审核人员",
            "提交人姓名",
            "提交人手机号",
            "创建时间",
            "更新时间",
            "关联WiFi数据ID",
            "WIFI运营商",
            "wifi设备经度",
            "wifi设备纬度",
            "所属自然村CH端质差分析",
            "WIFI设备覆盖分析",
        ]
        new_data = []
        for item in (data_list or []):
            row = {
                "ID": item.get("id", ""),
                "工单号": item.get("work_order_no", ""),
                "关键人姓名": item.get("contact_name", ""),
                "关键人手机号": item.get("contact_phone", "") or "-",
                "关键人住址": item.get("contact_address", ""),
                "具体单元门牌号": item.get("unit_door_number", ""),
                "号码归属": item.get("number_attribution", ""),
                "套餐档次": item.get("package_tier", ""),
                "实际消费": item.get("actual_consumption", ""),
                "宽带成员数": item.get("broadband_member_count", ""),
                "预约下次办理时间": item.get("next_appointment_time", ""),
                "备注预约套餐": item.get("appointment_package_remark", ""),
                "APP图片路径": item.get("app_imgs_path", ""),
                "问查算比单路径": item.get("inquiry_comparison_path", ""),
                "补充信息": item.get("supplementary_info", ""),
                "新增客户意向": item.get("new_customer_intent", ""),
                "工单状态": item.get("work_order_status", ""),
                "审核人员": item.get("reviewer_name", "") or "-",
                "提交人姓名": item.get("submitter_name", ""),
                "提交人手机号": item.get("submitter_phone", "") or "-",
                "创建时间": item.get("create_time", ""),
                "更新时间": item.get("update_time", ""),
                "关联WiFi数据ID": item.get("wifi_data_id", ""),
                "WIFI运营商": item.get("wifi_operator", ""),
                "wifi设备经度": item.get("longitude", ""),
                "wifi设备纬度": item.get("latitude", ""),
                "所属网格ID": item.get("grid_id", ""),
                "微网格ID": item.get("micro_grid_id", ""),
            }
            new_data.append(row)
        return export_list2excel(columns, new_data)


# ── 用户变更事件监听 ──
@on_user_changed
async def _sync_ckxs_on_user_changed(db: AsyncSession, event: UserChangedEvent):
    """用户信息变更后同步 sc_ckxs 冗余字段"""
    if not event.name_changed and not event.phone_changed:
        return
    ckxs_update = {}
    if event.name_changed:
        ckxs_update['submitter_name'] = event.new_display_name
    if event.phone_changed and event.old_phone:
        ckxs_update['submitter_phone'] = event.new_phone
    if ckxs_update:
        await db.execute(
            sql_update(ScCkxs).where(ScCkxs.submitter_phone == event.old_phone).values(**ckxs_update)
        )
