import io
import math
from datetime import datetime
from typing import Optional
from fastapi import UploadFile
from sqlalchemy import true
from sqlalchemy.ext.asyncio import AsyncSession
from config.constant import CommonConstant
from exceptions.exception import ServiceException, ServiceWarning
from module_admin.dao.sys_dao.dept_dao import DeptDao
from module_admin.dao.sys_dao.user_dao import UserDao
from module_admin.entity.vo.common_vo.common_vo import CrudResponseModel
from module_admin.entity.vo.sys_vo.dept_vo import DeleteDeptModel, DeptModel
from utils.common_util import export_list2excel, get_excel_template, SqlalchemyUtil
from utils.data_scope_util import get_district_dept_id, get_district_market_dept_id, should_apply_scope

try:
    import pandas as pd  # type: ignore

    _pandas_import_error = None
except Exception as e:  # pragma: no cover
    pd = None  # type: ignore
    _pandas_import_error = e


class DeptService:
    """
    部门管理模块服务层
    """

    @classmethod
    async def get_dept_tree_services(cls, query_db: AsyncSession, page_object: DeptModel, data_scope_sql: str):
        """
        获取部门树信息service

        :param query_db: orm对象
        :param page_object: 查询参数对象
        :param data_scope_sql: 数据权限对应的查询sql语句
        :return: 部门树信息对象
        """
        dept_list_result = await DeptDao.get_dept_list_for_tree(query_db, page_object, data_scope_sql)
        dept_tree_result = cls.list_to_tree(dept_list_result)

        return dept_tree_result

    @classmethod
    async def get_dept_for_edit_option_services(
        cls, query_db: AsyncSession, page_object: DeptModel, data_scope_sql: str
    ):
        """
        获取部门编辑部门树信息service

        :param query_db: orm对象
        :param page_object: 查询参数对象
        :param data_scope_sql: 数据权限对应的查询sql语句
        :return: 部门树信息对象
        """
        dept_list_result = await DeptDao.get_dept_info_for_edit_option(query_db, page_object, data_scope_sql)

        return SqlalchemyUtil.serialize_result(dept_list_result)

    @classmethod
    async def get_dept_list_services(cls, query_db: AsyncSession, page_object: DeptModel, data_scope_sql: str):
        """
        获取部门列表信息service

        :param query_db: orm对象
        :param page_object: 分页查询参数对象
        :param data_scope_sql: 数据权限对应的查询sql语句
        :return: 部门列表信息对象
        """
        dept_list_result = await DeptDao.get_dept_list(query_db, page_object, data_scope_sql)

        return SqlalchemyUtil.serialize_result(dept_list_result)

    @staticmethod
    async def export_dept_list_services(dept_list: list):
        mapping_dict = {
            'dept_id': '部门编号',
            'parent_id': '上级部门ID',
            'dept_name': '部门名称',
            'dept_full_name': '部门全称',
            'order_num': '显示顺序',
            'leader': '负责人',
            'phone': '联系电话',
            'email': '邮箱',
            'status': '部门状态',
            'create_by': '创建者',
            'create_time': '创建时间',
            'update_by': '更新者',
            'update_time': '更新时间',
        }

        data = dept_list or []
        for item in data:
            if item.get('status') == '0':
                item['status'] = '正常'
            elif item.get('status') == '1':
                item['status'] = '停用'

        new_data = [{mapping_dict.get(k): v for k, v in item.items() if mapping_dict.get(k)} for item in data]
        return export_list2excel(new_data)

    @classmethod
    async def batch_import_dept_services(
        cls,
        query_db: AsyncSession,
        file: UploadFile,
        update_support: bool,
        current_user,
        data_scope_sql: str,
    ):
        header_dict = {
            '部门名称': 'dept_name',
            '上级部门ID': 'parent_id',
            '显示顺序': 'order_num',
            '负责人': 'leader',
            '联系电话': 'phone',
            '邮箱': 'email',
            '部门状态': 'status',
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

        def normalize_int_strict(value: str) -> int | None:
            if not value:
                return None
            try:
                return int(float(value))
            except Exception:
                return None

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
                dept_name = normalize_excel_cell(row.get('dept_name'))
                parent_id_raw = normalize_excel_cell(row.get('parent_id'))
                order_num_raw = normalize_excel_cell(row.get('order_num'))
                leader = normalize_excel_cell(row.get('leader'))
                phone = normalize_excel_cell(row.get('phone'))
                email = normalize_excel_cell(row.get('email'))
                status_raw = normalize_excel_cell(row.get('status'))

                if not dept_name:
                    add_error_result.append(f'{count}.部门名称不能为空')
                    continue

                parent_id = normalize_int_strict(parent_id_raw)
                if parent_id is None or parent_id <= 0:
                    add_error_result.append(f'{count}.上级部门ID不能为空')
                    continue

                order_num = normalize_int_strict(order_num_raw)
                if order_num is None:
                    add_error_result.append(f'{count}.显示顺序不能为空')
                    continue

                status = normalize_status(status_raw)
                if status not in {'0', '1'}:
                    add_error_result.append(f'{count}.部门状态只能是正常/停用或0/1')
                    continue

                if not current_user.user.admin:
                    scope_parent = await DeptDao.get_dept_list(query_db, DeptModel(dept_id=parent_id), data_scope_sql)
                    if not scope_parent:
                        add_error_result.append(f'{count}.没有权限访问上级部门{parent_id}')
                        continue

                parent_info = await DeptDao.get_dept_by_id(query_db, parent_id)
                if parent_info is None:
                    add_error_result.append(f'{count}.上级部门{parent_id}不存在')
                    continue
                if parent_info.status != CommonConstant.DEPT_NORMAL:
                    add_error_result.append(f'{count}.上级部门{parent_info.dept_name}已停用')
                    continue

                existing = await DeptDao.get_dept_detail_by_info(
                    query_db, DeptModel(dept_name=dept_name, parent_id=parent_id)
                )
                if existing:
                    if not update_support:
                        add_error_result.append(f'{count}.部门{dept_name}已存在')
                        continue
                    if not current_user.user.admin:
                        await cls.check_dept_data_scope_services(query_db, int(existing.dept_id), data_scope_sql)
                    if int(existing.parent_id) != int(parent_id):
                        add_error_result.append(f'{count}.不支持修改已存在部门的上级部门')
                        continue
                    if status == CommonConstant.DEPT_DISABLE and (
                        await DeptDao.count_normal_children_dept_dao(query_db, int(existing.dept_id))
                    ) > 0:
                        add_error_result.append(f'{count}.该部门包含未停用的子部门')
                        continue
                    payload = {
                        'dept_id': int(existing.dept_id),
                        'order_num': int(order_num),
                        'leader': leader or None,
                        'phone': phone or None,
                        'email': email or None,
                        'status': status,
                        'update_by': current_user.user.phonenumber,
                        'update_time': datetime.now(),
                    }
                    await DeptDao.edit_dept_dao(query_db, payload)
                    if status == CommonConstant.DEPT_NORMAL and existing.ancestors:
                        await cls.update_parent_dept_status_normal(
                            query_db, DeptModel(ancestors=str(existing.ancestors))
                        )
                else:
                    if not await cls.check_dept_name_unique_services(
                        query_db, DeptModel(dept_name=dept_name, parent_id=parent_id)
                    ):
                        add_error_result.append(f'{count}.部门名称{dept_name}已存在')
                        continue
                    ancestors = f'{parent_info.ancestors},{parent_id}' if parent_info.ancestors else f'0,{parent_id}'
                    dept_full_name = await cls.get_dept_full_name_by_info(query_db, dept_name, ancestors)
                    add_dept = DeptModel(
                        parent_id=parent_id,
                        ancestors=ancestors,
                        dept_name=dept_name,
                        dept_full_name=dept_full_name,
                        order_num=int(order_num),
                        leader=leader or None,
                        phone=phone or None,
                        email=email or None,
                        status=status,
                        del_flag='0',
                        create_by=current_user.user.phonenumber,
                        create_time=datetime.now(),
                        update_by=current_user.user.phonenumber,
                        update_time=datetime.now(),
                    )
                    add_dept.validate_fields()
                    await DeptDao.add_dept_dao(query_db, add_dept)

            await query_db.commit()
            return CrudResponseModel(is_success=True, message='\n'.join(add_error_result))
        except Exception as e:
            await query_db.rollback()
            raise e

    @staticmethod
    async def get_dept_import_template_services():
        header_list = ['部门名称', '上级部门ID', '显示顺序', '负责人', '联系电话', '邮箱', '部门状态']
        selector_header_list = ['部门状态']
        option_list = [{'部门状态': ['正常', '停用']}]
        return get_excel_template(header_list=header_list, selector_header_list=selector_header_list, option_list=option_list)

    @classmethod
    async def get_dept_full_name_map_services(cls, query_db: AsyncSession):
        """
        获取所有部门的全名映射 (e.g. {dept_id: "Parent / Child"})

        :param query_db: orm对象
        :return: 部门全名映射对象
        """
        # 使用 SQLAlchemy true() 常量而非字符串 'True'，避免 SQLAlchemy 2.x 抛出 ArgumentError
        all_depts = await DeptDao.get_dept_list(query_db, DeptModel(status='0'), true())
        full_name_map = {d.dept_id: d.dept_full_name for d in all_depts}

        return full_name_map

    @classmethod
    async def check_dept_add_scope_services(
        cls, query_db: AsyncSession, current_user, parent_id: Optional[int]
    ) -> bool:
        """
        校验受限新增部门的父部门归属（POST /system/dept 写权限的数据范围校验）。

        :param query_db: orm对象
        :param current_user: 当前登录用户
        :param parent_id: 前端传入的父部门id
        :return: True=允许新增；False=无权限
        规则：
        - 超级管理员（admin）与系统管理员（system_admin）保留全范围新增，直接放行；
        - 其余身份仅允许在“本人所属区县的市场部节点及其下级”下新增。
          区县归属由用户部门树（二级归属分公司）推导，不信任前端传入的 parent_id，
          跨区县或非市场部节点一律拒绝（fail-closed）。
        """
        if not should_apply_scope(current_user.roles or []):
            return True
        if parent_id is None:
            return False
        user_dept_id = getattr(current_user.user, 'dept_id', None)
        district_dept_id = await get_district_dept_id(query_db, user_dept_id)
        if not district_dept_id:
            return False
        market_dept_id = await get_district_market_dept_id(query_db, district_dept_id)
        if not market_dept_id:
            return False
        if int(parent_id) == int(market_dept_id):
            return True
        parent_info = await DeptDao.get_dept_detail_by_id(query_db, int(parent_id))
        if parent_info is None:
            return False
        ancestor_ids = [
            int(item)
            for item in str(getattr(parent_info, 'ancestors', '') or '').split(',')
            if item and item.strip() and item.strip() != '0'
        ]
        return int(market_dept_id) in ancestor_ids

    @classmethod
    async def check_dept_data_scope_services(cls, query_db: AsyncSession, dept_id: int, data_scope_sql: str):
        """
        校验部门是否有数据权限service

        :param query_db: orm对象
        :param dept_id: 部门id
        :param data_scope_sql: 数据权限对应的查询sql语句
        :return: 校验结果
        """
        depts = await DeptDao.get_dept_list(query_db, DeptModel(dept_id=dept_id), data_scope_sql)
        if depts:
            return CrudResponseModel(is_success=True, message='校验通过')
        else:
            raise ServiceException(message='没有权限访问部门数据')

    @classmethod
    async def check_dept_name_unique_services(cls, query_db: AsyncSession, page_object: DeptModel):
        """
        校验部门名称是否唯一service

        :param query_db: orm对象
        :param page_object: 部门对象
        :return: 校验结果
        """
        dept_id = -1 if page_object.dept_id is None else page_object.dept_id
        dept = await DeptDao.get_dept_detail_by_info(
            query_db, DeptModel(dept_name=page_object.dept_name, parent_id=page_object.parent_id)
        )
        if dept and dept.dept_id != dept_id:
            return CommonConstant.NOT_UNIQUE
        return CommonConstant.UNIQUE

    @classmethod
    async def get_dept_full_name_by_info(cls, query_db: AsyncSession, dept_name: str, ancestors: str):
        """
        根据部门名称和祖先列表获取部门全称
        """
        if not ancestors or ancestors == '0':
            return dept_name

        ancestor_ids = [int(i) for i in ancestors.split(',') if i != '0' and i.strip()]
        if not ancestor_ids:
            return dept_name

        # 获取所有祖先部门信息
        from sqlalchemy import select
        from module_admin.entity.do.sys_do.dept_do import SysDept

        result = await query_db.execute(select(SysDept).where(SysDept.dept_id.in_(ancestor_ids)))
        ancestor_depts = result.scalars().all()

        # 按 ancestors 中的顺序排序
        ancestor_map = {d.dept_id: d.dept_name for d in ancestor_depts}
        path_names = [ancestor_map.get(aid) for aid in ancestor_ids if ancestor_map.get(aid)]
        path_names.append(dept_name)

        return ' / '.join(path_names)

    @classmethod
    async def add_dept_services(cls, query_db: AsyncSession, page_object: DeptModel):
        """
        新增部门信息service

        :param query_db: orm对象
        :param page_object: 新增部门对象
        :return: 新增部门校验结果
        """
        if not await cls.check_dept_name_unique_services(query_db, page_object):
            raise ServiceException(message=f'新增部门{page_object.dept_name}失败，部门名称已存在')
        parent_info = await DeptDao.get_dept_by_id(query_db, page_object.parent_id)
        if parent_info is None:
            # parent_id=0 表示顶级部门（数据库无此 id 行），与现有根部门 ancestors='0' 保持一致
            if page_object.parent_id == 0:
                page_object.ancestors = '0'
                page_object.dept_full_name = page_object.dept_name
            else:
                raise ServiceException(message=f'新增部门{page_object.dept_name}失败，上级部门不存在')
        elif parent_info.status != CommonConstant.DEPT_NORMAL:
            raise ServiceException(message=f'部门{parent_info.dept_name}停用，不允许新增')
        else:
            page_object.ancestors = f'{parent_info.ancestors},{page_object.parent_id}'
            page_object.dept_full_name = await cls.get_dept_full_name_by_info(
                query_db, page_object.dept_name, page_object.ancestors
            )
        try:
            await DeptDao.add_dept_dao(query_db, page_object)
            await query_db.commit()
            return CrudResponseModel(is_success=True, message='新增成功')
        except Exception as e:
            await query_db.rollback()
            raise e

    @classmethod
    async def edit_dept_services(cls, query_db: AsyncSession, page_object: DeptModel):
        """
        编辑部门信息service

        :param query_db: orm对象
        :param page_object: 编辑部门对象
        :return: 编辑部门校验结果
        """
        if not await cls.check_dept_name_unique_services(query_db, page_object):
            raise ServiceException(message=f'修改部门{page_object.dept_name}失败，部门名称已存在')
        elif page_object.dept_id == page_object.parent_id:
            raise ServiceException(message=f'修改部门{page_object.dept_name}失败，上级部门不能是自己')
        elif (
            page_object.status == CommonConstant.DEPT_DISABLE
            and (await DeptDao.count_normal_children_dept_dao(query_db, page_object.dept_id)) > 0
        ):
            raise ServiceException(message=f'修改部门{page_object.dept_name}失败，该部门包含未停用的子部门')
        new_parent_dept = await DeptDao.get_dept_by_id(query_db, page_object.parent_id)
        old_dept = await DeptDao.get_dept_by_id(query_db, page_object.dept_id)
        try:
            if new_parent_dept and old_dept:
                new_ancestors = f'{new_parent_dept.ancestors},{new_parent_dept.dept_id}'
                old_ancestors = old_dept.ancestors
                page_object.ancestors = new_ancestors
                page_object.dept_full_name = await cls.get_dept_full_name_by_info(
                    query_db, page_object.dept_name, page_object.ancestors
                )
                await cls.update_dept_children(
                    query_db, page_object.dept_id, new_ancestors, old_ancestors, page_object.dept_full_name
                )
            else:
                # 即使父级没变，如果自己名字变了也需要更新全路径
                old_dept = await DeptDao.get_dept_by_id(query_db, page_object.dept_id)
                if old_dept and page_object.dept_name != old_dept.dept_name:
                    page_object.dept_full_name = await cls.get_dept_full_name_by_info(
                        query_db, page_object.dept_name, old_dept.ancestors
                    )
                    await cls.update_dept_children(
                        query_db,
                        page_object.dept_id,
                        old_dept.ancestors,
                        old_dept.ancestors,
                        page_object.dept_full_name,
                    )

            edit_dept = page_object.model_dump(exclude_unset=True)
            await DeptDao.edit_dept_dao(query_db, edit_dept)
            # 同步更新该部门下的所有用户的 department 字段
            await UserDao.update_user_dept_info_dao(query_db, page_object.dept_id, page_object.dept_full_name)
            if (
                page_object.status == CommonConstant.DEPT_NORMAL
                and page_object.ancestors
                and page_object.ancestors != 0
            ):
                await cls.update_parent_dept_status_normal(query_db, page_object)
            await query_db.commit()
            return CrudResponseModel(is_success=True, message='更新成功')
        except Exception as e:
            await query_db.rollback()
            raise e

    @classmethod
    async def delete_dept_services(cls, query_db: AsyncSession, page_object: DeleteDeptModel):
        """
        删除部门信息service

        :param query_db: orm对象
        :param page_object: 删除部门对象
        :return: 删除部门校验结果
        """
        if page_object.dept_ids:
            dept_id_list = page_object.dept_ids.split(',')
            try:
                for dept_id in dept_id_list:
                    if (await DeptDao.count_children_dept_dao(query_db, int(dept_id))) > 0:
                        raise ServiceWarning(message='存在下级部门,不允许删除')
                    elif (await DeptDao.count_dept_user_dao(query_db, int(dept_id))) > 0:
                        raise ServiceWarning(message='部门存在用户,不允许删除')

                    await DeptDao.delete_dept_dao(query_db, DeptModel(dept_id=dept_id))
                await query_db.commit()
                return CrudResponseModel(is_success=True, message='删除成功')
            except Exception as e:
                await query_db.rollback()
                raise e
        else:
            raise ServiceException(message='传入部门id为空')

    @classmethod
    async def dept_detail_services(cls, query_db: AsyncSession, dept_id: int):
        """
        获取部门详细信息service

        :param query_db: orm对象
        :param dept_id: 部门id
        :return: 部门id对应的信息
        """
        dept = await DeptDao.get_dept_detail_by_id(query_db, dept_id=dept_id)
        if dept:
            result = DeptModel(**SqlalchemyUtil.serialize_result(dept))
        else:
            result = DeptModel(**dict())

        return result

    @classmethod
    def list_to_tree(cls, permission_list: list) -> list:
        """
        工具方法：根据部门列表信息生成树形嵌套数据

        :param permission_list: 部门列表信息
        :return: 部门树形嵌套数据
        """
        # 使用 dept_full_name 作为标题，前端下拉/列表可以直接显示完整层级路径（如 遂宁分公司 / 船山分公司 / 集客部）
        permission_list = [
            dict(
                key=str(item.dept_id),
                title=item.dept_full_name or item.dept_name,
                value=str(item.dept_id),
                parent_id=str(item.parent_id),
                icon='antd-apartment',
            )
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
    async def replace_first(cls, original_str: str, old_str: str, new_str: str):
        """
        工具方法：替换字符串

        :param original_str: 需要替换的原始字符串
        :param old_str: 用于匹配的字符串
        :param new_str: 替换的字符串
        :return: 替换后的字符串
        """
        if original_str.startswith(old_str):
            return original_str.replace(old_str, new_str, 1)
        else:
            return original_str

    @classmethod
    async def update_parent_dept_status_normal(cls, query_db: AsyncSession, dept: DeptModel):
        """
        更新父部门状态为正常

        :param query_db: orm对象
        :param dept: 部门对象
        :return:
        """
        dept_id_list = dept.ancestors.split(',')
        await DeptDao.update_dept_status_normal_dao(query_db, list(map(int, dept_id_list)))

    @classmethod
    async def update_dept_children(
        cls,
        query_db: AsyncSession,
        dept_id: int,
        new_ancestors: str,
        old_ancestors: str,
        new_parent_full_name: str = None,
    ):
        """
        更新子部门信息

        :param query_db: orm对象
        :param dept_id: 部门id
        :param new_ancestors: 新的祖先
        :param old_ancestors: 旧的祖先
        :param new_parent_full_name: 新的父部门全称
        :return:
        """
        children = await DeptDao.get_children_dept_dao(query_db, dept_id)
        update_children = []
        for child in children:
            child_ancestors = await cls.replace_first(child.ancestors, old_ancestors, new_ancestors)
            # 如果提供了新的父部门全称，直接拼接
            if new_parent_full_name:
                child_full_name = f'{new_parent_full_name} / {child.dept_name}'
            else:
                child_full_name = await cls.get_dept_full_name_by_info(query_db, child.dept_name, child_ancestors)

            update_children.append(
                {'dept_id': child.dept_id, 'ancestors': child_ancestors, 'dept_full_name': child_full_name}
            )
            # 同步更新该子部门下的所有用户的 department 字段
            await UserDao.update_user_dept_info_dao(query_db, child.dept_id, child_full_name)

            # 递归更新更深层的子部门（如果需要）
            # 注意：这里的 get_children_dept_dao 返回的是所有后代，所以不需要显式递归，
            # 但是需要确保逻辑能处理多层。
            # 当前逻辑：如果是多层，上面的 replace_first 已经处理了 ancestors。
            # 这里的 child_full_name 逻辑也应该能处理多层。
            # 实际上，如果 get_children_dept_dao 返回的是所有后代，
            # 那么简单的拼接 new_parent_full_name 只对直接子部门有效。
            # 对于孙子部门，需要根据其新的 ancestors 重新计算全名。
            if not new_parent_full_name:
                update_children[-1]['dept_full_name'] = await cls.get_dept_full_name_by_info(
                    query_db, child.dept_name, child_ancestors
                )
            else:
                # 重新计算，以防是深层子部门
                update_children[-1]['dept_full_name'] = await cls.get_dept_full_name_by_info(
                    query_db, child.dept_name, child_ancestors
                )

        if children:
            await DeptDao.update_dept_children_dao(query_db, update_children)
