"""
工单附件物理文件清理队列（sc_ckxs / sc_qjgl 共用）

设计要点：
- 工单删除/重新提交时，在同一数据库事务内把待删除附件登记到
  sc_file_cleanup_queue（事务回滚则登记一并回滚，物理文件不会被误删）；
  事务提交后立即尝试物理删除，删除失败的文件保留在队列中，
  由后台补偿循环按指数退避重试，超过最大次数后标记 failed 并保留日志。
- 队列行保存相对 URL 与解析后的绝对路径，删除只作用于配置的存储目录内
  （仅取 URL 最后一段作为文件名，防路径穿越）。
"""
from __future__ import annotations

import asyncio
import json
import logging
import os
from collections.abc import Sequence
from datetime import datetime, timedelta

from sqlalchemy import or_
from sqlalchemy.orm import Session

from ...core.database import BizSessionLocal
from ...models.sc.sc_file_cleanup import ScFileCleanupQueue

logger = logging.getLogger(__name__)

STATUS_PENDING = "pending"
STATUS_DONE = "done"
STATUS_FAILED = "failed"

DEFAULT_MAX_ATTEMPTS = int(os.getenv("FILE_CLEANUP_MAX_ATTEMPTS", "5"))
RETRY_BASE_SECONDS = int(os.getenv("FILE_CLEANUP_RETRY_BASE_SECONDS", "60"))
RETRY_MAX_SECONDS = int(os.getenv("FILE_CLEANUP_RETRY_MAX_SECONDS", "21600"))
SCAN_INTERVAL_SECONDS = int(os.getenv("FILE_CLEANUP_INTERVAL_SECONDS", "300"))
DONE_KEEP_DAYS = int(os.getenv("FILE_CLEANUP_DONE_KEEP_DAYS", "7"))
FAILED_KEEP_DAYS = int(os.getenv("FILE_CLEANUP_FAILED_KEEP_DAYS", "30"))


def _now() -> datetime:
    """当前时间（naive 本地时间，与 MySQL DATETIME 列的 CURRENT_TIMESTAMP 保持一致）"""
    return datetime.now()  # noqa: DTZ005 - 与 MySQL DATETIME（naive）比较，必须保持 naive


def parse_image_paths(raw: str | None) -> list[str]:
    """解析 image_paths 字段（JSON 数组的 URL 列表），逐条返回有效 URL

    格式异常（非 JSON / 非数组 / 含非字符串元素）时返回空列表并告警，不抛异常。
    """
    if not raw:
        return []
    try:
        paths = json.loads(raw)
    except (json.JSONDecodeError, TypeError) as exc:
        logger.warning(
            "sc_file_cleanup.parse_image_paths_failed raw=%r error=%s", raw, exc
        )
        return []
    if not isinstance(paths, list):
        logger.warning(
            "sc_file_cleanup.parse_image_paths_not_list raw=%r type=%s",
            raw,
            type(paths).__name__,
        )
        return []
    return [p for p in paths if isinstance(p, str) and p.strip()]


def resolve_local_path(dir_path: str, url_path: str | None) -> str | None:
    """把 DB 中存储的相对 URL 解析为服务器物理路径

    仅取 URL 最后一段作为文件名（防路径穿越），非法路径返回 None。
    """
    if not url_path:
        return None
    filename = os.path.basename(str(url_path).strip("/"))
    if not filename or filename in (".", ".."):
        return None
    return os.path.join(dir_path, filename)


def enqueue_cleanup_rows(
    db: Session,
    *,
    biz_type: str,
    work_order_id: int,
    work_order_no: str | None,
    wifi_data_id: int | None,
    files: Sequence[tuple[str, str | None]],
) -> list[ScFileCleanupQueue]:
    """在【当前事务】内登记待清理文件（不 commit，随业务事务一起提交）

    files: (存储目录, DB 中存储的相对 URL) 序列。
    解析失败的 URL 直接跳过并告警。
    """
    rows: list[ScFileCleanupQueue] = []
    for dir_path, url_path in files:
        if not url_path:
            continue
        file_path = resolve_local_path(dir_path, url_path)
        if not file_path:
            logger.warning(
                "sc_file_cleanup.enqueue_skipped biz_type=%s work_order_id=%s "
                "url_path=%r reason=invalid_url",
                biz_type,
                work_order_id,
                url_path,
            )
            continue
        row = ScFileCleanupQueue(
            biz_type=biz_type,
            work_order_id=work_order_id,
            work_order_no=work_order_no,
            wifi_data_id=wifi_data_id,
            url_path=url_path,
            file_path=file_path,
            status=STATUS_PENDING,
            attempts=0,
            max_attempts=DEFAULT_MAX_ATTEMPTS,
        )
        db.add(row)
        rows.append(row)
    return rows


def _remove_file(file_path: str) -> None:
    """删除单个物理文件；文件不存在视为成功，失败抛 OSError"""
    if not os.path.exists(file_path):
        return
    if os.path.isdir(file_path):
        raise OSError(f"path is a directory: {file_path}")
    os.remove(file_path)


def _retry_delay(attempts: int) -> timedelta:
    """指数退避：60s * 2^(attempts-1)，上限 6 小时"""
    seconds = min(RETRY_BASE_SECONDS * (2 ** max(attempts - 1, 0)), RETRY_MAX_SECONDS)
    return timedelta(seconds=seconds)


def process_cleanup_rows(
    db: Session, rows: Sequence[ScFileCleanupQueue]
) -> tuple[int, int]:
    """处理一批队列行：逐个物理删除并更新状态。返回 (成功数, 失败数)。

    单个文件失败只更新该行状态（attempts/last_error/next_retry_at），
    不抛异常；调用方负责 commit。
    """
    done = failed = 0
    now = _now()
    for row in rows:
        try:
            _remove_file(row.file_path)
        except Exception as exc:  # noqa: BLE001 - 单文件失败只记状态，不能让队列处理中断
            failed += 1
            row.attempts = (row.attempts or 0) + 1
            row.last_error = f"{type(exc).__name__}: {exc}"[:500]
            if row.attempts >= (row.max_attempts or DEFAULT_MAX_ATTEMPTS):
                row.status = STATUS_FAILED
                row.next_retry_at = None
            else:
                row.status = STATUS_PENDING
                row.next_retry_at = now + _retry_delay(row.attempts)
            logger.warning(
                "sc_file_cleanup.remove_failed biz_type=%s work_order_id=%s "
                "wifi_data_id=%s file_path=%s url_path=%r attempts=%s/%s error=%s",
                row.biz_type,
                row.work_order_id,
                row.wifi_data_id,
                row.file_path,
                row.url_path,
                row.attempts,
                row.max_attempts,
                row.last_error,
            )
        else:
            done += 1
            row.status = STATUS_DONE
            row.attempts = (row.attempts or 0) + 1
            row.last_error = None
            row.next_retry_at = None
            row.deleted_at = now
            logger.info(
                "sc_file_cleanup.remove_ok biz_type=%s work_order_id=%s "
                "wifi_data_id=%s file_path=%s url_path=%r",
                row.biz_type,
                row.work_order_id,
                row.wifi_data_id,
                row.file_path,
                row.url_path,
            )
    return done, failed


def try_process_rows(
    db: Session, rows: Sequence[ScFileCleanupQueue]
) -> tuple[int, int]:
    """事务提交后立即尝试清理一批队列行

    任何异常只记录日志，不影响已提交的业务结果；
    未删除的文件由后台补偿循环按 next_retry_at 重试。
    """
    if not rows:
        return 0, 0
    try:
        done, failed = process_cleanup_rows(db, rows)
        db.commit()
    except Exception:
        try:
            db.rollback()
        except Exception:  # noqa: BLE001, S110 - 回滚失败时保留原异常日志即可
            pass
        logger.exception(
            "sc_file_cleanup.immediate_process_error work_order_id=%s count=%s",
            rows[0].work_order_id,
            len(rows),
        )
        return 0, 0
    return done, failed


def process_due_rows(db: Session, *, limit: int = 100) -> tuple[int, int]:
    """扫描队列中到期的待清理行并处理。返回 (成功数, 失败数)。调用方负责 commit。"""
    now = _now()
    rows = (
        db.query(ScFileCleanupQueue)
        .filter(
            ScFileCleanupQueue.status == STATUS_PENDING,
            or_(
                ScFileCleanupQueue.next_retry_at.is_(None),
                ScFileCleanupQueue.next_retry_at <= now,
            ),
        )
        .order_by(ScFileCleanupQueue.id.asc())
        .limit(limit)
        .all()
    )
    if not rows:
        return 0, 0
    return process_cleanup_rows(db, rows)


def _prune_finished_rows(db: Session) -> None:
    """清理已结束的历史队列行，避免表无限增长（done 保留 7 天 / failed 保留 30 天）"""
    now = _now()
    deleted = 0
    for status, keep_days in ((STATUS_DONE, DONE_KEEP_DAYS), (STATUS_FAILED, FAILED_KEEP_DAYS)):
        cutoff = now - timedelta(days=keep_days)
        result = (
            db.query(ScFileCleanupQueue)
            .filter(
                ScFileCleanupQueue.status == status,
                ScFileCleanupQueue.update_time < cutoff,
            )
            .delete(synchronize_session=False)
        )
        deleted += result or 0
    if deleted:
        logger.info("sc_file_cleanup.pruned rows=%s", deleted)


async def file_cleanup_loop() -> None:
    """后台补偿循环：定期重试删除失败的文件（模式同 message_retention_loop）"""
    while True:
        try:
            db = BizSessionLocal()
            try:
                done = failed = 0
                while True:
                    d, f = process_due_rows(db)
                    if d + f == 0:
                        break
                    done += d
                    failed += f
                    db.commit()
                if done or failed:
                    logger.info(
                        "sc_file_cleanup.loop_batch done=%s failed=%s", done, failed
                    )
                _prune_finished_rows(db)
                db.commit()
            except Exception:
                try:
                    db.rollback()
                except Exception:  # noqa: BLE001, S110 - 回滚失败时保留原异常日志即可
                    pass
                logger.exception("sc_file_cleanup.loop_error")
            finally:
                db.close()
        except Exception:
            logger.exception("sc_file_cleanup.loop_crash")

        await asyncio.sleep(max(60, SCAN_INTERVAL_SECONDS))
