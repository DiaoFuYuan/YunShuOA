"""
收集模块（蓝军收集 / 取证收集）公共业务逻辑

集中处理：附件绑定校验、附件视图转换、工单编号生成、附件真实路径解析。
主表 CRUD 仍由各自的 service 负责。
"""
import json
import os
import secrets
from datetime import datetime
from typing import Dict, List, Optional, Sequence

from sqlalchemy import select, text
from sqlalchemy.ext.asyncio import AsyncSession

from exceptions.exception import ServiceException
from module_admin.dao.sc_dao.sc_collection_dao import ScCollectionDao
from module_admin.entity.vo.sc_vo.sc_collection_vo import ScCollectionAttachmentModel
from utils.log_util import logger

# 附件真实存储根目录：与 Functions_web 保持同一目录（同机部署）
COLLECTION_UPLOAD_ROOT = (
    os.getenv('SC_COLLECTION_UPLOAD_DIR') or '/opt/yunshuoa/xcx_data/sc'
).rstrip('/')

# 管理端附件预览接口的相对路径前缀（前端用 buildApiUrl 拼接部署前缀，必须带 /api 段）
PREVIEW_URL_PREFIX = '/api/sc/system/sc_collection/file'

MODULE_LJSJ = 'ljsj'
MODULE_QZSJ = 'qzsj'

# 取证记录至少需要 1 个附件（附件本身即证据）
QZSJ_MIN_ATTACHMENTS = 1
QZSJ_MAX_ATTACHMENTS = 5
# 蓝军收集附件上限（与小程序端一致）
LJSJ_MAX_ATTACHMENTS = 10


class ScCollectionService:
    """收集模块公共服务层"""

    # ────────────────────── 附件 ──────────────────────

    @staticmethod
    def purge_local_files(storage_keys: Optional[Sequence[str]]) -> int:
        """事务提交后删除附件物理文件，返回删除成功数量。

        必须在记录软删除 commit 之后调用：先保证数据库状态（附件 deleted +
        绑定已清），再删文件。单个文件失败只记日志，不影响已成功的业务删除。
        """
        removed = 0
        for key in storage_keys or []:
            relative = str(key or '').strip().lstrip('/')
            if not relative:
                continue
            abs_path = os.path.join(COLLECTION_UPLOAD_ROOT, relative.replace('/', os.sep))
            try:
                if os.path.isfile(abs_path):
                    os.remove(abs_path)
                    removed += 1
            except OSError:
                logger.warning(f'sc_collection_record_file_remove_failed path={abs_path}')
        return removed

    @staticmethod
    def normalize_attachment_ids(file_ids: Optional[Sequence[str]]) -> List[str]:
        """去重并去空，保持提交顺序（顺序即前端展示顺序）"""
        seen = set()
        result: List[str] = []
        for file_id in file_ids or []:
            value = str(file_id or '').strip()
            if not value or value in seen:
                continue
            seen.add(value)
            result.append(value)
        return result

    @classmethod
    async def validate_attachment_ids(
        cls,
        db: AsyncSession,
        module: str,
        file_ids: Sequence[str],
        record_id: Optional[int] = None,
        min_count: int = 0,
        max_count: Optional[int] = None,
    ) -> List[str]:
        """校验附件可用性并返回规范化后的 file_id 列表

        - 数量上下限
        - 附件必须存在且未被软删除
        - 附件类别必须与本模块匹配（ljsj=intel，qzsj=evidence）
        - 附件不能已绑定到其它记录（绑定到当前记录视为合法，便于编辑时原样回传）
        """
        normalized = cls.normalize_attachment_ids(file_ids)
        if len(normalized) < min_count:
            raise ServiceException(message=f'附件数量不能少于 {min_count} 个')
        if max_count is not None and len(normalized) > max_count:
            raise ServiceException(message=f'附件数量不能超过 {max_count} 个')
        if not normalized:
            return []

        expected_category = 'intel' if module == MODULE_LJSJ else 'evidence'
        file_map = await ScCollectionDao.get_files_by_file_ids(db, normalized)
        missing = [fid for fid in normalized if fid not in file_map]
        if missing:
            raise ServiceException(message=f'附件不存在或已失效：{",".join(missing)}')
        wrong_category = [
            fid for fid in normalized
            if (file_map[fid].category or '') != expected_category
        ]
        if wrong_category:
            raise ServiceException(message=f'附件类别不匹配：{",".join(wrong_category)}')

        bind_map = await ScCollectionDao.get_bound_file_id_map(db, normalized)
        conflicts = [
            fid for fid, bind in bind_map.items()
            if record_id is None or not (
                bind.module == module and int(bind.record_id) == int(record_id)
            )
        ]
        if conflicts:
            raise ServiceException(message=f'附件已绑定其它记录：{",".join(conflicts)}')
        return normalized

    @classmethod
    async def fill_attachment_counts(
        cls, db: AsyncSession, module: str, rows: List[Dict]
    ) -> List[Dict]:
        """为列表行批量补充 attachment_count（单次聚合查询）"""
        if not rows:
            return rows
        counts = await ScCollectionDao.get_attachment_counts(
            db, module, [row.get('id') for row in rows]
        )
        for row in rows:
            row['attachment_count'] = int(counts.get(int(row.get('id') or 0), 0))
        return rows

    @classmethod
    async def load_attachment_models(
        cls, db: AsyncSession, module: str, record_id: int
    ) -> List[ScCollectionAttachmentModel]:
        """加载单条记录的附件视图列表（含管理端预览地址）"""
        rows = await ScCollectionDao.get_attachments(db, module, record_id)
        attachments: List[ScCollectionAttachmentModel] = []
        for row in rows:
            model = ScCollectionAttachmentModel.model_validate(row)
            if model.file_id:
                model.preview_url = f'{PREVIEW_URL_PREFIX}/{model.file_id}'
            attachments.append(model)
        return attachments

    @classmethod
    async def build_record_attachment_paths(
        cls, db: AsyncSession, module: str, record_id: int
    ) -> List[Dict]:
        """按绑定顺序生成记录的附件描述列表。

        每条含 file_id / name / path / file_type / mime_type / size / category，
        前端据此区分图片（内联预览）、视频（播放）、文档（下载）。
        """
        rows = await ScCollectionDao.get_attachments(db, module, record_id)
        result: List[Dict] = []
        for row in rows:
            file_id = row.get('file_id')
            if not file_id:
                continue
            result.append(
                {
                    'file_id': file_id,
                    'name': row.get('name') or file_id,
                    'path': f'{PREVIEW_URL_PREFIX}/{file_id}',
                    'file_type': row.get('file_type') or 'document',
                    'mime_type': row.get('mime_type'),
                    'size': int(row.get('size') or 0),
                    'category': row.get('category'),
                }
            )
        return result

    @classmethod
    async def sync_record_attachment_paths(
        cls, db: AsyncSession, module: str, record_id: int
    ) -> None:
        """把记录已绑定附件的描述列表回写到业务表 attachment_paths 字段。

        与附件绑定处于同一事务，保证 DB 中的路径字段与绑定关系一致。
        """
        paths = await cls.build_record_attachment_paths(db, module, record_id)
        value = json.dumps(paths, ensure_ascii=False) if paths else None
        payload = {'attachment_paths': value}
        if module == MODULE_LJSJ:
            from module_admin.dao.sc_dao.sc_ljsj_dao import ScLjsjDao

            await ScLjsjDao.edit_sc_ljsj(db, record_id, payload)
        elif module == MODULE_QZSJ:
            from module_admin.dao.sc_dao.sc_qzsj_dao import ScQzsjDao

            await ScQzsjDao.edit_sc_qzsj(db, record_id, payload)

    # ────────────────────── 文件读取 ──────────────────────

    @classmethod
    async def resolve_file_path(cls, db: AsyncSession, file_id: str):
        """按 file_id 解析出 (真实绝对路径, 附件索引) ；附件不存在时返回 (None, None)

        存储键形如 "ljsj/img/<uuid>.jpg"，相对 COLLECTION_UPLOAD_ROOT。
        """
        row = await ScCollectionDao.get_file_by_file_id(db, file_id)
        if row is None:
            return None, None
        storage_key = (row.storage_key or '').replace('\\', '/').lstrip('/')
        if not storage_key or '..' in storage_key.split('/'):
            return None, row
        absolute = os.path.join(COLLECTION_UPLOAD_ROOT, *storage_key.split('/'))
        if not os.path.isfile(absolute):
            return None, row
        return absolute, row

    # ────────────────────── 所属部门 ──────────────────────

    @staticmethod
    async def resolve_branch_name(db: AsyncSession, phone: Optional[str]) -> Optional[str]:
        """按提交人手机号反查所属部门全路径（4 级部门树）。

        返回 ``sys_dept.dept_full_name``，形如
        ``遂宁分公司 / 蓬溪分公司 / 市场部 / 三凤服务中心``；
        查不到或查询失败返回 ``None``，不阻断业务流程。
        """
        phone = (phone or '').strip()
        if not phone:
            return None
        try:
            result = await db.execute(
                text("""
                    SELECT d.dept_full_name
                    FROM sys_AppData.sys_user u
                    JOIN sys_AppData.sys_dept d
                      ON u.dept_id = d.dept_id AND d.del_flag = '0'
                    WHERE u.phonenumber = :phone AND u.del_flag = '0'
                    LIMIT 1
                """),
                {'phone': phone},
            )
            row = result.fetchone()
            return row[0] if row else None
        except Exception as exc:  # noqa: BLE001 - 反查失败不阻断创建
            logger.warning(f'resolve_branch_name failed phone={phone}: {exc}')
            return None

    # ────────────────────── 工单编号 ──────────────────────

    # 工单编号前缀（与 Functions_web 小程序端保持同一规则）
    RECEIPT_NO_PREFIX = {'ljsj': 'sc_lgsj_', 'qzsj': 'sc_qzsj_'}
    RECEIPT_RETRY_ATTEMPTS = 50

    @classmethod
    def build_receipt_no(cls, module: str) -> str:
        """生成候选工单编号：{prefix}YYYYMMDDHHmmssNN。

        蓝军 ``sc_lgsj_``、取证 ``sc_qzsj_``；时间取服务端北京时间，
        24 小时制精确到秒；``NN`` 为 00-99 两位随机数字。
        """
        prefix = cls.RECEIPT_NO_PREFIX[module]
        timestamp = datetime.now().strftime('%Y%m%d%H%M%S')
        return f'{prefix}{timestamp}{secrets.randbelow(100):02d}'

    @classmethod
    async def generate_receipt_no(cls, db: AsyncSession, module: str) -> str:
        """分配未被占用的工单编号，撞号时更换随机尾号重试。

        并发下仍可能撞号，由调用方捕获唯一约束冲突后重试。
        """
        from module_admin.entity.do.sc_do.sc_ljsj_do import ScLjsj
        from module_admin.entity.do.sc_do.sc_qzsj_do import ScQzsj

        model = ScLjsj if module == 'ljsj' else ScQzsj
        for _ in range(cls.RECEIPT_RETRY_ATTEMPTS):
            candidate = cls.build_receipt_no(module)
            exists = await db.execute(
                select(model.id).where(model.receipt_no == candidate)
            )
            if exists.first() is None:
                return candidate
        raise ServiceException(message='工单编号分配冲突，请重试')

    # ────────────────────── 通用工具 ──────────────────────

    @staticmethod
    def now() -> datetime:
        """当前本地时间（Asia/Shanghai 服务器时区）"""
        return datetime.now()
