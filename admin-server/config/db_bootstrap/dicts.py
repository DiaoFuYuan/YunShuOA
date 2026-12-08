from datetime import datetime

from sqlalchemy import select, text
from sqlalchemy.ext.asyncio import AsyncSession

from config.env import DataBaseConfig
from module_admin.entity.do.sys_do.dict_do import SysDictData, SysDictType


async def ensure_notice_dict_data(session: AsyncSession):
    now = datetime.now()
    dict_specs = [
        (
            'sys_notice_type',
            '通知公告类型',
            [('通知', '1', 'primary'), ('公告', '2', 'info')],
        ),
        (
            'sys_notice_status',
            '通知公告状态',
            [('正常', '0', 'success'), ('关闭', '1', 'danger')],
        ),
    ]
    for dict_type, dict_name, items in dict_specs:
        dict_type_exists = (
            (await session.execute(select(SysDictType).where(SysDictType.dict_type == dict_type).limit(1)))
            .scalars()
            .first()
        )
        if not dict_type_exists:
            session.add(
                SysDictType(
                    dict_name=dict_name,
                    dict_type=dict_type,
                    status='0',
                    create_by='system',
                    create_time=now,
                    update_by='system',
                    update_time=now,
                )
            )
            await session.flush()

        for idx, (label, value, list_class) in enumerate(items, start=1):
            dict_data_exists = (
                (
                    await session.execute(
                        select(SysDictData)
                        .where(SysDictData.dict_type == dict_type, SysDictData.dict_value == value)
                        .limit(1)
                    )
                )
                .scalars()
                .first()
            )
            if not dict_data_exists:
                session.add(
                    SysDictData(
                        dict_sort=idx,
                        dict_label=label,
                        dict_value=value,
                        dict_type=dict_type,
                        list_class=list_class,
                        is_default='N',
                        status='0',
                        create_by='system',
                        create_time=now,
                        update_by='system',
                        update_time=now,
                    )
                )


async def ensure_jk_sjxs_multi_operator_fields(session: AsyncSession):
    if DataBaseConfig.db_type == 'sqlite':
        return

    if DataBaseConfig.db_type != 'mysql':
        return

    table_exists_result = await session.execute(
        text(
            """
            SELECT 1
            FROM information_schema.TABLES
            WHERE TABLE_SCHEMA = :schema
              AND TABLE_NAME = 'jk_sjxs'
            LIMIT 1
            """
        ),
        {'schema': DataBaseConfig.db_database},
    )
    if table_exists_result.first() is None:
        return

    column_type_rows = await session.execute(
        text(
            """
            SELECT COLUMN_NAME, DATA_TYPE
            FROM information_schema.COLUMNS
            WHERE TABLE_SCHEMA = :schema
              AND TABLE_NAME = 'jk_sjxs'
              AND COLUMN_NAME IN (
                'current_own_business',
                'current_business_requirements',
                'current_other_business',
                'other_contract_expire_date',
                'other_handling_path',
                'other_business_price'
              )
            """
        ),
        {'schema': DataBaseConfig.db_database},
    )
    column_types = {row[0]: str(row[1]).lower() for row in column_type_rows.fetchall()}

    text_like_types = {'text', 'mediumtext', 'longtext'}

    if 'current_business_requirements' not in column_types:
        if 'current_own_business' in column_types:
            await session.execute(
                text(
                    "ALTER TABLE jk_sjxs CHANGE COLUMN current_own_business current_business_requirements TEXT NULL COMMENT '当前业务需求'"
                )
            )
            column_types['current_business_requirements'] = 'text'
            column_types.pop('current_own_business', None)
        else:
            await session.execute(
                text(
                    "ALTER TABLE jk_sjxs ADD COLUMN current_business_requirements TEXT NULL COMMENT '当前业务需求'"
                )
            )
            column_types['current_business_requirements'] = 'text'

    if column_types.get('current_business_requirements') not in text_like_types:
        await session.execute(
            text("ALTER TABLE jk_sjxs MODIFY COLUMN current_business_requirements TEXT NULL COMMENT '当前业务需求'")
        )

    if column_types.get('current_other_business') not in text_like_types:
        await session.execute(
            text("ALTER TABLE jk_sjxs MODIFY COLUMN current_other_business TEXT NULL COMMENT '当前使用异网业务情况'")
        )

    if column_types.get('other_contract_expire_date') not in text_like_types:
        await session.execute(
            text("ALTER TABLE jk_sjxs MODIFY COLUMN other_contract_expire_date TEXT NULL COMMENT '异网业务合约到期时间'")
        )

    if column_types.get('other_handling_path') not in text_like_types:
        await session.execute(
            text("ALTER TABLE jk_sjxs MODIFY COLUMN other_handling_path TEXT NULL COMMENT '异网办理路径'")
        )

    if column_types.get('other_business_price') not in text_like_types:
        await session.execute(
            text("ALTER TABLE jk_sjxs MODIFY COLUMN other_business_price TEXT NULL COMMENT '异网业务资费价格'")
        )
