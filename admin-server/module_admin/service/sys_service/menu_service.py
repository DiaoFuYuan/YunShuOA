import io
import math
from datetime import datetime
from fastapi import UploadFile
from sqlalchemy.ext.asyncio import AsyncSession
from typing import Optional
from config.constant import CommonConstant, MenuConstant
from exceptions.exception import ServiceException, ServiceWarning
from module_admin.dao.sys_dao.menu_dao import MenuDao
from module_admin.dao.sys_dao.role_dao import RoleDao
from module_admin.entity.vo.common_vo.common_vo import CrudResponseModel
from module_admin.entity.vo.sys_vo.menu_vo import DeleteMenuModel, MenuQueryModel, MenuModel
from module_admin.entity.vo.sys_vo.role_vo import RoleMenuModel, RoleMenuQueryModel
from module_admin.entity.vo.sys_vo.user_vo import CurrentUserModel
from utils.common_util import export_list2excel, get_excel_template, SqlalchemyUtil
from utils.string_util import StringUtil

try:
    import pandas as pd  # type: ignore

    _pandas_import_error = None
except Exception as e:  # pragma: no cover
    pd = None  # type: ignore
    _pandas_import_error = e


class MenuService:
    """
    菜单管理模块服务层
    """

    @classmethod
    async def get_menu_tree_services(cls, query_db: AsyncSession, current_user: Optional[CurrentUserModel] = None):
        """
        获取菜单树信息service

        :param query_db: orm对象
        :param current_user: 当前用户对象
        :return: 菜单树信息对象
        """
        menu_list_result = await MenuDao.get_menu_list_for_tree(
            query_db, current_user.user.user_id, current_user.user.role
        )
        menu_tree_result = cls.list_to_tree(menu_list_result)

        return menu_tree_result

    @classmethod
    async def get_role_menu_tree_services(
        cls, query_db: AsyncSession, role_id: int, current_user: Optional[CurrentUserModel] = None
    ):
        """
        根据角色id获取菜单树信息service

        :param query_db: orm对象
        :param role_id: 角色id
        :param current_user: 当前用户对象
        :return: 当前角色id的菜单树信息对象
        """
        menu_list_result = await MenuDao.get_menu_list_for_tree(
            query_db, current_user.user.user_id, current_user.user.role
        )
        menu_tree_result = cls.list_to_tree(menu_list_result)
        role = await RoleDao.get_role_detail_by_id(query_db, role_id)
        role_menu_list = await RoleDao.get_role_menu_dao(query_db, role)
        checked_keys = [row.menu_id for row in role_menu_list]
        result = RoleMenuQueryModel(menus=menu_tree_result, checked_keys=checked_keys)

        return result

    @classmethod
    async def get_menu_list_services(
        cls, query_db: AsyncSession, page_object: MenuQueryModel, current_user: Optional[CurrentUserModel] = None
    ):
        """
        获取菜单列表信息service

        :param query_db: orm对象
        :param page_object: 分页查询参数对象
        :param current_user: 当前用户对象
        :return: 菜单列表信息对象
        """
        menu_list_result = await MenuDao.get_menu_list(
            query_db, page_object, current_user.user.user_id, current_user.user.role
        )

        return SqlalchemyUtil.serialize_result(menu_list_result)

    @classmethod
    async def check_menu_name_unique_services(cls, query_db: AsyncSession, page_object: MenuModel):
        """
        校验菜单名称是否唯一service

        :param query_db: orm对象
        :param page_object: 菜单对象
        :return: 校验结果
        """
        menu_id = -1 if page_object.menu_id is None else page_object.menu_id
        menu = await MenuDao.get_menu_detail_by_info(query_db, MenuModel(menu_name=page_object.menu_name))
        if menu and menu.menu_id != menu_id:
            return CommonConstant.NOT_UNIQUE
        return CommonConstant.UNIQUE

    @classmethod
    async def add_menu_services(cls, query_db: AsyncSession, page_object: MenuModel):
        """
        新增菜单信息service

        :param query_db: orm对象
        :param page_object: 新增菜单对象
        :return: 新增菜单校验结果
        """
        if not await cls.check_menu_name_unique_services(query_db, page_object):
            raise ServiceException(message=f'新增菜单{page_object.menu_name}失败，菜单名称已存在')
        elif page_object.is_frame == MenuConstant.YES_FRAME and not StringUtil.is_http(page_object.path):
            raise ServiceException(message=f'新增菜单{page_object.menu_name}失败，地址必须以http(s)://开头')
        else:
            try:
                add_result = await MenuDao.add_menu_dao(query_db, page_object)
                await cls._sync_role_menu_for_new_menu(
                    query_db=query_db,
                    menu_id=int(add_result.menu_id),
                    parent_id=int(add_result.parent_id or 0),
                    status=str(add_result.status or ''),
                )
                await query_db.commit()
                return CrudResponseModel(is_success=True, message='新增成功')
            except Exception as e:
                await query_db.rollback()
                raise e

    @classmethod
    async def edit_menu_services(cls, query_db: AsyncSession, page_object: MenuModel):
        """
        编辑菜单信息service

        :param query_db: orm对象
        :param page_object: 编辑部门对象
        :return: 编辑菜单校验结果
        """
        edit_menu = page_object.model_dump(exclude_unset=True)
        menu_info = await cls.menu_detail_services(query_db, page_object.menu_id)
        if menu_info.menu_id:
            if not await cls.check_menu_name_unique_services(query_db, page_object):
                raise ServiceException(message=f'修改菜单{page_object.menu_name}失败，菜单名称已存在')
            elif page_object.is_frame == MenuConstant.YES_FRAME and not StringUtil.is_http(page_object.path):
                raise ServiceException(message=f'修改菜单{page_object.menu_name}失败，地址必须以http(s)://开头')
            elif page_object.menu_id == page_object.parent_id:
                raise ServiceException(message=f'修改菜单{page_object.menu_name}失败，上级菜单不能选择自己')
            else:
                try:
                    await MenuDao.edit_menu_dao(query_db, edit_menu)
                    await cls._sync_role_menu_for_new_menu(
                        query_db=query_db,
                        menu_id=int(page_object.menu_id),
                        parent_id=int(edit_menu.get('parent_id', menu_info.parent_id) or 0),
                        status=str(edit_menu.get('status', menu_info.status) or ''),
                    )
                    await query_db.commit()
                    return CrudResponseModel(is_success=True, message='更新成功')
                except Exception as e:
                    await query_db.rollback()
                    raise e
        else:
            raise ServiceException(message='菜单不存在')

    @classmethod
    async def delete_menu_services(cls, query_db: AsyncSession, page_object: DeleteMenuModel):
        """
        删除菜单信息service

        :param query_db: orm对象
        :param page_object: 删除菜单对象
        :return: 删除菜单校验结果
        """
        if page_object.menu_ids:
            menu_id_list = page_object.menu_ids.split(',')
            try:
                for menu_id in menu_id_list:
                    if (await MenuDao.has_child_by_menu_id_dao(query_db, int(menu_id))) > 0:
                        raise ServiceWarning(message='存在子菜单,不允许删除')
                    elif (await MenuDao.check_menu_exist_role_dao(query_db, int(menu_id))) > 0:
                        raise ServiceWarning(message='菜单已分配,不允许删除')
                    await MenuDao.delete_menu_dao(query_db, MenuModel(menu_id=menu_id))
                await query_db.commit()
                return CrudResponseModel(is_success=True, message='删除成功')
            except Exception as e:
                await query_db.rollback()
                raise e
        else:
            raise ServiceException(message='传入菜单id为空')

    @classmethod
    async def menu_detail_services(cls, query_db: AsyncSession, menu_id: int):
        """
        获取菜单详细信息service

        :param query_db: orm对象
        :param menu_id: 菜单id
        :return: 菜单id对应的信息
        """
        menu = await MenuDao.get_menu_detail_by_id(query_db, menu_id=menu_id)
        if menu:
            result = MenuModel(**SqlalchemyUtil.serialize_result(menu))
        else:
            result = MenuModel(**dict())

        return result

    @classmethod
    def list_to_tree(cls, permission_list: list) -> list:
        """
        工具方法：根据菜单列表信息生成树形嵌套数据

        :param permission_list: 菜单列表信息
        :return: 菜单树形嵌套数据
        """
        permission_list = [
            dict(key=str(item.menu_id), title=item.menu_name, value=str(item.menu_id), parent_id=str(item.parent_id))
            for item in permission_list
        ]
        # 转成id为key的字典
        mapping: dict = dict(zip([i['key'] for i in permission_list], permission_list))

        # 树容器
        container: list = []

        for d in permission_list:
            # 如果找不到父级项，则是根节点
            parent: dict = mapping.get(d['parent_id'])
            if parent is None:
                container.append(d)
            else:
                children: list = parent.get('children')
                if not children:
                    children = []
                children.append(d)
                parent.update({'children': children})

        return container

    @classmethod
    async def _sync_role_menu_for_new_menu(cls, query_db: AsyncSession, menu_id: int, parent_id: int, status: str):
        if status != '0':
            return
        target_role_ids = set()
        if parent_id:
            parent_role_ids = await RoleDao.get_role_ids_by_menu_id_dao(query_db, parent_id)
            target_role_ids.update(parent_role_ids)
        for role_id in target_role_ids:
            if not await RoleDao.check_role_menu_exists_dao(query_db, role_id, menu_id):
                await RoleDao.add_role_menu_dao(query_db, RoleMenuModel(role_id=role_id, menu_id=menu_id))

    @staticmethod
    async def export_menu_list_services(menu_list: list):
        mapping_dict = {
            'menu_id': '菜单ID',
            'menu_name': '菜单名称',
            'parent_id': '父菜单ID',
            'order_num': '显示顺序',
            'path': '路由地址',
            'component': '组件路径',
            'query': '路由参数',
            'route_name': '路由名称',
            'is_frame': '是否外链',
            'is_cache': '是否缓存',
            'menu_type': '菜单类型',
            'visible': '显示状态',
            'status': '菜单状态',
            'perms': '权限标识',
            'icon': '菜单图标',
            'create_by': '创建者',
            'create_time': '创建时间',
            'update_by': '更新者',
            'update_time': '更新时间',
            'remark': '备注',
        }

        data = menu_list or []
        for item in data:
            if item.get('status') == '0':
                item['status'] = '正常'
            elif item.get('status') == '1':
                item['status'] = '停用'
            if item.get('visible') == '0':
                item['visible'] = '显示'
            elif item.get('visible') == '1':
                item['visible'] = '隐藏'
            if item.get('is_frame') == 0:
                item['is_frame'] = '是'
            elif item.get('is_frame') == 1:
                item['is_frame'] = '否'
            if item.get('is_cache') == 0:
                item['is_cache'] = '缓存'
            elif item.get('is_cache') == 1:
                item['is_cache'] = '不缓存'
            if item.get('menu_type') == 'M':
                item['menu_type'] = '目录'
            elif item.get('menu_type') == 'C':
                item['menu_type'] = '菜单'
            elif item.get('menu_type') == 'F':
                item['menu_type'] = '按钮'

        new_data = [{mapping_dict.get(k): v for k, v in item.items() if mapping_dict.get(k)} for item in data]
        return export_list2excel(new_data)

    @classmethod
    async def batch_import_menu_services(
        cls,
        query_db: AsyncSession,
        file: UploadFile,
        update_support: bool,
        current_user: CurrentUserModel,
    ):
        header_dict = {
            '菜单名称': 'menu_name',
            '父菜单ID': 'parent_id',
            '显示顺序': 'order_num',
            '路由地址': 'path',
            '组件路径': 'component',
            '路由参数': 'query',
            '路由名称': 'route_name',
            '是否外链': 'is_frame',
            '是否缓存': 'is_cache',
            '菜单类型': 'menu_type',
            '显示状态': 'visible',
            '菜单状态': 'status',
            '权限标识': 'perms',
            '菜单图标': 'icon',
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

        def normalize_int(value: str, default: int) -> int:
            if not value:
                return default
            try:
                return int(float(value))
            except Exception:
                return default

        def normalize_status(value: str, default: str) -> str:
            if not value:
                return default
            v = value.strip()
            if v in {'0', '1'}:
                return v
            if v in {'正常', '启用'}:
                return '0'
            if v in {'停用', '禁用'}:
                return '1'
            return default

        def normalize_visible(value: str, default: str) -> str:
            if not value:
                return default
            v = value.strip()
            if v in {'0', '1'}:
                return v
            if v in {'显示'}:
                return '0'
            if v in {'隐藏'}:
                return '1'
            return default

        def normalize_menu_type(value: str) -> str:
            v = (value or '').strip()
            if v in {'M', 'C', 'F'}:
                return v
            if v == '目录':
                return 'M'
            if v == '菜单':
                return 'C'
            if v == '按钮':
                return 'F'
            return ''

        def normalize_is_frame(value: str, default: int) -> int:
            if not value:
                return default
            v = value.strip()
            if v in {'0', '1'}:
                return int(v)
            if v in {'是', '外链'}:
                return 0
            if v in {'否', '非外链'}:
                return 1
            return default

        def normalize_is_cache(value: str, default: int) -> int:
            if not value:
                return default
            v = value.strip()
            if v in {'0', '1'}:
                return int(v)
            if v in {'缓存'}:
                return 0
            if v in {'不缓存'}:
                return 1
            return default

        add_error_result: list[str] = []
        count = 0
        try:
            for row in records:
                count += 1
                menu_name = normalize_excel_cell(row.get('menu_name'))
                parent_id_raw = normalize_excel_cell(row.get('parent_id'))
                order_num_raw = normalize_excel_cell(row.get('order_num'))
                path = normalize_excel_cell(row.get('path'))
                component = normalize_excel_cell(row.get('component'))
                query = normalize_excel_cell(row.get('query'))
                route_name = normalize_excel_cell(row.get('route_name'))
                is_frame_raw = normalize_excel_cell(row.get('is_frame'))
                is_cache_raw = normalize_excel_cell(row.get('is_cache'))
                menu_type_raw = normalize_excel_cell(row.get('menu_type'))
                visible_raw = normalize_excel_cell(row.get('visible'))
                status_raw = normalize_excel_cell(row.get('status'))
                perms = normalize_excel_cell(row.get('perms'))
                icon = normalize_excel_cell(row.get('icon'))
                remark = normalize_excel_cell(row.get('remark'))

                if not menu_name:
                    add_error_result.append(f'{count}.菜单名称不能为空')
                    continue

                parent_id = normalize_int(parent_id_raw, 0)
                order_num = normalize_int(order_num_raw, -1)
                if order_num < 0:
                    add_error_result.append(f'{count}.显示顺序不能为空')
                    continue

                menu_type = normalize_menu_type(menu_type_raw)
                if not menu_type:
                    add_error_result.append(f'{count}.菜单类型不能为空')
                    continue

                status = normalize_status(status_raw, '0')
                visible = normalize_visible(visible_raw, '0')
                is_frame = normalize_is_frame(is_frame_raw, 1)
                is_cache = normalize_is_cache(is_cache_raw, 0)

                add_menu = MenuModel(
                    menu_name=menu_name,
                    parent_id=parent_id,
                    order_num=order_num,
                    path=path or None,
                    component=component or None,
                    query=query or None,
                    route_name=route_name or None,
                    is_frame=is_frame,
                    is_cache=is_cache,
                    menu_type=menu_type,
                    visible=visible,
                    status=status,
                    perms=perms or None,
                    icon=icon or None,
                    remark=remark or None,
                    create_by=current_user.user.phonenumber,
                    create_time=datetime.now(),
                    update_by=current_user.user.phonenumber,
                    update_time=datetime.now(),
                )
                add_menu.validate_fields()

                existing = await MenuDao.get_menu_detail_by_info(query_db, MenuModel(menu_name=menu_name))
                if existing:
                    if not update_support:
                        add_error_result.append(f'{count}.菜单名称{menu_name}已存在')
                        continue
                    add_menu.menu_id = int(existing.menu_id)
                    if not await cls.check_menu_name_unique_services(query_db, add_menu):
                        add_error_result.append(f'{count}.菜单名称{menu_name}已存在')
                        continue
                    payload = add_menu.model_dump(exclude_unset=True)
                    payload['menu_id'] = int(existing.menu_id)
                    await MenuDao.edit_menu_dao(query_db, payload)
                else:
                    if not await cls.check_menu_name_unique_services(query_db, add_menu):
                        add_error_result.append(f'{count}.菜单名称{menu_name}已存在')
                        continue
                    await MenuDao.add_menu_dao(query_db, add_menu)

            await query_db.commit()
            return CrudResponseModel(is_success=True, message='\n'.join(add_error_result))
        except Exception as e:
            await query_db.rollback()
            raise e

    @staticmethod
    async def get_menu_import_template_services():
        header_list = [
            '菜单名称',
            '父菜单ID',
            '显示顺序',
            '路由地址',
            '组件路径',
            '路由参数',
            '路由名称',
            '是否外链',
            '是否缓存',
            '菜单类型',
            '显示状态',
            '菜单状态',
            '权限标识',
            '菜单图标',
            '备注',
        ]
        selector_header_list = []
        option_list = []
        return get_excel_template(header_list=header_list, selector_header_list=selector_header_list, option_list=option_list)
