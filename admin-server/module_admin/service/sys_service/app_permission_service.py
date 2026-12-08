from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy import text
from module_admin.dao.sys_dao.app_permission_dao import AppPermissionDao
from module_admin.dao.sys_dao.user_dao import UserDao
from module_admin.entity.do.sys_do.app_do import SysApp
from module_admin.entity.vo.sys_vo.user_vo import UserPageQueryModel
from utils.common_util import SqlalchemyUtil
from utils.page_util import PageResponseModel
from module_admin.service.sys_service.dept_service import DeptService
import re


class AppPermissionService:
    """
    应用权限管理服务层
    """

    ADMIN_EXCLUDED_APP_IDS = {'writing', 'drawing', 'translation', 'assistant'}

    CATEGORY_ICONS = {
        '0': 'https://cdn.jsdelivr.net/npm/@fortawesome/fontawesome-free@6.5.1/svgs/solid/shop.svg',
        '1': 'https://cdn.jsdelivr.net/npm/@fortawesome/fontawesome-free@6.5.1/svgs/solid/users-gear.svg',
        '2': 'https://cdn.jsdelivr.net/npm/@fortawesome/fontawesome-free@6.5.1/svgs/solid/cloud.svg',
        '3': 'https://cdn.jsdelivr.net/npm/@fortawesome/fontawesome-free@6.5.1/svgs/solid/network-wired.svg',
    }

    # NOTE: init_default_apps 已废弃，不再在任何请求路径中调用。
    # 应用初始化移至启动迁移脚本，普通接口只做 SELECT / UPSERT。
    # 保留此方法仅供参考，请勿在业务接口中调用。
    @classmethod
    async def init_default_apps(cls, db: AsyncSession):
        """
        [已废弃] 初始化默认应用数据 —— 应在启动阶段执行，禁止在请求中调用
        """
        await cls.delete_ai_apps_and_permissions(db)

        default_apps = [
            SysApp(
                app_id='remuneration',
                app_name='酬金',
                category_id='0',
                category_name='市场',
                icon='https://cdn.jsdelivr.net/npm/@fortawesome/fontawesome-free@6.5.1/svgs/solid/coins.svg',
                tap_action='navigateToRemuneration',
                sort=1,
            ),
            SysApp(
                app_id='store',
                app_name='厅销',
                category_id='0',
                category_name='市场',
                icon='https://cdn.jsdelivr.net/npm/@fortawesome/fontawesome-free@6.5.1/svgs/solid/store.svg',
                tap_action='handleModuleTap',
                sort=2,
            ),
            SysApp(
                app_id='sales',
                app_name='随销',
                category_id='0',
                category_name='市场',
                icon='https://cdn.jsdelivr.net/npm/@fortawesome/fontawesome-free@6.5.1/svgs/solid/mobile-screen-button.svg',
                tap_action='handleModuleTap',
                sort=3,
            ),
            SysApp(
                app_id='complaint',
                app_name='投诉',
                category_id='0',
                category_name='市场',
                icon='https://cdn.jsdelivr.net/npm/@fortawesome/fontawesome-free@6.5.1/svgs/solid/bullhorn.svg',
                tap_action='handleModuleTap',
                sort=4,
            ),
            SysApp(
                app_id='wlwx',
                app_name='装维接单',
                category_id='3',
                category_name='网络',
                icon='screwdriver-wrench',
                tap_action='/pages/app/network/WLWX/index',
                sort=1,
            ),
        ]

        # 以数据库为准：仅对数据库中不存在的应用执行首次插入，已存在的应用不做任何修改
        existing_apps = {app.app_id: app for app in await AppPermissionDao.get_all_apps(db)}
        changed = False
        for default_app in default_apps:
            current = existing_apps.get(default_app.app_id)
            if current is None:
                await AppPermissionDao.add_app(db, default_app)
                changed = True

        if changed:
            await db.commit()

        await cls.delete_ai_apps_and_permissions(db)

        removed_app_ids = ['dict_support']
        await AppPermissionDao.delete_permissions_by_app_ids(db, removed_app_ids)
        await AppPermissionDao.delete_apps(db, removed_app_ids)
        await db.commit()

    @classmethod
    async def delete_ai_apps_and_permissions(cls, db: AsyncSession):
        ai_app_ids = sorted(cls.ADMIN_EXCLUDED_APP_IDS)
        await AppPermissionDao.delete_permissions_by_app_ids(db, ai_app_ids)
        await AppPermissionDao.delete_apps(db, ai_app_ids)
        await db.commit()

    @classmethod
    async def get_app_list_for_user_services(cls, db: AsyncSession, user_id: int):
        """
        获取用户可用的应用列表 (小程序端)
        """
        # 这里不再自动初始化 sys_app。
        # WHY: 小程序入口配置要以数据库当前值为准，避免运行中服务把人工修正过的 tap_action
        # 或其他字段重新写回默认值，导致“数据库改了又被改回”的问题。

        # 获取用户信息以获取手机号
        user_result = await UserDao.get_user_by_id(db, user_id)
        if not user_result or not user_result.get('user_basic_info'):
            return {'categories': [], 'appsByCategory': {}}

        all_apps = await AppPermissionDao.get_all_apps(db)
        user_basic = user_result.get('user_basic_info')
        phonenumber = getattr(user_basic, 'phonenumber', None) if user_basic else None
        perm_row = await AppPermissionDao.get_user_permissions_row_by_phone(db, phonenumber) if phonenumber else {}

        categories_map = {}
        apps_by_category = {}

        for app in all_apps:
            category_id = app.category_id
            if category_id not in categories_map:
                categories_map[category_id] = {
                    'id': int(category_id) if str(category_id).isdigit() else category_id,
                    'name': app.category_name,
                    'icon': cls.CATEGORY_ICONS.get(category_id, ''),
                }

            apps_by_category.setdefault(category_id, []).append(
                {
                    'id': app.app_id,
                    'name': app.app_name,
                    'icon': app.icon,
                    'tap': app.tap_action,
                    'authorized': (perm_row.get(app.app_id, '1') == '0'),
                }
            )

        categories = sorted(
            categories_map.values(),
            key=lambda x: x['id'] if isinstance(x['id'], int) else str(x['id']),
        )

        return {'categories': categories, 'appsByCategory': apps_by_category}

    @classmethod
    async def get_auth_manage_list_services(
        cls, db: AsyncSession, page_object: UserPageQueryModel, data_scope_sql: str
    ):
        """
        获取授权管理列表 (管理端)
        """

        user_list_result = await UserDao.get_user_list(db, page_object, data_scope_sql, is_page=True)
        users = user_list_result.rows

        # 2. 获取所有应用
        all_apps = [
            app
            for app in await AppPermissionDao.get_all_apps(db)
            if getattr(app, 'app_id', None) not in cls.ADMIN_EXCLUDED_APP_IDS
        ]

        # 3. 构建结果
        result_list = []

        # 预先获取部门全名映射
        dept_full_name_map = await DeptService.get_dept_full_name_map_services(db)

        phonenumbers = []
        for user_row in users:
            user = user_row[0] if len(user_row) > 0 else {}
            phone = user.get('phonenumber') if isinstance(user, dict) else None
            if phone:
                phonenumbers.append(phone)

        perms_by_phone = await AppPermissionDao.get_users_permissions_rows_by_phones(db, phonenumbers)

        for user_row in users:
            user = user_row[0] if len(user_row) > 0 else {}
            dept = user_row[1] if len(user_row) > 1 else {}

            perm_row = perms_by_phone.get(user.get('phonenumber'), {})

            # 构建应用权限状态
            app_auths = {}
            for app in all_apps:
                # 默认状态：如果没有记录，默认为禁用 ('1')
                status = perm_row.get(app.app_id, '1')
                app_auths[app.app_id] = status

            user_info = {
                'user_id': user.get('user_id'),
                'real_name': user.get('real_name') or user.get('nick_name'),
                'phonenumber': user.get('phonenumber'),
                'dept_full_name': user.get('department')
                or (dept.get('dept_full_name') if isinstance(dept, dict) else None)
                or dept_full_name_map.get(user.get('dept_id'), ''),
                'auths': app_auths,
            }
            result_list.append(user_info)

        return PageResponseModel(
            **{
                **user_list_result.model_dump(),
                'rows': result_list,
            }
        )

    @classmethod
    async def get_all_apps_services(cls, db: AsyncSession):
        """
        获取所有应用列表 (用于表头)
        """
        apps = [
            app
            for app in await AppPermissionDao.get_all_apps(db)
            if getattr(app, 'app_id', None) not in cls.ADMIN_EXCLUDED_APP_IDS
        ]
        return SqlalchemyUtil.serialize_result(apps)

    @classmethod
    async def update_auth_services(cls, db: AsyncSession, phonenumber: str, app_id: str, status: str):
        """
        更新用户应用权限（使用 sys_app_permission 行模式）
        """
        # 1. 参数校验
        if not phonenumber or not str(phonenumber).strip():
            return {'is_success': False, 'message': '手机号不能为空'}
        if not app_id or not str(app_id).strip():
            return {'is_success': False, 'message': '应用ID不能为空'}
        if status not in ('0', '1'):
            return {'is_success': False, 'message': 'status 必须为 "0"(启用) 或 "1"(禁用)'}

        phonenumber = str(phonenumber).strip()
        app_id = str(app_id).strip()

        # 2. 查找用户
        user = await UserDao.get_user_by_phonenumber(db, phonenumber)
        if not user:
            return {'is_success': False, 'message': f'手机号 {phonenumber} 对应的用户不存在或已被禁用'}

        user_id = user.user_id

        # 3. 执行 upsert
        try:
            affected = await AppPermissionDao.upsert_phone_permission(db, user_id, app_id, status)
        except ValueError as e:
            return {'is_success': False, 'message': str(e)}

        # 4. 提交事务
        await db.commit()

        # 5. 提交后立即回查验证（排除读写分离/从库延迟/缓存等干扰）
        verified = await AppPermissionDao.get_user_app_status(db, user_id, app_id)
        if verified != status:
            return {
                'is_success': False,
                'message': (
                    f'权限写入后验证失败：预期 status={status}，实际 status={verified}。'
                    f'user_id={user_id} app_id={app_id} affected_rows={affected}'
                ),
            }

        return {
            'is_success': True,
            'message': '更新成功',
            'phonenumber': phonenumber,
            'app_id': app_id,
            'status': status,
        }

    @classmethod
    async def batch_auth_by_dept_services(cls, db: AsyncSession, dept_id: int, app_ids: list, status: str, include_children: bool = True):
        """
        按部门批量授权应用权限

        :param db: 数据库会话
        :param dept_id: 部门ID
        :param app_ids: 应用ID列表
        :param status: 权限状态 ('0'启用, '1'禁用)
        :param include_children: 是否包含子部门
        :return: 操作结果
        """
        try:
            # 验证应用ID是否有效
            all_apps = await AppPermissionDao.get_all_apps(db)
            valid_app_ids = [app.app_id for app in all_apps if app.app_id in app_ids]
            if not valid_app_ids:
                return {'is_success': False, 'message': '未找到有效的应用ID'}

            # 获取部门下所有用户的手机号
            phonenumbers = await AppPermissionDao.get_phonenumbers_by_dept_id(db, dept_id, include_children)
            if not phonenumbers:
                return {'is_success': False, 'message': '该部门下没有找到有效用户'}

            # 批量更新权限
            await AppPermissionDao.batch_upsert_permissions(db, phonenumbers, valid_app_ids, status)
            await db.commit()

            return {
                'is_success': True,
                'message': f'成功为 {len(phonenumbers)} 个用户批量授权 {len(valid_app_ids)} 个应用',
                'data': {
                    'user_count': len(phonenumbers),
                    'app_count': len(valid_app_ids),
                    'status': status
                }
            }
        except Exception as e:
            await db.rollback()
            return {'is_success': False, 'message': f'批量授权失败: {str(e)}'}

    @classmethod
    async def get_dept_auth_summary_services(cls, db: AsyncSession, dept_ids: list, include_children: bool = True):
        """
        获取部门授权状态汇总

        :param db: 数据库会话
        :param dept_ids: 部门ID列表
        :param include_children: 是否包含子部门
        :return: 授权状态汇总
        """
        try:
            summary = await AppPermissionDao.get_dept_auth_summary(db, dept_ids, include_children)
            return {'is_success': True, 'data': summary}
        except Exception as e:
            return {'is_success': False, 'message': f'获取授权状态失败: {str(e)}'}
