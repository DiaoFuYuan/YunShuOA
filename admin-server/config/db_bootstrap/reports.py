"""
数据报表表索引初始化（启动时检查并创建，避免请求路径中执行 DDL）
"""
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from config.env import DataBaseConfig
from utils.log_util import logger


_INDEX_DEFS = [
    # ── sc_qjgl（弃降管理）──
    ('sc_qjgl', 'idx_qjgl_status_id', 'INDEX idx_qjgl_status_id (work_order_status, id)'),
    ('sc_qjgl', 'idx_qjgl_phone_id', 'INDEX idx_qjgl_phone_id (submitter_phone, id)'),
    ('sc_qjgl', 'idx_qjgl_wifi_data_id', 'INDEX idx_qjgl_wifi_data_id (wifi_data_id)'),
    # ── sc_ckxs（触客蓄水）──
    ('sc_ckxs', 'idx_ckxs_status_id', 'INDEX idx_ckxs_status_id (work_order_status, id)'),
    ('sc_ckxs', 'idx_ckxs_phone_id', 'INDEX idx_ckxs_phone_id (submitter_phone, id)'),
    ('sc_ckxs', 'idx_ckxs_wifi_data_id', 'INDEX idx_ckxs_wifi_data_id (wifi_data_id)'),
    # ── sc_wifi_tasklist ──
    ('sc_wifi_tasklist', 'idx_tasklist_status_id', 'INDEX idx_tasklist_status_id (status, id)'),
    ('sc_wifi_tasklist', 'idx_tasklist_phone_id', 'INDEX idx_tasklist_phone_id (assigned_user_phone, id)'),
]


async def ensure_report_indexes(session: AsyncSession):
    """
    检查并创建数据报表相关表的索引（仅 MySQL）。

    在启动阶段执行一次，请求路径中不再触碰任何 DDL。
    """
    if DataBaseConfig.db_type != 'mysql':
        return

    business_db = DataBaseConfig.business_db_database or 'biz_CoreData'
    created = 0

    for table_name, index_name, index_def in _INDEX_DEFS:
        try:
            check = await session.execute(
                text(
                    "SELECT 1 FROM information_schema.STATISTICS "
                    "WHERE TABLE_SCHEMA = :schema AND TABLE_NAME = :tbl "
                    "AND INDEX_NAME = :idx LIMIT 1"
                ),
                {'schema': business_db, 'tbl': table_name, 'idx': index_name},
            )
            if check.first() is None:
                await session.execute(
                    text(f'ALTER TABLE {business_db}.{table_name} ADD {index_def}')
                )
                created += 1
        except Exception:
            # 表可能还不存在，跳过
            pass

    if created > 0:
        await session.commit()
        logger.info(f'report indexes created: {created} new index(es)')
