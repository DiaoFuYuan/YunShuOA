"""
收集模块（蓝军收集 / 取证收集）公共数据访问层

负责附件绑定关系与工单编号计数的读写，供 ljsj / qzsj 两个 DAO 复用。
"""
from datetime import datetime
from typing import Dict, List, Optional, Sequence

from sqlalchemy import delete, func, select
from sqlalchemy.ext.asyncio import AsyncSession

from module_admin.entity.do.sc_do.sc_collection_do import (
    ScCollectionFile,
    ScCollectionFileBind,
    ScCollectionReceiptSeq,
    ScQzsjAttachment,
)

MODULE_QZSJ = 'qzsj'


def _bind_model(module: str):
    """取证收集使用专用关联表 sc_qzsj_attachment，蓝军收集沿用公共绑定表。"""
    return ScQzsjAttachment if module == MODULE_QZSJ else ScCollectionFileBind


def _bind_record_col(module: str):
    """返回绑定表中指向业务记录主键的列。"""
    if module == MODULE_QZSJ:
        return ScQzsjAttachment.evidence_id
    return ScCollectionFileBind.record_id


def parse_time_bound(value: Optional[str], is_end: bool = False) -> Optional[datetime]:
    """把 YYYY-MM-DD / YYYY-MM-DD HH:MM:SS 解析为 datetime

    结束日期按"当天 23:59:59"处理，避免漏掉当日数据；格式非法时返回 None（忽略该条件）。
    """
    text = (value or '').strip()
    if not text:
        return None
    for fmt in ('%Y-%m-%d %H:%M:%S', '%Y-%m-%d'):
        try:
            parsed = datetime.strptime(text, fmt)
        except ValueError:
            continue
        if is_end and fmt == '%Y-%m-%d':
            return parsed.replace(hour=23, minute=59, second=59)
        return parsed
    return None


class ScCollectionDao:
    """收集模块公共数据库操作层"""

    # ────────────────────── 附件 ──────────────────────

    @classmethod
    async def get_attachment_counts(
        cls, db: AsyncSession, module: str, record_ids: Sequence[int]
    ) -> Dict[int, int]:
        """批量统计各记录的附件数量（单条聚合查询，避免列表 N+1）"""
        ids = [int(rid) for rid in record_ids if rid is not None]
        if not ids:
            return {}
        bind_model = _bind_model(module)
        record_col = _bind_record_col(module)
        rows = await db.execute(
            select(record_col, func.count(bind_model.id))
            .where(record_col.in_(ids))
            .group_by(record_col)
        )
        return {int(record_id): int(count) for record_id, count in rows.all()}

    @classmethod
    async def get_attachments(
        cls, db: AsyncSession, module: str, record_id: int
    ) -> List[Dict]:
        """获取单条记录的附件列表（按上传时间升序）"""
        bind_model = _bind_model(module)
        rows = await db.execute(
            select(
                ScCollectionFile.file_id,
                ScCollectionFile.name,
                ScCollectionFile.size,
                ScCollectionFile.file_type,
                ScCollectionFile.mime_type,
                ScCollectionFile.category,
                ScCollectionFile.created_at,
            )
            .select_from(
                bind_model.__table__.join(
                    ScCollectionFile.__table__,
                    bind_model.file_id == ScCollectionFile.file_id,
                )
            )
            .where(
                _bind_record_col(module) == record_id,
                ScCollectionFile.deleted_at.is_(None),
            )
            .order_by(ScCollectionFile.id.asc())
        )
        return [dict(row._mapping) for row in rows.all()]

    @classmethod
    async def get_bound_file_ids(
        cls, db: AsyncSession, module: str, record_id: int
    ) -> List[str]:
        """获取记录已绑定的附件ID列表"""
        bind_model = _bind_model(module)
        rows = await db.execute(
            select(bind_model.file_id).where(_bind_record_col(module) == record_id)
        )
        return [row[0] for row in rows.all()]

    @classmethod
    async def get_files_by_file_ids(
        cls, db: AsyncSession, file_ids: Sequence[str]
    ) -> Dict[str, ScCollectionFile]:
        """按 file_id 批量查询附件索引"""
        ids = [str(fid) for fid in file_ids if fid]
        if not ids:
            return {}
        rows = await db.execute(
            select(ScCollectionFile).where(
                ScCollectionFile.file_id.in_(ids),
                ScCollectionFile.deleted_at.is_(None),
            )
        )
        return {row.file_id: row for row in rows.scalars().all()}

    @classmethod
    async def get_bound_file_id_map(
        cls, db: AsyncSession, file_ids: Sequence[str]
    ) -> Dict[str, object]:
        """查询这些附件当前是否已被其它记录绑定（跨两张绑定表）"""
        ids = [str(fid) for fid in file_ids if fid]
        if not ids:
            return {}
        result: Dict[str, object] = {}
        rows = await db.execute(
            select(ScCollectionFileBind).where(ScCollectionFileBind.file_id.in_(ids))
        )
        for row in rows.scalars().all():
            result[row.file_id] = row
        rows = await db.execute(
            select(ScQzsjAttachment).where(ScQzsjAttachment.file_id.in_(ids))
        )
        for row in rows.scalars().all():
            result.setdefault(row.file_id, row)
        return result

    @classmethod
    async def detach_record_files(
        cls, db: AsyncSession, module: str, record_ids: Sequence[int]
    ) -> List[str]:
        """记录软删除时回收其绑定附件，返回待物理删除的 storage_key 列表。

        与记录软删除处于同一事务：删除绑定关系、附件状态置 deleted；
        物理文件由调用方在 commit 之后删除（DB 先成功、文件后删）。
        """
        ids = [int(rid) for rid in record_ids if rid is not None]
        if not ids:
            return []
        bind_model = _bind_model(module)
        rows = await db.execute(
            select(bind_model.file_id, ScCollectionFile.storage_key)
            .select_from(
                bind_model.__table__.join(
                    ScCollectionFile.__table__,
                    bind_model.file_id == ScCollectionFile.file_id,
                )
            )
            .where(
                _bind_record_col(module).in_(ids),
                ScCollectionFile.deleted_at.is_(None),
            )
        )
        pairs = rows.all()
        if not pairs:
            return []

        file_ids = [item[0] for item in pairs]
        storage_keys = [item[1] for item in pairs if item[1]]
        await db.execute(
            delete(bind_model).where(bind_model.file_id.in_(file_ids))
        )
        await db.execute(
            ScCollectionFile.__table__.update()
            .where(ScCollectionFile.file_id.in_(file_ids))
            .values(status='deleted', deleted_at=datetime.now())
        )
        return storage_keys

    @classmethod
    async def unbind_record(cls, db: AsyncSession, module: str, record_id: int) -> None:
        """解除记录的全部附件绑定，并把附件状态回退为 unbound"""
        bound_file_ids = await cls.get_bound_file_ids(db, module, record_id)
        if not bound_file_ids:
            return
        bind_model = _bind_model(module)
        await db.execute(
            delete(bind_model).where(_bind_record_col(module) == record_id)
        )
        await db.execute(
            ScCollectionFile.__table__.update()
            .where(
                ScCollectionFile.file_id.in_(bound_file_ids),
                ScCollectionFile.status == 'bound',
            )
            .values(status='unbound')
        )

    @classmethod
    async def bind_record(
        cls, db: AsyncSession, module: str, record_id: int, file_ids: Sequence[str]
    ) -> None:
        """重建记录的附件绑定关系（先解绑再按传入顺序绑定）"""
        target_ids = [str(fid) for fid in file_ids if fid]
        await cls.unbind_record(db, module, record_id)
        if not target_ids:
            return
        if module == MODULE_QZSJ:
            for file_id in target_ids:
                db.add(ScQzsjAttachment(evidence_id=record_id, file_id=file_id))
        else:
            for file_id in target_ids:
                db.add(
                    ScCollectionFileBind(file_id=file_id, module=module, record_id=record_id)
                )
        await db.flush()
        await db.execute(
            ScCollectionFile.__table__.update()
            .where(ScCollectionFile.file_id.in_(target_ids))
            .values(status='bound', expires_at=None)
        )

    @classmethod
    async def get_file_by_file_id(
        cls, db: AsyncSession, file_id: str
    ) -> Optional[ScCollectionFile]:
        """按 file_id 查询单个附件（含 storage_key，仅供后端读取文件内容）"""
        result = await db.execute(
            select(ScCollectionFile).where(
                ScCollectionFile.file_id == file_id,
                ScCollectionFile.deleted_at.is_(None),
            )
        )
        return result.scalars().first()

    # ────────────────────── 工单编号计数 ──────────────────────

    @classmethod
    async def next_receipt_value(cls, db: AsyncSession, prefix: str) -> tuple:
        """原子递增工单编号计数，返回 (biz_date, current_value)

        使用行锁保证并发唯一；首次插入由调用方捕获 IntegrityError 后重试。
        """
        biz_date = datetime.now().strftime('%Y%m%d')
        result = await db.execute(
            select(ScCollectionReceiptSeq)
            .where(
                ScCollectionReceiptSeq.prefix == prefix,
                ScCollectionReceiptSeq.biz_date == biz_date,
            )
            .with_for_update()
        )
        row = result.scalars().first()
        if row is None:
            row = ScCollectionReceiptSeq(prefix=prefix, biz_date=biz_date, current_value=1)
            db.add(row)
            await db.flush()
            return biz_date, 1
        row.current_value = int(row.current_value or 0) + 1
        await db.flush()
        return biz_date, int(row.current_value)
