"""
弃降（sc_qjgl）工单 OCR 自动审核

审核口径（2026-09-23 定）：
    弃降的现场照片里通常同时拍到 **身份证 + 话费账单 + 问查算比单**，
    因此审核需同时校验「账单上的手机号」与「身份证上的身份证号 / 姓名」。

判定表（按优先级从上到下）：

    | 手机号 | 身份证号 | 姓名 | 判定           |
    | :---: | :------: | :--: | :------------- |
    |  ❌   |   任意   | 任意 | 已拒绝         |
    |  ✅   | 未识别到 | 任意 | 待管理员审批   |
    |  ✅   |    ✅    | 任意 | 已弃降（通过） |
    |  ✅   |    ❌    |  ✅  | 待管理员审批   |
    |  ✅   |    ❌    |  ❌  | 已拒绝         |

    - 手机号不一致 → 直接拒绝（最高优先级）
    - 未识别到身份证 → 转人工（可能没拍或拍不清）
    - 身份证号命中 → 直接通过，不再看姓名
    - 身份证号不符但姓名相符 → 转人工（可能是录入错误或 OCR 误差）
    - 身份证号与姓名都不符 → 直接拒绝

与蓄水（sc_ckxs）的关系：
    复用同一套底层能力（OCR 实例、姓名/手机号打码降级匹配、图片指纹），
    但**审核逻辑独立**，互不影响。
    调度上「先蓄水、后弃降」，共用同一个 OCR 实例，避免模型重复加载。

号码字段说明（两个都要查）：
    local_number  本网号码
    remote_number 异网号码（实测账单图上常出现的是这一类）
"""
from __future__ import annotations

import logging
import os
import re
from datetime import datetime

from sqlalchemy.orm import Session

logger = logging.getLogger(__name__)

# ── 工单状态 ──
QJGL_STATUS_PASSED = "已弃降"           # 审核通过
QJGL_STATUS_REJECTED = "已拒绝"          # 直接拒绝
QJGL_STATUS_PENDING_REVIEW = "待管理员审批"  # 转人工核对

# 审核人员字段的系统侧固定值（管理台人工审核会改写为管理员姓名）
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

# ── 身份证识别 ──
# 身份证正面（有姓名/住址/公民身份号码）的强特征词
SFZ_KEYWORDS: tuple[str, ...] = (
    "居民身份证",
    "公民身份号码",
    "签发机关",
    "中华人民共和国居民",
)
# 18 位身份证号（末位可为 X）
ID_NUMBER_RE = re.compile(r"\d{17}[\dXx]")

# 连续失败上限（与蓄水一致，避免坏记录永久阻塞队列）
MAX_AUDIT_RETRIES = 3
_audit_failures: dict[int, int] = {}


# ──────────────────────────── 文本抽取与判定 ────────────────────────────

def _flatten(items: list[dict]) -> list[str]:
    """OCR 文本项 → 纯文本列表"""
    return [it.get("text", "") for it in items]


def detect_id_card(texts: list[str]) -> bool:
    """判断图中是否出现身份证"""
    return any(kw in t for t in texts for kw in SFZ_KEYWORDS)


def extract_id_numbers(texts: list[str]) -> set[str]:
    """从 OCR 文本中提取所有 18 位身份证号（去空格后大写）"""
    found: set[str] = set()
    for t in texts:
        flat = re.sub(r"\s", "", t or "")
        for m in ID_NUMBER_RE.finditer(flat):
            found.add(m.group(0).upper())
    return found


def id_number_matches(db_id_number: str | None, texts: list[str]) -> tuple[bool, str]:
    """比对表单身份证号是否出现在图中。

    Returns:
        (是否命中, 证据文本)
    """
    if not db_id_number:
        return False, ""
    target = re.sub(r"\s", "", db_id_number).upper()
    if len(target) != 18:
        return False, ""

    if target in extract_id_numbers(texts):
        return True, target

    # 兜底：OCR 可能把身份证号与相邻文字粘连，退化为「包含」判断
    for t in texts:
        if target in re.sub(r"\s", "", t or "").upper():
            return True, target
    return False, ""


def _numbers_in_form(value: str | None) -> list[str]:
    """表单号码字段可能含多个号码（如 '本网号码/异网号码'），全部拆出来"""
    if not value:
        return []
    return re.findall(r"\d{11}", value) or [v for v in re.split(r"[^\d]", value) if v]


def evaluate_qjgl_audit(
    customer_name: str | None,
    id_number: str | None,
    local_number: str | None,
    remote_number: str | None,
    items: list[dict],
) -> dict:
    """依据 OCR 结果判定弃降工单。

    Args:
        customer_name: 表单客户姓名
        id_number:     表单身份证号
        local_number:  表单本网号码
        remote_number: 表单异网号码
        items:         PPOCRv5OCR.predict_texts() 的原始文本项

    Returns:
        {
          "status": 判定状态,
          "phone_matched": bool, "phone_evidence": str,
          "id_card_detected": bool,
          "id_number_matched": bool, "id_number_evidence": str,
          "name_matched": bool, "name_evidence": str,
          "reasons": [未通过原因],
        }
    """
    from app.services.sc.sc_ckxs.sc_ckxs_service import _name_matches, _phone_matches

    texts = _flatten(items)
    result: dict = {
        "phone_matched": False,
        "phone_evidence": "",
        "id_card_detected": False,
        "id_number_matched": False,
        "id_number_evidence": "",
        "name_matched": False,
        "name_evidence": "",
        "reasons": [],
    }

    # ── 1. 手机号（本网 + 异网，任一命中即可）──
    form_phones = _numbers_in_form(local_number) + _numbers_in_form(remote_number)
    for phone in form_phones:
        if len(phone) != 11:
            continue
        for t in texts:
            if _phone_matches(phone, t):
                result["phone_matched"] = True
                result["phone_evidence"] = t
                break
        if result["phone_matched"]:
            break

    # ── 2. 身份证 ──
    result["id_card_detected"] = detect_id_card(texts)
    matched, evidence = id_number_matches(id_number, texts)
    result["id_number_matched"] = matched
    result["id_number_evidence"] = evidence

    # ── 3. 姓名（与蓄水同一套打码降级匹配）──
    for t in texts:
        if _name_matches(customer_name or "", t):
            result["name_matched"] = True
            result["name_evidence"] = t
            break

    # ── 4. 判定（顺序即优先级）──
    if not result["phone_matched"]:
        status = QJGL_STATUS_REJECTED
        result["reasons"].append("图片中未找到表单填写的本网/异网手机号")
    elif not result["id_card_detected"]:
        status = QJGL_STATUS_PENDING_REVIEW
        result["reasons"].append("未识别到身份证（可能未拍摄或拍摄不清）")
    elif result["id_number_matched"]:
        status = QJGL_STATUS_PASSED
    elif result["name_matched"]:
        status = QJGL_STATUS_PENDING_REVIEW
        result["reasons"].append("身份证号与表单不一致，但姓名相符，需人工核对")
    else:
        status = QJGL_STATUS_REJECTED
        result["reasons"].append("身份证号与客户姓名均与表单不一致")

    result["status"] = status
    return result


def build_return_reason(audit: dict, customer_name: str | None, id_number: str | None) -> str:
    """面向提交人的退回原因文案"""
    name = (customer_name or "").strip() or "（未填写）"
    id_disp = (id_number or "").strip() or "（未填写）"
    status = audit.get("status")

    if status == QJGL_STATUS_PASSED:
        return ""
    if status == QJGL_STATUS_PENDING_REVIEW:
        why = "；".join(audit.get("reasons") or []) or "需人工核对"
        return (
            f"【自动审核】需人工核对：{why}。"
            f"（表单填写：客户姓名 {name}，身份证号 {id_disp}）"
            "请确认现场照片中身份证与账单信息清晰完整。"
        )
    why = "；".join(audit.get("reasons") or []) or "现场照片信息与表单不一致"
    return (
        f"【自动审核】未通过，工单已拒绝：{why}。"
        f"（表单填写：客户姓名 {name}，身份证号 {id_disp}）"
        "请重新拍摄包含本人身份证与当月话费账单的清晰照片后重新提交。"
    )


# ──────────────────────────── 审核主流程 ────────────────────────────

def _image_paths_of(row) -> tuple[list[str], list[str]]:
    """解析现场材料为宿主机文件路径，区分「可 OCR 的图片」与「被跳过的非图片」

    复用 sc_file_cleanup.parse_image_paths（与重提/删除路径保持一致）。

    WHY 必须同时解析 video_path：
        视频单独存在 sc_qjgl.video_path（不在 image_paths 里）。以前只解析
        image_paths，导致「只有视频」的工单被当成「无现场照片」，
        走 _mark_failure 重试 3 次后写成
        「现场照片识别失败（格式不支持或文件损坏）」——既误导提交人，
        也浪费 OCR 重试。

    **凡是视频都不纳入自动审核**：视频一律进 skipped，不参与 OCR。

    Returns:
        (可参与 OCR 的图片路径, 被跳过的非图片/视频路径)
    """
    from app.services.ai.ckxs_ocr_service import is_image_file
    from app.services.sc import sc_file_cleanup
    from app.services.sc.sc_ckxs.sc_ckxs_service import _resolve_img_path
    from app.services.sc.sc_qjgl.sc_qjgl_service import IMGS_DIR, VIDEO_DIR

    row_id = getattr(row, "id", None)
    images: list[str] = []
    skipped: list[str] = []

    # ── 1. 视频（单独字段）：一律不参与自动审核 ──
    video_url = (getattr(row, "video_path", None) or "").strip()
    if video_url:
        video_file = _resolve_img_path(video_url, VIDEO_DIR)
        if video_file and os.path.isfile(video_file):
            skipped.append(video_file)
            logger.info(
                "OCR 跳过视频文件（视频不参与自动审核）: qjgl_id=%s, path=%s",
                row_id, video_file,
            )
        else:
            # 视频记录存在但文件缺失，同样视为「有视频、不参与审核」，
            # 避免误判为「无现场照片」而反复重试
            skipped.append(video_url)
            logger.warning(
                "OCR 跳过视频文件（文件缺失，视频不参与自动审核）: qjgl_id=%s, url=%s",
                row_id, video_url,
            )

    # ── 2. 图片列表 ──
    if row.image_paths:
        for url in sc_file_cleanup.parse_image_paths(row.image_paths):
            p = _resolve_img_path(str(url), IMGS_DIR)
            if not p or not os.path.isfile(p):
                continue
            if is_image_file(p):
                images.append(p)
            else:
                skipped.append(p)
                logger.info(
                    "OCR 跳过非图片文件（不参与识别）: qjgl_id=%s, path=%s",
                    row_id, p,
                )

    return images, skipped


def _mark_failure(db: Session, row, reason: str, detail: dict) -> None:
    """失败登记：连续失败达上限后转人工，避免坏记录永久占用队头"""
    row_id = row.id
    count = _audit_failures.get(row_id, 0) + 1
    _audit_failures[row_id] = count
    detail["error_msg"] = reason
    detail["retry"] = count

    if count < MAX_AUDIT_RETRIES:
        detail["status"] = "已跳过"
        logger.warning(
            "弃降 OCR 审核失败（第 %d/%d 次，仍留在待处理）: qjgl_id=%s, reason=%s",
            count, MAX_AUDIT_RETRIES, row_id, reason,
        )
        return

    row.work_order_status = QJGL_STATUS_PENDING_REVIEW
    row.reviewer_name = SYSTEM_REVIEWER_NAME
    row.return_reason = (
        "【自动审核】现场照片识别失败（格式不支持或文件损坏），"
        "已转人工处理；请重新上传清晰的现场照片。"
    )
    _audit_failures.pop(row_id, None)
    detail["status"] = QJGL_STATUS_PENDING_REVIEW
    logger.error(
        "弃降 OCR 审核连续失败 %d 次，已转人工: qjgl_id=%s, reason=%s",
        count, row_id, reason,
    )


def auto_audit_pending_qjgl(db: Session) -> dict:
    """扫描「待处理」的弃降工单，每次处理一条（按 id 升序）

    流程：
      1. 取一条待处理工单，解析现场材料（image_paths 图片 + video_path 视频）
      2. **视频一律不参与自动审核**（进 skipped，不 OCR）；
         无图片只有视频时直接转人工，不重试、不写「识别失败」
      3. 逐张 OCR，合并全部文本
      4. 判定：手机号 / 身份证号 / 姓名（见模块开头判定表）
      5. 回写状态（已弃降 / 已拒绝 / 待管理员审批）与 return_reason

    返回处理结果字典
    """
    from app.models.sc.sc_qjgl import ScQjgl
    from app.services.sc.sc_ckxs.sc_ckxs_service import _get_ocr

    row = (
        db.query(ScQjgl)
        .filter(ScQjgl.work_order_status == "待处理")
        .order_by(ScQjgl.id.asc())
        .first()
    )
    if not row:
        return {"processed": False, "reason": "无待处理弃降工单"}

    row_id = row.id
    detail: dict = {
        "id": row_id,
        "work_order_no": row.work_order_no,
        "status": "",
        "errors": [],
    }

    img_paths, skipped_paths = _image_paths_of(row)
    if skipped_paths:
        detail["skipped_non_image"] = len(skipped_paths)
    if not img_paths:
        if skipped_paths:
            # 现场材料没有任何图片（只有视频等非图片）：
            # 视频不参与自动审核，直接转人工，不计失败次数、不写「识别失败」
            has_video = bool((getattr(row, "video_path", None) or "").strip())
            row.work_order_status = QJGL_STATUS_PENDING_REVIEW
            row.reviewer_name = SYSTEM_REVIEWER_NAME
            row.return_reason = (
                "【自动审核】该工单现场材料仅包含视频，视频不参与自动审核，"
                "已转人工核对。"
                if has_video
                else
                "【自动审核】现场上传的文件不是图片，已转人工核对；"
                "如需自动审核请重新上传清晰照片。"
            )
            detail["status"] = QJGL_STATUS_PENDING_REVIEW
            detail["errors"] = [
                "视频不参与自动审核" if has_video else "现场文件不是图片"
            ]
            detail["skipped_reason"] = "video_only" if has_video else "no_image"
            db.commit()
            logger.info(
                "弃降 OCR 跳过（不参与自动审核）: qjgl_id=%s, video=%s, skipped=%d",
                row_id, has_video, len(skipped_paths),
            )
            return {"processed": True, "detail": detail}
        # 必须登记并提交，否则该记录会被每轮反复选中、永久阻塞队列
        _mark_failure(db, row, "无现场照片或文件不存在", detail)
        db.commit()
        return {"processed": True, "detail": detail}

    try:
        ocr = _get_ocr()
        items: list[dict] = []
        for p in img_paths:
            items.extend(ocr.predict_texts(p))

        audit = evaluate_qjgl_audit(
            customer_name=row.customer_name,
            id_number=row.id_number,
            local_number=row.local_number,
            remote_number=row.remote_number,
            items=items,
        )

        new_status = audit["status"]
        row.work_order_status = new_status
        row.reviewer_name = SYSTEM_REVIEWER_NAME
        row.return_reason = build_return_reason(audit, row.customer_name, row.id_number) or None
        # 自动审核判「已拒绝」时同步写一条历史，供管理台回看历次驳回
        if new_status in _REJECTED_STATUSES and row.return_reason:
            row.return_reason_history = append_return_reason_history(
                row.return_reason_history,
                {
                    "time": datetime.now().strftime("%Y-%m-%d %H:%M:%S"),
                    "reason": row.return_reason,
                    "reviewer": SYSTEM_REVIEWER_NAME,
                    "status": new_status,
                    "source": "system",
                },
            )
        # WiFi 任务状态由 sc_qjgl_service 的 before_update ORM 事件自动同步
        # （该服务无独立的 _sync_wifi_task_status(db, row) 函数）

        detail["status"] = new_status
        detail["errors"] = list(audit["reasons"])
        detail["audit"] = audit
        detail["images"] = len(img_paths)

        logger.info(
            "弃降 OCR 审核: qjgl_id=%s, 图片=%d, 手机号=%s(%s), 身份证=%s(%s), 姓名=%s(%s), 判定=%s",
            row_id, len(img_paths),
            "命中" if audit["phone_matched"] else "未命中", audit["phone_evidence"] or "-",
            "命中" if audit["id_number_matched"] else ("未识别到" if not audit["id_card_detected"] else "未命中"),
            audit["id_number_evidence"] or "-",
            "命中" if audit["name_matched"] else "未命中", audit["name_evidence"] or "-",
            new_status,
        )
    except Exception as exc:  # noqa: BLE001
        # SQL 异常会污染会话，必须先回滚再重新取实例改状态
        db.rollback()
        logger.error("弃降 OCR 审核异常: qjgl_id=%s, err=%s", row_id, exc)
        fresh = db.query(ScQjgl).filter(ScQjgl.id == row_id).first()
        if fresh is not None:
            _mark_failure(db, fresh, f"OCR 异常: {exc}", detail)
        else:
            detail["status"] = "已跳过"
            detail["error_msg"] = f"OCR 异常: {exc}"

    db.commit()
    return {"processed": True, "detail": detail}
