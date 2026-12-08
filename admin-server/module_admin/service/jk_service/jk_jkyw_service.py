import csv
import io
from decimal import Decimal
from typing import List

from fastapi import UploadFile
from sqlalchemy import update as sql_update
from sqlalchemy.ext.asyncio import AsyncSession

from module_admin.dao.jk_dao.jk_jkyw_dao import JkJkywDao
from module_admin.entity.do.jk_do.jk_jkyw_do import JkJkyw
from module_admin.entity.vo.jk_vo.jk_jkyw_vo import JkJkywPageQueryModel
from utils.common_util import get_excel_template
from utils.user_events import on_user_changed, UserChangedEvent

try:
    import pandas as pd  # type: ignore

    _pandas_import_error = None
except Exception as e:  # pragma: no cover
    pd = None  # type: ignore
    _pandas_import_error = e


class JkJkywService:
    """
    集团业务服务层
    """

    EXPORT_FIELDS = [
        ('id', 'ID'),
        ('user_district', '客户经理所属区县'),
        ('user_phonenumber', '客户经理号码'),
        ('user_code', '客户经理工号'),
        ('user_name', '客户经理名称'),
        ('group_code', '集团编码'),
        ('group_name', '集团名称'),
        ('group_level', '集团等级'),
        ('g_zhuanxian', '集团专线'),
        ('zhuanxian_weishi', '专线卫士'),
        ('yidong_yun', '移动云'),
        ('dashuju_chanpin', '大数据产品'),
        ('yun_mas', '云MAS'),
        ('wulianwang_pb', '物联网(pb)'),
        ('qianliyan', '千里眼'),
        ('idc', 'IDC'),
        ('g_5g_duomeiti', '5G多媒体消息（标准版）'),
        ('g_5g_zhuanwang', '5G专网'),
        ('cmiot', 'CMIOT'),
        ('e_qi_zhuanwang', 'e企组网'),
        ('ict_5g', 'ICT-5G'),
        ('ict_other', 'ICT-其他'),
        ('ict_yun', 'ICT-云'),
        ('idc_top55', 'IDCTOP55'),
        ('its', 'ITS'),
        ('mas_other', 'MAS类其他'),
        ('volte_baomi', 'Volte保密通信业务'),
        ('v_net', 'V网'),
        ('duanhao_duancai', '短号短彩信'),
        ('hangye_zhongduan', '行业终端'),
        ('he_duijiang', '和对讲'),
        ('he_jiaoyu', '和教育(含家教产品)'),
        ('jituan_yinpin', '集团音频彩铃'),
        ('lei_hangye_yy', '类行业行业应用'),
        ('liangzi_tongxin', '量子通信'),
        ('liuliang_tongfu', '流量统付'),
        ('qiye_shipin', '企业视频彩铃'),
        ('qingchun_ka', '青春卡'),
        ('wangluo_jiasu', '网络加速权益产品'),
        ('xinchuang_yun', '信创云'),
        ('yidong_crm', '移动CRM'),
        ('yidong_bangong', '移动办公'),
        ('yun_bangong', '云办公'),
        ('yun_qixin', '云企信'),
        ('yun_shixun', '云视讯'),
        ('zhihui_aijia', '智慧爱家'),
        ('zhihui_shangwu', '智慧商务'),
        ('total', '总计'),
    ]

    @classmethod
    async def get_jk_jkyw_list_services(
        cls,
        query_db: AsyncSession,
        query_object: JkJkywPageQueryModel,
        is_page: bool = False,
        branch_name: str | None = None,
    ):
        return await JkJkywDao.get_jk_jkyw_list(query_db, query_object, is_page, branch_name=branch_name)

    @staticmethod
    def _extract_branch_name(user_district: str | None):
        if not user_district:
            return '未归属'
        parts = [part.strip() for part in user_district.split('/') if part and part.strip()]
        if len(parts) >= 2:
            return parts[1]
        if parts:
            return parts[0]
        return '未归属'

    @classmethod
    async def get_jk_jkyw_summary_services(
        cls, query_db: AsyncSession, query_object: JkJkywPageQueryModel, branch_name: str | None = None
    ):
        summary_source = await JkJkywDao.get_jk_jkyw_summary_source(query_db, query_object, branch_name=branch_name)
        summary_map: dict[str, dict[str, Decimal | int]] = {}

        for user_district, total in summary_source:
            branch_name = cls._extract_branch_name(user_district)
            amount = total if total is not None else Decimal('0')
            if branch_name not in summary_map:
                summary_map[branch_name] = {
                    'branch_name': branch_name,
                    'record_count': 0,
                    'total_amount': Decimal('0'),
                }
            summary_map[branch_name]['record_count'] += 1
            summary_map[branch_name]['total_amount'] += amount

        return sorted(summary_map.values(), key=lambda item: item['total_amount'], reverse=True)

    @classmethod
    async def get_jk_jkyw_company_summary_services(
        cls, query_db: AsyncSession, query_object: JkJkywPageQueryModel, branch_name: str | None = None
    ):
        raw = await JkJkywDao.get_jk_jkyw_company_summary_source(query_db, query_object, branch_name=branch_name)
        result = []
        for group_code, group_name, user_district, record_count, total_amount in raw:
            branch_name = cls._extract_branch_name(user_district)
            amount = total_amount if total_amount is not None else Decimal('0')
            cnt = record_count if record_count is not None else 0
            result.append({
                'group_code': (group_code or '').strip() or '未填写集团编码',
                'group_name': (group_name or '').strip() or '未命名公司',
                'district_name': (user_district or '').strip() or '未归属区县',
                'branch_name': branch_name,
                'total_amount': amount,
                'record_count': cnt,
            })
        result.sort(key=lambda item: item['total_amount'], reverse=True)
        return result

    @staticmethod
    async def get_jk_jkyw_template_services():
        header_list = [
            'ID',
            '客户经理所属区县',
            '客户经理号码',
            '客户经理工号',
            '客户经理名称',
            '集团编码',
            '集团名称',
            '集团等级',
            '集团专线',
            '专线卫士',
            '移动云',
            '大数据产品',
            '云MAS',
            '物联网(pb)',
            '千里眼',
            'IDC',
            '5G多媒体消息（标准版）',
            '5G专网',
            'CMIOT',
            'e企组网',
            'ICT-5G',
            'ICT-其他',
            'ICT-云',
            'IDCTOP55',
            'ITS',
            'MAS类其他',
            'Volte保密通信业务',
            'V网',
            '短号短彩信',
            '行业终端',
            '和对讲',
            '和教育(含家教产品)',
            '集团音频彩铃',
            '类行业行业应用',
            '量子通信',
            '流量统付',
            '企业视频彩铃',
            '青春卡',
            '网络加速权益产品',
            '信创云',
            '移动CRM',
            '移动办公',
            '云办公',
            '云企信',
            '云视讯',
            '智慧爱家',
            '智慧商务',
            '总计',
        ]
        return get_excel_template(
            header_list=header_list,
            selector_header_list=[],
            option_list=[],
        )

    @classmethod
    async def stream_jk_jkyw_export_services(
        cls, query_db: AsyncSession, query_object: JkJkywPageQueryModel, branch_name: str | None = None
    ):
        query = JkJkywDao.build_jk_jkyw_query(query_object, branch_name=branch_name).execution_options(yield_per=2000)
        result = await query_db.stream(query)

        header_buffer = io.StringIO()
        writer = csv.writer(header_buffer, lineterminator='\n')
        writer.writerow([label for _, label in cls.EXPORT_FIELDS])
        yield '\ufeff'.encode('utf-8') + header_buffer.getvalue().encode('utf-8')

        chunk_buffer = io.StringIO()
        chunk_writer = csv.writer(chunk_buffer, lineterminator='\n')
        chunk_size = 0

        async for row in result:
            chunk_writer.writerow(['' if value is None else str(value) for value in row])
            chunk_size += 1
            if chunk_size >= 2000:
                yield chunk_buffer.getvalue().encode('utf-8')
                chunk_buffer = io.StringIO()
                chunk_writer = csv.writer(chunk_buffer, lineterminator='\n')
                chunk_size = 0

        if chunk_size > 0:
            yield chunk_buffer.getvalue().encode('utf-8')

    @classmethod
    async def batch_import_jk_jkyw_services(
        cls,
        query_db: AsyncSession,
        file: UploadFile,
        update_support: bool,
    ):
        from exceptions.exception import ServiceException
        from decimal import Decimal, InvalidOperation
        import math

        header_dict = {
            'ID': 'id',
            '客户经理所属区县': 'user_district',
            '客户经理号码': 'user_phonenumber',
            '客户经理工号': 'user_code',
            '客户经理名称': 'user_name',
            '集团编码': 'group_code',
            '集团名称': 'group_name',
            '集团等级': 'group_level',
            '集团专线': 'g_zhuanxian',
            '专线卫士': 'zhuanxian_weishi',
            '移动云': 'yidong_yun',
            '大数据产品': 'dashuju_chanpin',
            '云MAS': 'yun_mas',
            '物联网(pb)': 'wulianwang_pb',
            '千里眼': 'qianliyan',
            'IDC': 'idc',
            '5G多媒体消息（标准版）': 'g_5g_duomeiti',
            '5G專網': 'g_5g_zhuanwang',
            '5G专网': 'g_5g_zhuanwang',
            'CMIOT': 'cmiot',
            'e企組網': 'e_qi_zhuanwang',
            'e企组网': 'e_qi_zhuanwang',
            'ICT-5G': 'ict_5g',
            'ICT-其他': 'ict_other',
            'ICT-雲': 'ict_yun',
            'ICT-云': 'ict_yun',
            'IDCTOP55': 'idc_top55',
            'ITS': 'its',
            'MAS類其他': 'mas_other',
            'MAS类其他': 'mas_other',
            'Volte保密通信業務': 'volte_baomi',
            'Volte保密通信业务': 'volte_baomi',
            'V網': 'v_net',
            'V网': 'v_net',
            '短號短彩信': 'duanhao_duancai',
            '短号短彩信': 'duanhao_duancai',
            '行業終端': 'hangye_zhongduan',
            '行业终端': 'hangye_zhongduan',
            '和對講': 'he_duijiang',
            '和对讲': 'he_duijiang',
            '和教育(含家教產品)': 'he_jiaoyu',
            '和教育(含家教产品)': 'he_jiaoyu',
            '集團音頻彩鈴': 'jituan_yinpin',
            '集团音频彩铃': 'jituan_yinpin',
            '類行業行業應用': 'lei_hangye_yy',
            '类行业行业应用': 'lei_hangye_yy',
            '量子通信': 'liangzi_tongxin',
            '流量統付': 'liuliang_tongfu',
            '流量统付': 'liuliang_tongfu',
            '企業視頻彩鈴': 'qiye_shipin',
            '企业视频彩铃': 'qiye_shipin',
            '青春卡': 'qingchun_ka',
            '網絡加速權益產品': 'wangluo_jiasu',
            '网络加速权益产品': 'wangluo_jiasu',
            '信創雲': 'xinchuang_yun',
            '信创云': 'xinchuang_yun',
            '移動CRM': 'yidong_crm',
            '移动CRM': 'yidong_crm',
            '移動辦公': 'yidong_bangong',
            '移动办公': 'yidong_bangong',
            '雲辦公': 'yun_bangong',
            '云办公': 'yun_bangong',
            '雲企信': 'yun_qixin',
            '云企信': 'yun_qixin',
            '雲視訊': 'yun_shixun',
            '云视讯': 'yun_shixun',
            '智慧愛家': 'zhihui_aijia',
            '智慧爱家': 'zhihui_aijia',
            '智慧商務': 'zhihui_shangwu',
            '智慧商务': 'zhihui_shangwu',
            '總計': 'total',
            '总计': 'total',
            'ID(0-新增)': 'id',
            'ID(0-新增/輸入ID=更新)': 'id',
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

        insert_count = 0
        update_count = 0
        error_messages: list[str] = []

        from module_admin.entity.vo.jk_vo.jk_jkyw_vo import JkJkywModel

        try:
            for index, row in enumerate(records or [], start=1):
                try:
                    record_id = parse_optional_int(row.get('id'), 'ID', index)
                    group_code = normalize_excel_cell(row.get('group_code'))
                    if not group_code:
                        error_messages.append(f'{index}.集团编码不能为空')
                        continue

                    payload = {
                        'user_district': normalize_excel_cell(row.get('user_district')) or None,
                        'user_phonenumber': normalize_excel_cell(row.get('user_phonenumber')) or None,
                        'user_code': normalize_excel_cell(row.get('user_code')) or None,
                        'user_name': normalize_excel_cell(row.get('user_name')) or None,
                        'group_code': group_code,
                        'group_name': normalize_excel_cell(row.get('group_name')) or None,
                        'group_level': normalize_excel_cell(row.get('group_level')) or None,
                        'g_zhuanxian': parse_optional_decimal(row.get('g_zhuanxian'), '集团专线', index),
                        'zhuanxian_weishi': parse_optional_decimal(row.get('zhuanxian_weishi'), '专线卫士', index),
                        'yidong_yun': parse_optional_decimal(row.get('yidong_yun'), '移动云', index),
                        'dashuju_chanpin': parse_optional_decimal(row.get('dashuju_chanpin'), '大数据产品', index),
                        'yun_mas': parse_optional_decimal(row.get('yun_mas'), '云MAS', index),
                        'wulianwang_pb': parse_optional_decimal(row.get('wulianwang_pb'), '物联网(pb)', index),
                        'qianliyan': parse_optional_decimal(row.get('qianliyan'), '千里眼', index),
                        'idc': parse_optional_decimal(row.get('idc'), 'IDC', index),
                        'g_5g_duomeiti': parse_optional_decimal(row.get('g_5g_duomeiti'), '5G多媒体消息', index),
                        'g_5g_zhuanwang': parse_optional_decimal(row.get('g_5g_zhuanwang'), '5G专网', index),
                        'cmiot': parse_optional_decimal(row.get('cmiot'), 'CMIOT', index),
                        'e_qi_zhuanwang': parse_optional_decimal(row.get('e_qi_zhuanwang'), 'e企组网', index),
                        'ict_5g': parse_optional_decimal(row.get('ict_5g'), 'ICT-5G', index),
                        'ict_other': parse_optional_decimal(row.get('ict_other'), 'ICT-其他', index),
                        'ict_yun': parse_optional_decimal(row.get('ict_yun'), 'ICT-云', index),
                        'idc_top55': parse_optional_decimal(row.get('idc_top55'), 'IDCTOP55', index),
                        'its': parse_optional_decimal(row.get('its'), 'ITS', index),
                        'mas_other': parse_optional_decimal(row.get('mas_other'), 'MAS类其他', index),
                        'volte_baomi': parse_optional_decimal(row.get('volte_baomi'), 'Volte保密通信业务', index),
                        'v_net': parse_optional_decimal(row.get('v_net'), 'V网', index),
                        'duanhao_duancai': parse_optional_decimal(row.get('duanhao_duancai'), '短号短彩信', index),
                        'hangye_zhongduan': parse_optional_decimal(row.get('hangye_zhongduan'), '行业终端', index),
                        'he_duijiang': parse_optional_decimal(row.get('he_duijiang'), '和对讲', index),
                        'he_jiaoyu': parse_optional_decimal(row.get('he_jiaoyu'), '和教育', index),
                        'jituan_yinpin': parse_optional_decimal(row.get('jituan_yinpin'), '集团音频彩铃', index),
                        'lei_hangye_yy': parse_optional_decimal(row.get('lei_hangye_yy'), '类行业行业应用', index),
                        'liangzi_tongxin': parse_optional_decimal(row.get('liangzi_tongxin'), '量子通信', index),
                        'liuliang_tongfu': parse_optional_decimal(row.get('liuliang_tongfu'), '流量统付', index),
                        'qiye_shipin': parse_optional_decimal(row.get('qiye_shipin'), '企业视频彩铃', index),
                        'qingchun_ka': parse_optional_decimal(row.get('qingchun_ka'), '青春卡', index),
                        'wangluo_jiasu': parse_optional_decimal(row.get('wangluo_jiasu'), '网络加速权益产品', index),
                        'xinchuang_yun': parse_optional_decimal(row.get('xinchuang_yun'), '信创云', index),
                        'yidong_crm': parse_optional_decimal(row.get('yidong_crm'), '移动CRM', index),
                        'yidong_bangong': parse_optional_decimal(row.get('yidong_bangong'), '移动办公', index),
                        'yun_bangong': parse_optional_decimal(row.get('yun_bangong'), '云办公', index),
                        'yun_qixin': parse_optional_decimal(row.get('yun_qixin'), '云企信', index),
                        'yun_shixun': parse_optional_decimal(row.get('yun_shixun'), '云视讯', index),
                        'zhihui_aijia': parse_optional_decimal(row.get('zhihui_aijia'), '智慧爱家', index),
                        'zhihui_shangwu': parse_optional_decimal(row.get('zhihui_shangwu'), '智慧商务', index),
                        'total': parse_optional_decimal(row.get('total'), '总计', index),
                    }

                    if update_support and record_id:
                        from module_admin.dao.jk_dao.jk_jkyw_dao import JkJkywDao

                        existing = await JkJkywDao.get_jk_jkyw_detail_by_id(query_db, record_id)
                        if existing:
                            update_payload = {'id': record_id, **payload}
                            await JkJkywDao.edit_jk_jkyw_dao(query_db, update_payload)
                            update_count += 1
                            continue

                    await JkJkywDao.add_jk_jkyw_dao(query_db, JkJkywModel(**payload))
                    insert_count += 1
                except ServiceException as exc:
                    error_messages.append(exc.message)

            await query_db.commit()
        except Exception as e:
            await query_db.rollback()
            raise e

        from module_admin.entity.vo.common_vo.common_vo import CrudResponseModel

        summary = f'导入完成，新增{insert_count}条'
        if update_support:
            summary += f'，更新{update_count}条'
        if error_messages:
            summary += f'，失败{len(error_messages)}条'
            summary = f'{summary}\n' + '\n'.join(error_messages)
        return CrudResponseModel(is_success=True, message=summary)


# ── 用户变更事件监听 ──
@on_user_changed
async def _sync_jkyw_on_user_changed(db: AsyncSession, event: UserChangedEvent):
    """用户信息变更后同步 jk_jkyw 冗余字段"""
    if not event.name_changed and not event.phone_changed:
        return
    jkyw_update = {}
    if event.name_changed:
        jkyw_update['user_name'] = event.new_display_name
    if event.phone_changed and event.old_phone:
        jkyw_update['user_phonenumber'] = event.new_phone
    if jkyw_update:
        await db.execute(
            sql_update(JkJkyw).where(JkJkyw.user_phonenumber == event.old_phone).values(**jkyw_update)
        )
