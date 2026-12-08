import csv
import io

from sqlalchemy.ext.asyncio import AsyncSession

from module_admin.dao.jk_dao.jk_zxng_dao import JkZxngDao
from module_admin.entity.vo.common_vo.common_vo import CrudResponseModel
from module_admin.entity.vo.jk_vo.jk_zxng_vo import JkZxngModel, JkZxngPageQueryModel


class JkZxngService:
    """
    专线纳管服务层
    """

    # 导出字段列表（列名对应 jk_zxng 表字段，中文标签给 CSV 表头）
    EXPORT_FIELDS = [
        ('id', 'ID'),
        ('district', '区县'),
        ('customer_manager', '客户经理'),
        ('account_person_name', '开户人员姓名'),
        ('account_person_contact', '开户人员联系方式'),
        ('group_code', '集团代码'),
        ('group_name', '集团名称'),
        ('line_number', '专线号码'),
        ('line_type', '专线分类'),
        ('tariff_name', '资费名称'),
        ('is_annual_package', '是否年套餐'),
        ('line_open_year', '专线开户（年）'),
        ('line_open_month', '专线开户（月）'),
        ('tariff_amount', '资费金额'),
        ('is_renewal', '是否续签'),
        ('situation_description', '情况说明'),
        ('create_time', '创建时间'),
        ('update_time', '更新时间'),
    ]

    @classmethod
    async def get_jk_zxng_list_services(
        cls,
        query_db: AsyncSession,
        query_object: JkZxngPageQueryModel,
        is_page: bool = False,
        branch_name: str | None = None,
    ):
        return await JkZxngDao.get_jk_zxng_list(query_db, query_object, is_page, branch_name=branch_name)

    @classmethod
    async def edit_jk_zxng_services(cls, query_db: AsyncSession, page_object: JkZxngModel):
        """编辑专线纳管记录（部分更新：仅更新传入的非空字段，id 必传）"""
        payload = page_object.model_dump(exclude_unset=True, exclude={'create_time', 'update_time'})
        if not payload.get('id'):
            return CrudResponseModel(is_success=False, message='修改失败，ID为空')
        try:
            existing = await JkZxngDao.get_jk_zxng_detail_by_id(query_db, payload['id'])
            if existing is None:
                return CrudResponseModel(is_success=False, message='修改失败，数据不存在')
            await JkZxngDao.edit_jk_zxng_dao(query_db, payload)
            await query_db.commit()
            return CrudResponseModel(is_success=True, message='修改成功')
        except Exception as e:
            await query_db.rollback()
            raise e

    @classmethod
    async def stream_jk_zxng_export_services(cls, query_db: AsyncSession, branch_name: str | None = None):
        """流式导出 jk_zxng 全表为 CSV 文件（与大表导出保持一致的 chunk 大小）"""
        query = JkZxngDao.build_jk_zxng_export_query(branch_name=branch_name).execution_options(yield_per=2000)
        result = await query_db.stream(query)

        # 写入 UTF-8 BOM + 表头，确保 Excel 正确识别中文
        header_buffer = io.StringIO()
        writer = csv.writer(header_buffer, lineterminator='\n')
        writer.writerow([label for _, label in cls.EXPORT_FIELDS])
        yield '\ufeff'.encode('utf-8') + header_buffer.getvalue().encode('utf-8')

        # 分批 yield 数据行，每 2000 行为一个 chunk，避免内存膨胀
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
