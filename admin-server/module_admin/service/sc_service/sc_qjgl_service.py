"""
弃降管理（sc_qjgl）业务逻辑层
"""
import json
import os
from datetime import datetime
from typing import List, Optional

from fastapi import Request
from sqlalchemy import select, text
from sqlalchemy.ext.asyncio import AsyncSession

from exceptions.exception import ServiceException
from module_admin.dao.sc_dao.sc_qjgl_dao import ScQjglDao
from module_admin.entity.do.sc_do.sc_qjgl_do import ScQjgl
from module_admin.entity.do.sc_do.sc_wifi_data_do import ScWifiData
from module_admin.service.sc_service.sc_wifi_data_service import ScWifiDataService
from module_admin.entity.vo.common_vo.common_vo import CrudResponseModel
from module_admin.entity.vo.sc_vo.sc_qjgl_vo import (
    DeleteScQjglModel,
    ScQjglCreateModel,
    ScQjglModel,
    ScQjglPageQueryModel,
    ScQjglUpdateModel,
)
from module_admin.entity.vo.sys_vo.user_vo import CurrentUserModel
from utils.common_util import export_list2excel
from utils.log_util import logger
from utils.sc_datasummary_util import mark_dirty

# 「成功态」工单状态：人工改为这些状态时需清空 return_reason
# WHY (2026-09-24): 自动审核判「已拒绝」会写入退回原因；管理员核实后手工改为
#   「已弃降」时，该原因即过期，会导致管理台/小程序仍显示「未通过」。
_SUCCESS_STATUSES = frozenset({"已弃降"})

# ── 审核人员（reviewer_name） ──
# WHY (2026-11-22): 数据报表需要展示「谁审核通过/拒绝」。
#   管理台人工审核 → 写入当前登录管理员姓名；小程序自动审核 → 写入「系统审核」。
#   状态回到流程中（待处理/进行中/已完结）时清空，避免陈旧结论误导。
_AUDIT_REJECTED_STATUSES = frozenset({"已拒绝"})
_STATUSES_WITHOUT_REVIEWER = frozenset({"待处理", "进行中", "已完结"})
SYSTEM_REVIEWER_NAME = "系统审核"


# ── 历史退回原因（2026-12-02） ──
# WHY: sc_qjgl.return_reason 只保存最近一次退回原因，重新提交会被清空、
#      再次驳回会被覆盖，管理台无法回看历次驳回。历史单独存在
#      return_reason_history（JSON 数组字符串）里，只追加不覆盖。
_REJECTED_STATUSES = frozenset({"已拒绝", "已驳回"})


def append_return_reason_history(raw: str | None, entry: dict) -> str:
    """把一次退回原因追加到历史 JSON 数组，返回新的 JSON 字符串。

    解析失败时按空数组处理（不因为脏数据丢掉本次记录）。
    """
    items: list = []
    if raw:
        try:
            parsed = json.loads(raw)
        except (TypeError, ValueError):
            parsed = None
        if isinstance(parsed, list):
            items = [item for item in parsed if isinstance(item, dict)]
    items.append(entry)
    return json.dumps(items, ensure_ascii=False)


def resolve_operator_name(current_user: Optional[CurrentUserModel]) -> Optional[str]:
    """取当前登录管理员的展示名（与收集模块口径一致：真实姓名优先）"""
    user = getattr(current_user, "user", None)
    if user is None:
        return None
    return user.real_name or user.nick_name or user.user_name


# ════════════════════ 媒体文件清理（2026-11-18） ════════════════════
# WHY: 管理端删除工单此前只删数据库行，绑定的视频/照片仍留在硬盘上，
#      长期累积占用磁盘，且属于「已删除但仍可访问」的数据残留。
#
# 与 Functions_web 上传服务共用同一存储目录（同机部署），
# 数据库里存的是前端可直接访问的相对 URL（如 /sc_qjgl/files/video/xxx.mp4）。
_QJGL_MEDIA_ROOT = (
    os.getenv("SC_QJGL_MEDIA_ROOT") or "/opt/yunshuoa/xcx_data/sc/qjgl"
).rstrip("/")
_QJGL_VIDEO_PREFIX = "/sc_qjgl/files/video/"
_QJGL_IMGS_PREFIX = "/sc_qjgl/files/imgs/"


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
    return os.path.join(_QJGL_MEDIA_ROOT, subdir, name)


def _parse_image_urls(image_paths) -> List[str]:
    """image_paths 为 JSON 数组字符串；脏数据按空处理，不影响主流程"""
    if not image_paths:
        return []
    try:
        data = json.loads(image_paths) if isinstance(image_paths, str) else image_paths
    except (ValueError, TypeError):
        logger.warning(f"sc_qjgl_image_paths_invalid raw={image_paths!r}")
        return []
    return [str(item) for item in data] if isinstance(data, list) else []


def _purge_media_files(video_path, image_paths) -> tuple:
    """物理删除工单绑定的视频与现场照片，返回 (成功数, 失败数)。

    调用时机：必须在记录删除事务 commit 成功之后。
    单个文件删除失败只记日志，不回滚数据库——记录已删，重试无意义。
    """
    targets: List[str] = []
    video_abs = _resolve_media_path(video_path, _QJGL_VIDEO_PREFIX, "video")
    if video_abs:
        targets.append(video_abs)
    for url in _parse_image_urls(image_paths):
        imgs_abs = _resolve_media_path(url, _QJGL_IMGS_PREFIX, "imgs")
        if imgs_abs:
            targets.append(imgs_abs)

    removed = failed = 0
    for abs_path in targets:
        try:
            if os.path.isfile(abs_path):
                os.remove(abs_path)
                removed += 1
            # 文件本就不存在 → 视为已清理，不计失败
        except OSError:
            failed += 1
            logger.warning(f"sc_qjgl_media_remove_failed path={abs_path}")
    return removed, failed


def _purge_replaced_media(
    old_video, old_images, new_video, new_images
) -> tuple:
    """只删除「旧有新无」的附件，返回 (成功数, 失败数)。

    调用时机：编辑/覆盖附件的事务 commit 成功之后。
    与 ``_purge_media_files`` 的区别：那个删光全部附件（删除工单用），
    这个只删被新值替换掉的旧文件，未更换的附件必须保留。
    """
    old_video_s = str(old_video or "").strip()
    new_video_s = str(new_video or "").strip()
    new_images_set = set(_parse_image_urls(new_images))

    targets: List[str] = []
    if old_video_s and old_video_s != new_video_s:
        video_abs = _resolve_media_path(old_video_s, _QJGL_VIDEO_PREFIX, "video")
        if video_abs:
            targets.append(video_abs)
    for url in _parse_image_urls(old_images):
        if url in new_images_set:
            continue
        imgs_abs = _resolve_media_path(url, _QJGL_IMGS_PREFIX, "imgs")
        if imgs_abs:
            targets.append(imgs_abs)

    removed = failed = 0
    for abs_path in targets:
        try:
            if os.path.isfile(abs_path):
                os.remove(abs_path)
                removed += 1
        except OSError:
            failed += 1
            logger.warning(f"sc_qjgl_media_remove_failed path={abs_path}")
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


# ── QJGL 工单状态 → WiFi 任务状态映射（与 Functions_web 侧保持一致）──
# 终态原样回写；其余状态（待处理/进行中/审批中/已拒绝等）统一恢复为「任务进行中」
QJGL_TO_WIFI_TASK_STATUS = {
    "待处理": "任务进行中",
    "进行中": "任务进行中",
    "待管理员审批": "任务进行中",
    "已拒绝": "任务进行中",
    "已驳回": "任务进行中",
    "已弃降": "已弃降",
    "已完结": "已完结",
}


async def _upgrade_qjgl_progress_on_approval(db: AsyncSession, wifi_data_id: int) -> None:
    """工单审核通过（已弃降）时，把任务进度中该点位包含「已弃降」的值（如「已弃降（待审核）」
    等变体）原地升级为「已弃降」。

    只升级不追加：小程序提交时写入的是「已弃降（待审核）」，审核通过后同一条
    变为「已弃降」，避免产生两条重复记录（与 Functions_web 侧逻辑保持一致）。
    """
    result = await db.execute(
        text(
            "SELECT id, task_progress_detail FROM biz_CoreData.sc_wifi_tasklist "
            "WHERE JSON_CONTAINS(point_coords, JSON_OBJECT('id', :wifi_data_id))"
        ),
        {"wifi_data_id": wifi_data_id},
    )
    tasks = result.fetchall()
    point_key = str(wifi_data_id)
    for task_id, detail in tasks:
        if not detail:
            continue
        try:
            progress = json.loads(detail)
        except (json.JSONDecodeError, TypeError):
            continue
        point_progress = progress.get(point_key)
        if not isinstance(point_progress, dict):
            continue
        changed = False
        for k, v in list(point_progress.items()):
            # 匹配包含「已弃降」的值（待审核/审核中/半角括号等变体），统一升级；已归一化则跳过
            if "已弃降" in v and v != "已弃降":
                point_progress[k] = "已弃降"
                changed = True
        if changed:
            await db.execute(
                text(
                    "UPDATE biz_CoreData.sc_wifi_tasklist SET task_progress_detail = :detail "
                    "WHERE id = :task_id"
                ),
                {"detail": json.dumps(progress, ensure_ascii=False), "task_id": task_id},
            )
            logger.info(
                "_upgrade_qjgl_progress_on_approval: wifi_data_id=%s task_id=%s 已弃降（待审核）→已弃降",
                wifi_data_id, task_id,
            )


async def _remove_latest_visit_progress_on_reject(db: AsyncSession, wifi_data_id: int) -> None:
    """管理员拒绝/驳回弃降工单时，删除该点位最新一次包含「已蓄水/已弃降」的触客记录。

    只删最新一条（提交工单写入的那次触客），其余历史触客保留并保持原顺序；
    同步删除 sc_task_progress_visit 中该次触客的时间记录，保证进度与时间一致。
    """
    result = await db.execute(
        text(
            "SELECT id, task_progress_detail FROM biz_CoreData.sc_wifi_tasklist "
            "WHERE JSON_CONTAINS(point_coords, JSON_OBJECT('id', :wifi_data_id))"
        ),
        {"wifi_data_id": wifi_data_id},
    )
    tasks = result.fetchall()
    point_key = str(wifi_data_id)
    for task_id, detail in tasks:
        if not detail:
            continue
        try:
            progress = json.loads(detail)
        except (json.JSONDecodeError, TypeError):
            continue
        point_progress = progress.get(point_key)
        if not isinstance(point_progress, dict) or not point_progress:
            continue
        # 最新一次 = 落库顺序（即触客顺序）最后一条命中项
        match_key = None
        for k, v in point_progress.items():
            if "已蓄水" in v or "已弃降" in v:
                match_key = k
        if match_key is None:
            continue
        del point_progress[match_key]
        await db.execute(
            text(
                "UPDATE biz_CoreData.sc_wifi_tasklist SET task_progress_detail = :detail "
                "WHERE id = :task_id"
            ),
            {"detail": json.dumps(progress, ensure_ascii=False), "task_id": task_id},
        )
        await db.execute(
            text(
                "DELETE FROM biz_CoreData.sc_task_progress_visit "
                "WHERE task_id = :task_id AND point_id = :point_id AND visit_count = :visit_count"
            ),
            {"task_id": task_id, "point_id": point_key, "visit_count": match_key},
        )
        logger.info(
            "_remove_latest_visit_progress_on_reject: wifi_data_id=%s task_id=%s removed=%s",
            wifi_data_id, task_id, match_key,
        )


async def _sync_wifi_task_status(db: AsyncSession, wifi_data_id: int | None, work_order_status: str | None) -> None:
    """根据 QJGL 工单状态同步更新关联的 sc_wifi_data.task_status

    使用 ORM 方式更新（load → assign → flush），确保 before_update 事件正常触发，
    与 sc_ckxs 的同步实现保持一致。本函数不执行 commit，由调用方管理事务。
    """
    if not wifi_data_id:
        logger.debug("_sync_wifi_task_status(qjgl): skip (wifi_data_id is None), work_order_status=%s", work_order_status)
        return

    mapped_status = QJGL_TO_WIFI_TASK_STATUS.get(work_order_status, "任务进行中")
    result = await db.execute(select(ScWifiData).where(ScWifiData.id == wifi_data_id))
    wifi = result.scalars().first()
    if wifi is None:
        logger.warning("_sync_wifi_task_status(qjgl): wifi_data_id=%s not found", wifi_data_id)
        return
    wifi.task_status = mapped_status
    await db.flush()
    logger.info(
        "_sync_wifi_task_status(qjgl): wifi_data_id=%s work_order_status=%s → task_status=%s",
        wifi_data_id, work_order_status, mapped_status,
    )
    # 工单审核通过（已弃降）时，同事务升级任务进度：已弃降（待审核）→已弃降
    if mapped_status == "已弃降":
        await _upgrade_qjgl_progress_on_approval(db, wifi_data_id)
    # 管理员拒绝/驳回时，删除该点位最新一次包含「已蓄水/已弃降」的触客记录
    if work_order_status in ("已拒绝", "已驳回"):
        await _remove_latest_visit_progress_on_reject(db, wifi_data_id)


class ScQjglService:
    """弃降管理服务层"""

    @classmethod
    async def get_sc_qjgl_list_services(
        cls, query_db: AsyncSession, query_object: ScQjglPageQueryModel, is_page: bool = False,
        branch_name: str = "",
        specialty_center: Optional[str] = None, specialty_block_all: bool = False,
        district_variants: Optional[List[str]] = None, allowed_phones: Optional[List[str]] = None,
        data_scope: Optional[str] = None,
    ):
        """获取登记记录列表（分页或不分页），非管理员按区县过滤；
        专业管理员叠加服务中心口径（默认参数不生效，现有身份行为不变）"""
        return await ScQjglDao.get_sc_qjgl_list(
            query_db, query_object, is_page, branch_name=branch_name,
            specialty_center=specialty_center, specialty_block_all=specialty_block_all,
            district_variants=district_variants, allowed_phones=allowed_phones,
            data_scope=data_scope,
        )

    @classmethod
    async def add_sc_qjgl_services(
        cls, request: Request, query_db: AsyncSession, page_object: ScQjglCreateModel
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
            dao_obj = ScQjglModel(**payload)
            await ScQjglDao.add_sc_qjgl(query_db, dao_obj)

            # 新建记录时若带有 wifi_data_id，同步更新关联的 sc_wifi_data.task_status
            if dao_obj.wifi_data_id:
                await _sync_wifi_task_status(query_db, dao_obj.wifi_data_id, dao_obj.work_order_status)
                # 同步后清除 WiFi 列表缓存，确保管理端立即看到最新状态
                redis = getattr(request.app.state, "redis", None) if request else None
                if redis:
                    await ScWifiDataService._flush_cache(redis)

            await mark_dirty(query_db)
            await query_db.commit()
            return CrudResponseModel(is_success=True, message="新增成功")
        except Exception as e:
            await query_db.rollback()
            raise e

    @classmethod
    async def edit_sc_qjgl_services(
        cls,
        request: Request,
        query_db: AsyncSession,
        row_id: int,
        page_object: ScQjglUpdateModel,
        current_user: Optional[CurrentUserModel] = None,
    ):
        """更新登记记录（部分字段更新）

        审核通过/拒绝时记录当前操作管理员为审核人员。
        """
        try:
            existing = await ScQjglDao.get_sc_qjgl_detail_by_id(query_db, row_id)
            if existing is None:
                return CrudResponseModel(is_success=False, message="修改失败，数据不存在")

            # 附件覆盖清理用：commit 后 ORM 对象会过期，先快照旧附件路径
            old_video_path = existing.video_path
            old_image_paths = existing.image_paths

            payload = page_object.model_dump(exclude_unset=True)
            if not payload:
                return CrudResponseModel(is_success=False, message="修改失败，无更新数据")

            # 若修改了 submitter_phone，重新计算区县分公司
            if "submitter_phone" in payload and not payload.get("branch_name"):
                new_phone = payload["submitter_phone"]
                if new_phone:
                    payload["branch_name"] = await _resolve_branch_name_from_phone(query_db, new_phone)

            # 若提供了 wifi_data_id，自动回填 WiFi 冗余字段
            if "wifi_data_id" in payload:
                await _populate_wifi_fields(query_db, payload)

            # 人工把状态改为成功态时，清空自动审核留下的退回原因。
            # WHY (2026-09-24): 自动审核判「已拒绝」会写入 return_reason（含「未通过」
            #   等文案）。管理员核实后手工改为「已弃降」时，该原因即成为过期信息，
            #   会让管理台与小程序仍显示「未通过」，与实际状态矛盾。
            if payload.get("work_order_status") in _SUCCESS_STATUSES:
                payload["return_reason"] = None

            # 审核人员：仅在工单状态真正变化时维护
            if (
                "work_order_status" in payload
                and payload["work_order_status"] != existing.work_order_status
            ):
                new_status = payload["work_order_status"]
                if new_status in _SUCCESS_STATUSES or new_status in _AUDIT_REJECTED_STATUSES:
                    payload["reviewer_name"] = resolve_operator_name(current_user)
                elif new_status in _STATUSES_WITHOUT_REVIEWER:
                    payload["reviewer_name"] = None

            # 历史退回原因：仅在「驳回」且确实带原因时追加一条。
            # 通过 / 其它状态变化不动历史，保证时间线只记录驳回。
            if (
                payload.get("work_order_status") in _REJECTED_STATUSES
                and (payload.get("return_reason") or "").strip()
            ):
                payload["return_reason_history"] = append_return_reason_history(
                    existing.return_reason_history,
                    {
                        "time": datetime.now().strftime("%Y-%m-%d %H:%M:%S"),
                        "reason": payload["return_reason"].strip(),
                        "reviewer": payload.get("reviewer_name")
                        or resolve_operator_name(current_user)
                        or SYSTEM_REVIEWER_NAME,
                        "status": payload["work_order_status"],
                        "source": "admin",
                    },
                )

            await ScQjglDao.edit_sc_qjgl(query_db, row_id, payload)

            # 若修改了 work_order_status，同步更新关联的 sc_wifi_data.task_status
            if "work_order_status" in payload:
                new_status = payload["work_order_status"]
                # 优先使用 payload 中的 wifi_data_id，否则回退到数据库已有值
                wifi_data_id = payload.get("wifi_data_id")
                if not wifi_data_id:
                    wifi_data_id = existing.wifi_data_id
                if wifi_data_id:
                    logger.info(
                        "edit_sc_qjgl: row_id=%s work_order_status %s→%s, syncing wifi_data_id=%s",
                        row_id, existing.work_order_status, new_status, wifi_data_id,
                    )
                    await _sync_wifi_task_status(query_db, wifi_data_id, new_status)
                    # 同步后清除 WiFi 列表缓存，确保管理端立即看到最新状态
                    redis = getattr(request.app.state, "redis", None) if request else None
                    if redis:
                        await ScWifiDataService._flush_cache(redis)
                else:
                    logger.warning(
                        "edit_sc_qjgl: row_id=%s work_order_status changed %s→%s but wifi_data_id is None, skip sync",
                        row_id, existing.work_order_status, new_status,
                    )

            await mark_dirty(query_db)
            await query_db.commit()

            # 附件被覆盖时，事务提交成功后再物理删除「旧有新无」的旧文件。
            # WHY (2026-11-25): 编辑改 video_path / image_paths 后旧文件不再被引用，
            #   不删会永久残留；只删旧有新无，未更换的附件保留。
            if "video_path" in payload or "image_paths" in payload:
                removed, failed = _purge_replaced_media(
                    old_video_path,
                    old_image_paths,
                    payload.get("video_path", old_video_path),
                    payload.get("image_paths", old_image_paths),
                )
                if removed or failed:
                    logger.info(
                        "edit_sc_qjgl: row_id=%s 旧附件清理 removed=%s failed=%s",
                        row_id, removed, failed,
                    )

            return CrudResponseModel(is_success=True, message="修改成功")
        except Exception as e:
            await query_db.rollback()
            raise e

    @classmethod
    async def delete_sc_qjgl_services(
        cls, request: Request, query_db: AsyncSession, page_object: DeleteScQjglModel
    ):
        """删除登记记录，并清理绑定的视频/照片物理文件。

        顺序（WHY）：
        1. 先查出待删记录快照 —— commit 后 ORM 对象失效，且需要拿到媒体路径；
        2. 数据库删除 + commit —— 只有库状态落定，才允许动文件；
           反过来「先删文件后删库」一旦事务回滚，就是不可恢复的数据丢失；
        3. commit 成功后逐个删除物理文件 —— 单文件失败只记日志，不回滚。
        """
        if page_object.ids:
            try:
                ids = [item.strip() for item in page_object.ids.split(",") if item.strip()]
                # 快照：视频路径 + 照片 URL 列表（commit 后无法再从 ORM 对象读取）
                records = await ScQjglDao.get_sc_qjgl_by_ids(query_db, ids)
                media_snapshots = [(row.video_path, row.image_paths) for row in records]

                await ScQjglDao.delete_sc_qjgl(query_db, ids)
                await mark_dirty(query_db)
                await query_db.commit()
            except Exception as e:
                await query_db.rollback()
                raise e

            # 事务已提交，此时才清理物理文件；失败文件仅留日志，不影响接口结果
            media_removed = media_failed = 0
            for video_path, image_paths in media_snapshots:
                removed, failed = _purge_media_files(video_path, image_paths)
                media_removed += removed
                media_failed += failed
            logger.info(
                f"sc_qjgl_delete ids={ids} db_rows={len(records)} "
                f"media_removed={media_removed} media_failed={media_failed}"
            )
            return CrudResponseModel(is_success=True, message="删除成功")
        return CrudResponseModel(is_success=False, message="删除失败，ID为空")

    @classmethod
    async def get_sc_qjgl_detail_services(cls, query_db: AsyncSession, row_id: int):
        """获取单条记录详情"""
        detail = await ScQjglDao.get_sc_qjgl_detail_by_id(query_db, row_id)
        if detail:
            return ScQjglModel.model_validate(detail)
        return ScQjglModel()

    @staticmethod
    async def export_sc_qjgl_list_services(data_list: List):
        """导出登记记录为Excel"""
        columns = [
            "ID",
            "工单号",
            "本网号码",
            "提交人姓名",
            "提交人联系方式",
            "异网号码",
            "异网归属",
            "办理主体",
            "客户姓名",
            "身份证号",
            "住址",
            "性别",
            "民族",
            "工单状态",
            "审核人员",
            "上传视频路径",
            "上传现场照片路径",
            "补充信息",
            "新增客户意向",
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
                "本网号码": item.get("local_number", ""),
                "提交人姓名": item.get("submitter_name", ""),
                "提交人联系方式": item.get("submitter_phone", "") or "-",
                "异网号码": item.get("remote_number", ""),
                "异网归属": item.get("remote_attribution", ""),
                "办理主体": item.get("handling_entity", ""),
                "客户姓名": item.get("customer_name", ""),
                "身份证号": item.get("id_number", ""),
                "住址": item.get("address", ""),
                "性别": item.get("gender", ""),
                "民族": item.get("ethnicity", ""),
                "工单状态": item.get("work_order_status", ""),
                "审核人员": item.get("reviewer_name", "") or "-",
                "上传视频路径": item.get("video_path", ""),
                "上传现场照片路径": item.get("image_paths", ""),
                "补充信息": item.get("supplementary_info", ""),
                "新增客户意向": item.get("new_customer_intent", ""),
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
