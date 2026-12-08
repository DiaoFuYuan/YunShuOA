"""
触客蓄水信息登记（sc_ckxs）数据访问层
"""
from typing import List, Optional

from sqlalchemy import delete, func, literal, or_, select, update
from sqlalchemy.ext.asyncio import AsyncSession

from module_admin.entity.do.sc_do.sc_ckxs_do import ScCkxs
from module_admin.entity.do.sc_do.sc_wifi_data_do import ScWifiData
from module_admin.entity.vo.sc_vo.sc_ckxs_vo import ScCkxsModel, ScCkxsPageQueryModel
from utils.data_scope_util import strip_all_spaces
from utils.page_util import PageUtil


class ScCkxsDao:
    """触客蓄水信息登记数据库操作层"""

    @classmethod
    def _specialty_filters(
        cls,
        specialty_center: Optional[str] = None,
        specialty_block_all: bool = False,
        district_variants: Optional[List[str]] = None,
        allowed_phones: Optional[List[str]] = None,
    ) -> List:
        """构造专业管理员（服务中心粒度）的过滤条件（sc_qjgl 同构共用口径）。

        归属口径与详情/写校验一致 = 关联点位属本中心 OR 提交人在白名单：
        - block_all（病态配置）→ literal(False) 恒空结果，宁可少看不能越权；
        - 激活：wifi_data_id IN（本区县+本中心点位子查询）OR submitter_phone IN（白名单）；
          白名单为空列表时 IN([]) 编译为恒 False，OR 语义下仅剩点位分支，fail-closed；
        - 回退（specialty_center=None 且白名单非 None）：中心信息无效、子查询不可用，
          只按 submitter_phone IN（白名单=仅本人）过滤；白名单空则恒 False；
        - 全默认参数（非 specialty 身份）→ 无附加条件，现有身份行为一字不变。
        """
        if specialty_block_all:
            return [literal(False)]
        if specialty_center is not None:
            if not district_variants:
                # 中心已生效但区县变体缺失（病态参数）：子查询拦不住跨区县同名中心，
                # 与 Task 5 的 wifi_data 口径一致，整组拒绝
                return [literal(False)]
            wifi_ids = (
                select(ScWifiData.id)
                .where(
                    ScWifiData.district.in_(list(district_variants)),
                    func.replace(ScWifiData.service_center, ' ', '') == strip_all_spaces(specialty_center),
                )
                .scalar_subquery()
            )
            return [
                or_(
                    ScCkxs.wifi_data_id.in_(wifi_ids),
                    ScCkxs.submitter_phone.in_(list(allowed_phones or [])),
                )
            ]
        if allowed_phones is not None:
            return [ScCkxs.submitter_phone.in_(list(allowed_phones))]
        return []

    @classmethod
    async def get_sc_ckxs_list(
        cls, db: AsyncSession, query_object: ScCkxsPageQueryModel, is_page: bool = False,
        branch_name: str = "",
        specialty_center: Optional[str] = None, specialty_block_all: bool = False,
        district_variants: Optional[List[str]] = None, allowed_phones: Optional[List[str]] = None,
        data_scope: Optional[str] = None,
    ):
        """分页查询登记记录，支持关键词搜索和精确过滤"""
        keyword = (query_object.keyword or "").strip()
        submitter_phone = (query_object.submitter_phone or "").strip()
        work_order_status = (query_object.work_order_status or "").strip()
        branch = branch_name.strip()

        # 构建查询条件：关键词匹配工单号/关键人姓名/关键人手机号
        filters = []
        if keyword:
            like = f"%{keyword}%"
            filters.append(
                or_(
                    ScCkxs.work_order_no.like(like),
                    ScCkxs.contact_name.like(like),
                    ScCkxs.contact_phone.like(like),
                )
            )
        if submitter_phone:
            filters.append(ScCkxs.submitter_phone == submitter_phone)
        if work_order_status:
            filters.append(ScCkxs.work_order_status == work_order_status)
        if branch:
            filters.append(ScCkxs.branch_name.like(f"%{branch}%"))

        # ── 数据报表场景化/非场景化：wifi_data_id 非空=场景化，空=非场景化 ──
        if data_scope == "scenario":
            filters.append(ScCkxs.wifi_data_id.isnot(None))
        elif data_scope == "nonScenario":
            filters.append(ScCkxs.wifi_data_id.is_(None))

        # ── 专业管理员过滤：关联点位属本中心 OR 提交人在白名单（仅 specialty 身份传参生效）──
        filters.extend(cls._specialty_filters(
            specialty_center, specialty_block_all, district_variants, allowed_phones))

        if filters:
            query = select(*ScCkxs.__table__.columns).where(*filters)
        else:
            query = select(*ScCkxs.__table__.columns)
        query = query.order_by(ScCkxs.id.desc())

        return await PageUtil.paginate(db, query, query_object.page_num, query_object.page_size, is_page)

    @classmethod
    async def get_sc_ckxs_detail_by_id(cls, db: AsyncSession, row_id: int):
        """根据ID获取单条记录"""
        result = await db.execute(select(ScCkxs).where(ScCkxs.id == row_id))
        return result.scalars().first()

    @classmethod
    async def get_sc_ckxs_by_ids(cls, db: AsyncSession, ids: list):
        """根据ID列表批量查询记录（专业管理员批量删除守卫用）"""
        if not ids:
            return []
        result = await db.execute(select(ScCkxs).where(ScCkxs.id.in_(ids)))
        return result.scalars().all()

    @classmethod
    async def add_sc_ckxs(cls, db: AsyncSession, data: ScCkxsModel):
        """新增登记记录"""
        payload = data.model_dump(exclude_unset=True, exclude={"id", "create_time", "update_time"})
        db_obj = ScCkxs(**payload)
        db.add(db_obj)
        await db.flush()
        return db_obj

    @classmethod
    async def edit_sc_ckxs(cls, db: AsyncSession, row_id: int, payload: dict):
        """更新登记记录（部分字段）"""
        await db.execute(
            update(ScCkxs).where(ScCkxs.id == row_id).values(**payload)
        )

    @classmethod
    async def delete_sc_ckxs(cls, db: AsyncSession, ids: list):
        """批量删除登记记录"""
        await db.execute(delete(ScCkxs).where(ScCkxs.id.in_(ids)))
