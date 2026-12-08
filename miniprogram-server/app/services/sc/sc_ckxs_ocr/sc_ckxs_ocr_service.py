"""
话费账单 OCR 识别结果 — 业务逻辑层

提供：
  check_ocr_duplicates  仅查重（不保存），供审核流程调用
  save_ocr_result       事务保存（含查重）
  list_ocr_results      分页查询（基于视图）
  get_ocr_result        单条详情
  delete_ocr_result     级联删除
"""
from __future__ import annotations

import logging
from typing import Optional

from sqlalchemy import text
from sqlalchemy.orm import Session

from app.models.sc.sc_ckxs_ocr import ScCkxsOcrdata, ScCkxsOcrcheck
from app.schemas.sc.sc_ckxs_ocr import (
    OcrDuplicateInfo,
    OcrSaveConflict,
    OcrSaveRequest,
)

logger = logging.getLogger(__name__)


# ── 查重（独立函数，供审核流程调用） ──

def _ascii_values(values: list[str]) -> list[str]:
    """过滤出可安全与 ascii_bin 列比较的值。

    WHY (2026-09-23): sc_ckxs_ocrcheck.identifier_value 建表时被指定为
    CHARACTER SET ascii COLLATE ascii_bin。传入含中文的值（如标签未剥离的
    "宽带账号025****"，或号码打码后 OCR 读到的原文）会触发 MySQL 1267：
      Illegal mix of collations (ascii_bin,IMPLICIT) and (utf8mb4_0900_ai_ci,COERCIBLE)
    该异常曾导致记录 id=270 每 30 秒重试失败、阻塞审核队列 20 天、
    积压 975 条工单并刷出 1.4 万条错误日志。
    """
    return [v for v in values if v and v.isascii()]


def _query_duplicates(
    db: Session,
    mobile_numbers: list[str],
    broadband_accounts: list[str],
) -> list[dict]:
    """
    查询 sc_ckxs_ocrcheck 中是否已存在本次要保存的号码。

    返回已存在的记录列表，每条包含 {ocr_result_id, identifier_type, identifier_value}。
    若列表为空，表示所有号码均未入库，可以安全保存。
    """
    # 防御：非 ASCII 值无法与 ascii_bin 列比较，必须先剥离（详见 _ascii_values）
    mobile_numbers = _ascii_values(mobile_numbers)
    broadband_accounts = _ascii_values(broadband_accounts)

    results: list[dict] = []

    if mobile_numbers:
        rows = (
            db.query(ScCkxsOcrcheck)
            .filter(
                ScCkxsOcrcheck.identifier_type == 1,
                ScCkxsOcrcheck.identifier_value.in_(mobile_numbers),
            )
            .limit(1)
            .all()
        )
        results.extend(
            {
                "ocr_result_id": r.ocr_result_id,
                "identifier_type": r.identifier_type,
                "identifier_value": r.identifier_value,
            }
            for r in rows
        )
        if results:
            return results

    if broadband_accounts:
        rows = (
            db.query(ScCkxsOcrcheck)
            .filter(
                ScCkxsOcrcheck.identifier_type == 2,
                ScCkxsOcrcheck.identifier_value.in_(broadband_accounts),
            )
            .limit(1)
            .all()
        )
        results.extend(
            {
                "ocr_result_id": r.ocr_result_id,
                "identifier_type": r.identifier_type,
                "identifier_value": r.identifier_value,
            }
            for r in rows
        )

    return results


def check_ocr_duplicates(
    db: Session,
    mobile_numbers: list[str],
    broadband_accounts: list[str],
) -> list[OcrDuplicateInfo]:
    """
    仅查重，不保存。供审核流程调用。

    Returns:
        冲突列表（空列表表示无冲突）
    """
    duplicates = _query_duplicates(db, mobile_numbers, broadband_accounts)
    return [
        OcrDuplicateInfo(
            identifier_type=d["identifier_type"],
            identifier_value=d["identifier_value"],
            existing_ocr_result_id=d["ocr_result_id"],
        )
        for d in duplicates
    ]


# ── 图片哈希查重（identifier_type=3） ──
# WHY (2026-09-23): 账单页面对号码打码（191****6218 / 0825S**********），号码查重在
#   真实图片上命中率低；且同一张图可能被配上不同表单反复提交（实测 id 869/870/872/873
#   为同一张图，MD5 完全相同）。改按图片内容 SHA-256 查重，可在 **OCR 之前**
#   就拦住重复提交，跳过约 13 秒的推理开销。
#   十六进制哈希为纯 ASCII，与 identifier_value 的 ascii_bin 列天然兼容。
IMAGE_IDENTIFIER_TYPE = 3


def check_image_duplicate(db: Session, image_hash: str) -> dict | None:
    """按图片内容哈希查重。

    Returns:
        命中时返回来源信息 dict（含来源工单号与首次提交时间），未命中返回 None。
        WHY 不再返回 list：查重的语义是「这张图有没有提交过」，只需一条来源信息；
        返回来源工单号是为了让回退原因能指明「与哪个工单重复」。
    """
    if not image_hash or not image_hash.isascii():
        return None
    row = (
        db.query(ScCkxsOcrcheck, ScCkxsOcrdata)
        .outerjoin(ScCkxsOcrdata, ScCkxsOcrdata.id == ScCkxsOcrcheck.ocr_result_id)
        .filter(
            ScCkxsOcrcheck.identifier_type == IMAGE_IDENTIFIER_TYPE,
            ScCkxsOcrcheck.identifier_value == image_hash,
        )
        .first()
    )
    if row is None:
        return None
    check, ocrdata = row
    return {
        "ocr_result_id": check.ocr_result_id,
        "created_at": check.created_at,
        "source_work_order_no": getattr(ocrdata, "source_work_order_no", None),
        "current_login_number": getattr(ocrdata, "current_login_number", None),
    }


# ── 仅保存（不查重，调用方已确认无冲突） ──

def do_save_ocr_result(
    db: Session,
    page_title: str,
    current_login_number: str,
    mobile_numbers: list[str],
    broadband_accounts: list[str],
    image_hashes: list[str] | None = None,
    source_work_order_no: str | None = None,
) -> dict:
    """
    仅保存 OCR 结果（不查重）。

    调用方需在调用前自行确认无重复。
    image_hashes:          各图片字段的内容 SHA-256 列表（现场照片 / 问查算比单），
                           作为主要查重依据（identifier_type=3）。
                           号码可全部为空，只要哈希存在即可落库。
    source_work_order_no:  来源工单号，写入主表供反查「该指纹/号码首次由哪个工单提交」。
    返回视图完整结果。
    """
    # 过滤：打码值（含 *）无查重价值，且非 ASCII 会触发 ascii_bin 列的 1267 错误
    mobile_numbers = _ascii_values([n.strip() for n in mobile_numbers if n and n.strip()])
    broadband_accounts = _ascii_values([n.strip() for n in broadband_accounts if n and n.strip()])
    image_hashes = _ascii_values([h.strip() for h in (image_hashes or []) if h and h.strip()])

    if not mobile_numbers and not broadband_accounts and not image_hashes:
        raise ValueError("mobile_numbers / broadband_accounts / image_hashes 不能同时为空")

    # 1. 插入主表
    ocrdata = ScCkxsOcrdata(
        page_title=page_title or "话费账单",
        current_login_number=current_login_number,
        source_work_order_no=source_work_order_no,
    )
    db.add(ocrdata)
    db.flush()

    # 2. 批量插入查重明细
    rows_to_insert: list[ScCkxsOcrcheck] = []

    for number in mobile_numbers:
        rows_to_insert.append(
            ScCkxsOcrcheck(
                ocr_result_id=ocrdata.id,
                page_title=page_title or "话费账单",
                identifier_type=1,
                identifier_value=number,
            )
        )

    for account in broadband_accounts:
        rows_to_insert.append(
            ScCkxsOcrcheck(
                ocr_result_id=ocrdata.id,
                page_title=page_title or "话费账单",
                identifier_type=2,
                identifier_value=account,
            )
        )

    # 图片指纹（type=3）：OCR 前查重的主要依据，每张图一条
    for one_hash in image_hashes:
        if one_hash.isascii():
            rows_to_insert.append(
                ScCkxsOcrcheck(
                    ocr_result_id=ocrdata.id,
                    page_title=page_title or "话费账单",
                    identifier_type=IMAGE_IDENTIFIER_TYPE,
                    identifier_value=one_hash,
                )
            )

    if rows_to_insert:
        db.add_all(rows_to_insert)

    db.flush()
    db.refresh(ocrdata)

    return _get_ocr_view_by_id(db, ocrdata.id)


# ── 查重 + 保存（API 层使用） ──

def save_ocr_result(db: Session, data: OcrSaveRequest):
    """
    事务保存一次 OCR 识别结果（含查重）。

    流程：
      1. 查重（任意号码已存在则拒绝）
      2. INSERT sc_ckxs_ocrdata（主表）
      3. 批量 INSERT sc_ckxs_ocrcheck（查重明细）
      4. COMMIT

    Returns:
        成功 → OcrViewResponse（查视图获取完整结果）
        冲突 → OcrSaveConflict

    Raises:
        ValueError: mobile_numbers 和 broadband_accounts 同时为空
    """
    mobile_numbers = [n.strip() for n in data.mobile_numbers if n and n.strip()]
    broadband_accounts = [n.strip() for n in data.broadband_accounts if n and n.strip()]

    if not mobile_numbers and not broadband_accounts:
        raise ValueError("mobile_numbers 和 broadband_accounts 不能同时为空")

    # 1. 查重
    duplicates = _query_duplicates(db, mobile_numbers, broadband_accounts)
    if duplicates:
        return OcrSaveConflict(
            duplicates=[
                OcrDuplicateInfo(
                    identifier_type=d["identifier_type"],
                    identifier_value=d["identifier_value"],
                    existing_ocr_result_id=d["ocr_result_id"],
                )
                for d in duplicates
            ],
        )

    # 2. 保存
    result = do_save_ocr_result(
        db,
        page_title=data.page_title or "话费账单",
        current_login_number=data.current_login_number,
        mobile_numbers=mobile_numbers,
        broadband_accounts=broadband_accounts,
    )
    db.commit()
    return result


# ── 视图查询 ──

def _get_ocr_view_by_id(db: Session, row_id: int) -> Optional[dict]:
    """按 ID 查询视图中的单条记录"""
    db.execute(text("SET SESSION group_concat_max_len = 65535"))
    row = db.execute(
        text(
            "SELECT * FROM sc_ckxs_ocrview WHERE id = :row_id"
        ),
        {"row_id": row_id},
    ).mappings().first()
    return dict(row) if row else None


def get_ocr_result(db: Session, row_id: int) -> Optional[dict]:
    """获取单条 OCR 结果"""
    return _get_ocr_view_by_id(db, row_id)


def list_ocr_results(
    db: Session,
    page_num: int = 1,
    page_size: int = 20,
    keyword: Optional[str] = None,
) -> dict:
    """
    分页查询 OCR 结果（基于 sc_ckxs_ocrview 视图）。

    keyword 模糊匹配：
      - current_login_number
      - mobile_numbers（聚合字段）
      - broadband_accounts（聚合字段）
    """
    db.execute(text("SET SESSION group_concat_max_len = 65535"))

    sql_select = "SELECT * FROM sc_ckxs_ocrview"
    sql_count = "SELECT COUNT(*) AS cnt FROM sc_ckxs_ocrview"
    params: dict = {}

    if keyword and keyword.strip():
        kw = f"%{keyword.strip()}%"
        where_clause = (
            " WHERE current_login_number LIKE :kw"
            " OR mobile_numbers LIKE :kw"
            " OR broadband_accounts LIKE :kw"
        )
        sql_select += where_clause
        sql_count += where_clause
        params["kw"] = kw

    total = db.execute(text(sql_count), params).scalar() or 0

    sql_select += " ORDER BY created_at DESC"
    sql_select += " LIMIT :limit OFFSET :offset"
    params["limit"] = page_size
    params["offset"] = (page_num - 1) * page_size

    rows = db.execute(text(sql_select), params).mappings().all()

    return {
        "rows": [dict(r) for r in rows],
        "total": total,
        "page_num": page_num,
        "page_size": page_size,
    }


# ── 删除 ──

def delete_ocr_result(db: Session, row_id: int) -> bool:
    """
    删除 OCR 结果。

    由于 sc_ckxs_ocrcheck 表设置了 ON DELETE CASCADE 外键，
    删除主表记录时会自动级联删除所有关联的查重明细。
    """
    row = db.query(ScCkxsOcrdata).filter(ScCkxsOcrdata.id == row_id).first()
    if not row:
        return False
    db.delete(row)
    db.commit()
    return True
