from fastapi import Depends
from typing import Optional
from sqlalchemy import func, or_, select, true, false
from module_admin.entity.do.sys_do.dept_do import SysDept
from module_admin.entity.do.sys_do.role_do import SysRoleDept
from module_admin.entity.do.sys_do.user_do import SysUser
from module_admin.entity.vo.sys_vo.user_vo import CurrentUserModel
from module_admin.service.sys_service.login_service import LoginService
from config.env import DataBaseConfig


def _find_in_set_compat(id_val, column):
    """兼容不同数据库的 find_in_set 实现"""
    if DataBaseConfig.db_type == 'sqlite':
        return func.instr(',' + column + ',', ',' + str(id_val) + ',') > 0
    return func.find_in_set(id_val, column)


_MODEL_MAP = {
    'SysUser': SysUser,
    'SysDept': SysDept,
}


class GetDataScope:
    """
    获取当前用户数据权限对应的SQLAlchemy查询条件
    """

    DATA_SCOPE_ALL = '1'
    DATA_SCOPE_CUSTOM = '2'
    DATA_SCOPE_DEPT = '3'
    DATA_SCOPE_DEPT_AND_CHILD = '4'
    DATA_SCOPE_SELF = '5'

    def __init__(
        self,
        query_alias: Optional[str] = '',
        user_alias: Optional[str] = 'user_id',
        dept_alias: Optional[str] = 'dept_id',
    ):
        """
        :param query_alias: 所要查询表对应的sqlalchemy模型名称，默认为''
        :param user_alias: 用户id字段别名，默认为'user_id'
        :param dept_alias: 部门id字段别名，默认为'dept_id'
        """
        self.model_class = _MODEL_MAP.get(query_alias)
        self.user_attr = user_alias
        self.dept_attr = dept_alias

    def __call__(self, current_user: CurrentUserModel = Depends(LoginService.get_current_user)):
        """
        返回可直接用于 .where() 的 SQLAlchemy 条件表达式，不再使用 eval()
        """
        if not self.model_class:
            return false()

        user_id = current_user.user.user_id
        dept_id = current_user.user.dept_id
        custom_data_scope_role_id_list = [
            item.role_id for item in current_user.user.role if item.data_scope == self.DATA_SCOPE_CUSTOM
        ]

        has_dept_attr = hasattr(self.model_class, self.dept_attr)
        has_user_attr = hasattr(self.model_class, self.user_attr)

        conditions = []
        for role in current_user.user.role:
            if current_user.user.admin or role.data_scope == self.DATA_SCOPE_ALL:
                return true()
            elif role.data_scope == self.DATA_SCOPE_CUSTOM:
                if has_dept_attr:
                    if len(custom_data_scope_role_id_list) > 1:
                        conditions.append(
                            getattr(self.model_class, self.dept_attr).in_(
                                select(SysRoleDept.dept_id).where(
                                    SysRoleDept.role_id.in_(custom_data_scope_role_id_list)
                                )
                            )
                        )
                    else:
                        conditions.append(
                            getattr(self.model_class, self.dept_attr).in_(
                                select(SysRoleDept.dept_id).where(SysRoleDept.role_id == role.role_id)
                            )
                        )
                else:
                    conditions.append(false())
            elif role.data_scope == self.DATA_SCOPE_DEPT:
                conditions.append(
                    getattr(self.model_class, self.dept_attr) == dept_id
                    if has_dept_attr else false()
                )
            elif role.data_scope == self.DATA_SCOPE_DEPT_AND_CHILD:
                if has_dept_attr:
                    conditions.append(
                        getattr(self.model_class, self.dept_attr).in_(
                            select(SysDept.dept_id).where(
                                or_(
                                    SysDept.dept_id == dept_id,
                                    _find_in_set_compat(dept_id, SysDept.ancestors),
                                )
                            )
                        )
                    )
                else:
                    conditions.append(false())
            elif role.data_scope == self.DATA_SCOPE_SELF:
                conditions.append(
                    getattr(self.model_class, self.user_attr) == user_id
                    if has_user_attr else false()
                )
            else:
                conditions.append(false())

        # 去重
        seen = set()
        unique_conditions = []
        for c in conditions:
            h = str(c)
            if h not in seen:
                seen.add(h)
                unique_conditions.append(c)

        return or_(*unique_conditions) if unique_conditions else false()
