"""
WiFi任务列表（sc_wifi_tasklist）数据访问层
"""
from typing import List, Optional

from sqlalchemy import and_, delete, func, literal, or_, select, update
from sqlalchemy.ext.asyncio import AsyncSession

from module_admin.entity.do.sc_do.sc_wifi_tasklist_do import ScWifiTasklist
from module_admin.entity.vo.sc_vo.sc_wifi_tasklist_vo import ScWifiTasklistModel, ScWifiTasklistPageQueryModel
from utils.data_scope_util import strip_all_spaces
from utils.page_util import PageUtil


class ScWifiTasklistDao:
    """WiFi任务列表数据库操作层"""

    @classmethod
    def _specialty_filters(
        cls, specialty_center: Optional[str] = None, specialty_full_path: Optional[str] = None,
        specialty_owner_phones: Optional[List[str]] = None, specialty_block_all: bool = False,
    ) -> List:
        """构造专业管理员（服务中心粒度）的任务列表过滤条件。

        WHY:
        - 仅在 controller 判定 scope_level=='specialty' 后传参生效，区县管理员/超管
          路径不传参，现有身份的查询条件一字不变。
        - service_center 历史数据混存“双空格全路径”与“短名”两种格式，REPLACE 去空格比对：
          全路径直接命中；短名命中需归属人（创建人/指派人）手机号在服务中心白名单，
          防跨区县同名中心的短名行误放行。
        - 白名单为空列表时 in_([]) 在 SQLAlchemy 2.x 编译为恒 False（IN (NULL) AND 1 != 1），
          短名行全部不可见——正确的 fail-closed，全路径行不受影响。
        - 回退场景（specialty_active=False）：中心名为 None、白名单=仅本人手机号，
          退化为按归属人过滤，即“仅本人数据”语义。
        """
        if specialty_block_all:
            return [literal(False)]
        if specialty_center is not None:
            center_key = strip_all_spaces(specialty_center)
            path_key = strip_all_spaces(specialty_full_path)
            # 病态参数防御：中心短名/全路径任一缺失都会让对应分支形同虚设，整组拒绝
            if not center_key or not path_key:
                return [literal(False)]
            owner_phones = specialty_owner_phones or []
            return [or_(
                func.replace(ScWifiTasklist.service_center, ' ', '') == path_key,
                and_(
                    func.replace(ScWifiTasklist.service_center, ' ', '') == center_key,
                    or_(
                        ScWifiTasklist.created_by_phone.in_(owner_phones),
                        ScWifiTasklist.assigned_user_phone.in_(owner_phones),
                    ),
                ),
            )]
        if specialty_owner_phones is not None:
            # 回退场景：仅按归属人（本人创建或被指派给本人）过滤
            return [or_(
                ScWifiTasklist.created_by_phone.in_(specialty_owner_phones),
                ScWifiTasklist.assigned_user_phone.in_(specialty_owner_phones),
            )]
        return []

    @classmethod
    async def get_sc_wifi_tasklist_list(
        cls, db: AsyncSession, query_object: ScWifiTasklistPageQueryModel, is_page: bool = False,
        specialty_center: Optional[str] = None, specialty_full_path: Optional[str] = None,
        specialty_owner_phones: Optional[List[str]] = None, specialty_block_all: bool = False,
    ):
        """分页查询WiFi任务列表，支持模糊查询和精确过滤"""
        task_name = (query_object.task_name or "").strip()
        status = (query_object.status or "").strip()
        service_center = (query_object.service_center or "").strip()
        assigned_user_account = (query_object.assigned_user_account or "").strip()

        # 构建查询条件：任务名称模糊匹配，其余字段精确匹配
        filters = []
        if task_name:
            filters.append(ScWifiTasklist.task_name.like(f"%{task_name}%"))
        if status:
            filters.append(ScWifiTasklist.status == status)
        if service_center:
            filters.append(ScWifiTasklist.service_center == service_center)
        if assigned_user_account:
            filters.append(ScWifiTasklist.assigned_user_account == assigned_user_account)

        # ── 专业管理员过滤：全路径命中 或 短名命中且归属人在白名单（仅 specialty 身份传参生效） ──
        filters.extend(cls._specialty_filters(
            specialty_center, specialty_full_path, specialty_owner_phones, specialty_block_all))

        query = select(*ScWifiTasklist.__table__.columns)
        if filters:
            query = query.where(*filters)
        query = query.order_by(ScWifiTasklist.id.desc())

        return await PageUtil.paginate(db, query, query_object.page_num, query_object.page_size, is_page)

    @classmethod
    async def get_sc_wifi_tasklist_detail_by_id(cls, db: AsyncSession, row_id: int):
        """根据ID获取单条记录"""
        result = await db.execute(select(ScWifiTasklist).where(ScWifiTasklist.id == row_id))
        return result.scalars().first()

    @classmethod
    async def get_sc_wifi_tasklist_by_ids(cls, db: AsyncSession, ids: list):
        """根据ID列表批量获取记录（删除前数据范围校验用）"""
        if not ids:
            return []
        result = await db.execute(select(ScWifiTasklist).where(ScWifiTasklist.id.in_(ids)))
        return result.scalars().all()

    @classmethod
    async def add_sc_wifi_tasklist(cls, db: AsyncSession, data: ScWifiTasklistModel):
        """新增WiFi任务列表记录"""
        # 排除自动生成的字段，避免写入冲突
        payload = data.model_dump(exclude_unset=True, exclude={"id", "created_at", "updated_at"})
        db_obj = ScWifiTasklist(**payload)
        db.add(db_obj)
        await db.flush()
        return db_obj

    @classmethod
    async def edit_sc_wifi_tasklist(cls, db: AsyncSession, row_id: int, payload: dict):
        """更新WiFi任务列表记录（部分字段）"""
        await db.execute(
            update(ScWifiTasklist).where(ScWifiTasklist.id == row_id).values(**payload)
        )

    @classmethod
    async def delete_sc_wifi_tasklist(cls, db: AsyncSession, ids: list):
        """批量删除WiFi任务列表记录"""
        await db.execute(delete(ScWifiTasklist).where(ScWifiTasklist.id.in_(ids)))
