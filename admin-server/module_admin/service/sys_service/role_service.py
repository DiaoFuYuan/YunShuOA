import io
import math
from datetime import datetime
from fastapi import UploadFile
from sqlalchemy.ext.asyncio import AsyncSession
from typing import List
from config.constant import CommonConstant
from exceptions.exception import ServiceException
from module_admin.entity.vo.common_vo.common_vo import CrudResponseModel
from module_admin.entity.vo.sys_vo.role_vo import (
    AddRoleModel,
    DeleteRoleModel,
    RoleDeptModel,
    RoleDeptQueryModel,
    RoleMenuModel,
    RoleModel,
    RolePageQueryModel,
)
from module_admin.entity.vo.sys_vo.user_vo import UserInfoModel, UserRolePageQueryModel
from module_admin.dao.sys_dao.role_dao import RoleDao
from module_admin.dao.sys_dao.user_dao import UserDao
from utils.common_util import export_list2excel, get_excel_template, SqlalchemyUtil
from utils.page_util import PageResponseModel

try:
    import pandas as pd  # type: ignore

    _pandas_import_error = None
except Exception as e:  # pragma: no cover
    pd = None  # type: ignore
    _pandas_import_error = e


class RoleService:
    """
    角色管理模块服务层
    """

    @classmethod
    async def get_role_select_option_services(cls, query_db: AsyncSession):
        """
        获取角色列表不分页信息service

        :param query_db: orm对象
        :return: 角色列表不分页信息对象
        """
        role_list_result = await RoleDao.get_role_select_option_dao(query_db)

        return SqlalchemyUtil.serialize_result(role_list_result)

    @classmethod
    async def get_role_dept_tree_services(cls, query_db: AsyncSession, role_id: int):
        """
        根据角色id获取部门树信息service

        :param query_db: orm对象
        :param role_id: 角色id
        :return: 当前角色id的部门树信息对象
        """
        role = await cls.role_detail_services(query_db, role_id)
        role_dept_list = await RoleDao.get_role_dept_dao(query_db, role)
        checked_keys = [row.dept_id for row in role_dept_list]
        result = RoleDeptQueryModel(checked_keys=checked_keys)

        return result

    @classmethod
    async def get_role_list_services(
        cls, query_db: AsyncSession, query_object: RolePageQueryModel, data_scope_sql: str, is_page: bool = False
    ):
        """
        获取角色列表信息service

        :param query_db: orm对象
        :param query_object: 查询参数对象
        :param data_scope_sql: 数据权限对应的查询sql语句
        :param is_page: 是否开启分页
        :return: 角色列表信息对象
        """
        role_list_result = await RoleDao.get_role_list(query_db, query_object, data_scope_sql, is_page)

        return role_list_result

    @classmethod
    async def check_role_allowed_services(cls, check_role: RoleModel):
        """
        校验角色是否允许操作service

        :param check_role: 角色信息
        :return: 校验结果
        """
        if check_role.admin:
            raise ServiceException(message='不允许操作超级管理员角色')
        else:
            return CrudResponseModel(is_success=True, message='校验通过')

    @classmethod
    async def check_role_data_scope_services(cls, query_db: AsyncSession, role_ids: str, data_scope_sql: str):
        """
        校验角色是否有数据权限service

        :param query_db: orm对象
        :param role_ids: 角色id
        :param data_scope_sql: 数据权限对应的查询sql语句
        :return: 校验结果
        """
        role_id_list = role_ids.split(',') if role_ids else []
        if role_id_list:
            for role_id in role_id_list:
                roles = await RoleDao.get_role_list(
                    query_db, RolePageQueryModel(role_id=int(role_id)), data_scope_sql, is_page=False
                )
                if roles:
                    continue
                else:
                    raise ServiceException(message='没有权限访问角色数据')

    @classmethod
    async def check_role_name_unique_services(cls, query_db: AsyncSession, page_object: RoleModel):
        """
        校验角色名称是否唯一service

        :param query_db: orm对象
        :param page_object: 角色对象
        :return: 校验结果
        """
        role_id = -1 if page_object.role_id is None else page_object.role_id
        role = await RoleDao.get_role_by_info(query_db, RoleModel(role_name=page_object.role_name))
        if role and role.role_id != role_id:
            return CommonConstant.NOT_UNIQUE
        return CommonConstant.UNIQUE

    @classmethod
    async def check_role_key_unique_services(cls, query_db: AsyncSession, page_object: RoleModel):
        """
        校验角色权限字符是否唯一service

        :param query_db: orm对象
        :param page_object: 角色对象
        :return: 校验结果
        """
        role_id = -1 if page_object.role_id is None else page_object.role_id
        role = await RoleDao.get_role_by_info(query_db, RoleModel(role_key=page_object.role_key))
        if role and role.role_id != role_id:
            return CommonConstant.NOT_UNIQUE
        return CommonConstant.UNIQUE

    @classmethod
    async def add_role_services(cls, query_db: AsyncSession, page_object: AddRoleModel):
        """
        新增角色信息service

        :param query_db: orm对象
        :param page_object: 新增角色对象
        :return: 新增角色校验结果
        """
        add_role = RoleModel(**page_object.model_dump())
        if not await cls.check_role_name_unique_services(query_db, page_object):
            raise ServiceException(message=f'新增角色{page_object.role_name}失败，角色名称已存在')
        elif not await cls.check_role_key_unique_services(query_db, page_object):
            raise ServiceException(message=f'新增角色{page_object.role_name}失败，角色权限已存在')
        else:
            try:
                add_result = await RoleDao.add_role_dao(query_db, add_role)
                role_id = add_result.role_id
                if page_object.menu_ids:
                    for menu in page_object.menu_ids:
                        await RoleDao.add_role_menu_dao(query_db, RoleMenuModel(role_id=role_id, menu_id=menu))
                await query_db.commit()
                return CrudResponseModel(is_success=True, message='新增成功')
            except Exception as e:
                await query_db.rollback()
                raise e

    @classmethod
    async def edit_role_services(cls, query_db: AsyncSession, page_object: AddRoleModel):
        """
        编辑角色信息service

        :param query_db: orm对象
        :param page_object: 编辑角色对象
        :return: 编辑角色校验结果
        """
        edit_role = page_object.model_dump(exclude_unset=True, exclude={'admin'})
        if page_object.type != 'status':
            del edit_role['menu_ids']
        if page_object.type == 'status':
            del edit_role['type']
        role_info = await cls.role_detail_services(query_db, edit_role.get('role_id'))
        if role_info:
            if page_object.type != 'status':
                if not await cls.check_role_name_unique_services(query_db, page_object):
                    raise ServiceException(message=f'修改角色{page_object.role_name}失败，角色名称已存在')
                elif not await cls.check_role_key_unique_services(query_db, page_object):
                    raise ServiceException(message=f'修改角色{page_object.role_name}失败，角色权限已存在')
            try:
                await RoleDao.edit_role_dao(query_db, edit_role)
                if page_object.type != 'status':
                    await RoleDao.delete_role_menu_dao(query_db, RoleMenuModel(role_id=page_object.role_id))
                    if page_object.menu_ids:
                        for menu in page_object.menu_ids:
                            await RoleDao.add_role_menu_dao(
                                query_db, RoleMenuModel(role_id=page_object.role_id, menu_id=menu)
                            )
                await query_db.commit()
                return CrudResponseModel(is_success=True, message='更新成功')
            except Exception as e:
                await query_db.rollback()
                raise e
        else:
            raise ServiceException(message='角色不存在')

    @classmethod
    async def role_datascope_services(cls, query_db: AsyncSession, page_object: AddRoleModel):
        """
        分配角色数据权限service

        :param query_db: orm对象
        :param page_object: 角色数据权限对象
        :return: 分配角色数据权限结果
        """
        edit_role = page_object.model_dump(exclude_unset=True, exclude={'admin', 'dept_ids'})
        role_info = await cls.role_detail_services(query_db, page_object.role_id)
        if role_info.role_id:
            try:
                await RoleDao.edit_role_dao(query_db, edit_role)
                await RoleDao.delete_role_dept_dao(query_db, RoleDeptModel(role_id=page_object.role_id))
                if page_object.dept_ids and page_object.data_scope == '2':
                    for dept in page_object.dept_ids:
                        await RoleDao.add_role_dept_dao(
                            query_db, RoleDeptModel(role_id=page_object.role_id, dept_id=dept)
                        )
                await query_db.commit()
                return CrudResponseModel(is_success=True, message='分配成功')
            except Exception as e:
                await query_db.rollback()
                raise e
        else:
            raise ServiceException(message='角色不存在')

    @classmethod
    async def delete_role_services(cls, query_db: AsyncSession, page_object: DeleteRoleModel):
        """
        删除角色信息service

        :param query_db: orm对象
        :param page_object: 删除角色对象
        :return: 删除角色校验结果
        """
        if page_object.role_ids:
            role_id_list = page_object.role_ids.split(',')
            try:
                for role_id in role_id_list:
                    role = await cls.role_detail_services(query_db, int(role_id))
                    if (await RoleDao.count_user_role_dao(query_db, int(role_id))) > 0:
                        raise ServiceException(message=f'角色{role.role_name}已分配,不能删除')
                    role_id_dict = dict(
                        role_id=role_id, update_by=page_object.update_by, update_time=page_object.update_time
                    )
                    await RoleDao.delete_role_menu_dao(query_db, RoleMenuModel(**role_id_dict))
                    await RoleDao.delete_role_dept_dao(query_db, RoleDeptModel(**role_id_dict))
                    await RoleDao.delete_role_dao(query_db, RoleModel(**role_id_dict))
                await query_db.commit()
                return CrudResponseModel(is_success=True, message='删除成功')
            except Exception as e:
                await query_db.rollback()
                raise e
        else:
            raise ServiceException(message='传入角色id为空')

    @classmethod
    async def role_detail_services(cls, query_db: AsyncSession, role_id: int):
        """
        获取角色详细信息service

        :param query_db: orm对象
        :param role_id: 角色id
        :return: 角色id对应的信息
        """
        role = await RoleDao.get_role_detail_by_id(query_db, role_id=role_id)
        if role:
            result = RoleModel(**SqlalchemyUtil.serialize_result(role))
        else:
            result = RoleModel(**dict())

        return result

    @staticmethod
    async def export_role_list_services(role_list: List):
        """
        导出角色列表信息service

        :param role_list: 角色信息列表
        :return: 角色列表信息对象
        """
        # 创建一个映射字典，将英文键映射到中文键
        mapping_dict = {
            'role_id': '角色编号',
            'role_name': '角色名称',
            'role_key': '权限字符',
            'role_sort': '显示顺序',
            'status': '状态',
            'create_by': '创建者',
            'create_time': '创建时间',
            'update_by': '更新者',
            'update_time': '更新时间',
            'remark': '备注',
        }

        data = role_list

        for item in data:
            if item.get('status') == '0':
                item['status'] = '正常'
            else:
                item['status'] = '停用'
        new_data = [
            {mapping_dict.get(key): value for key, value in item.items() if mapping_dict.get(key)} for item in data
        ]
        binary_data = export_list2excel(new_data)

        return binary_data

    @classmethod
    async def get_role_user_allocated_list_services(
        cls, query_db: AsyncSession, page_object: UserRolePageQueryModel, data_scope_sql: str, is_page: bool = False
    ):
        """
        根据角色id获取已分配用户列表

        :param query_db: orm对象
        :param page_object: 用户关联角色对象
        :param data_scope_sql: 数据权限对应的查询sql语句
        :param is_page: 是否开启分页
        :return: 已分配用户列表
        """
        query_user_list = await UserDao.get_user_role_allocated_list_by_role_id(
            query_db, page_object, data_scope_sql, is_page
        )
        allocated_list = PageResponseModel(
            **{
                **query_user_list.model_dump(),
                'rows': [UserInfoModel(**row) for row in query_user_list.rows],
            }
        )

        return allocated_list

    @classmethod
    async def get_role_user_unallocated_list_services(
        cls, query_db: AsyncSession, page_object: UserRolePageQueryModel, data_scope_sql: str, is_page: bool = False
    ):
        """
        根据角色id获取未分配用户列表

        :param query_db: orm对象
        :param page_object: 用户关联角色对象
        :param data_scope_sql: 数据权限对应的查询sql语句
        :param is_page: 是否开启分页
        :return: 未分配用户列表
        """
        query_user_list = await UserDao.get_user_role_unallocated_list_by_role_id(
            query_db, page_object, data_scope_sql, is_page
        )
        unallocated_list = PageResponseModel(
            **{
                **query_user_list.model_dump(),
                'rows': [UserInfoModel(**row) for row in query_user_list.rows],
            }
        )

        return unallocated_list

    @classmethod
    async def batch_import_role_services(
        cls,
        query_db: AsyncSession,
        file: UploadFile,
        update_support: bool,
        current_user,
    ):
        header_dict = {
            '角色名称': 'role_name',
            '权限字符': 'role_key',
            '显示顺序': 'role_sort',
            '状态': 'status',
            '备注': 'remark',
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
                df = pd.read_excel(io.BytesIO(contents))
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

            wb = load_workbook(io.BytesIO(contents), data_only=True)
            ws = wb.active
            rows = list(ws.iter_rows(values_only=True))
            if not rows:
                raise ServiceException(message='解析Excel失败：文件内容为空')

            raw_headers = [str(h).strip() if h is not None else '' for h in rows[0]]
            headers = [header_dict.get(h, h) for h in raw_headers]
            records = []
            for row_values in rows[1:]:
                if row_values is None:
                    continue
                row_dict = {headers[i]: row_values[i] for i in range(min(len(headers), len(row_values))) if headers[i]}
                if any(v is not None and str(v).strip() != '' for v in row_dict.values()):
                    records.append(row_dict)

        await file.close()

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
            return text

        def normalize_status(value: str) -> str:
            if not value:
                return '0'
            v = value.strip()
            if v in {'0', '1'}:
                return v
            if v in {'正常', '启用'}:
                return '0'
            if v in {'停用', '禁用'}:
                return '1'
            return v

        add_error_result: list[str] = []
        count = 0
        try:
            for row in records:
                count += 1
                role_name = normalize_excel_cell(row.get('role_name'))
                role_key = normalize_excel_cell(row.get('role_key'))
                role_sort_raw = normalize_excel_cell(row.get('role_sort'))
                status_raw = normalize_excel_cell(row.get('status'))
                remark = normalize_excel_cell(row.get('remark'))

                if not role_name:
                    add_error_result.append(f'{count}.角色名称不能为空')
                    continue
                if not role_key:
                    add_error_result.append(f'{count}.权限字符不能为空')
                    continue

                role_sort = 0
                if role_sort_raw:
                    try:
                        role_sort = int(float(role_sort_raw))
                    except Exception:
                        add_error_result.append(f'{count}.显示顺序格式不正确')
                        continue

                status = normalize_status(status_raw)
                add_role = AddRoleModel(
                    role_name=role_name,
                    role_key=role_key,
                    role_sort=role_sort,
                    status=status,
                    remark=remark or None,
                    create_by=current_user.user.phonenumber,
                    create_time=datetime.now(),
                    update_by=current_user.user.phonenumber,
                    update_time=datetime.now(),
                )
                add_role.validate_fields()

                existing = await RoleDao.get_role_by_info(query_db, RoleModel(role_key=role_key))
                if existing is None:
                    existing = await RoleDao.get_role_by_info(query_db, RoleModel(role_name=role_name))

                if existing:
                    if int(existing.role_id) == 1:
                        add_error_result.append(f'{count}.不允许操作超级管理员角色')
                        continue
                    if not update_support:
                        add_error_result.append(f'{count}.角色{role_name}已存在')
                        continue
                    add_role.role_id = int(existing.role_id)
                    if not await cls.check_role_name_unique_services(query_db, add_role):
                        add_error_result.append(f'{count}.角色名称{role_name}已存在')
                        continue
                    if not await cls.check_role_key_unique_services(query_db, add_role):
                        add_error_result.append(f'{count}.权限字符{role_key}已存在')
                        continue
                    payload = add_role.model_dump(exclude_unset=True, exclude={'admin', 'dept_ids', 'menu_ids', 'type'})
                    payload['role_id'] = int(existing.role_id)
                    await RoleDao.edit_role_dao(query_db, payload)
                else:
                    if not await cls.check_role_name_unique_services(query_db, add_role):
                        add_error_result.append(f'{count}.角色名称{role_name}已存在')
                        continue
                    if not await cls.check_role_key_unique_services(query_db, add_role):
                        add_error_result.append(f'{count}.权限字符{role_key}已存在')
                        continue
                    await RoleDao.add_role_dao(query_db, RoleModel(**add_role.model_dump(exclude={'dept_ids', 'menu_ids', 'type'})))

            await query_db.commit()
            return CrudResponseModel(is_success=True, message='\n'.join(add_error_result))
        except Exception as e:
            await query_db.rollback()
            raise e

    @staticmethod
    async def get_role_import_template_services():
        header_list = ['角色名称', '权限字符', '显示顺序', '状态', '备注']
        selector_header_list = []
        option_list = []
        return get_excel_template(
            header_list=header_list, selector_header_list=selector_header_list, option_list=option_list
        )
