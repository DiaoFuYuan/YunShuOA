import io
import math
from datetime import datetime
from fastapi import UploadFile
from sqlalchemy.ext.asyncio import AsyncSession
from typing import List
from config.constant import CommonConstant
from exceptions.exception import ServiceException
from module_admin.dao.sys_dao.post_dao import PostDao
from module_admin.entity.vo.common_vo.common_vo import CrudResponseModel
from module_admin.entity.vo.sys_vo.post_vo import DeletePostModel, PostModel, PostPageQueryModel
from utils.common_util import export_list2excel, get_excel_template, SqlalchemyUtil

try:
    import pandas as pd  # type: ignore

    _pandas_import_error = None
except Exception as e:  # pragma: no cover
    pd = None  # type: ignore
    _pandas_import_error = e


class PostService:
    """
    岗位管理模块服务层
    """

    @classmethod
    async def get_post_list_services(
        cls, query_db: AsyncSession, query_object: PostPageQueryModel, is_page: bool = False
    ):
        """
        获取岗位列表信息service

        :param query_db: orm对象
        :param query_object: 查询参数对象
        :param is_page: 是否开启分页
        :return: 岗位列表信息对象
        """
        post_list_result = await PostDao.get_post_list(query_db, query_object, is_page)

        return post_list_result

    @classmethod
    async def check_post_name_unique_services(cls, query_db: AsyncSession, page_object: PostModel):
        """
        检查岗位名称是否唯一service

        :param query_db: orm对象
        :param page_object: 岗位对象
        :return: 校验结果
        """
        post_id = -1 if page_object.post_id is None else page_object.post_id
        post = await PostDao.get_post_detail_by_info(query_db, PostModel(post_name=page_object.post_name))
        if post and post.post_id != post_id:
            return CommonConstant.NOT_UNIQUE
        return CommonConstant.UNIQUE

    @classmethod
    async def check_post_code_unique_services(cls, query_db: AsyncSession, page_object: PostModel):
        """
        检查岗位编码是否唯一service

        :param query_db: orm对象
        :param page_object: 岗位对象
        :return: 校验结果
        """
        post_id = -1 if page_object.post_id is None else page_object.post_id
        post = await PostDao.get_post_detail_by_info(query_db, PostModel(post_code=page_object.post_code))
        if post and post.post_id != post_id:
            return CommonConstant.NOT_UNIQUE
        return CommonConstant.UNIQUE

    @classmethod
    async def add_post_services(cls, query_db: AsyncSession, page_object: PostModel):
        """
        新增岗位信息service

        :param query_db: orm对象
        :param page_object: 新增岗位对象
        :return: 新增岗位校验结果
        """
        if not await cls.check_post_name_unique_services(query_db, page_object):
            raise ServiceException(message=f'新增岗位{page_object.post_name}失败，岗位名称已存在')
        elif not await cls.check_post_code_unique_services(query_db, page_object):
            raise ServiceException(message=f'新增岗位{page_object.post_name}失败，岗位编码已存在')
        else:
            try:
                await PostDao.add_post_dao(query_db, page_object)
                await query_db.commit()
                return CrudResponseModel(is_success=True, message='新增成功')
            except Exception as e:
                await query_db.rollback()
                raise e

    @classmethod
    async def edit_post_services(cls, query_db: AsyncSession, page_object: PostModel):
        """
        编辑岗位信息service

        :param query_db: orm对象
        :param page_object: 编辑岗位对象
        :return: 编辑岗位校验结果
        """
        edit_post = page_object.model_dump(exclude_unset=True)
        post_info = await cls.post_detail_services(query_db, page_object.post_id)
        if post_info.post_id:
            if not await cls.check_post_name_unique_services(query_db, page_object):
                raise ServiceException(message=f'修改岗位{page_object.post_name}失败，岗位名称已存在')
            elif not await cls.check_post_code_unique_services(query_db, page_object):
                raise ServiceException(message=f'修改岗位{page_object.post_name}失败，岗位编码已存在')
            else:
                try:
                    await PostDao.edit_post_dao(query_db, edit_post)
                    await query_db.commit()
                    return CrudResponseModel(is_success=True, message='更新成功')
                except Exception as e:
                    await query_db.rollback()
                    raise e
        else:
            raise ServiceException(message='岗位不存在')

    @classmethod
    async def delete_post_services(cls, query_db: AsyncSession, page_object: DeletePostModel):
        """
        删除岗位信息service

        :param query_db: orm对象
        :param page_object: 删除岗位对象
        :return: 删除岗位校验结果
        """
        if page_object.post_ids:
            post_id_list = page_object.post_ids.split(',')
            try:
                for post_id in post_id_list:
                    post = await cls.post_detail_services(query_db, int(post_id))
                    if (await PostDao.count_user_post_dao(query_db, int(post_id))) > 0:
                        raise ServiceException(message=f'{post.post_name}已分配，不能删除')
                    await PostDao.delete_post_dao(query_db, PostModel(post_id=post_id))
                await query_db.commit()
                return CrudResponseModel(is_success=True, message='删除成功')
            except Exception as e:
                await query_db.rollback()
                raise e
        else:
            raise ServiceException(message='传入岗位id为空')

    @classmethod
    async def post_detail_services(cls, query_db: AsyncSession, post_id: int):
        """
        获取岗位详细信息service

        :param query_db: orm对象
        :param post_id: 岗位id
        :return: 岗位id对应的信息
        """
        post = await PostDao.get_post_detail_by_id(query_db, post_id=post_id)
        if post:
            result = PostModel(**SqlalchemyUtil.serialize_result(post))
        else:
            result = PostModel(**dict())

        return result

    @staticmethod
    async def export_post_list_services(post_list: List):
        """
        导出岗位信息service

        :param post_list: 岗位信息列表
        :return: 岗位信息对应excel的二进制数据
        """
        # 创建一个映射字典，将英文键映射到中文键
        mapping_dict = {
            'post_id': '岗位编号',
            'post_code': '岗位编码',
            'post_name': '岗位名称',
            'post_sort': '显示顺序',
            'status': '状态',
            'create_by': '创建者',
            'create_time': '创建时间',
            'update_by': '更新者',
            'update_time': '更新时间',
            'remark': '备注',
        }

        data = post_list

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
    async def batch_import_post_services(
        cls,
        query_db: AsyncSession,
        file: UploadFile,
        update_support: bool,
        current_user,
    ):
        header_dict = {
            '岗位编码': 'post_code',
            '岗位名称': 'post_name',
            '显示顺序': 'post_sort',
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
                post_code = normalize_excel_cell(row.get('post_code'))
                post_name = normalize_excel_cell(row.get('post_name'))
                post_sort_raw = normalize_excel_cell(row.get('post_sort'))
                status_raw = normalize_excel_cell(row.get('status'))
                remark = normalize_excel_cell(row.get('remark'))

                if not post_code:
                    add_error_result.append(f'{count}.岗位编码不能为空')
                    continue
                if not post_name:
                    add_error_result.append(f'{count}.岗位名称不能为空')
                    continue

                post_sort = 0
                if post_sort_raw:
                    try:
                        post_sort = int(float(post_sort_raw))
                    except Exception:
                        add_error_result.append(f'{count}.显示顺序格式不正确')
                        continue

                status = normalize_status(status_raw)
                add_post = PostModel(
                    post_code=post_code,
                    post_name=post_name,
                    post_sort=post_sort,
                    status=status,
                    remark=remark or None,
                    create_by=current_user.user.phonenumber,
                    create_time=datetime.now(),
                    update_by=current_user.user.phonenumber,
                    update_time=datetime.now(),
                )
                add_post.validate_fields()

                existing = await PostDao.get_post_detail_by_info(query_db, PostModel(post_code=post_code))
                if existing:
                    if not update_support:
                        add_error_result.append(f'{count}.岗位编码{post_code}已存在')
                        continue
                    add_post.post_id = int(existing.post_id)
                    if not await cls.check_post_name_unique_services(query_db, add_post):
                        add_error_result.append(f'{count}.岗位名称{post_name}已存在')
                        continue
                    if not await cls.check_post_code_unique_services(query_db, add_post):
                        add_error_result.append(f'{count}.岗位编码{post_code}已存在')
                        continue
                    payload = add_post.model_dump(exclude_unset=True)
                    payload['post_id'] = int(existing.post_id)
                    await PostDao.edit_post_dao(query_db, payload)
                else:
                    if not await cls.check_post_name_unique_services(query_db, add_post):
                        add_error_result.append(f'{count}.岗位名称{post_name}已存在')
                        continue
                    if not await cls.check_post_code_unique_services(query_db, add_post):
                        add_error_result.append(f'{count}.岗位编码{post_code}已存在')
                        continue
                    await PostDao.add_post_dao(query_db, add_post)

            await query_db.commit()
            return CrudResponseModel(is_success=True, message='\n'.join(add_error_result))
        except Exception as e:
            await query_db.rollback()
            raise e

    @staticmethod
    async def get_post_import_template_services():
        header_list = ['岗位编码', '岗位名称', '显示顺序', '状态', '备注']
        selector_header_list = []
        option_list = []
        return get_excel_template(header_list=header_list, selector_header_list=selector_header_list, option_list=option_list)
