"""
隐患整治追踪（yw_yhzz）业务逻辑层
"""
import csv
import io
from datetime import datetime
from typing import List

from fastapi import UploadFile
from sqlalchemy.ext.asyncio import AsyncSession

from module_admin.dao.yw_dao.yw_yhzz_dao import YwYhzzDao
from module_admin.entity.vo.common_vo.common_vo import CrudResponseModel
from module_admin.entity.vo.yw_do.yw_yhzz_vo import YwYhzzModel, YwYhzzPageQueryModel
from utils.common_util import get_excel_template


class YwYhzzService:
    """隐患整治追踪服务层"""

    HEADER_LIST = [
        "ID",
        "填报人姓名",
        "填报人所属网格",
        "填报人联系方式",
        "客户名称",
        "专线标识",
        "专线类别",
        "隐患位置",
        "隐患大类",
        "隐患一类",
        "隐患二类",
        "隐患三类",
        "隐患四类",
        "保障等级",
        "故障频次",
        "隐患问题原因",
        "隐患评估",
        "拟定解决措施",
        "隐患接单人",
        "隐患接单人联系方式",
        "是否解决",
        "现场打卡",
        "解决方式",
        "解决时间",
    ]

    @classmethod
    async def get_yw_yhzz_list_services(
        cls, query_db: AsyncSession, query_object: YwYhzzPageQueryModel, is_page: bool = False
    ):
        return await YwYhzzDao.get_yw_yhzz_list(query_db, query_object, is_page)

    @classmethod
    async def get_yw_yhzz_detail_services(cls, query_db: AsyncSession, row_id: int):
        detail = await YwYhzzDao.get_yw_yhzz_detail_by_id(query_db, row_id)
        if detail:
            return YwYhzzModel.model_validate(detail)
        return YwYhzzModel()

    @classmethod
    async def add_yw_yhzz_services(cls, query_db: AsyncSession, page_object: YwYhzzModel):
        try:
            await YwYhzzDao.add_yw_yhzz(query_db, page_object)
            await query_db.commit()
            return CrudResponseModel(is_success=True, message="新增成功")
        except Exception as e:
            await query_db.rollback()
            raise e

    @classmethod
    async def edit_yw_yhzz_services(cls, query_db: AsyncSession, row_id: int, page_object: YwYhzzModel):
        try:
            existing = await YwYhzzDao.get_yw_yhzz_detail_by_id(query_db, row_id)
            if existing is None:
                return CrudResponseModel(is_success=False, message="修改失败，数据不存在")
            payload = page_object.model_dump(exclude_unset=True, exclude={"id"})
            if not payload:
                return CrudResponseModel(is_success=False, message="修改失败，无更新数据")
            await YwYhzzDao.edit_yw_yhzz(query_db, row_id, payload)
            await query_db.commit()
            return CrudResponseModel(is_success=True, message="修改成功")
        except Exception as e:
            await query_db.rollback()
            raise e

    @classmethod
    async def delete_yw_yhzz_services(cls, query_db: AsyncSession, ids: str):
        if ids:
            try:
                id_list = ids.split(",")
                await YwYhzzDao.delete_yw_yhzz(query_db, id_list)
                await query_db.commit()
                return CrudResponseModel(is_success=True, message="删除成功")
            except Exception as e:
                await query_db.rollback()
                raise e
        return CrudResponseModel(is_success=False, message="删除失败，ID为空")

    @classmethod
    async def get_yw_yhzz_template_services(cls):
        return get_excel_template(
            header_list=cls.HEADER_LIST,
            selector_header_list=[],
            option_list=[],
        )

    @classmethod
    async def stream_yw_yhzz_export_services(cls, query_db: AsyncSession, query_object: YwYhzzPageQueryModel):
        query = YwYhzzDao.build_yw_yhzz_query(query_object).execution_options(yield_per=2000)
        result = await query_db.stream(query)

        header_buffer = io.StringIO()
        writer = csv.writer(header_buffer, lineterminator="\n")
        writer.writerow([label for _, label in YwYhzzDao.EXPORT_FIELDS])
        yield "\ufeff".encode("utf-8") + header_buffer.getvalue().encode("utf-8")

        chunk_buffer = io.StringIO()
        chunk_writer = csv.writer(chunk_buffer, lineterminator="\n")
        chunk_size = 0

        async for row in result:
            chunk_writer.writerow(["" if value is None else str(value) for value in row])
            chunk_size += 1
            if chunk_size >= 2000:
                yield chunk_buffer.getvalue().encode("utf-8")
                chunk_buffer = io.StringIO()
                chunk_writer = csv.writer(chunk_buffer, lineterminator="\n")
                chunk_size = 0

        if chunk_size > 0:
            yield chunk_buffer.getvalue().encode("utf-8")

    @classmethod
    async def export_yw_yhzz_list_services(cls, data_list: List):
        mapping = {label: field for field, label in YwYhzzDao.EXPORT_FIELDS}
        columns = list(mapping.keys())
        new_data = [
            {col: item.get(field, "") for col, field in mapping.items()}
            for item in (data_list or [])
        ]
        from utils.common_util import export_list2excel
        return export_list2excel(columns, new_data)

    @classmethod
    async def batch_import_yw_yhzz_services(
        cls, query_db: AsyncSession, file: UploadFile, update_support: bool
    ):
        from exceptions.exception import ServiceException

        header_dict = {
            "ID": "id",
            "填报人姓名": "submitter_name",
            "填报人所属网格": "submitter_grid",
            "填报人联系方式": "submitter_contact",
            "客户名称": "customer_name",
            "专线标识": "dedicated_line_id",
            "专线类别": "dedicated_line_category",
            "隐患位置": "hazard_location",
            "隐患大类": "hazard_big_category",
            "隐患一类": "hazard_category_1",
            "隐患二类": "hazard_category_2",
            "隐患三类": "hazard_category_3",
            "隐患四类": "hazard_category_4",
            "保障等级": "protection_level",
            "故障频次": "fault_frequency",
            "隐患问题原因": "hazard_cause",
            "隐患评估": "hazard_assessment",
            "拟定解决措施": "proposed_solution",
            "隐患接单人": "hazard_receiver",
            "隐患接单人联系方式": "hazard_receiver_contact",
            "是否解决": "is_resolved",
            "现场打卡": "site_check_in",
            "解决方式": "resolution_method",
            "解决时间": "resolution_time",
        }

        try:
            import pandas as pd
        except Exception:
            pd = None

        contents = await file.read()
        records: list[dict] | None = None

        if pd is not None:
            try:
                df = pd.read_excel(io.BytesIO(contents))
                df.rename(columns=header_dict, inplace=True)
                records = df.to_dict(orient="records")
            except Exception:
                records = None

        if records is None:
            try:
                from openpyxl import load_workbook
            except Exception as e:
                raise ServiceException(message=f"解析Excel失败：缺少openpyxl库") from e

            wb = load_workbook(io.BytesIO(contents), data_only=True)
            ws = wb.active
            rows = list(ws.iter_rows(values_only=True))
            if not rows:
                raise ServiceException(message="解析Excel失败：文件内容为空")

            raw_headers = [str(h).strip() if h is not None else "" for h in rows[0]]
            headers = [header_dict.get(h, h) for h in raw_headers]
            records = []
            for row_values in rows[1:]:
                if row_values is None:
                    continue
                row_dict = {headers[i]: row_values[i] for i in range(min(len(headers), len(row_values))) if headers[i]}
                if any(v is not None and str(v).strip() != "" for v in row_dict.values()):
                    records.append(row_dict)

        await file.close()

        def normalize_cell(value):
            if value is None:
                return ""
            if pd is not None and pd.isna(value):
                return ""
            if isinstance(value, float) and value != value:
                return ""
            return str(value).strip()

        insert_count = 0
        update_count = 0
        error_messages: list[str] = []

        for index, row in enumerate(records or [], start=1):
            try:
                record_id_raw = normalize_cell(row.get("id"))
                record_id = int(float(record_id_raw)) if record_id_raw and record_id_raw.replace(".", "").replace("-", "").isdigit() else None

                payload = {}
                for field, _ in YwYhzzDao.EXPORT_FIELDS:
                    if field == "id":
                        continue
                    raw_value = row.get(field)
                    if field == "resolution_time":
                        val = normalize_cell(raw_value)
                        if val:
                            try:
                                payload[field] = datetime.fromisoformat(val.replace("Z", "+00:00"))
                            except Exception:
                                payload[field] = val
                        else:
                            payload[field] = None
                    else:
                        payload[field] = normalize_cell(raw_value) or None

                if update_support and record_id:
                    existing = await YwYhzzDao.get_yw_yhzz_detail_by_id(query_db, record_id)
                    if existing:
                        await YwYhzzDao.edit_yw_yhzz(query_db, record_id, payload)
                        update_count += 1
                        continue

                payload.pop("created_at", None)
                payload.pop("updated_at", None)
                await YwYhzzDao.add_yw_yhzz(query_db, YwYhzzModel(**payload))
                insert_count += 1
            except ServiceException as exc:
                error_messages.append(exc.message)

        await query_db.commit()

        summary = f"导入完成，新增{insert_count}条"
        if update_support:
            summary += f"，更新{update_count}条"
        if error_messages:
            summary += f"，失败{len(error_messages)}条"
            summary = f"{summary}\n" + "\n".join(error_messages)
        return CrudResponseModel(is_success=True, message=summary)
