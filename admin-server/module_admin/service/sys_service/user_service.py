import io
import json
import math
import re
from datetime import datetime
from fastapi import Request, UploadFile
from sqlalchemy import select, true
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession
from typing import Any, List, Union
from config.constant import CommonConstant
from exceptions.exception import ServiceException
from module_admin.dao.sys_dao.user_dao import UserDao
from module_admin.dao.sys_dao.dept_dao import DeptDao
from module_admin.dao.jk_dao.jk_sjxs_dao import JkSjxsDao
from module_admin.entity.do.sys_do.user_do import SysUser, SysUserRole
from utils.user_events import fire_user_changed, UserChangedEvent
from module_admin.entity.vo.common_vo.common_vo import CrudResponseModel
from module_admin.entity.vo.sys_vo.post_vo import PostPageQueryModel
from module_admin.entity.vo.sys_vo.user_vo import (
    AddUserModel,
    CrudUserRoleModel,
    CurrentUserModel,
    DeleteUserModel,
    EditUserModel,
    ResetUserModel,
    SelectedRoleModel,
    UserDetailModel,
    UserIdModel,
    UserInfoModel,
    UserModel,
    UserPageQueryModel,
    UserPostModel,
    UserProfileModel,
    UserRoleModel,
    UserRoleQueryModel,
    UserRoleResponseModel,
)
from module_admin.entity.vo.sys_vo.dept_vo import DeptModel
from module_admin.service.sys_service.dept_service import DeptService
from module_admin.service.sys_service.post_service import PostService
from module_admin.service.sys_service.role_service import RoleService
from module_admin.service.sys_service.config_service import ConfigService
from utils.common_util import export_list2excel, get_excel_template, SqlalchemyUtil
from utils.page_util import PageResponseModel
from utils.pwd_util import PwdUtil

try:
    import pandas as pd

    _pandas_import_error = None
except Exception as e:
    pd = None
    _pandas_import_error = e

MOBILE_PHONE_PATTERN = re.compile(r'^1[3-9]\d{9}$')

# 用户初始默认密码（参数配置 sys.user.initPassword 未配置时的兜底值）
# 单个新增（自有/三方人员）与批量导入统一使用该值
DEFAULT_USER_INIT_PASSWORD = '112233'

# sys_user.work_order_no 为 varchar(100)，导入时超长直接判为错误行
WORK_ORDER_NO_MAX_LENGTH = 100


class UserService:
    """
    用户管理模块服务层
    """

    @staticmethod
    def _user_id_from_row_item(item):
        """从 ORM 对象或 dict 中安全提取 user_id"""
        if isinstance(item, dict):
            return item.get('user_id')
        return getattr(item, 'user_id', None)

    @classmethod
    async def get_user_list_services(
        cls, query_db: AsyncSession, query_object: UserPageQueryModel, data_scope_sql: str, is_page: bool = False
    ):
        """
        获取用户列表信息service

        :param query_db: orm对象
        :param query_object: 查询参数对象
        :param data_scope_sql: 数据权限对应的查询sql语句
        :param is_page: 是否开启分页
        :return: 用户列表信息对象
        """
        query_result = await UserDao.get_user_list(query_db, query_object, data_scope_sql, is_page)
        if is_page:
            # 批量查询角色：先收集本页所有 user_id，一次性获取全部角色
            user_ids = [cls._user_id_from_row_item(row[0]) for row in query_result.rows]
            role_map = await UserDao.get_roles_by_user_ids(query_db, user_ids)

            rows = []
            for row in query_result.rows:
                user_dict = {**SqlalchemyUtil.serialize_result(row[0]), 'dept': SqlalchemyUtil.serialize_result(row[1])}
                if user_dict['dept']:
                    user_dict['dept']['dept_name'] = (
                        user_dict['dept'].get('dept_full_name') or user_dict['dept']['dept_name']
                    )
                # 从批量结果中回填角色
                user_dict['roles'] = SqlalchemyUtil.serialize_result(
                    role_map.get(user_dict['user_id'], [])
                )
                rows.append(user_dict)

            user_list_result = PageResponseModel(
                **{
                    **query_result.model_dump(),
                    'rows': rows,
                }
            )
        else:
            user_list_result = []
            if query_result:
                user_ids = [cls._user_id_from_row_item(row[0]) for row in query_result]
                role_map = await UserDao.get_roles_by_user_ids(query_db, user_ids)
                for row in query_result:
                    user_dict = {
                        **SqlalchemyUtil.serialize_result(row[0]),
                        'dept': SqlalchemyUtil.serialize_result(row[1]),
                    }
                    if user_dict['dept']:
                        user_dict['dept']['dept_name'] = (
                            user_dict['dept'].get('dept_full_name') or user_dict['dept']['dept_name']
                        )
                    # 从批量结果中回填角色
                    user_dict['roles'] = SqlalchemyUtil.serialize_result(
                        role_map.get(user_dict['user_id'], [])
                    )
                    user_list_result.append(user_dict)

        return user_list_result

    @classmethod
    async def get_users_by_dept_path_services(
        cls, query_db: AsyncSession, dept_path: str, page_num: int = 1, page_size: int = 100
    ):
        """
        根据部门路径获取该部门及其子部门下的所有用户

        :param query_db: orm对象
        :param dept_path: 部门路径，如 "遂宁分公司/蓬溪分公司/集客部/高质量发展服务中心"
        :param page_num: 页码
        :param page_size: 每页条数
        :return: 用户列表信息对象
        """
        query_result = await UserDao.get_users_by_dept_path(query_db, dept_path, page_num, page_size)
        # 批量查询角色
        user_ids = [cls._user_id_from_row_item(row[0]) for row in query_result.rows]
        role_map = await UserDao.get_roles_by_user_ids(query_db, user_ids)

        rows = []
        for row in query_result.rows:
            user_dict = {**SqlalchemyUtil.serialize_result(row[0]), 'dept': SqlalchemyUtil.serialize_result(row[1])}
            if user_dict['dept']:
                user_dict['dept']['dept_name'] = (
                    user_dict['dept'].get('dept_full_name') or user_dict['dept']['dept_name']
                )
            # 从批量结果中回填角色
            user_dict['roles'] = SqlalchemyUtil.serialize_result(
                role_map.get(user_dict['user_id'], [])
            )
            rows.append(user_dict)

        user_list_result = PageResponseModel(
            **{
                **query_result.model_dump(),
                'rows': rows,
            }
        )

        return user_list_result

    @classmethod
    async def check_user_allowed_services(
        cls, query_db: AsyncSession, check_user: Union[UserModel, UserIdModel]
    ):
        """
        校验用户是否允许操作service

        :param query_db: orm对象
        :param check_user: 用户信息
        :return: 校验结果
        """
        preferred_roles, _ = await UserDao.get_preferred_user_role_info_by_user_id(query_db, check_user.user_id)
        if preferred_roles:
            check_user.admin = any(
                role.role_id == 1
                or str(getattr(role, 'role_key', '') or '').lower() == 'admin'
                or '超级管理员' in str(getattr(role, 'role_name', '') or '')
                for role in preferred_roles
            )
        if check_user.admin:
            raise ServiceException(message='不允许操作超级管理员用户')
        else:
            return CrudResponseModel(is_success=True, message='校验通过')

    @classmethod
    async def check_user_data_scope_services(cls, query_db: AsyncSession, user_id: int, data_scope_sql: str):
        """
        校验用户数据权限service

        :param query_db: orm对象
        :param user_id: 用户id
        :param data_scope_sql: 数据权限对应的查询sql语句
        :return: 校验结果
        """
        users = await UserDao.get_user_list(
            query_db, UserPageQueryModel(user_id=user_id), data_scope_sql, is_page=False
        )
        if users:
            return CrudResponseModel(is_success=True, message='校验通过')
        else:
            raise ServiceException(message='没有权限访问用户数据')

    @classmethod
    async def check_phonenumber_unique_services(
        cls, query_db: AsyncSession, page_object: Union[UserModel, AddUserModel, EditUserModel]
    ):
        """
        校验用户手机号是否唯一service

        :param query_db: orm对象
        :param page_object: 用户对象
        :return: 校验结果
        """
        user_id = -1 if page_object.user_id is None else page_object.user_id
        user = await UserDao.get_user_by_phonenumber(query_db, page_object.phonenumber)
        if user and user.user_id != user_id:
            return CommonConstant.NOT_UNIQUE
        return CommonConstant.UNIQUE

    @classmethod
    async def check_email_unique_services(cls, query_db: AsyncSession, page_object: UserModel):
        """
        校验用户邮箱是否唯一service

        :param query_db: orm对象
        :param page_object: 用户对象
        :return: 校验结果
        """
        user_id = -1 if page_object.user_id is None else page_object.user_id
        user = await UserDao.get_user_by_info(query_db, UserModel(email=page_object.email))
        if user and user.user_id != user_id:
            return CommonConstant.NOT_UNIQUE
        return CommonConstant.UNIQUE

    @staticmethod
    def _normalize_identity_field(value: object) -> str:
        if value is None:
            return ''
        return str(value).strip()

    @classmethod
    async def resolve_default_init_password_services(cls, redis) -> str:
        """
        统一的新用户默认初始密码：参数配置 sys.user.initPassword 优先，未配置时使用内置默认值。

        单个新增用户（自有/三方人员）与批量导入用户共用该入口，保证两条流程默认密码一致。
        """
        configured = await ConfigService.query_config_list_from_cache_services(redis, 'sys.user.initPassword')

        return (configured or '').strip() or DEFAULT_USER_INIT_PASSWORD

    @classmethod
    async def get_existing_user_by_account_or_phone_services(cls, query_db: AsyncSession, identity_value: str):
        normalized_identity = cls._normalize_identity_field(identity_value)
        if not normalized_identity:
            return None
        return await UserDao.get_user_by_phonenumber(query_db, normalized_identity)

    @classmethod
    async def validate_add_user_identity_services(
        cls, query_db: AsyncSession, phonenumber: object, exclude_user_id: int | None = None
    ) -> str | None:
        normalized_phone = cls._normalize_identity_field(phonenumber)

        if not normalized_phone:
            return '手机号码不能为空'
        if not MOBILE_PHONE_PATTERN.fullmatch(normalized_phone):
            return f'手机号码{normalized_phone}格式不正确'

        # WHY: 现网 sys_user 存在唯一索引 uk_sys_user_phonenumber（覆盖含停用/已删除的所有行），
        # 必须用不过滤 status/del_flag 的查询查重；若沿用"在用用户"查询，
        # 停用/已删除用户的手机号会漏过校验，INSERT 时撞唯一索引抛 IntegrityError → 接口 500。
        user_id = -1 if exclude_user_id is None else exclude_user_id
        existed_user = await UserDao.get_user_by_phonenumber_any(query_db, normalized_phone)
        if existed_user and existed_user.user_id != user_id:
            return f'手机号码{normalized_phone}已存在，不能重复创建'

        return None

    @classmethod
    async def add_user_services(cls, query_db: AsyncSession, page_object: AddUserModel):
        """
        新增用户信息service

        :param query_db: orm对象
        :param page_object: 新增用户对象
        :return: 新增用户校验结果
        """
        page_object.phonenumber = cls._normalize_identity_field(page_object.phonenumber) or None
        # 用户账号始终与手机号同步（列注释：用户账号（与手机号同步）），
        # 即使调用方传入空账号或与手机号不一致的账号，也以手机号为准。
        page_object.user_name = page_object.phonenumber
        identity_error = await cls.validate_add_user_identity_services(
            query_db, page_object.phonenumber
        )
        if identity_error:
            raise ServiceException(message=f'新增用户失败，{identity_error}')
        if not page_object.password:
            raise ServiceException(message='新增用户失败，密码不能为空')
        if page_object.dept_id:
            dept_info = await DeptDao.get_dept_by_id(query_db, page_object.dept_id)
            if dept_info:
                # WHY: dept_full_name 可能未被正确填充（老数据或手动导入），
                # 直接回退到 dept_name 会导致 sys_user.department 只存叶节点名
                # （如"凯旋服务中心"），前端 isMarketDepartment 过滤时找不到
                # "市场部"关键词而丢弃该用户。此时用祖先链重建完整路径。
                if dept_info.dept_full_name:
                    page_object.department = dept_info.dept_full_name
                else:
                    from module_admin.service.sys_service.dept_service import DeptService
                    page_object.department = await DeptService.get_dept_full_name_by_info(
                        query_db, dept_info.dept_name, dept_info.ancestors or ''
                    )

        if page_object.email and not await cls.check_email_unique_services(query_db, page_object):
            raise ServiceException(message=f'新增用户{page_object.phonenumber}失败，邮箱账号已存在')

        add_user = UserModel(**page_object.model_dump())
        try:
            add_result = await UserDao.add_user_dao(query_db, add_user)
            user_id = add_result.user_id
            if page_object.role_ids:
                for role in page_object.role_ids:
                    await UserDao.add_user_role_dao(query_db, UserRoleModel(user_id=user_id, role_id=role))
            if page_object.post_ids:
                for post in page_object.post_ids:
                    await UserDao.add_user_post_dao(query_db, UserPostModel(user_id=user_id, post_id=post))
            await query_db.commit()
            return CrudResponseModel(is_success=True, message='新增成功')
        except IntegrityError as e:
            # 并发竞态等场景下唯一索引兜底：转为明确的业务提示，避免 500"登录服务异常"
            await query_db.rollback()
            raise ServiceException(message=f'新增用户{page_object.phonenumber}失败，手机号已存在') from e
        except Exception as e:
            await query_db.rollback()
            raise e

    @classmethod
    async def edit_user_services(cls, query_db: AsyncSession, page_object: EditUserModel):
        """
        编辑用户信息service

        :param query_db: orm对象
        :param page_object: 编辑用户对象
        :return: 编辑用户校验结果
        """
        if page_object.dept_id:
            dept_info = await DeptDao.get_dept_by_id(query_db, page_object.dept_id)
            if dept_info:
                # WHY: dept_full_name 可能未被正确填充（老数据或手动导入），
                # 直接回退到 dept_name 会导致 sys_user.department 只存叶节点名
                # （如"凯旋服务中心"），前端 isMarketDepartment 过滤时找不到
                # "市场部"关键词而丢弃该用户。此时用祖先链重建完整路径。
                if dept_info.dept_full_name:
                    page_object.department = dept_info.dept_full_name
                else:
                    from module_admin.service.sys_service.dept_service import DeptService
                    page_object.department = await DeptService.get_dept_full_name_by_info(
                        query_db, dept_info.dept_name, dept_info.ancestors or ''
                    )
        edit_user = page_object.model_dump(exclude_unset=True, exclude={'admin'})
        if page_object.type != 'status' and page_object.type != 'avatar' and page_object.type != 'pwd':
            edit_user.pop('role_ids', None)
            edit_user.pop('post_ids', None)
            edit_user.pop('role', None)
            # 用户账号始终与手机号同步：手机号变更时必须一起更新 user_name，
            # 否则会出现 user_name（旧手机号）与 phonenumber（新手机号）不一致。
            if page_object.phonenumber:
                edit_user['user_name'] = page_object.phonenumber.strip()
        if page_object.type == 'status' or page_object.type == 'avatar' or page_object.type == 'pwd':
            edit_user.pop('type', None)
        # 管理员手动将账号恢复为「正常」时清除 lock_date（重置自动删除倒计时）
        if page_object.type == 'status' and page_object.status == '0':
            edit_user['lock_date'] = None
        user_info = await cls.user_detail_services(query_db, edit_user.get('user_id'))
        if user_info.data and user_info.data.user_id:
            old_phone = user_info.data.phonenumber
            # 变更前用户显示名称（与 build_submitter_snapshot 逻辑一致）
            old_display_name = cls._resolve_display_name(user_info.data)
            new_phone = (
                page_object.phonenumber.strip() if isinstance(page_object.phonenumber, str) else page_object.phonenumber
            )
            phone_changed = new_phone and new_phone != old_phone
            # 检测名称相关字段是否变更（nick_name / real_name / phonenumber）
            name_changed = False
            for name_field in ('nick_name', 'real_name', 'phonenumber'):
                if name_field in edit_user:
                    name_changed = True
                    break
            # 检测部门是否变更
            dept_changed = 'dept_id' in edit_user or 'department' in edit_user
            if page_object.type != 'status' and page_object.type != 'avatar' and page_object.type != 'pwd':
                if page_object.phonenumber and not await cls.check_phonenumber_unique_services(query_db, page_object):
                    raise ServiceException(message=f'修改用户{page_object.phonenumber}失败，手机号码已存在')
                elif page_object.email and not await cls.check_email_unique_services(query_db, page_object):
                    raise ServiceException(message=f'修改用户{page_object.phonenumber}失败，邮箱账号已存在')
            try:
                await UserDao.edit_user_dao(query_db, edit_user)
                if page_object.type != 'status' and page_object.type != 'avatar' and page_object.type != 'pwd':
                    await UserDao.delete_user_role_dao(query_db, UserRoleModel(user_id=page_object.user_id))
                    await UserDao.delete_user_post_dao(query_db, UserPostModel(user_id=page_object.user_id))
                    if page_object.role_ids:
                        for role in page_object.role_ids:
                            await UserDao.add_user_role_dao(
                                query_db, UserRoleModel(user_id=page_object.user_id, role_id=role)
                            )
                    if page_object.post_ids:
                        for post in page_object.post_ids:
                            await UserDao.add_user_post_dao(
                                query_db, UserPostModel(user_id=page_object.user_id, post_id=post)
                            )
                # 用户信息变更后通过事件总线通知各业务模块同步冗余字段
                if name_changed or phone_changed or dept_changed:
                    user_dept_info = await JkSjxsDao.get_user_dept_info(query_db, page_object.user_id)
                    if user_dept_info:
                        raw_name = user_dept_info.get('real_name') or user_dept_info.get('nick_name') or user_dept_info.get('phonenumber')
                        new_display_name = raw_name if raw_name and raw_name != '用户' else None
                        new_phone = user_dept_info.get('phonenumber') or None
                        dept_parts = await cls._resolve_dept_parts(query_db, user_dept_info) if dept_changed else []
                        await fire_user_changed(
                            query_db,
                            UserChangedEvent(
                                user_id=page_object.user_id,
                                old_display_name=old_display_name,
                                old_phone=old_phone,
                                new_display_name=new_display_name,
                                new_phone=new_phone,
                                name_changed=name_changed or phone_changed,
                                phone_changed=phone_changed,
                                dept_changed=dept_changed,
                                dept_l1=dept_parts[0] if len(dept_parts) > 0 else None,
                                dept_l2=dept_parts[1] if len(dept_parts) > 1 else None,
                                dept_l3=dept_parts[2] if len(dept_parts) > 2 else None,
                                dept_l4=dept_parts[3] if len(dept_parts) > 3 else None,
                            ),
                        )
                await query_db.commit()
                return CrudResponseModel(is_success=True, message='更新成功')
            except Exception as e:
                await query_db.rollback()
                raise e
        else:
            raise ServiceException(message='用户不存在')

    @classmethod
    async def delete_user_services(cls, query_db: AsyncSession, page_object: DeleteUserModel):
        """
        删除用户信息service

        :param query_db: orm对象
        :param page_object: 删除用户对象
        :return: 删除用户校验结果
        """
        user_ids = (page_object.user_ids or '').strip() if isinstance(page_object.user_ids, str) else ''
        if user_ids:
            try:
                if user_ids.startswith('[') and user_ids.endswith(']'):
                    parsed_ids = json.loads(user_ids)
                    if not isinstance(parsed_ids, list):
                        raise ValueError('user_ids is not a list')
                    user_id_list = [int(item) for item in parsed_ids if str(item).strip()]
                else:
                    user_id_list = [int(item) for item in user_ids.split(',') if item.strip()]
                user_id_list = list(dict.fromkeys(user_id_list))
            except Exception as e:
                raise ServiceException(message='传入用户id格式错误') from e
            try:
                for user_id in user_id_list:
                    await UserDao.delete_user_role_dao(query_db, UserRoleModel(user_id=user_id))
                    await UserDao.delete_user_post_dao(query_db, UserPostModel(user_id=user_id))
                    await UserDao.delete_user_dao(query_db, UserIdModel(user_id=user_id))
                await query_db.commit()
                return CrudResponseModel(is_success=True, message='删除成功')
            except Exception as e:
                await query_db.rollback()
                raise e
        else:
            raise ServiceException(message='传入用户id为空')

    @classmethod
    async def user_detail_services(cls, query_db: AsyncSession, user_id: Union[int, str]):
        """
        获取用户详细信息service

        :param query_db: orm对象
        :param user_id: 用户id
        :return: 用户id对应的信息
        """
        posts = await PostService.get_post_list_services(query_db, PostPageQueryModel(**{}), is_page=False)
        roles = await RoleService.get_role_select_option_services(query_db)
        if user_id != '':
            query_user = await UserDao.get_user_detail_by_id(query_db, user_id=user_id)
            post_ids = ','.join([str(row.post_id) for row in query_user.get('user_post_info')])
            post_ids_list = [row.post_id for row in query_user.get('user_post_info')]
            role_ids = ','.join([str(row.role_id) for row in query_user.get('user_role_info')])
            role_ids_list = [row.role_id for row in query_user.get('user_role_info')]

            dept_info = SqlalchemyUtil.serialize_result(query_user.get('user_dept_info'))
            if dept_info:
                dept_info['dept_name'] = dept_info.get('dept_full_name') or dept_info['dept_name']

            return UserDetailModel(
                data=UserInfoModel(
                    **SqlalchemyUtil.serialize_result(query_user.get('user_basic_info')),
                    post_ids=post_ids,
                    role_ids=role_ids,
                    dept=dept_info,
                    role=SqlalchemyUtil.serialize_result(query_user.get('user_role_info')),
                ),
                post_ids=post_ids_list,
                posts=posts,
                role_ids=role_ids_list,
                roles=roles,
            )

        return UserDetailModel(posts=posts, roles=roles)

    @classmethod
    async def user_profile_services(cls, query_db: AsyncSession, user_id: int):
        """
        获取用户个人详细信息service

        :param query_db: orm对象
        :param user_id: 用户id
        :return: 用户id对应的信息
        """
        admin_user = await UserDao.get_admin_user_detail_by_id(query_db, user_id=user_id)
        query_user = admin_user if admin_user.get('user_basic_info') else await UserDao.get_user_detail_by_id(
            query_db, user_id=user_id
        )
        user_basic_info = query_user.get('user_basic_info')
        if user_basic_info and getattr(user_basic_info, 'avatar', None):
            pass  # avatar URL already set from DB — no avatar_blob check needed
        post_ids = ','.join([str(row.post_id) for row in query_user.get('user_post_info')])
        post_group = ','.join([row.post_name for row in query_user.get('user_post_info')])
        role_ids = ','.join([str(row.role_id) for row in query_user.get('user_role_info')])
        role_group = ','.join([row.role_name for row in query_user.get('user_role_info')])

        dept_info = SqlalchemyUtil.serialize_result(query_user.get('user_dept_info'))
        if dept_info:
            dept_info['dept_name'] = dept_info.get('dept_full_name') or dept_info['dept_name']

        return UserProfileModel(
            data=UserInfoModel(
                **SqlalchemyUtil.serialize_result(user_basic_info),
                post_ids=post_ids,
                role_ids=role_ids,
                dept=dept_info,
                role=SqlalchemyUtil.serialize_result(query_user.get('user_role_info')),
                admin=True if admin_user.get('user_basic_info') else None,
            ),
            post_group=post_group,
            role_group=role_group,
        )

    @classmethod
    async def reset_user_services(cls, query_db: AsyncSession, page_object: ResetUserModel):
        """
        重置用户密码service

        :param query_db: orm对象
        :param page_object: 重置用户对象
        :return: 重置用户校验结果
        """
        reset_user = page_object.model_dump(exclude_unset=True, exclude={'admin'})
        is_admin_user = False
        admin_user = (await UserDao.get_admin_user_detail_by_id(query_db, user_id=page_object.user_id)).get(
            'user_basic_info'
        )
        if admin_user:
            is_admin_user = True
        if page_object.old_password:
            if is_admin_user:
                user = admin_user
            else:
                user = (await UserDao.get_user_detail_by_id(query_db, user_id=page_object.user_id)).get(
                    'user_basic_info'
                )
            if not user or not PwdUtil.verify_password(page_object.old_password, user.password):
                raise ServiceException(message='修改密码失败，旧密码错误')
            elif PwdUtil.verify_password(page_object.password, user.password):
                raise ServiceException(message='新密码不能与旧密码相同')
            else:
                del reset_user['old_password']
        try:
            reset_user['password'] = PwdUtil.get_password_hash(page_object.password)
            if is_admin_user:
                await UserDao.edit_admin_user_dao(query_db, reset_user)
            else:
                await UserDao.edit_user_dao(query_db, reset_user)
            await query_db.commit()
            return CrudResponseModel(is_success=True, message='重置成功')
        except Exception as e:
            await query_db.rollback()
            raise e

    @classmethod
    async def batch_import_user_services(
        cls,
        request: Request,
        query_db: AsyncSession,
        file: UploadFile,
        update_support: bool,
        current_user: CurrentUserModel,
        user_data_scope_sql: str,
        dept_data_scope_sql: str,
        import_task=None,
    ):
        """
        批量导入用户service

        :param request: Request对象
        :param query_db: orm对象
        :param file: 用户导入文件对象
        :param update_support: 用户存在时是否更新
        :param current_user: 当前用户对象
        :param user_data_scope_sql: 用户数据权限sql
        :param dept_data_scope_sql: 部门数据权限sql
        :param import_task: 可选，ImportTask 对象用于进度上报
        :return: 批量导入用户结果
        """
        header_dict = {
            '用户账号': 'phonenumber',
            '用户昵称': 'nick_name',
            '真实姓名': 'real_name',
            '人员工号': 'work_order_no',
            '性别': 'sex',
            '用户角色': 'role_names',
            '部门': 'dept_full_name',
            '职位类型': 'post_type',
            '用工类型': 'work_type',
            '手机号码': 'phonenumber',
            '邮箱': 'email',
        }
        global pd, _pandas_import_error
        if pd is None:
            try:
                import importlib

                pd = importlib.import_module('pandas')
                _pandas_import_error = None
            except Exception as e:
                _pandas_import_error = e
        contents = await file.read()
        records: list[dict] | None = None
        pandas_read_error: Exception | None = None
        if pd is not None:
            try:
                # usecols 只读需要的列，避免 Excel 16383 空列拖慢解析
                # 智能检测：先读前2行判断第二行是否为模板示例行（第一列非11位数字则为示例行）
                # WHY: usecols 用 callable 而不是列名列表——旧模板可能缺少「人员工号」列，
                # 传列名列表时 pandas 会直接抛 ValueError，导致所有旧模板都降级到较慢的
                # 流式分支；callable 只挑选文件中实际存在的列，旧模板继续走快路径。
                header_keys = set(header_dict.keys())
                df_all = pd.read_excel(
                    io.BytesIO(contents), usecols=lambda column: str(column).strip() in header_keys
                )
                skip_row_indices = []
                if len(df_all) > 0:
                    first_col = list(header_dict.keys())[0]  # '用户账号'
                    row1_val = str(df_all.iloc[0, 0]) if not df_all.empty else ''
                    # 如果第一行数据不是11位数字手机号，判定为模板示例行，需要跳过
                    if not re.match(r'^\d{11}$', row1_val.strip()):
                        skip_row_indices = [1]  # pandas 0-indexed，跳过第1行（示例行）
                        df = df_all.iloc[1:]  # 去除示例行
                    else:
                        df = df_all  # 第二行就是真实数据，不跳过
                else:
                    df = df_all
                df.rename(columns=header_dict, inplace=True)
                records = df.to_dict(orient='records')
            except Exception as e:
                pandas_read_error = e
                records = None

        if records is None:
            try:
                from openpyxl import load_workbook
            except Exception as e:
                if _pandas_import_error is not None:
                    raise ServiceException(message=f'解析Excel失败：pandas导入异常：{_pandas_import_error}') from e
                if pandas_read_error is not None:
                    raise ServiceException(message=f'解析Excel失败：{pandas_read_error}') from e
                raise ServiceException(message=f'解析Excel失败：{e}') from e

            # 流式解析：只提取表头对应的前 N 列，跳过 Excel 中每行上万个空cell，避免 XML 解析超时
            import zipfile
            from xml.etree import ElementTree as ET

            _NS = '{http://schemas.openxmlformats.org/spreadsheetml/2006/main}'
            _COL_LETTERS = [chr(ord('A') + i) for i in range(len(header_dict))]  # ['A','B',...,'J']
            _COL_SET = set(_COL_LETTERS)

            with zipfile.ZipFile(io.BytesIO(contents), 'r') as zf:
                # 1) 读取共享字符串表
                shared_strings: list[str] = []
                if 'xl/sharedStrings.xml' in zf.namelist():
                    ss_tree = ET.parse(zf.open('xl/sharedStrings.xml'))
                    for si in ss_tree.getroot().iter(f'{_NS}si'):
                        texts = [t.text or '' for t in si.iter(f'{_NS}t')]
                        shared_strings.append(''.join(texts))

                # 2) 流式遍历 sheet1 的行，只提取前10列
                sheet_name = None
                for name in zf.namelist():
                    if name.startswith('xl/worksheets/sheet') and name.endswith('.xml'):
                        sheet_name = name
                        break
                if sheet_name is None:
                    raise ServiceException(message='解析Excel失败：找不到工作表')

                rows: list[tuple] = []
                current_cells: dict[str, str] = {}

                for event, elem in ET.iterparse(zf.open(sheet_name), events=('start', 'end')):
                    tag = elem.tag.replace(_NS, '')
                    if event == 'start' and tag == 'row':
                        current_cells = {}
                    elif event == 'end' and tag == 'c':
                        ref = elem.get('r', '')
                        col_letter = ''.join(ch for ch in ref if ch.isalpha())
                        if col_letter in _COL_SET:
                            cell_type = elem.get('t', '')
                            v_elem = elem.find(f'{_NS}v')
                            val = v_elem.text if v_elem is not None else ''
                            if cell_type == 's' and val and val.isdigit():
                                idx = int(val)
                                val = shared_strings[idx] if idx < len(shared_strings) else ''
                            elif cell_type == 'inlineStr':
                                # WHY: 部分工具（openpyxl/脚本）导出的 xlsx 不写
                                # sharedStrings.xml，而是把文本内联在 <is><t> 里，
                                # 不处理会导致整行读成空值、导入 0 条。
                                is_elem = elem.find(f'{_NS}is')
                                if is_elem is not None:
                                    val = ''.join(t.text or '' for t in is_elem.iter(f'{_NS}t'))
                            current_cells[col_letter] = val
                        elem.clear()  # cell 处理完后立即释放内存
                    elif event == 'end' and tag == 'row':
                        row_tuple = tuple(current_cells.get(c, '') for c in _COL_LETTERS)
                        rows.append(row_tuple)
                        current_cells = {}
                        elem.clear()  # row 处理完后释放

            if not rows:
                raise ServiceException(message='解析Excel失败：文件内容为空')

            raw_headers = [str(h).strip() if h else '' for h in rows[0]]
            headers = [header_dict.get(h, h) for h in raw_headers]
            # 智能检测 rows[1] 是模板示例行还是真实数据行
            # 如果第一列是11位数字手机号 → 真实数据，从 rows[1] 开始读
            # 否则 → 示例行，从 rows[2] 开始读
            data_start = 2  # 默认 rows[0]=表头, rows[1]=示例行
            if len(rows) > 1:
                row1_first_cell = str(rows[1][0]).strip()
                if re.match(r'^\d{11}$', row1_first_cell):
                    data_start = 1  # rows[1] 是真实数据行
            records = []
            for row_values in rows[data_start:]:
                row_dict = {headers[i]: row_values[i] for i in range(min(len(headers), len(row_values))) if headers[i]}
                if any(v is not None and str(v).strip() != '' for v in row_dict.values()):
                    records.append(row_dict)

        await file.close()
        add_error_result = []
        count = 0
        # 导入以手机号区分「新增」与「更新已有用户」，两者都算成功，分开统计便于核对
        created_count = 0
        updated_count = 0

        if import_task is not None:
            import_task.total = len(records)

        def normalize_excel_cell(value: object) -> str:
            if value is None:
                return ''
            if pd is not None and pd.isna(value):
                return ''
            if isinstance(value, float) and math.isnan(value):
                return ''
            text = str(value).strip()
            if text.endswith('.0') and text.replace('.0', '').isdigit():
                text = text[:-2]
            # 清理特殊 Unicode 空格字符（\u2006 等），避免校验失败
            import unicodedata
            text = ''.join(c for c in text if unicodedata.category(c) != 'Zs')
            return text

        def normalize_dept_path(text: str) -> str:
            if not text:
                return ''
            normalized = text.strip().replace('／', '/').replace('\\', '/')
            parts = [p.strip() for p in re.split(r'\s*/\s*|\s*>\s*|\s*＞\s*|\s*-\s*', normalized) if p.strip()]
            return ' / '.join(parts)

        def normalize_import_sex(value: str, row_index: int) -> str | None:
            if not value:
                return None
            normalized = value.strip()
            # WHY: 历史代码里前后端对 sex 编码展示存在差异，这里优先兼容中文模板值，
            # 同时兼容少量存量 Excel 直接填写数字编码，避免用户按旧模板导入时报错。
            sex_mapping = {
                '男': '0',
                '女': '1',
                '未知': '2',
                '未填写': '2',
                '0': '0',
                '1': '1',
                '2': '2',
            }
            if normalized in sex_mapping:
                return sex_mapping[normalized]
            add_error_result.append(f'{row_index}.性别{value}不合法，请填写男、女、未知')
            return '__INVALID__'

        def normalize_import_work_type(value: str, row_index: int) -> str | None:
            if not value:
                return '0'
            normalized = value.strip()
            work_type_mapping = {
                '自有人员': '0',
                '自有': '0',
                '自营': '0',
                '0': '0',
                '三方人员': '1',
                '三方': '1',
                '外包': '1',
                '1': '1',
            }
            if normalized in work_type_mapping:
                return work_type_mapping[normalized]
            add_error_result.append(f'{row_index}.用工类型{value}不合法，请填写自有人员或三方人员')
            return '__INVALID__'

        all_depts = await DeptDao.get_dept_list(query_db, DeptModel(status='0'), true())
        dept_full_name_map: dict[int, str] = {}
        dept_full_name_to_ids: dict[str, list[int]] = {}
        dept_name_to_ids: dict[str, list[int]] = {}
        dept_normalized_full_names: dict[int, str] = {}
        dept_by_parent_name: dict[tuple[int, str], int] = {}
        dept_ancestors: dict[int, str] = {}  # 预存 ancestors，避免 auto-create 时额外 DB 查询
        for d in all_depts:
            dept_id = int(d.dept_id)
            dept_name = (d.dept_name or '').strip()
            parent_id = int(d.parent_id) if d.parent_id is not None else 0
            if dept_name:
                dept_by_parent_name[(parent_id, dept_name)] = dept_id
            dept_ancestors[dept_id] = (d.ancestors or '').strip()
            full_name = d.dept_full_name
            if not full_name:
                continue
            dept_full_name_map[dept_id] = str(full_name)
            normalized_full_name = normalize_dept_path(str(full_name))
            dept_normalized_full_names[dept_id] = normalized_full_name
            dept_full_name_to_ids.setdefault(normalized_full_name, []).append(dept_id)
            dept_name = normalized_full_name.split(' / ')[-1].strip()
            dept_name_to_ids.setdefault(dept_name, []).append(dept_id)

        role_list = await RoleService.get_role_select_option_services(query_db)
        role_name_to_id = {
            str(r.get('role_name')).strip(): int(r.get('role_id')) for r in role_list if r.get('role_name')
        }
        init_password = await cls.resolve_default_init_password_services(request.app.state.redis)

        try:
            # 批量预查所有导入用户是否已存在，避免逐条 SELECT 导致超时
            import_phones: set[str] = set()
            for row in records:
                un = cls._normalize_identity_field(normalize_excel_cell(row.get('phonenumber')))
                if un:
                    import_phones.add(un)

            # 复合键匹配：(phonenumber, dept_id) → 用户对象
            existing_users_by_key: dict[tuple, Any] = {}
            # 用于跨部门冲突检测：phonenumber → 已占用的 dept_id 列表
            existing_user_depts: dict[str, set[int]] = {}
            # 用于跨部门更新：phonenumber → 用户对象（按 phonenumber 直接索引）
            existing_users_by_phone: dict[str, Any] = {}
            if import_phones:
                phone_list = list(import_phones)
                # 预查询包含已软删除的用户（del_flag='2'），避免 INSERT 时
                # 触发数据库 phonenumber 唯一索引冲突
                for u in (await query_db.execute(
                    select(SysUser).where(SysUser.del_flag.in_(['0', '2']), SysUser.phonenumber.in_(phone_list))
                )).scalars().all():
                    key = (u.phonenumber, int(u.dept_id) if u.dept_id is not None else 0)
                    existing_users_by_key[key] = u
                    existing_user_depts.setdefault(u.phonenumber, set()).add(
                        int(u.dept_id) if u.dept_id is not None else 0
                    )
                    # 按 phonenumber 直接索引（phonenumber 有唯一约束，同名只可能一条记录）
                    existing_users_by_phone[str(u.phonenumber)] = u

            seen_keys: set[tuple] = set()  # (phonenumber, dept_id) 去重
            pending_new_users: list[tuple] = []  # 批量收集新用户，最后统一 flush
            for row in records:
                count = count + 1
                if import_task is not None:
                    import_task.processed = count
                phonenumber = cls._normalize_identity_field(normalize_excel_cell(row.get('phonenumber')))
                nick_name_raw = normalize_excel_cell(row.get('nick_name'))
                real_name = normalize_excel_cell(row.get('real_name'))
                work_order_no = normalize_excel_cell(row.get('work_order_no'))
                sex_raw = normalize_excel_cell(row.get('sex'))
                email = normalize_excel_cell(row.get('email'))
                excel_phone = cls._normalize_identity_field(normalize_excel_cell(row.get('phonenumber')))
                dept_full_name = normalize_excel_cell(row.get('dept_full_name'))
                role_names = normalize_excel_cell(row.get('role_names'))
                post_type = normalize_excel_cell(row.get('post_type'))
                work_type = normalize_import_work_type(normalize_excel_cell(row.get('work_type')), count)
                if work_type == '__INVALID__':
                    continue

                if not phonenumber:
                    add_error_result.append(f'{count}.手机号码不能为空')
                    continue
                if not excel_phone:
                    add_error_result.append(f'{count}.手机号码不能为空')
                    continue
                if not MOBILE_PHONE_PATTERN.fullmatch(excel_phone):
                    add_error_result.append(f'{count}.手机号码{excel_phone}格式不正确')
                    continue
                if phonenumber != excel_phone:
                    add_error_result.append(f'{count}.用户账号必须与手机号码一致，请填写为{excel_phone}')
                    continue
                if len(work_order_no) > WORK_ORDER_NO_MAX_LENGTH:
                    add_error_result.append(f'{count}.人员工号不能超过{WORK_ORDER_NO_MAX_LENGTH}个字符')
                    continue

                # 每轮循环重置 dept_id
                dept_id = None

                if (phonenumber, dept_id or 0) in seen_keys:
                    add_error_result.append(f'{count}.用户账号{phonenumber}在部门{dept_full_name}中重复')
                    continue

                seen_keys.add((phonenumber, dept_id or 0))

                sex = normalize_import_sex(sex_raw, count)
                if sex == '__INVALID__':
                    continue

                dept_id = None
                department_name = ''
                if dept_full_name:
                    # 按 "/" 分割路径，逐级查找/创建，不做任何模糊匹配
                    segments = [s.strip() for s in normalize_dept_path(dept_full_name).split(' / ') if s.strip()]
                    if not segments:
                        add_error_result.append(f'{count}.部门{dept_full_name}不能为空')
                        continue
                    current_parent_id = 0
                    for i, seg in enumerate(segments):
                        key = (current_parent_id, seg)
                        if key in dept_by_parent_name:
                            current_parent_id = dept_by_parent_name[key]
                        else:
                            # 该级部门不存在，自动创建
                            parent_ancestors = dept_ancestors.get(current_parent_id, '0') if current_parent_id != 0 else '0'
                            ancestors = f'{parent_ancestors},{current_parent_id}' if current_parent_id != 0 else '0'
                            current_full = ' / '.join(segments[:i + 1])
                            new_dept = DeptModel(
                                parent_id=current_parent_id,
                                dept_name=seg,
                                order_num=0,
                                status='0',
                                del_flag='0',
                                ancestors=ancestors,
                                dept_full_name=current_full,
                                create_by=current_user.user.phonenumber,
                                create_time=datetime.now(),
                                update_by=current_user.user.phonenumber,
                                update_time=datetime.now(),
                            )
                            db_dept = await DeptDao.add_dept_dao(query_db, new_dept)
                            current_parent_id = int(db_dept.dept_id)
                            # 更新映射表，后续记录可直接复用
                            dept_ancestors[current_parent_id] = ancestors
                            dept_by_parent_name[key] = current_parent_id
                            dept_full_name_map[current_parent_id] = current_full
                            norm = normalize_dept_path(current_full)
                            dept_normalized_full_names[current_parent_id] = norm
                            dept_full_name_to_ids.setdefault(norm, []).append(current_parent_id)
                            leaf_n = norm.split(' / ')[-1].strip()
                            dept_name_to_ids.setdefault(leaf_n, []).append(current_parent_id)
                    dept_id = current_parent_id
                    department_name = dept_full_name_map.get(int(dept_id), '') or normalize_dept_path(dept_full_name)

                role_id_list: list[int] = []
                if role_names:
                    normalized = role_names.replace('，', ',').replace('、', ',').replace(';', ',').replace('；', ',')
                    items = [i.strip() for i in re.split(r',+', normalized) if i and i.strip()]
                    unknown_roles = [n for n in items if n not in role_name_to_id]
                    if unknown_roles:
                        add_error_result.append(f'{count}.用户角色{",".join(unknown_roles)}不存在')
                        continue
                    role_id_list = [role_name_to_id[n] for n in items]


                add_user = UserModel(
                dept_id=dept_id,
                password=PwdUtil.get_password_hash(init_password),
                nick_name=nick_name_raw or phonenumber,
                real_name=real_name or None,
                sex=sex,
                email=email or None,
                phonenumber=phonenumber or None,
                user_name=phonenumber or None,
                status='0',
                department=department_name or None,
                post_type=post_type or None,
                work_type=work_type,
                work_order_no=work_order_no or None,
                create_by=current_user.user.phonenumber,
                create_time=datetime.now(),
                update_by=current_user.user.phonenumber,
                update_time=datetime.now(),
                )
                # 复合键匹配：(phonenumber, dept_id) 查找已存在用户
                match_key = (phonenumber, dept_id or 0)
                user_info = existing_users_by_key.get(match_key)
                identity_error = None

                if user_info:
                    # 同手机号 + 同部门 → 更新
                    if not update_support:
                        identity_error = f'手机号码{phonenumber}在部门{dept_full_name}已存在，不能重复创建'
                elif phonenumber in existing_user_depts:
                    # 同手机号 + 不同部门
                    if update_support:
                        # 开启更新支持：直接将用户部门迁移到导入文件指定的部门
                        user_info = existing_users_by_phone.get(phonenumber)
                        if user_info is None:
                            identity_error = f'手机号码{phonenumber}已存在于其他部门，但无法定位到具体用户记录'
                    else:
                        # 未开启更新支持：跳过（不覆盖、不新建）
                        other_dept_ids = existing_user_depts[phonenumber]
                        identity_error = f'手机号码{phonenumber}已存在于其他部门(dept_id={other_dept_ids})，跳过'
                # else: 完全不存在 → 新建

                if identity_error:
                    add_error_result.append(f'{count}.{identity_error}')
                    continue

                if user_info:
                    if update_support:
                        edit_user = {
                            'user_id': user_info.user_id,
                            'del_flag': '0',
                            'status': '0',
                            'update_by': current_user.user.phonenumber,
                            'update_time': datetime.now(),
                        }
                        if dept_full_name:
                            edit_user.update({'dept_id': dept_id, 'department': department_name or None})
                        if nick_name_raw:
                            edit_user.update({'nick_name': nick_name_raw})
                        if real_name:
                            edit_user.update({'real_name': real_name})
                        if sex is not None:
                            edit_user.update({'sex': sex})
                        if email:
                            edit_user.update({'email': email})
                        if phonenumber:
                            edit_user.update({'phonenumber': phonenumber, 'user_name': phonenumber})
                        if post_type:
                            edit_user.update({'post_type': post_type})
                        if work_type is not None:
                            edit_user.update({'work_type': work_type})
                        # 人员工号留空表示「不修改」，避免把已有工号清空
                        if work_order_no:
                            edit_user.update({'work_order_no': work_order_no})

                        # 逐行容错：单行校验失败（超管不可改、超出数据权限等）只跳过该行，
                        # 不能让整批导入中断回滚——用户「导出→改→导入」时通常会包含超管行。
                        try:
                            edit_user_model = UserModel(**edit_user)
                            edit_user_model.validate_fields()
                            await cls.check_user_allowed_services(query_db, edit_user_model)
                            if not current_user.user.admin:
                                await cls.check_user_data_scope_services(
                                    query_db, edit_user_model.user_id, user_data_scope_sql
                                )
                                if dept_full_name and edit_user_model.dept_id is not None:
                                    await DeptService.check_dept_data_scope_services(
                                        query_db, edit_user_model.dept_id, dept_data_scope_sql
                                    )
                        except Exception as row_error:
                            row_message = getattr(row_error, 'message', None) or str(row_error)
                            add_error_result.append(f'{count}.{row_message}')
                            continue
                        await UserDao.edit_user_dao(query_db, edit_user)
                        updated_count += 1
                        if role_names:
                            await UserDao.delete_user_role_dao(query_db, UserRoleModel(user_id=user_info.user_id))
                            for role_id in role_id_list:
                                await UserDao.add_user_role_dao(
                                    query_db, UserRoleModel(user_id=user_info.user_id, role_id=role_id)
                                )
                else:
                    # 逐行容错：单行校验失败只跳过该行，不中断整批导入
                    try:
                        add_user.validate_fields()
                        if not current_user.user.admin:
                            if add_user.dept_id is not None:
                                await DeptService.check_dept_data_scope_services(
                                    query_db, add_user.dept_id, dept_data_scope_sql
                                )
                    except Exception as row_error:
                        row_message = getattr(row_error, 'message', None) or str(row_error)
                        add_error_result.append(f'{count}.{row_message}')
                        continue
                    # 批量模式：先加入 session，不逐条 flush，最后统一 flush 并创建角色
                    db_user = SysUser(**add_user.model_dump(exclude={'admin'}))
                    query_db.add(db_user)
                    created_count += 1
                    pending_new_users.append((db_user, role_id_list))

            if pending_new_users:
                await query_db.flush()
                for db_user, role_id_list in pending_new_users:
                    for role_id in role_id_list:
                            query_db.add(SysUserRole(user_id=db_user.user_id, role_id=role_id))
            await query_db.commit()
            total = count
            success = total - len(add_error_result)
            if update_support:
                summary = (
                    f'导入完成：总计{total}条，成功{success}条'
                    f'（新增{created_count}条，更新{updated_count}条），跳过{len(add_error_result)}条。'
                )
            else:
                summary = f'导入完成：总计{total}条，成功{success}条，跳过{len(add_error_result)}条。'
            if add_error_result:
                # 分类统计错误原因
                error_categories: dict[str, int] = {}
                for err in add_error_result:
                    # 提取错误类型（去掉行号前缀）
                    msg = err.split('.', 1)[-1].strip() if '.' in err else err
                    # 简化分类
                    if '用户账号' in msg and '已存在于其他部门' in msg:
                        cat = '跨部门冲突(跳过)'
                    elif '用户账号' in msg and '已存在' in msg:
                        cat = '用户已存在'
                    elif '用户账号必须与手机号码一致' in msg:
                        cat = '账号与手机号不一致'
                    elif '手机号码' in msg and '格式不正确' in msg:
                        cat = '手机号格式错误'
                    elif '部门' in msg and ('不存在' in msg or '不唯一' in msg):
                        cat = '部门匹配失败'
                    elif '部门' in msg and '重名' in msg:
                        cat = '部门路径重名'
                    elif '部门' in msg and '匹配到多个' in msg:
                        cat = '部门路径歧义'
                    elif '用户角色' in msg and '不存在' in msg:
                        cat = '角色不存在'
                    elif '用工类型' in msg:
                        cat = '用工类型不合法'
                    elif '性别' in msg:
                        cat = '性别格式错误'
                    elif '用户账号' in msg and '重复' in msg:
                        cat = '导入文件内账号重复'
                    elif '手机号码' in msg and '重复' in msg:
                        cat = '导入文件内手机号重复'
                    elif '用户账号' in msg and '不能为空' in msg:
                        cat = '账号为空'
                    elif '手机号码' in msg and '不能为空' in msg:
                        cat = '手机号为空'
                    elif '超级管理员' in msg:
                        # 用户「导出→改→导入」的表里通常带超管行，这里单独归类便于辨认
                        cat = '超管不可修改(跳过)'
                    elif '没有权限访问' in msg:
                        cat = '超出数据权限(跳过)'
                    else:
                        cat = '其他错误'
                    error_categories[cat] = error_categories.get(cat, 0) + 1

                cat_summary = '；'.join(f'{k}{v}条' for k, v in error_categories.items())
                summary = f'{summary}\n跳过原因：{cat_summary}'
                # 附加前20条详细错误
                detail_lines = add_error_result[:20]
                if len(add_error_result) > 20:
                    detail_lines.append(f'... 还有{len(add_error_result) - 20}条错误')
                summary = f'{summary}\n详细信息：\n' + '\n'.join(detail_lines)
            return CrudResponseModel(is_success=True, message=summary)
        except Exception as e:
            await query_db.rollback()
            raise e

    @staticmethod
    async def get_user_import_template_services():
        """
        获取用户导入模板service

        :return: 用户导入模板excel的二进制数据
        """
        header_list = ['用户账号', '用户昵称', '真实姓名', '人员工号', '性别', '用户角色', '部门', '职位类型', '用工类型', '手机号码', '邮箱']
        selector_header_list = ['性别']
        option_list = [{'性别': ['男', '女', '未知']}]
        sample_row = [
            '13800000000',
            '张三',
            '张三',
            'GD20260920001',
            '男',
            '普通用户',
            '遂宁分公司 / 船山分公司 / 集客部',
            '客户经理',
            '自有人员',
            '13800000000',
            'zhangsan@example.com',
        ]
        binary_data = get_excel_template(
            header_list=header_list, selector_header_list=selector_header_list, option_list=option_list,
            sample_row=sample_row
        )

        return binary_data

    @staticmethod
    async def export_user_list_services(user_list: List):
        """
        导出用户信息service

        :param user_list: 用户信息列表
        :return: 用户信息对应excel的二进制数据
        """
        # 创建一个映射字典，将英文键映射到中文键
        # 注意：字典顺序即导出列的先后顺序（下方按本顺序构造每行），不要随意调换。
        mapping_dict = {
            'user_id': '用户编号',
            'nick_name': '用户昵称',
            'work_order_no': '人员工号',
            'dept_l1': '一级归属',
            'dept_l2': '二级归属',
            'dept_l3': '三级归属',
            'dept_l4': '四级归属',
            'email': '邮箱地址',
            'phonenumber': '手机号码',
            'sex': '性别',
            'work_type': '用工类型',
            'post_type': '职位类型',
            'status': '状态',
            'create_by': '创建者',
            'create_time': '创建时间',
            'update_by': '更新者',
            'update_time': '更新时间',
            'remark': '备注',
        }

        data = user_list

        for item in data:
            if item.get('status') == '0':
                item['status'] = '正常'
            else:
                item['status'] = '停用'
            if item.get('sex') == '0':
                item['sex'] = '男'
            elif item.get('sex') == '1':
                item['sex'] = '女'
            else:
                item['sex'] = '未知'
            if item.get('work_type') == '1':
                item['work_type'] = '三方人员'
            else:
                item['work_type'] = '自有人员'
            # 从部门全名中解析各级归属（如 "遂宁分公司 / 蓬溪分公司 / 集客部 / 校园服务中心"）
            dept_full_name = ''
            if item.get('dept'):
                dept_full_name = (
                    item.get('dept', {}).get('dept_full_name') or item.get('dept', {}).get('dept_name') or ''
                )
            # 按 " / " 分割部门路径，填充各级归属
            dept_parts = [p.strip() for p in dept_full_name.split('/') if p.strip()] if dept_full_name else []
            item['dept_l1'] = dept_parts[0] if len(dept_parts) > 0 else ''
            item['dept_l2'] = dept_parts[1] if len(dept_parts) > 1 else ''
            item['dept_l3'] = dept_parts[2] if len(dept_parts) > 2 else ''
            item['dept_l4'] = dept_parts[3] if len(dept_parts) > 3 else ''

        # 按 mapping_dict 的顺序逐行构造，保证导出列顺序稳定且与映射表一致
        # （旧实现依赖 ORM 序列化的键顺序，会用工类型等列落到备注之后，顺序不可控）
        new_data = [
            {header: item.get(key) for key, header in mapping_dict.items()} for item in data
        ]
        binary_data = export_list2excel(new_data)

        return binary_data

    @classmethod
    async def get_user_role_allocated_list_services(cls, query_db: AsyncSession, page_object: UserRoleQueryModel):
        """
        根据用户id获取已分配角色列表

        :param query_db: orm对象
        :param page_object: 用户关联角色对象
        :return: 已分配角色列表
        """
        query_user = await UserDao.get_user_detail_by_id(query_db, page_object.user_id)
        post_ids = ','.join([str(row.post_id) for row in query_user.get('user_post_info')])
        role_ids = ','.join([str(row.role_id) for row in query_user.get('user_role_info')])
        dept_info = SqlalchemyUtil.serialize_result(query_user.get('user_dept_info'))
        if dept_info:
            dept_info['dept_name'] = dept_info.get('dept_full_name') or dept_info['dept_name']
        user = UserInfoModel(
            **SqlalchemyUtil.serialize_result(query_user.get('user_basic_info')),
            post_ids=post_ids,
            role_ids=role_ids,
            dept=dept_info,
            role=SqlalchemyUtil.serialize_result(query_user.get('user_role_info')),
        )
        query_role_list = [
            SelectedRoleModel(**row) for row in await RoleService.get_role_select_option_services(query_db)
        ]
        for model_a in query_role_list:
            for model_b in user.role:
                if model_a.role_id == model_b.role_id:
                    model_a.flag = True
        result = UserRoleResponseModel(roles=query_role_list, user=user)

        return result

    @classmethod
    async def add_user_role_services(cls, query_db: AsyncSession, page_object: CrudUserRoleModel):
        """
        新增用户关联角色信息service

        :param query_db: orm对象
        :param page_object: 新增用户关联角色对象
        :return: 新增用户关联角色校验结果
        """
        if page_object.user_id and page_object.role_ids:
            role_id_list = page_object.role_ids.split(',')
            try:
                await UserDao.delete_user_role_by_user_and_role_dao(
                    query_db, UserRoleModel(user_id=page_object.user_id)
                )
                for role_id in role_id_list:
                    await UserDao.add_user_role_dao(
                        query_db, UserRoleModel(user_id=page_object.user_id, role_id=role_id)
                    )
                await query_db.commit()
                return CrudResponseModel(is_success=True, message='分配成功')
            except Exception as e:
                await query_db.rollback()
                raise e
        elif page_object.user_id and not page_object.role_ids:
            try:
                await UserDao.delete_user_role_by_user_and_role_dao(
                    query_db, UserRoleModel(user_id=page_object.user_id)
                )
                await query_db.commit()
                return CrudResponseModel(is_success=True, message='分配成功')
            except Exception as e:
                await query_db.rollback()
                raise e
        elif page_object.user_ids and page_object.role_id:
            user_id_list = page_object.user_ids.split(',')
            try:
                for user_id in user_id_list:
                    user_role = await cls.detail_user_role_services(
                        query_db, UserRoleModel(user_id=user_id, role_id=page_object.role_id)
                    )
                    if user_role:
                        continue
                    else:
                        await UserDao.add_user_role_dao(
                            query_db, UserRoleModel(user_id=user_id, role_id=page_object.role_id)
                        )
                await query_db.commit()
                return CrudResponseModel(is_success=True, message='新增成功')
            except Exception as e:
                await query_db.rollback()
                raise e
        else:
            raise ServiceException(message='不满足新增条件')

    @classmethod
    async def delete_user_role_services(cls, query_db: AsyncSession, page_object: CrudUserRoleModel):
        """
        删除用户关联角色信息service

        :param query_db: orm对象
        :param page_object: 删除用户关联角色对象
        :return: 删除用户关联角色校验结果
        """
        if (page_object.user_id and page_object.role_id) or (page_object.user_ids and page_object.role_id):
            if page_object.user_id and page_object.role_id:
                try:
                    await UserDao.delete_user_role_by_user_and_role_dao(
                        query_db, UserRoleModel(user_id=page_object.user_id, role_id=page_object.role_id)
                    )
                    await query_db.commit()
                    return CrudResponseModel(is_success=True, message='删除成功')
                except Exception as e:
                    await query_db.rollback()
                    raise e
            elif page_object.user_ids and page_object.role_id:
                user_id_list = page_object.user_ids.split(',')
                try:
                    for user_id in user_id_list:
                        await UserDao.delete_user_role_by_user_and_role_dao(
                            query_db, UserRoleModel(user_id=user_id, role_id=page_object.role_id)
                        )
                    await query_db.commit()
                    return CrudResponseModel(is_success=True, message='删除成功')
                except Exception as e:
                    await query_db.rollback()
                    raise e
            else:
                raise ServiceException(message='不满足删除条件')
        else:
            raise ServiceException(message='传入用户角色关联信息为空')

    @classmethod
    async def detail_user_role_services(cls, query_db: AsyncSession, page_object: UserRoleModel):
        """
        获取用户关联角色详细信息service

        :param query_db: orm对象
        :param page_object: 用户关联角色对象
        :return: 用户关联角色详细信息
        """
        user_role = await UserDao.get_user_role_detail(query_db, page_object)

        return user_role

    @staticmethod
    def _resolve_display_name(user_data) -> str | None:
        """
        解析用户显示名称，与 JkSjxsService.build_submitter_snapshot 逻辑一致
        real_name > nick_name > phonenumber，排除系统默认值"用户"
        """
        raw_name = getattr(user_data, 'real_name', None) or getattr(user_data, 'nick_name', None) or getattr(user_data, 'phonenumber', None)
        if raw_name and raw_name != '用户':
            return raw_name
        return None

    @classmethod
    async def _resolve_dept_parts(cls, query_db: AsyncSession, user_dept_info) -> list[str]:
        """根据用户部门信息解析部门层级名称列表（与 build_dept_snapshot_by_dept_info 逻辑一致）"""
        if not user_dept_info:
            return []
        ancestors_str = str(user_dept_info.get('ancestors') or '')
        ancestor_ids = [
            int(item) for item in ancestors_str.split(',')
            if item and item.strip() and item.strip() != '0'
        ]
        dept_name_map = await JkSjxsDao.get_dept_name_map(query_db, ancestor_ids)
        parts = [dept_name_map[dept_id] for dept_id in ancestor_ids if dept_name_map.get(dept_id)]
        leaf_name = (user_dept_info.get('dept_name') or '').strip()
        if leaf_name:
            parts.append(leaf_name)
        return parts[:4]
