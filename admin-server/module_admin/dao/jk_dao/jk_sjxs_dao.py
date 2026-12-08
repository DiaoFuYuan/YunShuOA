from sqlalchemy import delete, or_, select, update
from sqlalchemy.ext.asyncio import AsyncSession
from module_admin.entity.do.jk_do.jk_sjxs_do import JkSjxs
from module_admin.entity.do.jk_do.jk_sjxs_operator_do import JkSjxsOperator
from module_admin.entity.do.jk_do.jk_sjxs_business_do import JkSjxsBusiness
from module_admin.entity.do.sys_do.dept_do import SysDept
from module_admin.entity.do.sys_do.user_do import SysUser
from module_admin.entity.vo.jk_vo.jk_sjxs_vo import JkSjxsModel, JkSjxsPageQueryModel
from utils.page_util import PageUtil
from datetime import datetime


class JkSjxsDao:
    """
    商机线索管理数据库操作层
    """

    @classmethod
    async def get_jk_sjxs_list(cls, db: AsyncSession, query_object: JkSjxsPageQueryModel, is_page: bool = False, allowed_user_ids=None):
        keyword = (query_object.keyword or '').strip()
        keyword_filter = True
        if keyword:
            like = f'%{keyword}%'
            # 关键词搜索覆盖冗余字段 submitter/submitter_phone，删用户后仍能搜到
            keyword_filter = or_(
                JkSjxs.work_order_no.like(like),
                JkSjxs.group_code.like(like),
                JkSjxs.group_name.like(like),
                JkSjxs.group_type.like(like),
                JkSjxs.specific_industry.like(like),
                JkSjxs.specific_scene.like(like),
                JkSjxs.potential_opportunity.like(like),
                JkSjxs.contact_name.like(like),
                JkSjxs.contact_phone.like(like),
                JkSjxs.dept_l1.like(like),
                JkSjxs.dept_l2.like(like),
                JkSjxs.dept_l3.like(like),
                JkSjxs.dept_l4.like(like),
                JkSjxs.submitter.like(like),
                JkSjxs.submitter_phone.like(like),
            )

        # 不再 JOIN sys_user，直接用冗余字段 submitter / submitter_phone，删用户后名称不丢失
        query = (
            select(*JkSjxs.__table__.columns)
            .where(keyword_filter)
            .order_by(JkSjxs.id.desc())
        )
        if allowed_user_ids is not None:
            query = query.where(JkSjxs.user_id.in_(allowed_user_ids))
        return await PageUtil.paginate(db, query, query_object.page_num, query_object.page_size, is_page)

    @classmethod
    async def get_jk_sjxs_detail_by_id(cls, db: AsyncSession, id: int):
        jk_sjxs_info = (await db.execute(select(JkSjxs).where(JkSjxs.id == id))).scalars().first()
        return jk_sjxs_info

    @classmethod
    async def add_jk_sjxs_dao(cls, db: AsyncSession, jk_sjxs: JkSjxsModel):
        payload = jk_sjxs.model_dump(exclude_unset=True, exclude={'id', 'create_time', 'update_time'})
        # 确保 submitter/submitter_phone/dept_* 不会被 exclude_unset 遗漏
        # Pydantic v1 中 setattr 不更新 __fields_set__，导致 exclude_unset 过滤掉这些字段
        for redundant_field in ('submitter', 'submitter_phone', 'dept_l1', 'dept_l2', 'dept_l3', 'dept_l4'):
            if redundant_field not in payload:
                val = getattr(jk_sjxs, redundant_field, None)
                if val is not None:
                    payload[redundant_field] = val
        db_jk_sjxs = JkSjxs(**payload)
        db.add(db_jk_sjxs)
        await db.flush()
        return db_jk_sjxs

    @classmethod
    async def edit_jk_sjxs_dao(cls, db: AsyncSession, jk_sjxs: dict):
        await db.execute(update(JkSjxs).where(JkSjxs.id == jk_sjxs.get('id')).values(**jk_sjxs))

    @classmethod
    async def delete_jk_sjxs_dao(cls, db: AsyncSession, jk_sjxs_ids: list):
        await db.execute(delete(JkSjxs).where(JkSjxs.id.in_(jk_sjxs_ids)))

    @classmethod
    async def get_operators_by_sjxs_ids(cls, db: AsyncSession, sjxs_ids: list):
        if not sjxs_ids:
            return {}
        result = await db.execute(
            select(JkSjxsOperator).where(JkSjxsOperator.sjxs_id.in_(sjxs_ids))
        )
        operators = result.scalars().all()
        operator_ids = [op.id for op in operators]
        biz_map = {}
        if operator_ids:
            biz_result = await db.execute(
                select(JkSjxsBusiness).where(JkSjxsBusiness.operator_id.in_(operator_ids))
            )
            for biz in biz_result.scalars().all():
                biz_map.setdefault(biz.operator_id, []).append(biz)

        from module_admin.entity.vo.jk_vo.jk_sjxs_vo import JkSjxsOperatorModel, JkSjxsBusinessModel
        op_map = {}
        for op in operators:
            businesses = [
                JkSjxsBusinessModel.model_validate(b).model_dump()
                for b in biz_map.get(op.id, [])
            ]
            op_dict = JkSjxsOperatorModel.model_validate(op).model_dump()
            op_dict['businesses'] = businesses
            op_map.setdefault(op.sjxs_id, []).append(op_dict)
        return op_map

    @classmethod
    async def get_user_dept_info(cls, db: AsyncSession, user_id: int | None):
        if not user_id:
            return None
        result = await db.execute(
            select(
                SysUser.real_name,
                SysUser.nick_name,
                SysUser.phonenumber,
                SysDept.dept_id,
                SysDept.ancestors,
                SysDept.dept_name,
            )
            .select_from(SysUser)
            .join(SysDept, SysDept.dept_id == SysUser.dept_id, isouter=True)
            .where(SysUser.user_id == user_id)
        )
        return result.mappings().first()

    @classmethod
    async def get_dept_name_map(cls, db: AsyncSession, dept_ids: list[int]):
        if not dept_ids:
            return {}
        result = await db.execute(select(SysDept.dept_id, SysDept.dept_name).where(SysDept.dept_id.in_(dept_ids)))
        return {int(row.dept_id): row.dept_name for row in result}

    @classmethod
    async def generate_work_order_no(cls, db: AsyncSession) -> str:
        now = datetime.now()
        prefix = now.strftime('jk_sjgl_%Y%m%d%H%M%S')
        count_result = await db.execute(
            select(func.count(JkSjxs.id)).where(JkSjxs.work_order_no.like(f'{prefix}%'))
        )
        count = count_result.scalar() or 0
        seq = count + 1
        return f'{prefix}{seq:02d}'
