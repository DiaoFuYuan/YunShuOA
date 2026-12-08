from fastapi import Depends
from fastapi import Request as FastAPIRequest
from typing import List, Union
from sqlalchemy.ext.asyncio import AsyncSession

from config.get_db import get_db
from exceptions.exception import BusinessPermissionException, PermissionException
from module_admin.entity.vo.sys_vo.user_vo import CurrentUserModel
from module_admin.service.sys_service.login_service import LoginService


class CheckUserInterfaceAuth:
    """
    校验当前用户是否具有相应的接口权限
    """

    def __init__(self, perm: Union[str, List], is_strict: bool = False):
        """
        校验当前用户是否具有相应的接口权限

        :param perm: 权限标识
        :param is_strict: 当传入的权限标识是list类型时，是否开启严格模式，开启表示会校验列表中的每一个权限标识，所有的校验结果都需要为True才会通过
        """
        self.perm = perm
        self.is_strict = is_strict

    def __call__(self, current_user: CurrentUserModel = Depends(LoginService.get_current_user)):
        user_auth_list = current_user.permissions
        if '*:*:*' in user_auth_list:
            return True
        if isinstance(self.perm, str):
            if self.perm in user_auth_list:
                return True
        if isinstance(self.perm, list):
            if self.is_strict:
                if all([perm_str in user_auth_list for perm_str in self.perm]):
                    return True
            else:
                if any([perm_str in user_auth_list for perm_str in self.perm]):
                    return True
        raise PermissionException(data='', message='该用户无此接口权限')


class CheckRoleInterfaceAuth:
    """
    根据角色校验当前用户是否具有相应的接口权限
    """

    def __init__(self, role_key: Union[str, List], is_strict: bool = False):
        """
        根据角色校验当前用户是否具有相应的接口权限

        :param role_key: 角色标识
        :param is_strict: 当传入的角色标识是list类型时，是否开启严格模式，开启表示会校验列表中的每一个角色标识，所有的校验结果都需要为True才会通过
        """
        self.role_key = role_key
        self.is_strict = is_strict

    def __call__(self, current_user: CurrentUserModel = Depends(LoginService.get_current_user)):
        user_role_list = current_user.user.role
        user_role_key_list = [role.role_key for role in user_role_list]
        if isinstance(self.role_key, str):
            if self.role_key in user_role_key_list:
                return True
        if isinstance(self.role_key, list):
            if self.is_strict:
                if all([role_key_str in user_role_key_list for role_key_str in self.role_key]):
                    return True
            else:
                if any([role_key_str in user_role_key_list for role_key_str in self.role_key]):
                    return True
        raise PermissionException(data='', message='该用户无此接口权限')


class CheckPermOrRoleAuth:
    """
    校验当前用户是否具有相应的接口权限或属于指定角色（满足其一即可通过）
    用于 Dashboard 等需要让非管理员也能访问的只读监控接口
    """

    DASHBOARD_ALLOWED_ROLES = [
        'customer_admin',
        'cloud_network_admin',
        'market_admin',
        'market_specialty_admin',
    ]

    def __init__(self, perm: Union[str, List], allowed_roles: List[str] = None, is_strict: bool = False):
        self.perm = perm
        self.allowed_roles = allowed_roles or self.DASHBOARD_ALLOWED_ROLES
        self.is_strict = is_strict

    def __call__(self, current_user: CurrentUserModel = Depends(LoginService.get_current_user)):
        user_auth_list = current_user.permissions
        if '*:*:*' in user_auth_list:
            return True
        if isinstance(self.perm, str):
            if self.perm in user_auth_list:
                return True
        if isinstance(self.perm, list):
            if self.is_strict:
                if all([perm_str in user_auth_list for perm_str in self.perm]):
                    return True
            else:
                if any([perm_str in user_auth_list for perm_str in self.perm]):
                    return True
        user_role_key_list = [role.role_key for role in (current_user.user.role or [])]
        if any(role_key in self.allowed_roles for role_key in user_role_key_list):
            return True
        raise PermissionException(data='', message='该用户无此接口权限')


class CheckFormActionAuth:
    """
    身份级业务表单操作鉴权（与“身份授权管理”页面联动）。

    校验顺序（任一满足即通过）：
    1. 系统超级管理员（*:*:*）；
    2. 拥有旧接口权限标识（legacy_permission），迁移期兼容；
    3. 当前用户身份的 my-access 中包含目标 tab 的 access 且表单已启用对应 action。

    未通过时抛出 BusinessPermissionException → HTTP 403，
    响应体携带 required_permission（如 map_form:delete），供前端区分拒绝原因。
    """

    ACTION_LABELS = {
        'query': '查询',
        'create': '新增',
        'edit': '修改',
        'delete': '删除',
        'export': '导出',
        'import': '导入',
        'reset_password': '重置密码',
    }

    def __init__(self, tab_key: str, form_key: str, action: str, legacy_permission: str = None):
        self.tab_key = tab_key
        self.form_key = form_key
        self.action = action
        self.legacy_permission = legacy_permission

    async def __call__(
        self,
        current_user: CurrentUserModel = Depends(LoginService.get_current_user),
        query_db: AsyncSession = Depends(get_db),
    ):
        if '*:*:*' in (current_user.permissions or []):
            return True
        if self.legacy_permission and self.legacy_permission in (current_user.permissions or []):
            return True

        # 延迟导入，避免与 login_service 形成循环依赖
        from module_admin.service.sys_service.sys_auth_service import SysAuthService
        access = await SysAuthService.get_current_user_access(query_db, current_user)
        tabs = access.get('tabs') or []
        forms = access.get('forms') or {}
        if self.tab_key in tabs and self.action in (forms.get(self.form_key) or []):
            return True

        action_label = self.ACTION_LABELS.get(self.action, self.action)
        raise BusinessPermissionException(
            message=f'该用户无{action_label}权限',
            required_permission=f'{self.form_key}:{self.action}',
        )


class CheckTenantAccess:
    """
    租户数据隔离校验

    确保用户只能访问所属租户（部门层级）的数据。
    管理员（role_id=1 或 *:*:* 权限）可跨租户操作，但需在审计日志中记录。

    使用方式：
        @router.get('/data')
        async def get_data(
            tenant_check: CheckTenantAccess = Depends(CheckTenantAccess()),
            query_db: AsyncSession = Depends(get_db),
        ):
            ...
    """

    def __init__(self, allow_cross_tenant: bool = False):
        """
        Args:
            allow_cross_tenant: 是否允许跨租户操作（默认拒绝）
        """
        self.allow_cross_tenant = allow_cross_tenant

    async def __call__(
        self,
        request: FastAPIRequest,
        current_user: CurrentUserModel = Depends(LoginService.get_current_user),
    ) -> dict:
        user_auth_list = current_user.permissions
        user_info = current_user.user

        # 超级管理员全局放行
        if '*:*:*' in user_auth_list:
            return {
                'user_id': user_info.user_id,
                'dept_id': getattr(user_info, 'dept_id', None),
                'tenant_id': getattr(user_info, 'dept_id', None),  # 以 dept_id 作为 tenant_id
                'is_admin': True,
            }

        # 非管理员跨租户操作需明确授权
        if self.allow_cross_tenant:
            if 'data:export' not in user_auth_list and 'tenant:cross_access' not in user_auth_list:
                raise PermissionException(
                    data='',
                    message='跨租户操作需要额外授权',
                )

        dept = getattr(user_info, 'dept', None)
        dept_id = getattr(user_info, 'dept_id', None)
        if dept and hasattr(dept, 'dept_id'):
            dept_id = dept.dept_id

        return {
            'user_id': user_info.user_id,
            'dept_id': dept_id,
            'tenant_id': dept_id,  # 当前以 dept_id 作为租户隔离依据
            'is_admin': False,
        }
