import io
import math
from datetime import datetime
from fastapi import UploadFile
from sqlalchemy.ext.asyncio import AsyncSession
from config.constant import CommonConstant
from exceptions.exception import ServiceException
from module_admin.dao.sys_dao.notice_dao import NoticeDao
from module_admin.entity.vo.common_vo.common_vo import CrudResponseModel
from module_admin.entity.vo.sys_vo.notice_vo import DeleteNoticeModel, NoticeModel, NoticePageQueryModel
from utils.common_util import export_list2excel, get_excel_template, SqlalchemyUtil

try:
    import pandas as pd  # type: ignore

    _pandas_import_error = None
except Exception as e:  # pragma: no cover
    pd = None  # type: ignore
    _pandas_import_error = e


class NoticeService:
    """
    通知公告管理模块服务层
    """

    @classmethod
    async def get_notice_list_services(
        cls, query_db: AsyncSession, query_object: NoticePageQueryModel, is_page: bool = True
    ):
        """
        获取通知公告列表信息service

        :param query_db: orm对象
        :param query_object: 查询参数对象
        :param is_page: 是否开启分页
        :return: 通知公告列表信息对象
        """
        notice_list_result = await NoticeDao.get_notice_list(query_db, query_object, is_page)

        if isinstance(notice_list_result, list):
            for item in notice_list_result:
                notice_content = item.get('notice_content')
                if isinstance(notice_content, (bytes, bytearray, memoryview)):
                    item['notice_content'] = bytes(notice_content).decode('utf-8', errors='ignore')
        else:
            for item in notice_list_result.rows:
                notice_content = item.get('notice_content')
                if isinstance(notice_content, (bytes, bytearray, memoryview)):
                    item['notice_content'] = bytes(notice_content).decode('utf-8', errors='ignore')

        return notice_list_result

    @staticmethod
    async def export_notice_list_services(notice_list: list):
        mapping_dict = {
            'notice_id': '公告ID',
            'notice_title': '公告标题',
            'notice_type': '公告类型',
            'notice_content': '公告内容',
            'status': '公告状态',
            'is_urgent': '是否紧急',
            'create_by': '创建者',
            'create_time': '创建时间',
            'update_by': '更新者',
            'update_time': '更新时间',
            'remark': '备注',
        }

        data = notice_list or []
        for item in data:
            if item.get('notice_type') == '1':
                item['notice_type'] = '通知'
            elif item.get('notice_type') == '2':
                item['notice_type'] = '公告'
            if item.get('status') == '0':
                item['status'] = '正常'
            elif item.get('status') == '1':
                item['status'] = '关闭'
            if item.get('is_urgent') in {1, '1'}:
                item['is_urgent'] = '紧急'
            elif item.get('is_urgent') in {0, '0', None, ''}:
                item['is_urgent'] = '正常'

        new_data = [{mapping_dict.get(k): v for k, v in item.items() if mapping_dict.get(k)} for item in data]
        return export_list2excel(new_data)

    @classmethod
    async def batch_import_notice_services(
        cls,
        query_db: AsyncSession,
        file: UploadFile,
        update_support: bool,
        current_user,
    ):
        header_dict = {
            '公告标题': 'notice_title',
            '公告类型': 'notice_type',
            '公告内容': 'notice_content',
            '公告状态': 'status',
            '是否紧急': 'is_urgent',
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

        def normalize_notice_type(value: str) -> str:
            v = (value or '').strip()
            if v in {'1', '2'}:
                return v
            if v == '通知':
                return '1'
            if v == '公告':
                return '2'
            return ''

        def normalize_status(value: str) -> str:
            if not value:
                return '0'
            v = value.strip()
            if v in {'0', '1'}:
                return v
            if v in {'正常', '启用'}:
                return '0'
            if v in {'关闭', '停用', '禁用'}:
                return '1'
            return v

        def normalize_is_urgent(value: str) -> int:
            if not value:
                return 0
            v = value.strip()
            if v in {'0', '1'}:
                return int(v)
            if v in {'正常'}:
                return 0
            if v in {'紧急'}:
                return 1
            return 0

        add_error_result: list[str] = []
        count = 0
        try:
            for row in records:
                count += 1
                notice_title = normalize_excel_cell(row.get('notice_title'))
                notice_type_raw = normalize_excel_cell(row.get('notice_type'))
                notice_content = normalize_excel_cell(row.get('notice_content'))
                status_raw = normalize_excel_cell(row.get('status'))
                is_urgent_raw = normalize_excel_cell(row.get('is_urgent'))
                remark = normalize_excel_cell(row.get('remark'))

                if not notice_title:
                    add_error_result.append(f'{count}.公告标题不能为空')
                    continue

                notice_type = normalize_notice_type(notice_type_raw)
                if not notice_type:
                    add_error_result.append(f'{count}.公告类型不能为空')
                    continue

                status = normalize_status(status_raw)
                if status not in {'0', '1'}:
                    add_error_result.append(f'{count}.公告状态只能是正常/关闭或0/1')
                    continue

                is_urgent = normalize_is_urgent(is_urgent_raw)

                add_notice = NoticeModel(
                    notice_title=notice_title,
                    notice_type=notice_type,
                    notice_content=notice_content or None,
                    status=status,
                    is_urgent=is_urgent,
                    remark=remark or None,
                    create_by=current_user.user.phonenumber,
                    create_time=datetime.now(),
                    update_by=current_user.user.phonenumber,
                    update_time=datetime.now(),
                )
                add_notice.validate_fields()

                existing = await NoticeDao.get_notice_detail_by_info(
                    query_db, NoticeModel(notice_title=notice_title, notice_type=notice_type)
                )
                if existing:
                    if not update_support:
                        add_error_result.append(f'{count}.公告{notice_title}已存在')
                        continue
                    payload = add_notice.model_dump(exclude_unset=True)
                    payload['notice_id'] = int(existing.notice_id)
                    await NoticeDao.edit_notice_dao(query_db, payload)
                else:
                    if not await cls.check_notice_unique_services(query_db, add_notice):
                        add_error_result.append(f'{count}.公告{notice_title}已存在')
                        continue
                    await NoticeDao.add_notice_dao(query_db, add_notice)

            await query_db.commit()
            return CrudResponseModel(is_success=True, message='\n'.join(add_error_result))
        except Exception as e:
            await query_db.rollback()
            raise e

    @staticmethod
    async def get_notice_import_template_services():
        header_list = ['公告标题', '公告类型', '公告内容', '公告状态', '是否紧急', '备注']
        selector_header_list = ['公告类型', '公告状态', '是否紧急']
        option_list = [
            {'公告类型': ['通知', '公告']},
            {'公告状态': ['正常', '关闭']},
            {'是否紧急': ['正常', '紧急']},
        ]
        return get_excel_template(header_list=header_list, selector_header_list=selector_header_list, option_list=option_list)

    @classmethod
    async def check_notice_unique_services(cls, query_db: AsyncSession, page_object: NoticeModel):
        """
        校验通知公告是否存在service

        :param query_db: orm对象
        :param page_object: 通知公告对象
        :return: 校验结果
        """
        notice_id = -1 if page_object.notice_id is None else page_object.notice_id
        notice = await NoticeDao.get_notice_detail_by_info(query_db, page_object)
        if notice and notice.notice_id != notice_id:
            return CommonConstant.NOT_UNIQUE
        return CommonConstant.UNIQUE

    @classmethod
    async def add_notice_services(cls, query_db: AsyncSession, page_object: NoticeModel):
        """
        新增通知公告信息service

        :param query_db: orm对象
        :param page_object: 新增通知公告对象
        :return: 新增通知公告校验结果
        """
        if not await cls.check_notice_unique_services(query_db, page_object):
            raise ServiceException(message=f'新增通知公告{page_object.notice_title}失败，通知公告已存在')
        else:
            try:
                if isinstance(page_object.notice_content, (bytes, bytearray)):
                    page_object.notice_content = page_object.notice_content.decode('utf-8', errors='ignore')
                await NoticeDao.add_notice_dao(query_db, page_object)
                await query_db.commit()
                return CrudResponseModel(is_success=True, message='新增成功')
            except Exception as e:
                await query_db.rollback()
                raise e

    @classmethod
    async def edit_notice_services(cls, query_db: AsyncSession, page_object: NoticeModel):
        """
        编辑通知公告信息service

        :param query_db: orm对象
        :param page_object: 编辑通知公告对象
        :return: 编辑通知公告校验结果
        """
        edit_notice = page_object.model_dump(exclude_unset=True)
        notice_info = await cls.notice_detail_services(query_db, page_object.notice_id)
        if notice_info.notice_id:
            if not await cls.check_notice_unique_services(query_db, page_object):
                raise ServiceException(message=f'修改通知公告{page_object.notice_title}失败，通知公告已存在')
            else:
                try:
                    await NoticeDao.edit_notice_dao(query_db, edit_notice)
                    await query_db.commit()
                    return CrudResponseModel(is_success=True, message='更新成功')
                except Exception as e:
                    await query_db.rollback()
                    raise e
        else:
            raise ServiceException(message='通知公告不存在')

    @classmethod
    async def change_notice_status_services(cls, query_db: AsyncSession, page_object: NoticeModel):
        if not page_object.notice_id:
            raise ServiceException(message='传入通知公告id为空')
        notice_info = await cls.notice_detail_services(query_db, page_object.notice_id)
        if not notice_info.notice_id:
            raise ServiceException(message='通知公告不存在')
        try:
            await NoticeDao.edit_notice_dao(query_db, page_object.model_dump(exclude_unset=True))
            await query_db.commit()
            return CrudResponseModel(is_success=True, message='更新成功')
        except Exception as e:
            await query_db.rollback()
            raise e

    @classmethod
    async def delete_notice_services(cls, query_db: AsyncSession, page_object: DeleteNoticeModel):
        """
        删除通知公告信息service

        :param query_db: orm对象
        :param page_object: 删除通知公告对象
        :return: 删除通知公告校验结果
        """
        if page_object.notice_ids:
            notice_id_list = page_object.notice_ids.split(',')
            try:
                for notice_id in notice_id_list:
                    await NoticeDao.delete_notice_dao(query_db, NoticeModel(notice_id=notice_id))
                await query_db.commit()
                return CrudResponseModel(is_success=True, message='删除成功')
            except Exception as e:
                await query_db.rollback()
                raise e
        else:
            raise ServiceException(message='传入通知公告id为空')

    @classmethod
    async def notice_detail_services(cls, query_db: AsyncSession, notice_id: int):
        """
        获取通知公告详细信息service

        :param query_db: orm对象
        :param notice_id: 通知公告id
        :return: 通知公告id对应的信息
        """
        notice = await NoticeDao.get_notice_detail_by_id(query_db, notice_id=notice_id)
        if notice:
            notice_dict = SqlalchemyUtil.serialize_result(notice)
            notice_content = notice_dict.get('notice_content')
            if isinstance(notice_content, (bytes, bytearray, memoryview)):
                notice_dict['notice_content'] = bytes(notice_content).decode('utf-8', errors='ignore')
            result = NoticeModel(**notice_dict)
        else:
            result = NoticeModel(**dict())

        return result
