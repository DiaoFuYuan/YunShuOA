"""
市场业务表（sc_*）结构初始化（启动时检查并补齐缺失列）
"""
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from config.env import DataBaseConfig
from utils.log_util import logger

# 表名 -> 需要补齐的列：列名 -> (列类型, 注释)
_SC_WIFI_TASKLIST_COLUMNS = [
    ('created_by_name', ('VARCHAR(50)', "创建人姓名")),
    ('created_by_phone', ('VARCHAR(20)', "创建人联系方式")),
]


async def ensure_sc_wifi_tasklist_creator_columns(session: AsyncSession):
    """
    为 sc_wifi_tasklist 补齐创建人姓名/联系方式列。

    新表由 ORM create_all 直接按最新模型创建；这里只负责为已存在的旧表补列。
    """
    if DataBaseConfig.db_type == 'sqlite':
        table_info = await session.execute(text("PRAGMA table_info('sc_wifi_tasklist')"))
        table_cols = [row[1] for row in table_info.fetchall()]
        if not table_cols:
            return
        for column_name, (column_type, _) in _SC_WIFI_TASKLIST_COLUMNS:
            if column_name not in table_cols:
                await session.execute(
                    text(f"ALTER TABLE sc_wifi_tasklist ADD COLUMN {column_name} {column_type} NULL")
                )
        return

    if DataBaseConfig.db_type != 'mysql':
        return

    business_db = DataBaseConfig.business_db_database or 'biz_CoreData'

    table_exists = await session.execute(
        text(
            "SELECT 1 FROM information_schema.TABLES "
            "WHERE TABLE_SCHEMA = :schema AND TABLE_NAME = 'sc_wifi_tasklist' LIMIT 1"
        ),
        {'schema': business_db},
    )
    if table_exists.first() is None:
        return

    column_rows = await session.execute(
        text(
            "SELECT COLUMN_NAME FROM information_schema.COLUMNS "
            "WHERE TABLE_SCHEMA = :schema AND TABLE_NAME = 'sc_wifi_tasklist'"
        ),
        {'schema': business_db},
    )
    existing_columns = {row[0] for row in column_rows.fetchall()}

    created = 0
    for column_name, (column_type, comment) in _SC_WIFI_TASKLIST_COLUMNS:
        if column_name not in existing_columns:
            await session.execute(
                text(
                    f"ALTER TABLE {business_db}.sc_wifi_tasklist "
                    f"ADD COLUMN {column_name} {column_type} NULL COMMENT '{comment}'"
                )
            )
            created += 1

    if created > 0:
        logger.info(f'sc_wifi_tasklist creator columns created: {created} new column(s)')


# village_id 冗余列（映射 sc_wifi_data.village_id）：表名 -> 列注释
_SC_VILLAGE_ID_TABLES = {
    "sc_ckxs": "归属自然村ID（映射sc_wifi_data.village_id）",
    "sc_qjgl": "归属自然村ID（映射sc_wifi_data.village_id）",
}


async def ensure_sc_village_id_columns(session: AsyncSession):
    """为 sc_ckxs / sc_qjgl 补齐 village_id 列，并在首次补列时按 wifi_data_id 回填历史数据。

    回填仅在列新建时执行一次；此后新增/编辑记录由服务层 _populate_wifi_fields
    按关联的 sc_wifi_data 自动映射，无需再回填。
    """
    if DataBaseConfig.db_type == 'sqlite':
        for table_name in _SC_VILLAGE_ID_TABLES:
            table_info = await session.execute(text(f"PRAGMA table_info('{table_name}')"))
            table_cols = [row[1] for row in table_info.fetchall()]
            if not table_cols or 'village_id' in table_cols:
                continue
            await session.execute(
                text(f"ALTER TABLE {table_name} ADD COLUMN village_id VARCHAR(50) NULL")
            )
            await session.execute(text(
                f"UPDATE {table_name} SET village_id = ("
                f"SELECT w.village_id FROM sc_wifi_data w WHERE w.id = {table_name}.wifi_data_id"
                f") WHERE village_id IS NULL AND wifi_data_id IS NOT NULL"
            ))
        return

    if DataBaseConfig.db_type != 'mysql':
        return

    business_db = DataBaseConfig.business_db_database or 'biz_CoreData'

    for table_name, comment in _SC_VILLAGE_ID_TABLES.items():
        table_exists = await session.execute(
            text(
                "SELECT 1 FROM information_schema.TABLES "
                "WHERE TABLE_SCHEMA = :schema AND TABLE_NAME = :table LIMIT 1"
            ),
            {'schema': business_db, 'table': table_name},
        )
        if table_exists.first() is None:
            continue

        column_rows = await session.execute(
            text(
                "SELECT COLUMN_NAME FROM information_schema.COLUMNS "
                "WHERE TABLE_SCHEMA = :schema AND TABLE_NAME = :table"
            ),
            {'schema': business_db, 'table': table_name},
        )
        existing_columns = {row[0] for row in column_rows.fetchall()}
        if 'village_id' in existing_columns:
            continue

        await session.execute(
            text(
                f"ALTER TABLE {business_db}.{table_name} "
                f"ADD COLUMN village_id VARCHAR(50) NULL COMMENT '{comment}'"
            )
        )
        # 首次补列时回填历史数据：按 wifi_data_id 关联 sc_wifi_data 取 village_id
        await session.execute(text(
            f"UPDATE {business_db}.{table_name} t "
            f"JOIN {business_db}.sc_wifi_data w ON w.id = t.wifi_data_id "
            "SET t.village_id = w.village_id "
            "WHERE t.wifi_data_id IS NOT NULL"
        ))
        logger.info(f'{table_name} village_id column created and backfilled')


# 审核人员列：数据报表两张工单表（管理台人工审核写管理员姓名，自动审核写「系统审核」）
_SC_REVIEWER_NAME_COLUMNS = {
    "sc_ckxs": "审核人员（管理台审核为管理员姓名，自动审核为「系统审核」）",
    "sc_qjgl": "审核人员（管理台审核为管理员姓名，自动审核为「系统审核」）",
}


async def ensure_sc_reviewer_name_columns(session: AsyncSession):
    """为 sc_ckxs / sc_qjgl 补齐 reviewer_name 列。

    新表由 ORM create_all 直接按最新模型创建；这里只负责为已存在的旧表补列。
    历史数据保持 NULL（未记录审核人），不做回填。
    """
    if DataBaseConfig.db_type == 'sqlite':
        for table_name in _SC_REVIEWER_NAME_COLUMNS:
            table_info = await session.execute(text(f"PRAGMA table_info('{table_name}')"))
            table_cols = [row[1] for row in table_info.fetchall()]
            if not table_cols or 'reviewer_name' in table_cols:
                continue
            await session.execute(
                text(f"ALTER TABLE {table_name} ADD COLUMN reviewer_name VARCHAR(100) NULL")
            )
        return

    if DataBaseConfig.db_type != 'mysql':
        return

    business_db = DataBaseConfig.business_db_database or 'biz_CoreData'

    for table_name, comment in _SC_REVIEWER_NAME_COLUMNS.items():
        table_exists = await session.execute(
            text(
                "SELECT 1 FROM information_schema.TABLES "
                "WHERE TABLE_SCHEMA = :schema AND TABLE_NAME = :table LIMIT 1"
            ),
            {'schema': business_db, 'table': table_name},
        )
        if table_exists.first() is None:
            continue

        column_rows = await session.execute(
            text(
                "SELECT COLUMN_NAME FROM information_schema.COLUMNS "
                "WHERE TABLE_SCHEMA = :schema AND TABLE_NAME = :table"
            ),
            {'schema': business_db, 'table': table_name},
        )
        existing_columns = {row[0] for row in column_rows.fetchall()}
        if 'reviewer_name' in existing_columns:
            continue

        await session.execute(
            text(
                f"ALTER TABLE {business_db}.{table_name} "
                f"ADD COLUMN reviewer_name VARCHAR(100) NULL COMMENT '{comment}'"
            )
        )
        logger.info(f'{table_name} reviewer_name column created')


# ── 历史退回原因列（2026-12-02） ──
# WHY: return_reason 只保存最近一次原因，重新提交会被清空、再次驳回会被覆盖。
#   新增 return_reason_history（JSON 数组字符串）保存历次驳回，
#   便于管理台在驳回弹窗里回看「以前为什么被驳回」。
_SC_QJGL_RETURN_REASON_HISTORY_COLUMN = 'return_reason_history'
_SC_QJGL_RETURN_REASON_HISTORY_COMMENT = (
    '历史退回原因（JSON数组：time/reason/reviewer/status/source）'
)


async def ensure_sc_qjgl_return_reason_history(session: AsyncSession):
    """为 sc_qjgl 补齐 return_reason_history 列，并把存量退回原因回填为第 1 条。

    幂等：列已存在则跳过建列；已有历史数据的行不会被覆盖。
    新表由 ORM create_all 按最新模型创建，这里只负责旧表补列 + 存量回填。
    """
    table_name = 'sc_qjgl'
    column_name = _SC_QJGL_RETURN_REASON_HISTORY_COLUMN

    if DataBaseConfig.db_type == 'sqlite':
        table_info = await session.execute(text(f"PRAGMA table_info('{table_name}')"))
        table_cols = [row[1] for row in table_info.fetchall()]
        if not table_cols:
            return
        if column_name not in table_cols:
            await session.execute(
                text(f'ALTER TABLE {table_name} ADD COLUMN {column_name} TEXT NULL')
            )
        return

    if DataBaseConfig.db_type != 'mysql':
        return

    business_db = DataBaseConfig.business_db_database or 'biz_CoreData'

    table_exists = await session.execute(
        text(
            'SELECT 1 FROM information_schema.TABLES '
            'WHERE TABLE_SCHEMA = :schema AND TABLE_NAME = :table LIMIT 1'
        ),
        {'schema': business_db, 'table': table_name},
    )
    if table_exists.first() is None:
        return

    column_rows = await session.execute(
        text(
            'SELECT COLUMN_NAME FROM information_schema.COLUMNS '
            'WHERE TABLE_SCHEMA = :schema AND TABLE_NAME = :table'
        ),
        {'schema': business_db, 'table': table_name},
    )
    existing_columns = {row[0] for row in column_rows.fetchall()}
    if column_name not in existing_columns:
        await session.execute(
            text(
                f'ALTER TABLE {business_db}.{table_name} '
                f'ADD COLUMN {column_name} TEXT NULL '
                f"COMMENT '{_SC_QJGL_RETURN_REASON_HISTORY_COMMENT}'"
            )
        )
        logger.info(f'{table_name} {column_name} column created')

    # 存量回填：把当前 return_reason 变成历史第 1 条（只回填一次）
    result = await session.execute(
        text(
            f'UPDATE {business_db}.{table_name} SET {column_name} = JSON_ARRAY(JSON_OBJECT('
            "'time', DATE_FORMAT(COALESCE(update_time, create_time, NOW()), "
            "'%Y-%m-%d %H:%i:%s'), "
            "'reason', return_reason, "
            "'reviewer', COALESCE(reviewer_name, '系统审核'), "
            "'status', COALESCE(work_order_status, '已拒绝'), "
            "'source', 'history')) "
            "WHERE return_reason IS NOT NULL AND TRIM(return_reason) <> '' "
            f"AND ({column_name} IS NULL OR {column_name} = '')"
        )
    )
    if getattr(result, 'rowcount', 0):
        logger.info(
            f'{table_name} {column_name} backfilled {result.rowcount} row(s)'
        )
