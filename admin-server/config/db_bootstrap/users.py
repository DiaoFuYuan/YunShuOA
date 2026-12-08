import json
import re
from datetime import datetime

from sqlalchemy import select, text
from sqlalchemy.ext.asyncio import AsyncSession

from config.env import DataBaseConfig
from module_admin.entity.do.sys_do.config_do import SysConfig
from module_admin.entity.do.sys_do.job_do import SysJob
from module_admin.entity.do.sys_do.post_do import SysPost
from module_admin.entity.do.sys_do.user_do import AdminUserJk, AdminUserSc, SysUser, SysUserRole
from utils.log_util import logger
from utils.pwd_util import PwdUtil


ADMIN_LOGIN_TABLE_MODEL_MAP = {
    'jk': AdminUserJk,
    'sc': AdminUserSc,
}


async def ensure_identity_nickname_map_config(session: AsyncSession):
    config_key = 'sys.auth.identityNicknameMap'
    exists = (
        await session.execute(select(SysConfig.config_id).where(SysConfig.config_key == config_key).limit(1))
    ).first()
    if exists:
        return
    session.add(
        SysConfig(
            config_name='身份授权-昵称身份映射',
            config_key=config_key,
            config_value=json.dumps(
                {
                    'super_admin': ['超级管理员'],
                    'system_admin': ['系统管理员'],
                    'customer_admin': ['集客管理员', '部门管理员'],
                    'cloud_network_admin': ['云网管理员'],
                    'market_admin': ['市场管理员'],
                    'market_specialty_admin': ['专业管理员'],
                },
                ensure_ascii=False,
                separators=(',', ':'),
            ),
            config_type='Y',
            create_by='admin',
            create_time=datetime.now(),
            update_by='admin',
            update_time=datetime.now(),
            remark='JSON格式，value为昵称关键字数组',
        )
    )
    await session.flush()




async def ensure_sys_admin_user_jk_table_renamed(session: AsyncSession):
    """将旧表 sys_admin_user_post 重命名为 sys_admin_user_jk。

    WHY:
    - 这次接口和命名要整体切到 jk 语义，ORM 会直接指向新表名。
    - 若不在启动阶段先做表迁移，旧库会在模型初始化后出现“新表不存在”的启动风险。
    边界:
    - 仅在“旧表存在且新表不存在”时执行，避免重复重命名导致启动失败。
    """
    if DataBaseConfig.db_type == 'sqlite':
        table_rows = (await session.execute(text("SELECT name FROM sqlite_master WHERE type='table'"))).fetchall()
        table_names = {str(row[0]) for row in table_rows}
        if 'sys_admin_user_post' in table_names and 'sys_admin_user_jk' not in table_names:
            await session.execute(text('ALTER TABLE sys_admin_user_post RENAME TO sys_admin_user_jk'))
        return

    if DataBaseConfig.db_type == 'mysql':
        old_exists = await session.execute(
            text(
                """
                SELECT 1
                FROM information_schema.TABLES
                WHERE TABLE_SCHEMA = :schema
                  AND TABLE_NAME = 'sys_admin_user_post'
                LIMIT 1
                """
            ),
            {'schema': DataBaseConfig.db_database},
        )
        new_exists = await session.execute(
            text(
                """
                SELECT 1
                FROM information_schema.TABLES
                WHERE TABLE_SCHEMA = :schema
                  AND TABLE_NAME = 'sys_admin_user_jk'
                LIMIT 1
                """
            ),
            {'schema': DataBaseConfig.db_database},
        )
        if old_exists.first() is not None and new_exists.first() is None:
            await session.execute(text('RENAME TABLE sys_admin_user_post TO sys_admin_user_jk'))
        return

    if DataBaseConfig.db_type in ['postgresql', 'postgres']:
        old_exists = await session.execute(
            text("SELECT to_regclass('sys_admin_user_post')")
        )
        new_exists = await session.execute(
            text("SELECT to_regclass('sys_admin_user_jk')")
        )
        if old_exists.scalar() and not new_exists.scalar():
            await session.execute(text('ALTER TABLE sys_admin_user_post RENAME TO sys_admin_user_jk'))


async def ensure_sys_admin_user_sc_table_schema(session: AsyncSession):
    """确保 sys_admin_user_sc 与 sys_admin_user_jk 至少拥有一致的列结构。

    WHY:
    - sc 管理台只切登录账号表，其余角色、菜单、sys_user_role 都继续共用；
      因此登录表字段必须与 jk 表保持一致，避免后续 DAO/登录逻辑在 sc 场景读到缺列。
    边界:
    - 新表不存在时由 ORM create_all 负责建表；这里只负责为旧库补齐缺失列。
    """
    if DataBaseConfig.db_type == 'sqlite':
        jk_columns = (
            await session.execute(text("PRAGMA table_info('sys_admin_user_jk')"))
        ).fetchall()
        sc_columns = (
            await session.execute(text("PRAGMA table_info('sys_admin_user_sc')"))
        ).fetchall()
        if not jk_columns or not sc_columns:
            return
        sc_column_names = {row[1] for row in sc_columns}
        sqlite_type_map = {
            'BIGINT': 'INTEGER',
            'INT': 'INTEGER',
            'VARCHAR': 'TEXT',
            'DATETIME': 'TEXT',
        }
        for row in jk_columns:
            column_name = row[1]
            if column_name in sc_column_names:
                continue
            column_type = str(row[2] or 'TEXT').upper()
            normalized_type = sqlite_type_map.get(column_type.split('(')[0], column_type)
            await session.execute(text(f'ALTER TABLE sys_admin_user_sc ADD COLUMN {column_name} {normalized_type}'))
        return

    if DataBaseConfig.db_type == 'mysql':
        table_exists_result = await session.execute(
            text(
                """
                SELECT TABLE_NAME
                FROM information_schema.TABLES
                WHERE TABLE_SCHEMA = :schema
                  AND TABLE_NAME IN ('sys_admin_user_jk', 'sys_admin_user_sc')
                """
            ),
            {'schema': DataBaseConfig.db_database},
        )
        table_names = {row[0] for row in table_exists_result.fetchall()}
        if 'sys_admin_user_jk' not in table_names or 'sys_admin_user_sc' not in table_names:
            return
        jk_columns = (
            await session.execute(
                text(
                    """
                    SELECT COLUMN_NAME, COLUMN_TYPE, IS_NULLABLE, COLUMN_DEFAULT, COLUMN_COMMENT
                    FROM information_schema.COLUMNS
                    WHERE TABLE_SCHEMA = :schema
                      AND TABLE_NAME = 'sys_admin_user_jk'
                    ORDER BY ORDINAL_POSITION
                    """
                ),
                {'schema': DataBaseConfig.db_database},
            )
        ).mappings().all()
        sc_column_names = {
            row[0]
            for row in (
                await session.execute(
                    text(
                        """
                        SELECT COLUMN_NAME
                        FROM information_schema.COLUMNS
                        WHERE TABLE_SCHEMA = :schema
                          AND TABLE_NAME = 'sys_admin_user_sc'
                        """
                    ),
                    {'schema': DataBaseConfig.db_database},
                )
            ).fetchall()
        }
        for column in jk_columns:
            column_name = column['COLUMN_NAME']
            if column_name in sc_column_names:
                continue
            column_type = column['COLUMN_TYPE']
            nullable_sql = 'NULL' if column['IS_NULLABLE'] == 'YES' else 'NOT NULL'
            default_value = column['COLUMN_DEFAULT']
            default_sql = ''
            if default_value is not None:
                if str(default_value).upper() == 'CURRENT_TIMESTAMP':
                    default_sql = ' DEFAULT CURRENT_TIMESTAMP'
                else:
                    escaped_default = str(default_value).replace("'", "''")
                    default_sql = f" DEFAULT '{escaped_default}'"
            comment_value = str(column['COLUMN_COMMENT'] or '').replace("'", "''")
            comment_sql = f" COMMENT '{comment_value}'" if comment_value else ''
            await session.execute(
                text(
                    f'ALTER TABLE sys_admin_user_sc ADD COLUMN {column_name} {column_type} {nullable_sql}{default_sql}{comment_sql}'
                )
            )
        return

    if DataBaseConfig.db_type in ['postgresql', 'postgres']:
        table_exists_result = await session.execute(
            text("SELECT to_regclass('sys_admin_user_jk'), to_regclass('sys_admin_user_sc')")
        )
        jk_table_name, sc_table_name = table_exists_result.first()
        if not jk_table_name or not sc_table_name:
            return
        jk_columns = (
            await session.execute(
                text(
                    """
                    SELECT column_name, data_type
                    FROM information_schema.columns
                    WHERE table_schema = 'public'
                      AND table_name = 'sys_admin_user_jk'
                    ORDER BY ordinal_position
                    """
                )
            )
        ).fetchall()
        sc_column_names = {
            row[0]
            for row in (
                await session.execute(
                    text(
                        """
                        SELECT column_name
                        FROM information_schema.columns
                        WHERE table_schema = 'public'
                          AND table_name = 'sys_admin_user_sc'
                        """
                    )
                )
            ).fetchall()
        }
        for column_name, data_type in jk_columns:
            if column_name in sc_column_names:
                continue
            await session.execute(
                text(f'ALTER TABLE sys_admin_user_sc ADD COLUMN {column_name} {data_type}')
            )


async def ensure_remove_admin_type_columns(session: AsyncSession):
    if DataBaseConfig.db_type == 'sqlite':
        return

    if DataBaseConfig.db_type == 'mysql':
        for table_name in ['sys_user', 'sys_admin_user_jk', 'sys_admin_user_sc']:
            column_exists_result = await session.execute(
                text(
                    """
                    SELECT 1
                    FROM information_schema.COLUMNS
                    WHERE TABLE_SCHEMA = :schema
                      AND TABLE_NAME = :table_name
                      AND COLUMN_NAME = 'admin_type'
                    LIMIT 1
                    """
                ),
                {'schema': DataBaseConfig.db_database, 'table_name': table_name},
            )
            if column_exists_result.first() is not None:
                await session.execute(text(f'ALTER TABLE {table_name} DROP COLUMN admin_type'))
        return

    if DataBaseConfig.db_type in ['postgresql', 'postgres']:
        for table_name in ['sys_user', 'sys_admin_user_jk', 'sys_admin_user_sc']:
            await session.execute(text(f'ALTER TABLE {table_name} DROP COLUMN IF EXISTS admin_type'))


async def sync_external_users(session: AsyncSession):
    try:
        for login_source, table_name in [('jk', 'sys_admin_user_jk'), ('sc', 'sys_admin_user_sc')]:
            try:
                sync_admin_sql = f"""
                INSERT INTO sys_user (
                    user_id, dept_id, phonenumber, nick_name, user_type, email, sex, avatar, password, status, del_flag, login_ip, login_date, create_by, create_time, update_by, update_time, remark
                )
                SELECT 
                    src.user_id,
                    src.dept_id,
                    TRIM(src.phonenumber),
                    src.nick_name,
                    src.user_type,
                    src.email,
                    src.sex,
                    src.avatar,
                    src.password,
                    src.status,
                    src.del_flag,
                    src.login_ip,
                    src.login_date,
                    src.create_by,
                    src.create_time,
                    src.update_by,
                    src.update_time,
                    src.remark
                FROM {table_name} src
                WHERE src.user_id NOT IN (SELECT user_id FROM sys_user)
                  AND NOT EXISTS (
                    SELECT 1
                    FROM sys_user target
                    WHERE target.del_flag = '0'
                      AND (
                        target.phonenumber = TRIM(src.phonenumber)
                        OR (
                            NULLIF(TRIM(src.phonenumber), '') IS NOT NULL
                            AND target.phonenumber = NULLIF(TRIM(src.phonenumber), '')
                        )
                      )
                  );
                """
                await session.execute(text(sync_admin_sql))
                await session.commit()
                logger.info(f'从 {table_name} 同步数据完成')
            except Exception as e:
                logger.warning(f'从 {table_name} 同步失败 (可能表不存在): {str(e)}')

        sync_sql = """
        INSERT INTO sys_user (
            user_id, phonenumber, nick_name, password, avatar, remark, create_time, update_time, status, del_flag, user_type
        )
        SELECT 
            src.id,
            TRIM(CASE WHEN src.username IS NOT NULL AND src.username != '' THEN src.username ELSE src.phone END),
            CASE WHEN src.nickname IS NOT NULL AND src.nickname != '' THEN src.nickname ELSE src.phone END,
            src.password_hash,
            src.avatar_url,
            src.department,
            src.created_at,
            src.updated_at,
            '0', 
            '0', 
            '00'
        FROM users src
        WHERE src.id NOT IN (SELECT user_id FROM sys_user)
          AND (src.username IS NOT NULL OR src.phone IS NOT NULL)
          AND NOT EXISTS (
            SELECT 1
            FROM sys_user target
            WHERE target.del_flag = '0'
              AND (
                target.phonenumber = TRIM(CASE WHEN src.username IS NOT NULL AND src.username != '' THEN src.username ELSE src.phone END)
                OR (
                    NULLIF(TRIM(src.phone), '') IS NOT NULL
                    AND target.phonenumber = NULLIF(TRIM(src.phone), '')
                )
              )
          );
        """
        await session.execute(text(sync_sql))
        await session.commit()
        logger.info('用户数据同步完成')
    except Exception as e:
        logger.error(f'用户数据同步失败: {str(e)}')


async def sync_user_role_from_admin_user_type(session: AsyncSession):
    """以 sys_admin_user_jk.user_type 为准，自动同步 sys_user_role。

    对每个 user_type 为有效整数 role_id 的管理员用户，将 sys_user_role 中该用户的
    角色替换为 user_type 所对应的 role_id，确保两表始终一致。
    """
    try:
        rows = []
        for table_name in ['sys_admin_user_jk', 'sys_admin_user_sc']:
            try:
                table_rows = (
                    await session.execute(
                        text(
                            f"SELECT user_id, user_type FROM {table_name} "
                            "WHERE del_flag = '0' AND user_type IS NOT NULL AND user_type != '' AND user_type != '00'"
                        )
                    )
                ).fetchall()
                rows.extend(table_rows)
            except Exception as table_error:
                logger.warning(f'读取 {table_name} 角色同步源失败: {table_error}')

        changed = 0
        for user_id, user_type_str in rows:
            try:
                role_id = int(str(user_type_str).strip())
            except (ValueError, TypeError):
                continue

            existing = (
                await session.execute(
                    text("SELECT role_id FROM sys_user_role WHERE user_id = :uid"),
                    {"uid": user_id},
                )
            ).fetchall()
            existing_ids = [r[0] for r in existing]

            if existing_ids == [role_id]:
                continue  # 已一致，无需操作

            await session.execute(
                text("DELETE FROM sys_user_role WHERE user_id = :uid"),
                {"uid": user_id},
            )
            await session.execute(
                text("INSERT INTO sys_user_role (user_id, role_id) VALUES (:uid, :rid)"),
                {"uid": user_id, "rid": role_id},
            )
            changed += 1

        if changed:
            logger.info(f'根据 sys_admin_user_jk/sys_admin_user_sc.user_type 同步 sys_user_role，共修正 {changed} 个用户角色')
    except Exception as e:
        logger.warning(f'sync_user_role_from_admin_user_type 失败: {e}')


def _resolve_user_type_role_source(user_type: str, role_id: str) -> str:
    user_type_value = str(user_type or '').strip()
    if user_type_value and user_type_value != '00':
        return user_type_value
    role_id_value = str(role_id or '').strip()
    if role_id_value:
        return role_id_value
    return user_type_value


async def ensure_user_type_role_mapping(session: AsyncSession):
    role_rows = (
        (await session.execute(select(SysUserRole.user_id, SysUserRole.role_id).distinct()))
        .all()
    )
    role_map = {}
    for user_id, role_id in role_rows:
        role_value = str(role_id)
        if user_id not in role_map or int(role_value) < int(role_map[user_id]):
            role_map[user_id] = role_value

    for admin_model in (AdminUserJk, AdminUserSc):
        admin_users = (
            (
                await session.execute(
                    select(admin_model).where(admin_model.del_flag == '0', admin_model.status == '0').distinct()
                )
            )
            .scalars()
            .all()
        )
        for admin_user in admin_users:
            target_user_type = _resolve_user_type_role_source(admin_user.user_type, role_map.get(admin_user.user_id, ''))
            if target_user_type and target_user_type != (admin_user.user_type or ''):
                admin_user.user_type = target_user_type

    sys_users = (
        (
            await session.execute(select(SysUser).where(SysUser.del_flag == '0', SysUser.status == '0').distinct())
        )
        .scalars()
        .all()
    )
    for sys_user in sys_users:
        target_user_type = _resolve_user_type_role_source(sys_user.user_type, role_map.get(sys_user.user_id, ''))
        if target_user_type and target_user_type != (sys_user.user_type or ''):
            sys_user.user_type = target_user_type


async def ensure_admin_login_user(session: AsyncSession):
    sys_admin = (
        (await session.execute(select(SysUser).where(SysUser.user_id == 1, SysUser.del_flag == '0').limit(1)))
        .scalars()
        .first()
    )
    if not sys_admin:
        return
    sync_user_type = str(sys_admin.user_type or '').strip() or '1'
    admin_login_kwargs = dict(
        user_id=sys_admin.user_id,
        dept_id=sys_admin.dept_id,
        nick_name=sys_admin.nick_name,
        user_type=sync_user_type,
        email=sys_admin.email,
        phonenumber=sys_admin.phonenumber,
        sex=sys_admin.sex,
        avatar=sys_admin.avatar,
        password=sys_admin.password,
        status=sys_admin.status,
        del_flag=sys_admin.del_flag,
        login_ip=sys_admin.login_ip,
        login_date=sys_admin.login_date,
        create_by=sys_admin.create_by or 'admin',
        create_time=sys_admin.create_time or datetime.now(),
        update_by=sys_admin.update_by or '',
        update_time=sys_admin.update_time,
        remark=sys_admin.remark or '管理员',
    )
    for login_source, admin_model in ADMIN_LOGIN_TABLE_MODEL_MAP.items():
        admin_login_exists = (
            (
                await session.execute(
                    select(admin_model).where(admin_model.phonenumber == sys_admin.phonenumber, admin_model.del_flag == '0').limit(1)
                )
            )
            .scalars()
            .first()
        )
        if admin_login_exists:
            admin_login_exists.user_type = sync_user_type
            continue
        session.add(admin_model(**admin_login_kwargs))
        logger.info(f'管理后台{admin_model.__tablename__}账号初始化完成')
    await session.commit()


async def ensure_admin_user(session: AsyncSession):
    admin_user_exists = (
        (await session.execute(select(SysUser).where(SysUser.user_id == 1, SysUser.del_flag == '0').limit(1)))
        .scalars()
        .first()
    )
    if not admin_user_exists:
        admin_user_id_1_exists = (
            await session.execute(select(SysUser.user_id).where(SysUser.user_id == 1).limit(1))
        ).first()
        admin_user_kwargs = dict(
            dept_id=103,
            nick_name='超级管理员',
            user_type='1',
            email='admin@163.com',
            phonenumber='15888888888',
            sex='1',
            password=PwdUtil.get_password_hash('admin123'),
            status='0',
            del_flag='0',
            login_ip='127.0.0.1',
            login_date=datetime.now(),
            create_by='admin',
            create_time=datetime.now(),
            remark='管理员',
        )
        if admin_user_id_1_exists is None:
            admin_user_kwargs['user_id'] = 1

        admin_user = SysUser(**admin_user_kwargs)
        session.add(admin_user)
        await session.flush()
        admin_user_role_exists = (
            (
                await session.execute(
                    select(SysUserRole).where(SysUserRole.user_id == admin_user.user_id, SysUserRole.role_id == 1)
                )
            )
            .scalars()
            .first()
        )
        if not admin_user_role_exists:
            session.add(SysUserRole(user_id=admin_user.user_id, role_id=1))
        await session.commit()
        logger.info('初始管理员用户创建完成')
    else:
        if (admin_user_exists.user_type or '').strip() in ['', '00']:
            admin_user_exists.user_type = '1'
        await session.commit()

    await ensure_user_type_role_mapping(session)
    await ensure_admin_login_user(session)


_EDGE_WHITESPACE_PATTERN = re.compile(r'^[\s\u200b\u200c\u200d\u2060\ufeff]+|[\s\u200b\u200c\u200d\u2060\ufeff]+$')
_INNER_WHITESPACE_PATTERN = re.compile(r'[\s\u200b\u200c\u200d\u2060\ufeff]+')


def _normalize_account_identity(value: str | None) -> str:
    text_value = str(value or '')
    return _EDGE_WHITESPACE_PATTERN.sub('', text_value)


def _normalize_phone_identity(value: str | None) -> str | None:
    text_value = _EDGE_WHITESPACE_PATTERN.sub('', str(value or ''))
    compact_phone = _INNER_WHITESPACE_PATTERN.sub('', text_value)
    return compact_phone or None


def _is_empty_identity(value) -> bool:
    return value is None or str(value).strip() == ''


def _get_user_fill_score(user: SysUser) -> int:
    return sum(
        1
        for value in [
            user.nick_name,
            user.real_name,
            user.email,
            user.dept_id,
            user.department,
            user.post_type,
            user.remark,
        ]
        if not _is_empty_identity(value)
    )


def _pick_keeper_user(users: list[SysUser]) -> SysUser:
    return sorted(users, key=lambda item: (-_get_user_fill_score(item), item.user_id))[0]


async def _merge_user_role_rows(session: AsyncSession, keep_user_id: int, drop_user_id: int):
    keep_role_ids = {
        role_id
        for (role_id,) in (
            await session.execute(text('SELECT role_id FROM sys_user_role WHERE user_id = :user_id'), {'user_id': keep_user_id})
        ).all()
    }
    drop_role_ids = {
        role_id
        for (role_id,) in (
            await session.execute(text('SELECT role_id FROM sys_user_role WHERE user_id = :user_id'), {'user_id': drop_user_id})
        ).all()
    }
    for role_id in sorted(drop_role_ids - keep_role_ids):
        session.add(SysUserRole(user_id=keep_user_id, role_id=role_id))
    await session.execute(text('DELETE FROM sys_user_role WHERE user_id = :user_id'), {'user_id': drop_user_id})


async def _merge_user_post_rows(session: AsyncSession, keep_user_id: int, drop_user_id: int):
    keep_post_ids = {
        post_id
        for (post_id,) in (
            await session.execute(text('SELECT post_id FROM sys_user_post WHERE user_id = :user_id'), {'user_id': keep_user_id})
        ).all()
    }
    drop_post_ids = {
        post_id
        for (post_id,) in (
            await session.execute(text('SELECT post_id FROM sys_user_post WHERE user_id = :user_id'), {'user_id': drop_user_id})
        ).all()
    }
    for post_id in sorted(drop_post_ids - keep_post_ids):
        await session.execute(
            text('INSERT INTO sys_user_post (user_id, post_id) VALUES (:user_id, :post_id)'),
            {'user_id': keep_user_id, 'post_id': post_id},
        )
    await session.execute(text('DELETE FROM sys_user_post WHERE user_id = :user_id'), {'user_id': drop_user_id})


async def _merge_user_app_permission_rows(session: AsyncSession, keep_user_id: int, drop_user_id: int):
    if DataBaseConfig.db_type == 'mysql':
        table_exists = (
            await session.execute(
                text(
                    """
                    SELECT 1
                    FROM information_schema.TABLES
                    WHERE TABLE_SCHEMA = :schema
                      AND TABLE_NAME = 'sys_app_permission'
                    LIMIT 1
                    """
                ),
                {'schema': DataBaseConfig.db_database},
            )
        ).first()
        if table_exists is None:
            return
    drop_rows = (
        await session.execute(
            text(
                """
                SELECT app_id, status, create_time, update_time
                FROM sys_app_permission
                WHERE user_id = :user_id
                """
            ),
            {'user_id': drop_user_id},
        )
    ).mappings().all()
    for row in drop_rows:
        exists = (
            await session.execute(
                text(
                    """
                    SELECT id, status
                    FROM sys_app_permission
                    WHERE user_id = :user_id AND app_id = :app_id
                    LIMIT 1
                    """
                ),
                {'user_id': keep_user_id, 'app_id': row['app_id']},
            )
        ).mappings().first()
        if exists is None:
            await session.execute(
                text(
                    """
                    INSERT INTO sys_app_permission (user_id, app_id, status, create_time, update_time)
                    VALUES (:user_id, :app_id, :status, :create_time, :update_time)
                    """
                ),
                {
                    'user_id': keep_user_id,
                    'app_id': row['app_id'],
                    'status': row['status'] or '0',
                    'create_time': row['create_time'] or datetime.now(),
                    'update_time': datetime.now(),
                },
            )
        elif exists.get('status') != '0' and row.get('status') == '0':
            await session.execute(
                text(
                    """
                    UPDATE sys_app_permission
                    SET status = '0', update_time = :update_time
                    WHERE id = :id
                    """
                ),
                {'id': exists['id'], 'update_time': datetime.now()},
            )
    await session.execute(text('DELETE FROM sys_app_permission WHERE user_id = :user_id'), {'user_id': drop_user_id})


async def _rewire_generic_user_id_tables(session: AsyncSession, keep_user_id: int, drop_user_id: int):
    if DataBaseConfig.db_type != 'mysql':
        return
    table_rows = (
        await session.execute(
            text(
                """
                SELECT DISTINCT TABLE_NAME
                FROM information_schema.COLUMNS
                WHERE TABLE_SCHEMA = :schema
                  AND COLUMN_NAME = 'user_id'
                  AND TABLE_NAME NOT IN ('sys_user', 'sys_user_role', 'sys_user_post', 'sys_app_permission')
                ORDER BY TABLE_NAME
                """
            ),
            {'schema': DataBaseConfig.db_database},
        )
    ).mappings().all()
    for row in table_rows:
        table_name = row['TABLE_NAME']
        await session.execute(
            text(f'UPDATE `{table_name}` SET user_id = :keep_user_id WHERE user_id = :drop_user_id'),
            {'keep_user_id': keep_user_id, 'drop_user_id': drop_user_id},
        )


async def _merge_duplicate_sys_user_group(session: AsyncSession, users: list[SysUser]):
    if len(users) <= 1:
        return None
    keeper = _pick_keeper_user(users)
    now = datetime.now()
    for duplicate_user in sorted(users, key=lambda item: item.user_id):
        if duplicate_user.user_id == keeper.user_id:
            continue
        # WHY: 历史重复账号可能已经挂了角色、岗位或应用权限，清洗时不能直接删；
        # 必须先把关联迁到保留账号，再软删除脏数据，否则会出现“列表不重复了但权限丢了”的风险。
        await _merge_user_role_rows(session, keeper.user_id, duplicate_user.user_id)
        await _merge_user_post_rows(session, keeper.user_id, duplicate_user.user_id)
        await _merge_user_app_permission_rows(session, keeper.user_id, duplicate_user.user_id)
        await _rewire_generic_user_id_tables(session, keeper.user_id, duplicate_user.user_id)

        for attr_name in ['nick_name', 'real_name', 'email', 'dept_id', 'department', 'post_type', 'remark']:
            if _is_empty_identity(getattr(keeper, attr_name)) and not _is_empty_identity(getattr(duplicate_user, attr_name)):
                setattr(keeper, attr_name, getattr(duplicate_user, attr_name))
        if keeper.status != '0' and duplicate_user.status == '0':
            keeper.status = '0'

        duplicate_user.del_flag = '2'
        duplicate_user.status = '1'
        duplicate_user.phonenumber = f'__merged__{duplicate_user.user_id}'
        duplicate_user.phonenumber = None
        duplicate_user.email = None
        duplicate_user.update_by = 'sys_user_dedup'
        duplicate_user.update_time = now
        merge_remark = f'历史重复账号清洗，已合并到user_id={keeper.user_id}'
        duplicate_user.remark = (
            f'{duplicate_user.remark}；{merge_remark}' if duplicate_user.remark else merge_remark
        )

    keeper.update_by = 'sys_user_dedup'
    keeper.update_time = now
    await session.flush()
    return {'keep_user_id': keeper.user_id, 'merged_user_ids': [item.user_id for item in users]}


async def ensure_sys_user_identity_integrity(session: AsyncSession):
    active_users = (
        (
            await session.execute(
                select(SysUser).where(SysUser.del_flag == '0').order_by(SysUser.user_id.asc()).distinct()
            )
        )
        .scalars()
        .all()
    )
    if not active_users:
        return

    for user in active_users:
        normalized_phone = _normalize_phone_identity(user.phonenumber)
        if user.phonenumber != normalized_phone:
            user.phonenumber = normalized_phone
    await session.flush()

    active_users = (
        (
            await session.execute(
                select(SysUser).where(SysUser.del_flag == '0').order_by(SysUser.user_id.asc()).distinct()
            )
        )
        .scalars()
        .all()
    )
    users_by_id = {user.user_id: user for user in active_users}
    adjacency_map: dict[int, set[int]] = {user.user_id: set() for user in active_users}

    grouped_by_phone: dict[str, list[int]] = {}
    for user in active_users:
        if user.phonenumber:
            grouped_by_phone.setdefault(user.phonenumber, []).append(user.user_id)

    for grouped_ids in grouped_by_phone.values():
        if len(grouped_ids) <= 1:
            continue
        for user_id in grouped_ids:
            adjacency_map.setdefault(user_id, set()).update(set(grouped_ids) - {user_id})

    visited_user_ids: set[int] = set()
    merged_groups = []
    for user_id in sorted(adjacency_map):
        if user_id in visited_user_ids or not adjacency_map[user_id]:
            continue
        stack = [user_id]
        component_user_ids = set()
        while stack:
            current_user_id = stack.pop()
            if current_user_id in component_user_ids:
                continue
            component_user_ids.add(current_user_id)
            visited_user_ids.add(current_user_id)
            stack.extend(adjacency_map.get(current_user_id, set()) - component_user_ids)
        component_users = [users_by_id[item] for item in sorted(component_user_ids) if item in users_by_id]
        merge_result = await _merge_duplicate_sys_user_group(session, component_users)
        if merge_result:
            merged_groups.append(merge_result)

    await session.execute(
        text(
            """
            UPDATE sys_user
            SET phonenumber = NULL
            WHERE phonenumber IS NOT NULL
              AND TRIM(phonenumber) = ''
            """
        )
    )

    if DataBaseConfig.db_type == 'mysql':
        index_rows = (
            await session.execute(
                text(
                    """
                    SELECT INDEX_NAME
                    FROM information_schema.STATISTICS
                    WHERE TABLE_SCHEMA = :schema
                      AND TABLE_NAME = 'sys_user'
                      AND INDEX_NAME = 'uk_sys_user_phonenumber'
                    """
                ),
                {'schema': DataBaseConfig.shared_db_database},
            )
        ).fetchall()
        existing_index_names = {row[0] for row in index_rows}
        if 'uk_sys_user_phonenumber' not in existing_index_names:
            await session.execute(text('ALTER TABLE sys_user ADD UNIQUE KEY uk_sys_user_phonenumber (phonenumber)'))

        # 复合索引：覆盖用户列表高频过滤字段 dept_id + work_type + status
        check_composite = (
            await session.execute(
                text(
                    """
                    SELECT INDEX_NAME
                    FROM information_schema.STATISTICS
                    WHERE TABLE_SCHEMA = :schema
                      AND TABLE_NAME = 'sys_user'
                      AND INDEX_NAME = 'idx_sys_user_dept_work_status'
                    """
                ),
                {'schema': DataBaseConfig.shared_db_database},
            )
        ).fetchall()
        if not check_composite:
            await session.execute(
                text(
                    'ALTER TABLE sys_user '
                    'ADD INDEX idx_sys_user_dept_work_status (dept_id, work_type, status, user_id)'
                )
            )
    elif DataBaseConfig.db_type == 'sqlite':
        await session.execute(text('CREATE UNIQUE INDEX IF NOT EXISTS uk_sys_user_phonenumber ON sys_user(phonenumber)'))
    elif DataBaseConfig.db_type in ['postgresql', 'postgres']:
        await session.execute(text('CREATE UNIQUE INDEX IF NOT EXISTS uk_sys_user_phonenumber ON sys_user(phonenumber)'))

    if merged_groups:
        logger.info(f'sys_user历史重复账号清洗完成：{merged_groups}')


POST_CODE_UPDATES = {
    'ceo': '02',
    'se': '03',
    'hr': '04',
    'user': '05',
}


async def ensure_post_codes(session: AsyncSession):
    posts = (await session.execute(select(SysPost))).scalars().all()
    updated = False
    for post in posts:
        code = (post.post_code or '').strip()
        new_code = POST_CODE_UPDATES.get(code)
        if new_code:
            post.post_code = new_code
            post.update_by = 'system'
            post.update_time = datetime.now()
            updated = True
    if updated:
        await session.commit()
        logger.info('岗位编码已更新为新格式')


async def ensure_sys_user_lock_date_column(session: AsyncSession):
    """为 sys_user 表幂等添加 lock_date 列（自动锁定时间）。"""
    if DataBaseConfig.db_type == 'sqlite':
        table_info_result = await session.execute(text("PRAGMA table_info('sys_user')"))
        table_cols = [row[1] for row in table_info_result.fetchall()]
        if 'lock_date' not in table_cols:
            await session.execute(text('ALTER TABLE sys_user ADD COLUMN lock_date DATETIME'))
            logger.info('sys_user.lock_date 列已添加（sqlite）')
        return

    if DataBaseConfig.db_type == 'mysql':
        try:
            column_exists_result = await session.execute(
                text(
                    """
                    SELECT 1
                    FROM information_schema.COLUMNS
                    WHERE TABLE_SCHEMA = :schema
                      AND TABLE_NAME = 'sys_user'
                      AND COLUMN_NAME = 'lock_date'
                    LIMIT 1
                    """
                ),
                {'schema': DataBaseConfig.shared_db_database},
            )
            if column_exists_result.first() is None:
                await session.execute(
                    text("ALTER TABLE sys_user ADD COLUMN lock_date DATETIME NULL COMMENT '自动锁定时间'")
                )
                logger.info('sys_user.lock_date 列已添加（mysql）')
        except Exception:
            pass
        return

    if DataBaseConfig.db_type in ['postgresql', 'postgres']:
        try:
            column_exists_result = await session.execute(
                text(
                    """
                    SELECT 1 FROM information_schema.COLUMNS
                    WHERE TABLE_NAME = 'sys_user'
                      AND COLUMN_NAME = 'lock_date'
                    LIMIT 1
                    """
                )
            )
            if column_exists_result.first() is None:
                await session.execute(
                    text("ALTER TABLE sys_user ADD COLUMN lock_date TIMESTAMP NULL")
                )
                logger.info('sys_user.lock_date 列已添加（postgresql）')
        except Exception:
            pass


async def ensure_sys_user_work_order_no_column(session: AsyncSession):
    """为 sys_user 表幂等添加 work_order_no 列（工单号）。"""
    try:
        if DataBaseConfig.db_type == 'sqlite':
            table_info_result = await session.execute(text("PRAGMA table_info('sys_user')"))
            table_cols = [row[1] for row in table_info_result.fetchall()]
            if 'work_order_no' in table_cols:
                return
            await session.execute(
                text('ALTER TABLE sys_user ADD COLUMN work_order_no VARCHAR(100)')
            )
            logger.info('sys_user.work_order_no 列已添加（sqlite）')
            return

        if DataBaseConfig.db_type == 'mysql':
            exists_sql = """
                SELECT 1
                FROM information_schema.COLUMNS
                WHERE TABLE_SCHEMA = :schema
                  AND TABLE_NAME = 'sys_user'
                  AND COLUMN_NAME = 'work_order_no'
                LIMIT 1
            """
            exists_params = {'schema': DataBaseConfig.shared_db_database}
            alter_sql = (
                "ALTER TABLE sys_user "
                "ADD COLUMN work_order_no VARCHAR(100) NULL COMMENT '工单号'"
            )
        elif DataBaseConfig.db_type in ['postgresql', 'postgres']:
            exists_sql = """
                SELECT 1 FROM information_schema.COLUMNS
                WHERE TABLE_NAME = 'sys_user'
                  AND COLUMN_NAME = 'work_order_no'
                LIMIT 1
            """
            exists_params = {}
            alter_sql = 'ALTER TABLE sys_user ADD COLUMN work_order_no VARCHAR(100) NULL'
        else:
            return

        column_exists_result = await session.execute(text(exists_sql), exists_params)
        if column_exists_result.first() is None:
            await session.execute(text(alter_sql))
            logger.info(f'sys_user.work_order_no 列已添加（{DataBaseConfig.db_type}）')
    except Exception as e:
        logger.warning(f'ensure sys_user.work_order_no failed: {e}')


# 定时任务日志清理任务
# 注：invoke_target 保持历史值不变，避免改动 sys_job 中已持久化的任务标识；
#     该任务原为「用户未登录自动清理」，其账号自动锁定 / 删除功能已于 2026-10-09 取消。
USER_CLEANUP_JOB_NAME = '定时任务日志清理'
USER_CLEANUP_JOB_TARGET = 'module_task.user_cleanup_job.job'
USER_CLEANUP_JOB_REMARK = '仅清理 30 天前的定时任务日志（原「用户未登录自动锁定/删除」功能已于 2026-10-09 取消）'


async def ensure_user_cleanup_job(session: AsyncSession):
    """幂等维护定时任务日志清理任务记录到 sys_job 表。

    2026-10-09：该任务原名为「用户未登录自动清理」，其账号自动锁定 / 删除功能已取消，
    现仅保留清理过期 sys_job_log 的职责，故同步修正任务名称与备注。

    :param session: 已绑定的 AsyncSession
    """
    existing = (
        (
            await session.execute(
                select(SysJob).where(
                    SysJob.invoke_target == USER_CLEANUP_JOB_TARGET,
                ).limit(1)
            )
        )
        .scalars()
        .first()
    )
    if existing:
        # 确保任务名称、cron 表达式、备注与最新配置一致
        updated = False
        if existing.job_name != USER_CLEANUP_JOB_NAME:
            existing.job_name = USER_CLEANUP_JOB_NAME
            updated = True
        if existing.cron_expression != '0 0 3 * * ?':
            existing.cron_expression = '0 0 3 * * ?'
            updated = True
        if existing.remark != USER_CLEANUP_JOB_REMARK:
            existing.remark = USER_CLEANUP_JOB_REMARK
            updated = True
        if updated:
            existing.update_time = datetime.now()
            logger.info('定时任务日志清理任务已更新')
    else:
        session.add(
            SysJob(
                job_name=USER_CLEANUP_JOB_NAME,
                job_group='DEFAULT',
                job_executor='default',
                invoke_target=USER_CLEANUP_JOB_TARGET,
                job_args='',
                job_kwargs='',
                cron_expression='0 0 3 * * ?',
                misfire_policy='3',
                concurrent='1',
                status='0',
                create_by='admin',
                create_time=datetime.now(),
                update_time=datetime.now(),
                remark=USER_CLEANUP_JOB_REMARK,
            )
        )
        logger.info('定时任务日志清理任务已创建')
