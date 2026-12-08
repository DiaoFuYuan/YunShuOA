from datetime import datetime, time
from sqlalchemy import and_, delete, desc, func, or_, select, update
from sqlalchemy.ext.asyncio import AsyncSession
from typing import List, Optional, Union
from config.env import DataBaseConfig
from module_admin.entity.do.sys_do.dept_do import SysDept
from module_admin.entity.do.sys_do.menu_do import SysMenu
from module_admin.entity.do.sys_do.post_do import SysPost
from module_admin.entity.do.sys_do.role_do import SysRole, SysRoleDept, SysRoleMenu  # noqa: F401
from module_admin.entity.do.sys_do.user_do import AdminUserJk, AdminUserSc, SysUser, SysUserPost, SysUserRole
from module_admin.entity.vo.sys_vo.user_vo import (
    UserIdModel,
    UserModel,
    UserPageQueryModel,
    UserPostModel,
    UserRoleModel,
    UserRolePageQueryModel,
    UserRoleQueryModel,
)
from utils.page_util import PageUtil


def _get_dialect_name(db: Optional[AsyncSession] = None) -> str:
    try:
        if db is not None:
            bind = db.get_bind()
            if bind is not None and getattr(bind, 'dialect', None) is not None:
                return bind.dialect.name
    except Exception:
        pass
    return DataBaseConfig.db_type


def find_in_set_compat(id, column, db: Optional[AsyncSession] = None):
    """
    兼容不同数据库的 find_in_set 实现
    """
    if _get_dialect_name(db) == 'sqlite':
        return func.instr(',' + column + ',', ',' + str(id) + ',') > 0
    return func.find_in_set(id, column)


def resolve_admin_login_model(login_source: Optional[str]):
    normalized_source = str(login_source or '').strip().lower()
    if normalized_source == 'sc':
        return AdminUserSc
    return AdminUserJk


def resolve_admin_login_models(login_source: Optional[str]):
    normalized_source = str(login_source or '').strip().lower()
    if normalized_source == 'sc':
        return [AdminUserSc]
    if normalized_source == 'jk':
        return [AdminUserJk, AdminUserSc]
    return [AdminUserJk, AdminUserSc]


class UserDao:
    """
    用户管理模块数据库操作层
    """

    @classmethod
    async def _get_admin_roles_and_menus(cls, db: AsyncSession, role_source: Optional[str]):
        role_tokens = [item.strip() for item in str(role_source or '').replace('，', ',').split(',') if item.strip()]
        role_id_tokens = [int(token) for token in role_tokens if token.isdigit()]
        role_key_tokens = [token.lower() for token in role_tokens if not token.isdigit()]
        if not role_id_tokens and not role_key_tokens:
            return [], []

        query_role_conditions: List = [SysRole.status == '0', SysRole.del_flag == '0']
        if role_id_tokens and role_key_tokens:
            query_role_conditions.append(or_(SysRole.role_id.in_(role_id_tokens), SysRole.role_key.in_(role_key_tokens)))
        elif role_id_tokens:
            query_role_conditions.append(SysRole.role_id.in_(role_id_tokens))
        else:
            query_role_conditions.append(SysRole.role_key.in_(role_key_tokens))

        query_user_role_info = (
            (await db.execute(select(SysRole).where(*query_role_conditions).distinct())).scalars().all()
        )
        if not query_user_role_info:
            return [], []

        role_id_list = [role.role_id for role in query_user_role_info]
        if 1 in role_id_list:
            query_user_menu_info = (
                (await db.execute(select(SysMenu).where(SysMenu.status == '0').distinct())).scalars().all()
            )
        else:
            query_user_menu_info = (
                (
                    await db.execute(
                        select(SysMenu)
                        .select_from(SysRole)
                        .where(SysRole.role_id.in_(role_id_list), SysRole.status == '0', SysRole.del_flag == '0')
                        .join(SysRoleMenu, SysRole.role_id == SysRoleMenu.role_id, isouter=True)
                        .join(SysMenu, and_(SysRoleMenu.menu_id == SysMenu.menu_id, SysMenu.status == '0'))
                        .distinct()
                    )
                )
                .scalars()
                .all()
            )
        return query_user_role_info, query_user_menu_info

    @classmethod
    async def _get_sys_user_roles_and_menus_by_user_id(cls, db: AsyncSession, user_id: Union[int, str]):
        query_user_role_info = (
            (
                await db.execute(
                    select(SysRole)
                    .select_from(SysUser)
                    .where(SysUser.del_flag == '0', SysUser.user_id == user_id)
                    .join(SysUserRole, SysUser.user_id == SysUserRole.user_id, isouter=True)
                    .join(
                        SysRole,
                        and_(SysUserRole.role_id == SysRole.role_id, SysRole.status == '0', SysRole.del_flag == '0'),
                    )
                    .distinct()
                )
            )
            .scalars()
            .all()
        )
        query_user_menu_info = (
            (
                await db.execute(
                    select(SysMenu)
                    .select_from(SysUser)
                    .where(SysUser.del_flag == '0', SysUser.user_id == user_id)
                    .join(SysUserRole, SysUser.user_id == SysUserRole.user_id, isouter=True)
                    .join(
                        SysRole,
                        and_(SysUserRole.role_id == SysRole.role_id, SysRole.status == '0', SysRole.del_flag == '0'),
                        isouter=True,
                    )
                    .join(SysRoleMenu, SysRole.role_id == SysRoleMenu.role_id, isouter=True)
                    .join(SysMenu, and_(SysRoleMenu.menu_id == SysMenu.menu_id, SysMenu.status == '0'))
                    .distinct()
                )
            )
            .scalars()
            .all()
        )
        return query_user_role_info, query_user_menu_info

    @classmethod
    async def _get_admin_user_role_mapping_by_user_id(
        cls, db: AsyncSession, user_id: Union[int, str], login_source: Optional[str] = None
    ):
        admin_user = None
        for admin_model in resolve_admin_login_models(login_source):
            admin_user = (
                (
                    await db.execute(
                        select(admin_model)
                        .where(admin_model.del_flag == '0', admin_model.user_id == user_id)
                        .distinct()
                    )
                )
                .scalars()
                .first()
            )
            if admin_user:
                break
        if not admin_user:
            return None, [], []
        role_source = str(getattr(admin_user, 'user_type', '') or '').strip()
        role_info = []
        menu_info = []
        if role_source:
            role_info, menu_info = await cls._get_admin_roles_and_menus(db, role_source)
        if not role_info:
            role_info, menu_info = await cls._get_sys_user_roles_and_menus_by_user_id(db, user_id)
        return admin_user, role_info, menu_info

    @classmethod
    async def _get_sys_user_roles_by_query(cls, db: AsyncSession, query_object: UserRoleQueryModel):
        role_name = getattr(query_object, 'role_name', None)
        role_key = getattr(query_object, 'role_key', None)
        return (
            (
                await db.execute(
                    select(SysRole)
                    .where(
                        SysRole.del_flag == '0',
                        SysRole.role_name == role_name if role_name else True,
                        SysRole.role_key == role_key if role_key else True,
                        SysRole.role_id.in_(
                            select(SysUserRole.role_id).where(SysUserRole.user_id == query_object.user_id)
                        ),
                    )
                    .distinct()
                )
            )
            .scalars()
            .all()
        )

    @classmethod
    async def get_preferred_user_role_info_by_user_id(
        cls, db: AsyncSession, user_id: Union[int, str], login_source: Optional[str] = None
    ):
        admin_user, admin_roles, admin_menus = await cls._get_admin_user_role_mapping_by_user_id(
            db, user_id, login_source
        )
        if admin_user and admin_roles:
            return admin_roles, admin_menus
        return await cls._get_sys_user_roles_and_menus_by_user_id(db, user_id)

    @classmethod
    async def get_user_by_phonenumber(cls, db: AsyncSession, phonenumber: str):
        """
        根据手机号获取用户信息

        :param db: orm对象
        :param phonenumber: 手机号
        :return: 当前手机号的用户信息对象
        """
        query_user_info = (
            (
                await db.execute(
                    select(SysUser)
                    .where(SysUser.status == '0', SysUser.del_flag == '0', SysUser.phonenumber == phonenumber)
                    .order_by(desc(SysUser.create_time))
                    .distinct()
                )
            )
            .scalars()
            .first()
        )

        return query_user_info

    @classmethod
    async def get_user_by_phonenumber_any(cls, db: AsyncSession, phonenumber: str):
        """
        根据手机号获取用户信息（不过滤 status/del_flag，与 uk_sys_user_phonenumber 唯一索引语义一致）

        唯一索引覆盖含停用/已删除在内的所有行，因此新增/导入用户查重必须使用本方法，
        否则停用（status='1'）或已删除（del_flag='2'）用户的手机号会漏过校验，
        插入时撞唯一索引抛 IntegrityError → 接口 500。

        :param db: orm对象
        :param phonenumber: 手机号
        :return: 该手机号的任意状态用户记录（含停用/已删除）
        """
        query_user_info = (
            (
                await db.execute(
                    select(SysUser)
                    .where(SysUser.phonenumber == phonenumber)
                    .order_by(desc(SysUser.create_time))
                    .distinct()
                )
            )
            .scalars()
            .first()
        )

        return query_user_info

    @classmethod
    async def get_user_by_info(cls, db: AsyncSession, user: UserModel):
        """
        根据用户参数获取用户信息

        :param db: orm对象
        :param user: 用户参数
        :return: 当前用户参数的用户信息对象
        """
        query_user_info = (
            (
                await db.execute(
                    select(SysUser)
                    .where(
                        SysUser.del_flag == '0',
                        SysUser.phonenumber == user.phonenumber if user.phonenumber else True,
                        SysUser.email == user.email if user.email else True,
                    )
                    .order_by(desc(SysUser.create_time))
                    .distinct()
                )
            )
            .scalars()
            .first()
        )

        return query_user_info

    @classmethod
    async def get_user_by_id_any(cls, db: AsyncSession, user_id: int):
        """
        根据 user_id 获取用户信息（不过滤 status/del_flag）

        专业管理员编辑用户时必须沿用目标用户当前部门，停用（status='1'）用户同样适用，
        不能因 get_user_by_id 的“仅在用”过滤而跳过部门锁定。
        """
        query_user_info = (
            (
                await db.execute(
                    select(SysUser)
                    .where(SysUser.user_id == user_id)
                    .distinct()
                )
            )
            .scalars()
            .first()
        )

        return query_user_info

    @classmethod
    async def get_user_by_id(cls, db: AsyncSession, user_id: int):
        """
        根据user_id获取用户信息

        :param db: orm对象
        :param user_id: 用户id
        :return: 当前user_id的用户信息对象
        """
        query_user_basic_info = (
            (
                await db.execute(
                    select(SysUser)
                    .where(SysUser.status == '0', SysUser.del_flag == '0', SysUser.user_id == user_id)
                    .distinct()
                )
            )
            .scalars()
            .first()
        )
        # 默认超级管理员权限
        query_user_dept_info = None
        query_user_role_info = []
        query_user_post_info = []
        query_user_menu_info = []

        if query_user_basic_info:
            # 模拟一个超级管理员角色，以便 LoginService.get_current_user 赋予所有权限
            from module_admin.entity.do.sys_do.role_do import SysRole

            admin_role = SysRole(
                role_id=1, role_name='超级管理员', role_key='admin', role_sort=1, status='0', del_flag='0'
            )
            query_user_role_info = [admin_role]

            # 获取所有菜单
            query_user_menu_info = (
                (await db.execute(select(SysMenu).where(SysMenu.status == '0').distinct())).scalars().all()
            )

        results = dict(
            user_basic_info=query_user_basic_info,
            user_dept_info=query_user_dept_info,
            user_role_info=query_user_role_info,
            user_post_info=query_user_post_info,
            user_menu_info=query_user_menu_info,
        )

        return results

    @classmethod
    async def get_admin_user_by_id(cls, db: AsyncSession, user_id: int, login_source: Optional[str] = None):
        """
        根据user_id获取管理后台可登录用户信息

        :param db: orm对象
        :param user_id: 用户id
        :return: 当前user_id的用户信息对象
        """
        query_user_basic_info = None
        for admin_model in resolve_admin_login_models(login_source):
            query_user_basic_info = (
                (
                    await db.execute(
                        select(admin_model)
                        .where(
                            admin_model.status == '0',
                            admin_model.del_flag == '0',
                            admin_model.user_id == user_id,
                        )
                        .distinct()
                    )
                )
                .scalars()
                .first()
            )
            if query_user_basic_info:
                break
        query_user_dept_info = None
        query_user_role_info = []
        query_user_post_info = []
        query_user_menu_info = []

        if query_user_basic_info:
            _, query_user_role_info, query_user_menu_info = await cls._get_admin_user_role_mapping_by_user_id(
                db, user_id, login_source
            )

            # 预加载部门信息（避免隐式懒加载）
            if query_user_basic_info.dept_id:
                query_user_dept_info = (
                    (
                        await db.execute(
                            select(SysDept)
                            .where(
                                SysDept.dept_id == query_user_basic_info.dept_id,
                                SysDept.status == '0',
                                SysDept.del_flag == '0',
                            )
                            .distinct()
                        )
                    )
                    .scalars()
                    .first()
                )

            # 预加载岗位信息（通过 SysUserPost 关联表）
            query_user_post_info = (
                (
                    await db.execute(
                        select(SysPost)
                        .select_from(SysUserPost)
                        .where(SysUserPost.user_id == user_id)
                        .join(
                            SysPost,
                            and_(SysUserPost.post_id == SysPost.post_id, SysPost.status == '0'),
                        )
                        .distinct()
                    )
                )
                .scalars()
                .all()
            )

        results = dict(
            user_basic_info=query_user_basic_info,
            user_dept_info=query_user_dept_info,
            user_role_info=query_user_role_info,
            user_post_info=query_user_post_info,
            user_menu_info=query_user_menu_info,
        )

        return results

    @classmethod
    async def get_admin_user_detail_by_id(cls, db: AsyncSession, user_id: int, login_source: Optional[str] = None):
        query_user_basic_info = None
        for admin_model in resolve_admin_login_models(login_source):
            query_user_basic_info = (
                (
                    await db.execute(
                        select(admin_model).where(admin_model.del_flag == '0', admin_model.user_id == user_id).distinct()
                    )
                )
                .scalars()
                .first()
            )
            if query_user_basic_info:
                break
        query_user_dept_info = None
        query_user_role_info = []
        query_user_post_info = []
        query_user_menu_info = []

        if query_user_basic_info:
            _, query_user_role_info, query_user_menu_info = await cls._get_admin_user_role_mapping_by_user_id(
                db, user_id, login_source
            )

            # 预加载部门信息（避免隐式懒加载）
            if query_user_basic_info.dept_id:
                query_user_dept_info = (
                    (
                        await db.execute(
                            select(SysDept)
                            .where(
                                SysDept.dept_id == query_user_basic_info.dept_id,
                                SysDept.status == '0',
                                SysDept.del_flag == '0',
                            )
                            .distinct()
                        )
                    )
                    .scalars()
                    .first()
                )

            # 预加载岗位信息（通过 SysUserPost 关联表）
            query_user_post_info = (
                (
                    await db.execute(
                        select(SysPost)
                        .select_from(SysUserPost)
                        .where(SysUserPost.user_id == user_id)
                        .join(
                            SysPost,
                            and_(SysUserPost.post_id == SysPost.post_id, SysPost.status == '0'),
                        )
                        .distinct()
                    )
                )
                .scalars()
                .all()
            )

        results = dict(
            user_basic_info=query_user_basic_info,
            user_dept_info=query_user_dept_info,
            user_role_info=query_user_role_info,
            user_post_info=query_user_post_info,
            user_menu_info=query_user_menu_info,
        )

        return results

    @classmethod
    async def get_user_detail_by_id(cls, db: AsyncSession, user_id: int):
        """
        根据user_id获取用户详细信息

        :param db: orm对象
        :param user_id: 用户id
        :return: 当前user_id的用户信息对象
        """
        query_user_basic_info = (
            (await db.execute(select(SysUser).where(SysUser.del_flag == '0', SysUser.user_id == user_id).distinct()))
            .scalars()
            .first()
        )
        query_user_dept_info = (
            (
                await db.execute(
                    select(SysDept)
                    .select_from(SysUser)
                    .where(SysUser.del_flag == '0', SysUser.user_id == user_id)
                    .join(
                        SysDept,
                        and_(SysUser.dept_id == SysDept.dept_id, SysDept.status == '0', SysDept.del_flag == '0'),
                    )
                    .distinct()
                )
            )
            .scalars()
            .first()
        )
        query_user_post_info = (
            (
                await db.execute(
                    select(SysPost)
                    .select_from(SysUser)
                    .where(SysUser.del_flag == '0', SysUser.user_id == user_id)
                    .join(SysUserPost, SysUser.user_id == SysUserPost.user_id, isouter=True)
                    .join(SysPost, and_(SysUserPost.post_id == SysPost.post_id, SysPost.status == '0'))
                    .distinct()
                )
            )
            .scalars()
            .all()
        )
        query_user_role_info, query_user_menu_info = await cls.get_preferred_user_role_info_by_user_id(db, user_id)
        results = dict(
            user_basic_info=query_user_basic_info,
            user_dept_info=query_user_dept_info,
            user_role_info=query_user_role_info,
            user_post_info=query_user_post_info,
            user_menu_info=query_user_menu_info,
        )

        return results

    @classmethod
    async def edit_admin_user_dao(cls, db: AsyncSession, user: dict):
        await db.execute(update(AdminUserJk), [user])

    @classmethod
    async def get_user_list(
        cls, db: AsyncSession, query_object: UserPageQueryModel, data_scope_sql, is_page: bool = False
    ):
        """
        根据查询参数获取用户列表信息

        :param db: orm对象
        :param query_object: 查询参数对象
        :param data_scope_sql: 数据权限对应的查询sql语句
        :param is_page: 是否开启分页
        :return: 用户列表信息对象
        """
        # 构建部门层级筛选条件
        # county/dept/center 都是可选参数，传入哪个就按哪个层级过滤
        dept_filter_conditions = []
        if query_object.county:
            # 区县分公司：匹配 dept_name 或其子部门
            dept_filter_conditions.append(
                SysUser.dept_id.in_(
                    select(SysDept.dept_id).where(
                        SysDept.dept_name == query_object.county,
                        SysDept.status == '0',
                        SysDept.del_flag == '0',
                    )
                )
            )
        if query_object.dept:
            # 部门：匹配 dept_name 或其子部门
            dept_filter_conditions.append(
                SysUser.dept_id.in_(
                    select(SysDept.dept_id).where(
                        SysDept.dept_name == query_object.dept,
                        SysDept.status == '0',
                        SysDept.del_flag == '0',
                    )
                )
            )
        if query_object.center:
            # 服务中心：精确匹配 dept_name
            dept_filter_conditions.append(
                SysUser.dept_id.in_(
                    select(SysDept.dept_id).where(
                        SysDept.dept_name == query_object.center,
                        SysDept.status == '0',
                        SysDept.del_flag == '0',
                    )
                )
            )

        query_conditions = [
            SysUser.del_flag == '0',
            # dept_id 及其全部子部门合并为单个 IN 子查询：
            # OR(dept_id == X, dept_id IN (...)) 会让优化器放弃 dept_id 索引改走全表扫描
            SysUser.dept_id.in_(
                select(SysDept.dept_id).where(
                    or_(
                        SysDept.dept_id == query_object.dept_id,
                        find_in_set_compat(query_object.dept_id, SysDept.ancestors, db),
                    )
                )
            )
            if query_object.dept_id
            else True,
            SysUser.user_id == query_object.user_id if query_object.user_id is not None else True,
            SysUser.nick_name.like(f'%{query_object.nick_name}%') if query_object.nick_name else True,
            SysUser.email.like(f'%{query_object.email}%') if query_object.email else True,
            SysUser.phonenumber.like(f'%{query_object.phonenumber}%') if query_object.phonenumber else True,
            SysUser.status == query_object.status if query_object.status else True,
            SysUser.sex == query_object.sex if query_object.sex else True,
            SysUser.work_type == query_object.work_type if query_object.work_type else True,
            SysUser.post_type.like(f'%{query_object.post_type}%') if query_object.post_type else True,
            SysUser.create_time.between(
                datetime.combine(datetime.strptime(query_object.begin_time, '%Y-%m-%d'), time(00, 00, 00)),
                datetime.combine(datetime.strptime(query_object.end_time, '%Y-%m-%d'), time(23, 59, 59)),
            )
            if query_object.begin_time and query_object.end_time
            else True,
            *dept_filter_conditions,
            or_(
                SysDept.dept_name.is_(None),
                ~SysDept.dept_name.like(f'%{query_object.exclude_dept_keyword}%')
            ) if query_object.exclude_dept_keyword else True,
            data_scope_sql,
        ]

        # SysDept.dept_id 是主键，LEFT JOIN 一个用户最多匹配一行，不会放大行数，
        # 因此主查询无需 DISTINCT（去掉可省一次临时表 + filesort）。
        query = (
            select(SysUser, SysDept)
            .where(*query_conditions)
            .join(
                SysDept,
                and_(SysUser.dept_id == SysDept.dept_id, SysDept.status == '0', SysDept.del_flag == '0'),
                isouter=True,
            )
            .order_by(SysUser.user_id)
        )

        # 独立 COUNT 查询：只数 sys_user，不带 DISTINCT/ORDER BY/JOIN，
        # 避免把整条联表排序结果物化成子查询再计数（每页请求都要跑一次的昂贵路径）。
        # 仅当过滤条件引用 SysDept 列（exclude_dept_keyword）时才保留 LEFT JOIN。
        count_query = select(func.count(SysUser.user_id)).select_from(SysUser).where(*query_conditions)
        if query_object.exclude_dept_keyword:
            count_query = count_query.join(
                SysDept,
                and_(SysUser.dept_id == SysDept.dept_id, SysDept.status == '0', SysDept.del_flag == '0'),
                isouter=True,
            )
        user_list = await PageUtil.paginate(
            db, query, query_object.page_num, query_object.page_size, is_page, count_query=count_query
        )

        return user_list

    @classmethod
    async def get_users_by_dept_path(cls, db: AsyncSession, dept_path: str, page_num: int = 1, page_size: int = 100):
        """
        根据部门路径获取该部门及其子部门下的所有用户

        :param db: orm对象
        :param dept_path: 部门路径，如 "遂宁分公司/蓬溪分公司/集客部/高质量发展服务中心"
        :param page_num: 页码
        :param page_size: 每页条数
        :return: 用户列表信息
        """
        # 解析部门路径
        path_parts = [p.strip() for p in dept_path.split('/') if p.strip()]
        if not path_parts:
            raise ValueError('部门路径不能为空')

        # 从根部门开始逐级查找
        current_parent_id = 0
        target_dept_id = None

        for dept_name in path_parts:
            # 去掉可能的括号后缀，如 "高质量发展服务中心(组)" -> "高质量发展服务中心"
            clean_name = dept_name.split('(')[0].strip()

            # 查找当前层级下匹配的部门
            dept = (
                (
                    await db.execute(
                        select(SysDept)
                        .where(
                            SysDept.parent_id == current_parent_id,
                            SysDept.status == '0',
                            SysDept.del_flag == '0',
                            SysDept.dept_name == clean_name,
                        )
                        .distinct()
                    )
                )
                .scalars()
                .first()
            )

            if not dept:
                # 尝试模糊匹配
                dept = (
                    (
                        await db.execute(
                            select(SysDept)
                            .where(
                                SysDept.parent_id == current_parent_id,
                                SysDept.status == '0',
                                SysDept.del_flag == '0',
                                SysDept.dept_name.like(f'%{clean_name}%'),
                            )
                            .distinct()
                        )
                    )
                    .scalars()
                    .first()
                )

            if not dept:
                raise ValueError(f'未找到部门: {dept_name} (父部门ID: {current_parent_id})')

            current_parent_id = dept.dept_id
            target_dept_id = dept.dept_id

        if target_dept_id is None:
            raise ValueError('未找到目标部门')

        # 获取目标部门及其所有子部门的ID
        dept_ids = [target_dept_id]
        # 查找所有子部门（通过 ancestors 字段）
        child_depts = (
            (
                await db.execute(
                    select(SysDept.dept_id).where(
                        find_in_set_compat(target_dept_id, SysDept.ancestors, db),
                        SysDept.status == '0',
                        SysDept.del_flag == '0',
                    )
                )
            )
            .scalars()
            .all()
        )
        dept_ids.extend(child_depts)

        # 查询这些部门下的所有用户
        # SysDept.dept_id 是主键，LEFT JOIN 不会放大行数，无需 DISTINCT
        query = (
            select(SysUser, SysDept)
            .where(
                SysUser.del_flag == '0',
                SysUser.status == '0',
                SysUser.dept_id.in_(dept_ids),
            )
            .join(
                SysDept,
                and_(SysUser.dept_id == SysDept.dept_id, SysDept.status == '0', SysDept.del_flag == '0'),
                isouter=True,
            )
            .order_by(SysUser.user_id)
        )

        count_query = select(func.count(SysUser.user_id)).where(
            SysUser.del_flag == '0', SysUser.status == '0', SysUser.dept_id.in_(dept_ids)
        )
        user_list = await PageUtil.paginate(db, query, page_num, page_size, True, count_query=count_query)

        return user_list

    @classmethod
    async def add_user_dao(cls, db: AsyncSession, user: UserModel):
        """
        新增用户数据库操作

        :param db: orm对象
        :param user: 用户对象
        :return: 新增校验结果
        """
        db_user = SysUser(**user.model_dump(exclude={'admin'}))
        db.add(db_user)
        await db.flush()

        return db_user

    @classmethod
    async def edit_user_dao(cls, db: AsyncSession, user: dict):
        """
        编辑用户数据库操作

        :param db: orm对象
        :param user: 需要更新的用户字典
        :return: 编辑校验结果
        """
        await db.execute(update(SysUser), [user])

    @classmethod
    async def reset_user_password_batch_dao(
        cls, db: AsyncSession, user_ids: List[int], password: str, update_by: str, update_time: datetime
    ):
        """
        批量重置用户密码数据库操作

        WHY 单独一个 DAO：批量改密是「统一改成同一个密码」，
        逐用户走 edit_user_services 会产生 N 次详情查询 + N 次 commit，
        几十上百人时会挂住前端全局遮罩好几秒。这里一条 UPDATE 即可完成。

        :param db: orm对象
        :param user_ids: 需要重置密码的用户ID列表（调用方已完成存在性/权限校验）
        :param password: 已哈希的密码
        :param update_by: 更新者
        :param update_time: 更新时间
        """
        if not user_ids:
            return
        await db.execute(
            update(SysUser)
            .where(SysUser.user_id.in_(user_ids))
            .values(password=password, update_by=update_by, update_time=update_time)
        )

    @classmethod
    async def delete_user_dao(cls, db: AsyncSession, user: Union[UserModel, UserIdModel]):
        """
        删除用户数据库操作

        :param db: orm对象
        :param user: 用户对象
        :return:
        """
        await db.execute(delete(SysUser).where(SysUser.user_id == user.user_id))

    @classmethod
    async def get_user_role_allocated_list_by_user_id(cls, db: AsyncSession, query_object: UserRoleQueryModel):
        """
        根据用户id获取用户已分配的角色列表信息数据库操作

        :param db: orm对象
        :param query_object: 用户角色查询对象
        :return: 用户已分配的角色列表信息
        """
        admin_user, admin_roles, _ = await cls._get_admin_user_role_mapping_by_user_id(db, query_object.user_id)
        if admin_user and admin_roles:
            role_name = getattr(query_object, 'role_name', None)
            role_key = getattr(query_object, 'role_key', None)
            role_id = getattr(query_object, 'role_id', None)
            return [
                role
                for role in admin_roles
                if (not role_name or role.role_name == role_name)
                and (not role_key or role.role_key == role_key)
                and (role_id is None or role.role_id == role_id)
            ]

        return await cls._get_sys_user_roles_by_query(db, query_object)

    @classmethod
    async def get_roles_by_user_ids(cls, db: AsyncSession, user_ids: list[int]) -> dict[int, list]:
        """
        批量获取多个用户的角色信息，替代逐用户 N+1 查询。

        处理两类用户：
        1. 管理后台用户（AdminUserJk / AdminUserSc）：角色来自 user_type 字段
        2. 普通用户（SysUser）：角色来自 sys_user_role 关联表

        :param db: 数据库会话
        :param user_ids: 用户ID列表
        :return: {user_id: [SysRole, ...]}
        """
        if not user_ids:
            return {}

        role_map: dict[int, list] = {uid: [] for uid in user_ids}
        admin_with_roles: set[int] = set()

        # ── 1. 批量查管理后台用户 ──
        jk_result = await db.execute(
            select(AdminUserJk.user_id, AdminUserJk.user_type)
            .where(AdminUserJk.user_id.in_(user_ids), AdminUserJk.del_flag == '0')
        )
        jk_users: dict[int, str] = {row.user_id: row.user_type for row in jk_result.all()}

        remaining = [uid for uid in user_ids if uid not in jk_users]
        sc_users: dict[int, str] = {}
        if remaining:
            sc_result = await db.execute(
                select(AdminUserSc.user_id, AdminUserSc.user_type)
                .where(AdminUserSc.user_id.in_(remaining), AdminUserSc.del_flag == '0')
            )
            sc_users = {row.user_id: row.user_type for row in sc_result.all()}

        all_admin_users = {**jk_users, **sc_users}

        # ── 2. 解析管理用户的 user_type → 批量查 SysRole ──
        if all_admin_users:
            all_role_ids: set[int] = set()
            all_role_keys: set[str] = set()
            admin_role_sources: dict[int, tuple[set[int], set[str]]] = {}

            for uid, user_type in all_admin_users.items():
                tokens = [
                    t.strip()
                    for t in str(user_type or '').replace('，', ',').split(',')
                    if t.strip()
                ]
                ids = {int(t) for t in tokens if t.isdigit()}
                keys = {t.lower() for t in tokens if not t.isdigit()}
                all_role_ids.update(ids)
                all_role_keys.update(keys)
                admin_role_sources[uid] = (ids, keys)

            if all_role_ids or all_role_keys:
                conditions = [SysRole.status == '0', SysRole.del_flag == '0']
                if all_role_ids and all_role_keys:
                    conditions.append(
                        or_(SysRole.role_id.in_(all_role_ids), SysRole.role_key.in_(all_role_keys))
                    )
                elif all_role_ids:
                    conditions.append(SysRole.role_id.in_(all_role_ids))
                else:
                    conditions.append(SysRole.role_key.in_(all_role_keys))

                admin_roles_result = await db.execute(
                    select(SysRole).where(*conditions).distinct()
                )
                all_admin_roles = admin_roles_result.scalars().all()

                roles_by_id = {r.role_id: r for r in all_admin_roles}
                roles_by_key = {r.role_key.lower(): r for r in all_admin_roles if r.role_key}

                for uid, (ids, keys) in admin_role_sources.items():
                    user_roles: list = []
                    seen: set[int] = set()
                    for rid in ids:
                        role = roles_by_id.get(rid)
                        if role and role.role_id not in seen:
                            user_roles.append(role)
                            seen.add(role.role_id)
                    for rkey in keys:
                        role = roles_by_key.get(rkey)
                        if role and role.role_id not in seen:
                            user_roles.append(role)
                            seen.add(role.role_id)
                    if user_roles:
                        role_map[uid] = user_roles
                        admin_with_roles.add(uid)

        # ── 3. 对非管理用户（及管理用户但无角色者），批量查 sys_user_role ──
        non_admin_ids = [uid for uid in user_ids if uid not in admin_with_roles]
        if non_admin_ids:
            result = await db.execute(
                select(SysUserRole.user_id, SysRole)
                .join(
                    SysRole,
                    and_(
                        SysUserRole.role_id == SysRole.role_id,
                        SysRole.status == '0',
                        SysRole.del_flag == '0',
                    ),
                )
                .where(SysUserRole.user_id.in_(non_admin_ids))
            )
            for user_id, role in result.all():
                role_map.setdefault(user_id, []).append(role)

        return role_map

    @classmethod
    async def get_user_role_allocated_list_by_role_id(
        cls, db: AsyncSession, query_object: UserRolePageQueryModel, data_scope_sql, is_page: bool = False
    ):
        """
        根据角色id获取已分配的用户列表信息

        :param db: orm对象
        :param query_object: 用户角色查询对象
        :param data_scope_sql: 数据权限对应的查询sql语句
        :param is_page: 是否开启分页
        :return: 角色已分配的用户列表信息
        """
        query = (
            select(SysUser)
            .join(SysDept, SysDept.dept_id == SysUser.dept_id, isouter=True)
            .join(SysUserRole, SysUserRole.user_id == SysUser.user_id, isouter=True)
            .join(SysRole, SysRole.role_id == SysUserRole.role_id, isouter=True)
            .where(
                SysUser.del_flag == '0',
                SysUser.phonenumber == query_object.phonenumber if query_object.phonenumber else True,
                SysRole.role_id == query_object.role_id,
                data_scope_sql,
            )
            .distinct()
        )
        allocated_user_list = await PageUtil.paginate(db, query, query_object.page_num, query_object.page_size, is_page)

        return allocated_user_list

    @classmethod
    async def get_user_role_unallocated_list_by_role_id(
        cls, db: AsyncSession, query_object: UserRolePageQueryModel, data_scope_sql, is_page: bool = False
    ):
        """
        根据角色id获取未分配的用户列表信息

        :param db: orm对象
        :param query_object: 用户角色查询对象
        :param data_scope_sql: 数据权限对应的查询sql语句
        :param is_page: 是否开启分页
        :return: 角色未分配的用户列表信息
        """
        query = (
            select(SysUser)
            .join(SysDept, SysDept.dept_id == SysUser.dept_id, isouter=True)
            .join(SysUserRole, SysUserRole.user_id == SysUser.user_id, isouter=True)
            .join(SysRole, SysRole.role_id == SysUserRole.role_id, isouter=True)
            .where(
                SysUser.del_flag == '0',
                SysUser.phonenumber == query_object.phonenumber if query_object.phonenumber else True,
                or_(SysRole.role_id != query_object.role_id, SysRole.role_id.is_(None)),
                ~SysUser.user_id.in_(
                    select(SysUser.user_id)
                    .select_from(SysUser)
                    .join(
                        SysUserRole,
                        and_(SysUserRole.user_id == SysUser.user_id, SysUserRole.role_id == query_object.role_id),
                    )
                ),
                data_scope_sql,
            )
            .distinct()
        )
        unallocated_user_list = await PageUtil.paginate(
            db, query, query_object.page_num, query_object.page_size, is_page
        )

        return unallocated_user_list

    @classmethod
    async def add_user_role_dao(cls, db: AsyncSession, user_role: UserRoleModel):
        """
        新增用户角色关联信息数据库操作

        :param db: orm对象
        :param user_role: 用户角色关联对象
        :return:
        """
        db_user_role = SysUserRole(**user_role.model_dump())
        db.add(db_user_role)

    @classmethod
    async def delete_user_role_dao(cls, db: AsyncSession, user_role: UserRoleModel):
        """
        删除用户角色关联信息数据库操作

        :param db: orm对象
        :param user_role: 用户角色关联对象
        :return:
        """
        await db.execute(delete(SysUserRole).where(SysUserRole.user_id.in_([user_role.user_id])))

    @classmethod
    async def delete_user_role_by_user_and_role_dao(cls, db: AsyncSession, user_role: UserRoleModel):
        """
        根据用户id及角色id删除用户角色关联信息数据库操作

        :param db: orm对象
        :param user_role: 用户角色关联对象
        :return:
        """
        await db.execute(
            delete(SysUserRole).where(
                SysUserRole.user_id == user_role.user_id if user_role.user_id else True,
                SysUserRole.role_id == user_role.role_id if user_role.role_id else True,
            )
        )

    @classmethod
    async def get_user_role_detail(cls, db: AsyncSession, user_role: UserRoleModel):
        """
        根据用户角色关联获取用户角色关联详细信息

        :param db: orm对象
        :param user_role: 用户角色关联对象
        :return: 用户角色关联信息
        """
        user_role_info = (
            (
                await db.execute(
                    select(SysUserRole)
                    .where(SysUserRole.user_id == user_role.user_id, SysUserRole.role_id == user_role.role_id)
                    .distinct()
                )
            )
            .scalars()
            .first()
        )

        return user_role_info

    @classmethod
    async def add_user_post_dao(cls, db: AsyncSession, user_post: UserPostModel):
        """
        新增用户岗位关联信息数据库操作

        :param db: orm对象
        :param user_post: 用户岗位关联对象
        :return:
        """
        db_user_post = SysUserPost(**user_post.model_dump())
        db.add(db_user_post)

    @classmethod
    async def delete_user_post_dao(cls, db: AsyncSession, user_post: UserPostModel):
        """
        删除用户岗位关联信息数据库操作

        :param db: orm对象
        :param user_post: 用户岗位关联对象
        :return:
        """
        await db.execute(delete(SysUserPost).where(SysUserPost.user_id.in_([user_post.user_id])))

    @classmethod
    async def get_user_dept_info(cls, db: AsyncSession, dept_id: int):
        dept_basic_info = (
            (
                await db.execute(
                    select(SysDept).where(SysDept.dept_id == dept_id, SysDept.status == '0', SysDept.del_flag == '0')
                )
            )
            .scalars()
            .first()
        )
        return dept_basic_info

    @classmethod
    async def update_user_dept_info_dao(cls, db: AsyncSession, dept_id: int, department_name: str):
        """
        更新指定部门下所有用户的 department 字段

        :param db: orm对象
        :param dept_id: 部门id
        :param department_name: 部门名称（全路径）
        :return:
        """
        await db.execute(update(SysUser).where(SysUser.dept_id == dept_id).values(department=department_name))
