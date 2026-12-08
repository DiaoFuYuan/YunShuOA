from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy import delete, select, update, or_
from module_admin.entity.do.sys_do.app_do import SysApp
from module_admin.entity.do.sys_do.app_permission_do import SysAppPermission
from module_admin.entity.do.sys_do.user_do import SysUser
from module_admin.entity.do.sys_do.dept_do import SysDept
from typing import List, Optional
from datetime import datetime
import re


class AppPermissionDao:
    """
    应用权限管理DAO层
    """

    @classmethod
    async def get_all_apps(cls, db: AsyncSession) -> List[SysApp]:
        """
        获取所有应用
        """
        result = await db.execute(select(SysApp).order_by(SysApp.sort))
        return result.scalars().all()

    @classmethod
    async def get_app_by_id(cls, db: AsyncSession, app_id: str) -> Optional[SysApp]:
        """
        根据ID获取应用
        """
        result = await db.execute(select(SysApp).where(SysApp.app_id == app_id))
        return result.scalars().first()

    @classmethod
    async def add_app(cls, db: AsyncSession, app: SysApp):
        """
        添加应用
        """
        db.add(app)
        await db.flush()
        return app

    @classmethod
    async def get_user_permissions(cls, db: AsyncSession, user_id: int) -> List[SysAppPermission]:
        """
        获取用户权限列表
        """
        result = await db.execute(select(SysAppPermission).where(SysAppPermission.user_id == user_id))
        return result.scalars().all()

    @classmethod
    async def get_user_permissions_row_by_phone(cls, db: AsyncSession, phonenumber: str) -> dict:
        """
        获取单个用户的应用权限（从 sys_app_permission 行模式读取）

        返回格式: {app_id: status, ...}
        """
        result = await db.execute(
            select(SysUser.user_id, SysAppPermission.app_id, SysAppPermission.status)
            .join(SysAppPermission, SysUser.user_id == SysAppPermission.user_id, isouter=True)
            .where(
                SysUser.phonenumber == phonenumber,
                SysUser.status == '0',
                SysUser.del_flag == '0',
            )
        )
        rows = result.all()
        perms: dict[str, str] = {}
        for row in rows:
            if row.app_id:
                perms[row.app_id] = row.status or '1'
        return perms

    @classmethod
    async def get_users_permissions_rows_by_phones(cls, db: AsyncSession, phonenumbers: List[str]) -> dict:
        """
        批量获取用户应用权限（从 sys_app_permission 行模式读取）

        返回格式: {phonenumber: {app_id: status, ...}}
        """
        if not phonenumbers:
            return {}
        # JOIN sys_user 获取 user_id → phonenumber 映射，再查权限
        result = await db.execute(
            select(SysUser.user_id, SysUser.phonenumber, SysAppPermission.app_id, SysAppPermission.status)
            .join(SysAppPermission, SysUser.user_id == SysAppPermission.user_id, isouter=True)
            .where(
                SysUser.phonenumber.in_(phonenumbers),
                SysUser.status == '0',
                SysUser.del_flag == '0',
            )
        )
        rows = result.all()
        perms: dict[str, dict[str, str]] = {}
        for row in rows:
            phone = row.phonenumber
            if phone not in perms:
                perms[phone] = {}
            if row.app_id:
                perms[phone][row.app_id] = row.status or '1'
        return perms

    @classmethod
    async def update_permission(cls, db: AsyncSession, user_id: int, app_id: str, status: str):
        """
        更新或插入权限
        """
        update_result = await db.execute(
            update(SysAppPermission)
            .where(SysAppPermission.user_id == user_id, SysAppPermission.app_id == app_id)
            .values(status=status)
        )
        if update_result.rowcount == 0:
            db.add(SysAppPermission(user_id=user_id, app_id=app_id, status=status))
        await db.flush()

    @classmethod
    async def upsert_phone_permission(cls, db: AsyncSession, user_id: int, app_id: str, status: str) -> int:
        """
        更新或插入用户应用权限（使用 sys_app_permission 行模式）

        返回: affected rows（UPDATE 匹配行数或 INSERT 1）
        """
        if not re.fullmatch(r'[A-Za-z_][A-Za-z0-9_]*', app_id or ''):
            raise ValueError(f'非法的应用ID: {app_id}')

        # 先查已有记录，避免 UPDATE rowcount 在 MySQL 中对"同值更新"返回匹配行数
        # 导致误判为"已更新"的假象
        existing = (
            await db.execute(
                select(SysAppPermission.status).where(
                    SysAppPermission.user_id == user_id,
                    SysAppPermission.app_id == app_id,
                )
            )
        ).scalars().first()

        if existing is not None:
            if existing == status:
                # 已是目标状态，无需变更
                return 0
            update_result = await db.execute(
                update(SysAppPermission)
                .where(SysAppPermission.user_id == user_id, SysAppPermission.app_id == app_id)
                .values(status=status, update_time=datetime.now())
            )
            await db.flush()
            return update_result.rowcount
        else:
            db.add(SysAppPermission(
                user_id=user_id, app_id=app_id, status=status,
                create_time=datetime.now(), update_time=datetime.now(),
            ))
            await db.flush()
            return 1

    @classmethod
    async def get_user_app_status(cls, db: AsyncSession, user_id: int, app_id: str) -> str | None:
        """
        查询单个用户对单个应用的状态（用于 commit 后验证）

        返回 '0' / '1' / None（无记录）
        """
        result = await db.execute(
            select(SysAppPermission.status).where(
                SysAppPermission.user_id == user_id,
                SysAppPermission.app_id == app_id,
            )
        )
        return result.scalars().first()

    @classmethod
    async def delete_apps(cls, db: AsyncSession, app_ids: List[str]):
        await db.execute(delete(SysApp).where(SysApp.app_id.in_(app_ids)))

    @classmethod
    async def delete_permissions_by_app_ids(cls, db: AsyncSession, app_ids: List[str]):
        if not app_ids:
            return
        valid_app_ids = [a for a in app_ids if re.fullmatch(r'[A-Za-z_][A-Za-z0-9_]*', a or '')]
        if not valid_app_ids:
            return
        await db.execute(delete(SysAppPermission).where(SysAppPermission.app_id.in_(valid_app_ids)))

    @classmethod
    async def get_phonenumbers_by_dept_id(cls, db: AsyncSession, dept_id: int, include_children: bool = True) -> List[str]:
        """
        获取部门下所有用户的手机号

        :param db: 数据库会话
        :param dept_id: 部门ID
        :param include_children: 是否包含子部门
        :return: 手机号列表
        """
        if include_children:
            # 查询当前部门及所有子部门的用户
            # ancestors 格式如 "0,100,101"，需要精确匹配防止 ID 部分重叠
            dept_subquery = (
                select(SysDept.dept_id).where(
                    (SysDept.dept_id == dept_id) |
                    (SysDept.ancestors.like(f'{dept_id},%')) |     # dept_id 是祖级链开头
                    (SysDept.ancestors.like(f'%,{dept_id},%')) |  # dept_id 在祖级链中间
                    (SysDept.ancestors.like(f'%,{dept_id}'))      # dept_id 是祖级链末尾
                )
            )
            query = (
                select(SysUser.phonenumber)
                .where(
                    SysUser.del_flag == '0',
                    SysUser.status == '0',
                    SysUser.phonenumber.isnot(None),
                    SysUser.phonenumber != '',
                    SysUser.dept_id.in_(dept_subquery)
                )
            )
        else:
            # 只查询当前部门的用户
            query = (
                select(SysUser.phonenumber)
                .where(
                    SysUser.del_flag == '0',
                    SysUser.status == '0',
                    SysUser.phonenumber.isnot(None),
                    SysUser.phonenumber != '',
                    SysUser.dept_id == dept_id
                )
            )

        result = await db.execute(query)
        phonenumbers = [row[0] for row in result.fetchall() if row and row[0]]
        return phonenumbers

    @classmethod
    async def batch_upsert_permissions(cls, db: AsyncSession, phonenumbers: List[str], app_ids: List[str], status: str):
        """
        批量更新或插入用户应用权限（使用 sys_app_permission 行模式）

        :param db: 数据库会话
        :param phonenumbers: 手机号列表
        :param app_ids: 应用ID列表
        :param status: 权限状态 ('0'启用, '1'禁用)
        """
        if not phonenumbers or not app_ids:
            return

        # 验证应用ID格式
        valid_app_ids = [app_id for app_id in app_ids if re.fullmatch(r'[A-Za-z_][A-Za-z0-9_]*', app_id)]
        if not valid_app_ids:
            return

        # 根据手机号查询 user_id（仅查询活跃用户）
        result = await db.execute(
            select(SysUser.user_id, SysUser.phonenumber)
            .where(
                SysUser.phonenumber.in_(phonenumbers),
                SysUser.status == '0',
                SysUser.del_flag == '0',
            )
        )
        user_map: dict[str, int] = {row.phonenumber: row.user_id for row in result.all()}

        # 批量 upsert 到 sys_app_permission
        for app_id in valid_app_ids:
            # 1. 先批量 update 已存在的权限
            await db.execute(
                update(SysAppPermission)
                .where(
                    SysAppPermission.user_id.in_(user_map.values()),
                    SysAppPermission.app_id == app_id,
                )
                .values(status=status)
            )
            # 2. 查询哪些用户还没有该 app 的权限记录
            existing = await db.execute(
                select(SysAppPermission.user_id)
                .where(
                    SysAppPermission.user_id.in_(user_map.values()),
                    SysAppPermission.app_id == app_id,
                )
            )
            existing_ids = {row.user_id for row in existing.all()}
            new_ids = [uid for uid in user_map.values() if uid not in existing_ids]
            for uid in new_ids:
                db.add(SysAppPermission(user_id=uid, app_id=app_id, status=status))

        await db.flush()

    @classmethod
    async def get_dept_auth_summary(cls, db: AsyncSession, dept_ids: List[int], include_children: bool = True) -> dict:
        """
        获取多个部门下用户的授权状态汇总（使用 sys_app_permission 行模式）

        :param db: 数据库会话
        :param dept_ids: 部门ID列表
        :param include_children: 是否包含子部门
        :return: { app_id: { 'total': 总用户数, 'authorized': 已授权数 } }
        """
        if not dept_ids:
            return {}

        # 构建子查询：找出指定部门（含子部门）的所有部门ID
        if include_children:
            ancestors_conditions = [SysDept.ancestors.like(f'%,{d},%') for d in dept_ids]
            dept_subquery = (
                select(SysDept.dept_id)
                .where(
                    SysDept.dept_id.in_(dept_ids) | or_(*ancestors_conditions)
                )
            )
            dept_filter = SysUser.dept_id.in_(dept_subquery)
        else:
            dept_filter = SysUser.dept_id.in_(dept_ids)

        # 获取所有应用
        apps_result = await db.execute(select(SysApp))
        apps = apps_result.scalars().all()
        if not apps:
            return {}

        # 获取部门下所有用户
        user_query = (
            select(SysUser.user_id, SysUser.phonenumber, SysUser.real_name, SysUser.dept_id)
            .where(
                SysUser.del_flag == '0',
                SysUser.status == '0',
                SysUser.phonenumber.isnot(None),
                SysUser.phonenumber != '',
                dept_filter
            )
        )
        user_result = await db.execute(user_query)
        user_rows = user_result.fetchall()

        if not user_rows:
            return {app.app_id: {'total': 0, 'authorized': 0} for app in apps}

        user_ids = [row[0] for row in user_rows]
        total = len(user_ids)

        # 查询这些用户的授权记录（从 sys_app_permission 行模式读取）
        auth_query = select(SysAppPermission).where(
            SysAppPermission.user_id.in_(user_ids),
            SysAppPermission.status == '0'  # 只统计已启用的
        )
        auth_result = await db.execute(auth_query)
        auth_rows = auth_result.scalars().all()

        # 构建 user_id→{app_id} set
        authorized_set: dict[str, set[int]] = {}  # app_id → {user_ids that are authorized}
        for app in apps:
            authorized_set[app.app_id] = set()
        for row in auth_rows:
            if row.app_id in authorized_set:
                authorized_set[row.app_id].add(row.user_id)

        # 统计每个应用
        summary = {}
        for app in apps:
            summary[app.app_id] = {
                'total': total,
                'authorized': len(authorized_set.get(app.app_id, set()))
            }

        return summary
