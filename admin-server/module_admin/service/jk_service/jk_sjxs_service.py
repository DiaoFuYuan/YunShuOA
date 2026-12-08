import io
import math
from datetime import datetime
from decimal import Decimal, InvalidOperation
from fastapi import Request, UploadFile
from sqlalchemy import update as sql_update
from sqlalchemy.ext.asyncio import AsyncSession
from typing import List
from exceptions.exception import ServiceException
from module_admin.dao.jk_dao.jk_sjxs_dao import JkSjxsDao
from module_admin.entity.do.jk_do.jk_sjxs_do import JkSjxs
from module_admin.entity.vo.common_vo.common_vo import CrudResponseModel
from module_admin.entity.vo.jk_vo.jk_sjxs_vo import DeleteJkSjxsModel, JkSjxsModel, JkSjxsPageQueryModel
from utils.common_util import export_list2excel, get_excel_template
from utils.user_events import on_user_changed, UserChangedEvent

try:
    import pandas as pd  # type: ignore

    _pandas_import_error = None
except Exception as e:  # pragma: no cover
    pd = None  # type: ignore
    _pandas_import_error = e


class JkSjxsService:
    """
    商机线索管理服务层
    """

    DEPT_FIELDS = ('dept_l1', 'dept_l2', 'dept_l3', 'dept_l4')

    @classmethod
    async def build_dept_snapshot_by_dept_info(cls, query_db: AsyncSession, dept_info) -> dict[str, str | None]:
        if not dept_info:
            parts: list[str] = []
        else:
            ancestor_ids = [
                int(item)
                for item in str(dept_info.get('ancestors') or '').split(',')
                if item and item.strip() and item.strip() != '0'
            ]
            dept_name_map = await JkSjxsDao.get_dept_name_map(query_db, ancestor_ids)
            parts = [dept_name_map[dept_id] for dept_id in ancestor_ids if dept_name_map.get(dept_id)]
            leaf_name = (dept_info.get('dept_name') or '').strip()
            if leaf_name:
                parts.append(leaf_name)
        parts = parts[:4]
        return {
            'dept_l1': parts[0] if len(parts) > 0 else None,
            'dept_l2': parts[1] if len(parts) > 1 else None,
            'dept_l3': parts[2] if len(parts) > 2 else None,
            'dept_l4': parts[3] if len(parts) > 3 else None,
        }

    @classmethod
    async def build_dept_snapshot_by_user_id(cls, query_db: AsyncSession, user_id: int | None) -> dict[str, str | None]:
        dept_info = await JkSjxsDao.get_user_dept_info(query_db, user_id)
        return await cls.build_dept_snapshot_by_dept_info(query_db, dept_info)

    @classmethod
    async def build_submitter_snapshot(cls, query_db: AsyncSession, user_id: int | None) -> dict[str, str | None]:
        """根据用户ID获取提交人名称与电话冗余快照（用于写入 jk_sjxs 冗余字段，删用户后仍保留）"""
        if not user_id:
            return {'submitter': None, 'submitter_phone': None}
        user_info = await JkSjxsDao.get_user_dept_info(query_db, user_id)
        if not user_info:
            return {'submitter': None, 'submitter_phone': None}
        # 用户名"用户"是系统默认值，不代表真实姓名，不应写入 submitter
        raw_name = user_info.get('real_name') or user_info.get('nick_name') or user_info.get('phonenumber')
        submitter = raw_name if raw_name and raw_name != '用户' else None
        submitter_phone = user_info.get('phonenumber') or None
        return {'submitter': submitter, 'submitter_phone': submitter_phone}

    @classmethod
    async def fill_dept_snapshot(cls, query_db: AsyncSession, payload: dict, user_id: int | None):
        payload.update(await cls.build_dept_snapshot_by_user_id(query_db, user_id))
        return payload

    @classmethod
    async def get_jk_sjxs_list_services(
        cls, query_db: AsyncSession, query_object: JkSjxsPageQueryModel, is_page: bool = False, allowed_user_ids=None
    ):
        result = await JkSjxsDao.get_jk_sjxs_list(query_db, query_object, is_page, allowed_user_ids=allowed_user_ids)
        rows = result.rows if is_page else result
        sjxs_ids = [row['id'] for row in rows if isinstance(row, dict) and row.get('id')]
        if sjxs_ids:
            op_map = await JkSjxsDao.get_operators_by_sjxs_ids(query_db, sjxs_ids)
            for row in rows:
                if isinstance(row, dict):
                    row['operators'] = op_map.get(row.get('id'), [])
        return result

    @classmethod
    async def add_jk_sjxs_services(cls, request: Request, query_db: AsyncSession, page_object: JkSjxsModel):
        try:
            if not page_object.work_order_no:
                page_object.work_order_no = await JkSjxsDao.generate_work_order_no(query_db)
            dept_snapshot = await cls.build_dept_snapshot_by_user_id(query_db, page_object.user_id)
            for field, value in dept_snapshot.items():
                setattr(page_object, field, value)
            # 写入提交人冗余字段，删用户后名称不丢失
            submitter_snapshot = await cls.build_submitter_snapshot(query_db, page_object.user_id)
            for field, value in submitter_snapshot.items():
                setattr(page_object, field, value)
            await JkSjxsDao.add_jk_sjxs_dao(query_db, page_object)
            await query_db.commit()
            return CrudResponseModel(is_success=True, message='新增成功')
        except Exception as e:
            await query_db.rollback()
            raise e

    @classmethod
    async def edit_jk_sjxs_services(cls, request: Request, query_db: AsyncSession, page_object: JkSjxsModel):
        payload = page_object.model_dump(exclude_unset=True, exclude={'create_time', 'update_time'})
        if not payload.get('id'):
            return CrudResponseModel(is_success=False, message='修改失败，ID为空')
        try:
            existing = await JkSjxsDao.get_jk_sjxs_detail_by_id(query_db, payload.get('id'))
            if existing is None:
                return CrudResponseModel(is_success=False, message='修改失败，数据不存在')
            should_refresh_dept = False
            incoming_user_id = payload.get('user_id')
            if incoming_user_id and incoming_user_id != existing.user_id:
                should_refresh_dept = True
            elif not any(getattr(existing, field, None) for field in cls.DEPT_FIELDS):
                should_refresh_dept = True
            if should_refresh_dept:
                resolved_user_id = incoming_user_id or existing.user_id
                await cls.fill_dept_snapshot(query_db, payload, resolved_user_id)
            # 更新提交人冗余字段（user_id 变更或冗余字段为空时刷新）
            if incoming_user_id and incoming_user_id != existing.user_id or not existing.submitter:
                resolved_user_id = incoming_user_id or existing.user_id
                submitter_snapshot = await cls.build_submitter_snapshot(query_db, resolved_user_id)
                payload.update(submitter_snapshot)
            await JkSjxsDao.edit_jk_sjxs_dao(query_db, payload)
            await query_db.commit()
            return CrudResponseModel(is_success=True, message='修改成功')
        except Exception as e:
            await query_db.rollback()
            raise e

    @classmethod
    async def delete_jk_sjxs_services(cls, request: Request, query_db: AsyncSession, page_object: DeleteJkSjxsModel):
        if page_object.ids:
            try:
                ids = page_object.ids.split(',')
                await JkSjxsDao.delete_jk_sjxs_dao(query_db, ids)
                await query_db.commit()
                return CrudResponseModel(is_success=True, message='删除成功')
            except Exception as e:
                await query_db.rollback()
                raise e
        return CrudResponseModel(is_success=False, message='删除失败，ID为空')

    @classmethod
    async def get_jk_sjxs_detail_services(cls, query_db: AsyncSession, jk_sjxs_id: int):
        jk_sjxs_detail = await JkSjxsDao.get_jk_sjxs_detail_by_id(query_db, jk_sjxs_id)
        if jk_sjxs_detail:
            return JkSjxsModel.model_validate(jk_sjxs_detail)
        return JkSjxsModel()

    @staticmethod
    async def export_jk_sjxs_list_services(jk_sjxs_list: List):
        columns = [
            '关联工单编号',
            '提交人',
            '一级归属',
            '二级归属',
            '三级归属',
            '四级归属',
            '提交人电话',
            '提交地点',
            '集团编码',
            '集团名称',
            '集团类型',
            '具体行业',
            '所属场景',
            '所属类型',
            '成员数',
            '异网运营商:电信',
            '异网运营商:联通',
            '异网运营商:广电',
            '异网运营商:其他运营商',
            '其他运营商名称',
            '关键人',
            '关键人职位',
            '关键人电话',
            '客户本网业务需求',
            '当前客户痛点',
            '潜在商机',
            '潜在商机金额',
            '已闭环',
            '创建时间',
            '更新时间',
        ]
        biz_type_map = {
            'zhuanxian': '专线',
            'kuandai': '宽带类',
            'gongyouyun': '公有云',
            'wulianwang': '物联网',
            'idc': 'IDC',
            'ftto': 'FTTO',
            'qianliyan': '千里眼',
            'duancai': '短彩类',
        }

        def format_operator_business(operator_type: str, operators: list) -> str:
            if not operators:
                return '无'
            op = next((o for o in operators if o.get('operator_type') == operator_type), None)
            if not op or not op.get('businesses'):
                return '无'
            parts = []
            for index, b in enumerate(op['businesses'], start=1):
                biz_type = biz_type_map.get(b.get('business_type', ''), b.get('business_type', ''))
                path = b.get('path', '')
                price = b.get('price')
                expire = b.get('expire', '')
                biz_str = f'业务类型{index}：{biz_type}'
                if path:
                    biz_str += f'；办理路径：{path}'
                if price is not None:
                    biz_str += f'；资费价格：{price}'
                if expire:
                    biz_str += f'；合约到期：{expire}'
                parts.append(f'{biz_str}。')
            return '\n'.join(parts)

        data = jk_sjxs_list or []
        new_data = []

        for item in data:
            operators = item.get('operators', [])
            other_op = next((o for o in operators if o.get('operator_type') == 'other'), None)
            
            row = {
                '关联工单编号': item.get('work_order_no', ''),
                '提交人': item.get('submitter', ''),
                '一级归属': item.get('dept_l1', ''),
                '二级归属': item.get('dept_l2', ''),
                '三级归属': item.get('dept_l3', ''),
                '四级归属': item.get('dept_l4', ''),
                '提交人电话': item.get('submitter_phone', '') or '-',
                '提交地点': item.get('location', ''),
                '集团编码': item.get('group_code', ''),
                '集团名称': item.get('group_name', ''),
                '集团类型': item.get('group_type', ''),
                '具体行业': item.get('specific_industry', ''),
                '所属场景': item.get('specific_scene', ''),
                '所属类型': item.get('belong_type', ''),
                '成员数': item.get('group_member_count', ''),
                '异网运营商:电信': format_operator_business('telecom', operators),
                '异网运营商:联通': format_operator_business('unicom', operators),
                '异网运营商:广电': format_operator_business('guangdian', operators),
                '异网运营商:其他运营商': format_operator_business('other', operators),
                '其他运营商名称': other_op.get('operator_name', '') if other_op else '',
                '关键人': item.get('contact_name', ''),
                '关键人职位': item.get('contact_position', ''),
                '关键人电话': item.get('contact_phone', '') or '-',
                '客户本网业务需求': item.get('current_business_requirements', ''),
                '当前客户痛点': item.get('customer_pain_points', ''),
                '潜在商机': item.get('potential_opportunity', ''),
                '潜在商机金额': item.get('potential_opportunity_amount', ''),
                '已闭环': '是' if item.get('is_closed_loop') else '否',
                '创建时间': item.get('create_time', ''),
                '更新时间': item.get('update_time', ''),
            }
            new_data.append(row)
        return export_list2excel(columns, new_data)

    @classmethod
    async def batch_import_jk_sjxs_services(
        cls,
        query_db: AsyncSession,
        file: UploadFile,
        update_support: bool,
        current_user,
    ):
        header_dict = {
            'ID': 'id',
            '用户ID': 'user_id',
            '关联工单编号': 'work_order_no',
            '集团编码': 'group_code',
            '集团名称': 'group_name',
            '集团类型': 'group_type',
            '具体行业': 'specific_industry',
            '所属具体场景': 'specific_scene',
            '所属场景': 'specific_scene',
            '所属类型': 'belong_type',
            '产品类型/产品号': 'product_type_number',
            '集团成员数量': 'group_member_count',
            '成员数': 'group_member_count',
            '当前使用本网业务情况': 'current_business_requirements',
            '当前业务需求': 'current_business_requirements',
            '当前使用异网业务情况': 'current_other_business',
            '当前客户痛点': 'customer_pain_points',
            '潜在商机': 'potential_opportunity',
            '潜在商机金额': 'potential_opportunity_amount',
            '关键人姓名': 'contact_name',
            '关键人': 'contact_name',
            '关键人职位': 'contact_position',
            '关键人联系电话': 'contact_phone',
            '关键人电话': 'contact_phone',
            '提交地点': 'location',
            '是否已闭环': 'is_closed_loop',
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

        def parse_optional_int(value: object, field_label: str, row_no: int):
            raw = normalize_excel_cell(value)
            if not raw:
                return None
            try:
                return int(float(raw))
            except Exception as exc:
                raise ServiceException(message=f'{row_no}.{field_label}格式不正确') from exc

        def parse_optional_decimal(value: object, field_label: str, row_no: int):
            raw = normalize_excel_cell(value)
            if not raw:
                return None
            try:
                return Decimal(raw)
            except (InvalidOperation, ValueError) as exc:
                raise ServiceException(message=f'{row_no}.{field_label}格式不正确') from exc

        def parse_optional_bool(value: object, field_label: str, row_no: int):
            raw = normalize_excel_cell(value)
            if not raw:
                return None
            normalized = raw.lower()
            if normalized in {'1', 'true', 'yes', 'y', '是', '已闭环'}:
                return True
            if normalized in {'0', 'false', 'no', 'n', '否', '未闭环'}:
                return False
            raise ServiceException(message=f'{row_no}.{field_label}格式不正确')

        current_user_id = None
        if current_user and current_user.user:
            current_user_id = current_user.user.user_id

        insert_count = 0
        update_count = 0
        error_messages: list[str] = []

        try:
            for index, row in enumerate(records or [], start=1):
                try:
                    record_id = parse_optional_int(row.get('id'), 'ID', index)
                    import_user_id = parse_optional_int(row.get('user_id'), '用户ID', index)
                    group_code = normalize_excel_cell(row.get('group_code'))
                    if not group_code:
                        error_messages.append(f'{index}.集团编码不能为空')
                        continue

                    group_member_count = parse_optional_int(row.get('group_member_count'), '集团成员数量', index)
                    potential_opportunity_amount = parse_optional_decimal(
                        row.get('potential_opportunity_amount'), '潜在商机金额', index
                    )
                    is_closed_loop = parse_optional_bool(row.get('is_closed_loop'), '是否已闭环', index)

                    payload = {
                        'user_id': import_user_id,
                        'work_order_no': normalize_excel_cell(row.get('work_order_no')) or None,
                        'group_code': group_code,
                        'group_name': normalize_excel_cell(row.get('group_name')) or None,
                        'group_type': normalize_excel_cell(row.get('group_type')) or None,
                        'specific_industry': normalize_excel_cell(row.get('specific_industry')) or None,
                        'specific_scene': normalize_excel_cell(row.get('specific_scene')) or None,
                        'belong_type': normalize_excel_cell(row.get('belong_type')) or None,
                        'product_type_number': normalize_excel_cell(row.get('product_type_number')) or None,
                        'group_member_count': group_member_count,
                        'current_business_requirements': normalize_excel_cell(
                            row.get('current_business_requirements')
                        ) or None,
                        'current_other_business': normalize_excel_cell(row.get('current_other_business')) or None,
                        'customer_pain_points': normalize_excel_cell(row.get('customer_pain_points')) or None,
                        'potential_opportunity': normalize_excel_cell(row.get('potential_opportunity')) or None,
                        'potential_opportunity_amount': potential_opportunity_amount,
                        'contact_name': normalize_excel_cell(row.get('contact_name')) or None,
                        'contact_position': normalize_excel_cell(row.get('contact_position')) or None,
                        'contact_phone': normalize_excel_cell(row.get('contact_phone')) or None,
                        'is_closed_loop': is_closed_loop,
                    }

                    if update_support and record_id:
                        existing = await JkSjxsDao.get_jk_sjxs_detail_by_id(query_db, record_id)
                        if existing:
                            update_payload = {'id': record_id, **payload}
                            if update_payload.get('user_id') is None:
                                update_payload['user_id'] = existing.user_id
                            if (
                                update_payload.get('user_id')
                                and update_payload.get('user_id') != existing.user_id
                            ) or not any(getattr(existing, field, None) for field in cls.DEPT_FIELDS):
                                await cls.fill_dept_snapshot(query_db, update_payload, update_payload.get('user_id'))
                            # 更新提交人冗余字段（user_id 变更时刷新）
                            if update_payload.get('user_id') and update_payload.get('user_id') != existing.user_id:
                                submitter_snapshot = await cls.build_submitter_snapshot(query_db, update_payload.get('user_id'))
                                update_payload.update(submitter_snapshot)
                            await JkSjxsDao.edit_jk_sjxs_dao(query_db, update_payload)
                            update_count += 1
                            continue

                    if payload.get('user_id') is None:
                        payload['user_id'] = current_user_id
                    if payload.get('user_id') is None:
                        error_messages.append(f'{index}.用户ID不能为空')
                        continue

                    if not payload.get('work_order_no'):
                        payload['work_order_no'] = await JkSjxsDao.generate_work_order_no(query_db)

                    await cls.fill_dept_snapshot(query_db, payload, payload.get('user_id'))
                    # 写入提交人冗余字段，删用户后名称不丢失
                    submitter_snapshot = await cls.build_submitter_snapshot(query_db, payload.get('user_id'))
                    payload.update(submitter_snapshot)
                    await JkSjxsDao.add_jk_sjxs_dao(query_db, JkSjxsModel(**payload))
                    insert_count += 1
                except ServiceException as exc:
                    error_messages.append(exc.message)

            await query_db.commit()
        except Exception as e:
            await query_db.rollback()
            raise e

        summary = f'导入完成，新增{insert_count}条'
        if update_support:
            summary += f'，更新{update_count}条'
        if error_messages:
            summary += f'，失败{len(error_messages)}条'
            summary = f'{summary}\n' + '\n'.join(error_messages)
        return CrudResponseModel(is_success=True, message=summary)

    @staticmethod
    async def get_jk_sjxs_import_template_services():
        header_list = [
            'ID',
            '用户ID',
            '关联工单编号',
            '集团编码',
            '集团名称',
            '集团类型',
            '具体行业',
            '所属具体场景',
            '所属类型',
            '产品类型/产品号',
            '集团成员数量',
            '当前业务需求',
            '当前使用异网业务情况',
            '当前客户痛点',
            '潜在商机',
            '潜在商机金额',
            '关键人姓名',
            '关键人职位',
            '关键人联系电话',
            '提交地点',
            '是否已闭环',
        ]
        selector_header_list = ['是否已闭环']
        option_list = [{'是否已闭环': ['否', '是']}]
        return get_excel_template(
            header_list=header_list, selector_header_list=selector_header_list, option_list=option_list
        )


# ── 用户变更事件监听 ──
@on_user_changed
async def _sync_sjxs_on_user_changed(db: AsyncSession, event: UserChangedEvent):
    """用户信息变更后同步 jk_sjxs 冗余字段（通过 user_id 精确匹配）"""
    if not event.name_changed and not event.phone_changed and not event.dept_changed:
        return
    sjxs_update = {}
    if event.name_changed:
        sjxs_update['submitter'] = event.new_display_name
    if event.phone_changed:
        sjxs_update['submitter_phone'] = event.new_phone
    if event.dept_changed:
        # 部门层级快照由 UserService 预填在事件中
        sjxs_update.update({
            'dept_l1': event.dept_l1,
            'dept_l2': event.dept_l2,
            'dept_l3': event.dept_l3,
            'dept_l4': event.dept_l4,
        })
    if sjxs_update:
        await db.execute(
            sql_update(JkSjxs).where(JkSjxs.user_id == event.user_id).values(**sjxs_update)
        )
