"""
触客蓄水（sc_xcbj）数据访问层
列表查询使用 LEFT JOIN sc_wifi_data 一次性返回关联 WiFi 信息，避免前端逐条 N+1 查询。
COUNT 查询只查主表，不关联 WiFi 表，避免 MySQL 派生表物化开销。
"""
from sqlalchemy import delete, func, literal, or_, select, update
from sqlalchemy.ext.asyncio import AsyncSession
from typing import List, Optional

from module_admin.entity.do.sc_do.sc_xcbj_do import ScXcbj
from module_admin.entity.do.sc_do.sc_wifi_data_do import ScWifiData
from module_admin.entity.vo.sc_vo.sc_xcbj_vo import ScXcbjModel, ScXcbjPageQueryModel
from utils.data_scope_util import strip_all_spaces
from utils.page_util import PageUtil


class ScXcbjDao:
    """触客蓄水数据库操作层"""

    @classmethod
    def _specialty_filters(
        cls,
        specialty_center: Optional[str] = None,
        specialty_block_all: bool = False,
        district_variants: Optional[List[str]] = None,
    ) -> List:
        """构造专业管理员（服务中心粒度）的过滤条件（xcbj 无提交人维度）。

        与 ckxs/qjgl 的差异：xcbj 没有 submitter 字段，归属只能靠 wifi_data_id
        关联点位子查询；回退/病态场景一律 block_all（无归属人字段无法表达"仅本人"，
        而回退时中心信息无效、点位归属判定不可信，宁可少看不能越权）。
        条件进 where_clauses 后同时作用于数据查询与 COUNT 查询
        （COUNT 不 JOIN wifi 表，必须用 IN 子查询保证两侧口径一致）。
        """
        if specialty_block_all:
            return [literal(False)]
        if specialty_center is None:
            return []
        if not district_variants:
            # 中心已生效但区县变体缺失（病态参数）：子查询拦不住跨区县同名中心，整组拒绝
            return [literal(False)]
        wifi_ids = (
            select(ScWifiData.id)
            .where(
                ScWifiData.district.in_(list(district_variants)),
                func.replace(ScWifiData.service_center, ' ', '') == strip_all_spaces(specialty_center),
            )
            .scalar_subquery()
        )
        return [ScXcbj.wifi_data_id.in_(wifi_ids)]

    @classmethod
    async def get_sc_xcbj_list(
        cls,
        db: AsyncSession,
        query_object: ScXcbjPageQueryModel,
        is_page: bool = False,
        timer: Optional[object] = None,
        specialty_center: Optional[str] = None,
        specialty_block_all: bool = False,
        district_variants: Optional[List[str]] = None,
    ):
        """
        分页查询登记记录，LEFT JOIN sc_wifi_data 返回关联 WiFi 字段。

        :param db: 异步数据库会话
        :param query_object: 分页查询参数
        :param is_page: 是否开启分页
        :param timer: 可选 RequestTimer，用于记录各阶段耗时
        :param specialty_center: 专业管理员（服务中心粒度）中心短名；传入时按
            关联点位属本中心过滤（xcbj 无提交人维度，回退场景由 controller 置 block_all）
        :param specialty_block_all: 恒空结果开关（回退/病态场景）
        :param district_variants: specialty_center 对应的标准区县存储变体
        """
        keyword = (query_object.keyword or "").strip()

        # ── 构建 WHERE 条件（只涉及 sc_xcbj 字段）──
        where_clauses = []
        if keyword:
            like = f"%{keyword}%"
            where_clauses.append(
                or_(
                    ScXcbj.customer_name.like(like),
                    ScXcbj.phone_number.like(like),
                    ScXcbj.site_address.like(like),
                )
            )

        # ── 专业管理员过滤：关联点位属本中心（仅 specialty 身份传参生效）──
        where_clauses.extend(cls._specialty_filters(
            specialty_center, specialty_block_all, district_variants))

        # ── 列表查询（含 LEFT JOIN sc_wifi_data）──
        query = (
            select(
                ScXcbj.id,
                ScXcbj.customer_name,
                ScXcbj.phone_number,
                ScXcbj.site_address,
                ScXcbj.wifi_data_id,
                ScXcbj.create_time,
                ScXcbj.update_time,
                ScWifiData.district.label("wifi_district"),
                ScWifiData.service_center.label("wifi_service_center"),
                ScWifiData.wifi_operator.label("wifi_operator"),
                ScWifiData.village_id.label("wifi_village_id"),
            )
            .select_from(
                ScXcbj.__table__.outerjoin(
                    ScWifiData.__table__,
                    ScXcbj.wifi_data_id == ScWifiData.id,
                )
            )
        )
        if where_clauses:
            query = query.where(*where_clauses)
        query = query.order_by(ScXcbj.id.desc())

        # ── COUNT 查询（只查主表，不 JOIN，不带 ORDER BY）──
        count_query = select(func.count(ScXcbj.id))
        if where_clauses:
            count_query = count_query.where(*where_clauses)

        if timer:
            timer.mark("count_query_built")

        return await PageUtil.paginate(
            db, query, query_object.page_num, query_object.page_size, is_page,
            count_query=count_query,
            timer=timer,
        )

    @classmethod
    async def get_sc_xcbj_detail_by_id(cls, db: AsyncSession, row_id: int):
        """根据ID获取单条记录"""
        result = await db.execute(select(ScXcbj).where(ScXcbj.id == row_id))
        return result.scalars().first()

    @classmethod
    async def get_sc_xcbj_by_ids(cls, db: AsyncSession, ids: list):
        """根据ID列表批量查询记录（专业管理员批量删除守卫用）"""
        if not ids:
            return []
        result = await db.execute(select(ScXcbj).where(ScXcbj.id.in_(ids)))
        return result.scalars().all()

    @classmethod
    async def add_sc_xcbj(cls, db: AsyncSession, data: ScXcbjModel):
        """新增登记记录"""
        payload = data.model_dump(exclude_unset=True, exclude={"id", "create_time", "update_time"})
        db_obj = ScXcbj(**payload)
        db.add(db_obj)
        await db.flush()
        return db_obj

    @classmethod
    async def edit_sc_xcbj(cls, db: AsyncSession, row_id: int, payload: dict):
        """更新登记记录（部分字段）"""
        await db.execute(
            update(ScXcbj).where(ScXcbj.id == row_id).values(**payload)
        )

    @classmethod
    async def delete_sc_xcbj(cls, db: AsyncSession, ids: list):
        """批量删除登记记录"""
        await db.execute(delete(ScXcbj).where(ScXcbj.id.in_(ids)))
