"""
WiFi数据（sc_wifi_data）数据访问层
"""
import math
from typing import List, Optional
from sqlalchemy import bindparam, delete, func, insert, literal, select, update
from sqlalchemy.ext.asyncio import AsyncSession

from module_admin.entity.do.sc_do.sc_wifi_data_do import ScWifiData
from module_admin.entity.vo.sc_vo.sc_wifi_data_vo import ScWifiDataModel, ScWifiDataPageQueryModel
from utils.common_util import SqlalchemyUtil
from utils.data_scope_util import normalize_district_name, strip_all_spaces
from utils.page_util import PageResponseModel


class ScWifiDataDao:
    """WiFi数据库操作层"""

    # 分支权限过滤统一入口：把“XX分公司”归一化为核心区县名（如“蓬溪”），
    # 列表与 sync-meta 共用，保证两个接口的区县口径一致。
    # 归一化失败（如“市公司”）返回 None，此时不按区县限制。
    _branch_district = staticmethod(normalize_district_name)

    @classmethod
    def _specialty_filters(
        cls, specialty_center: Optional[str] = None, specialty_block_all: bool = False,
        district_variants: Optional[List[str]] = None,
    ) -> List:
        """构造专业管理员（服务中心粒度）的“本区县 AND 本服务中心”过滤条件。

        WHY:
        - 仅在 controller 判定 scope_level=='specialty' 后传参生效，区县管理员/超管
          路径不传参，现有身份的查询条件一字不变。
        - service_center 历史数据存在空格差异，用 REPLACE 去空格后与中心短名比对；
        - district 虽已由 branch_name 的 LIKE 归一化收窄，但跨区县存在同名服务中心，
          显式 IN 标准区县变体后两个条件相互独立成立，任一上游口径失效都不会放大范围；
        - 回退场景（未挂第4级服务中心）直接 literal(False) 置空结果，宁可少看不能越权。
        """
        if specialty_block_all:
            return [literal(False)]
        if specialty_center is None:
            return []
        if not district_variants:
            # 中心已生效但区县变体缺失（病态参数）：仅中心条件拦不住跨区县同名中心，
            # 与导入校验（row_in_specialty_scope）同口径整组拒绝
            return [literal(False)]
        return [
            ScWifiData.district.in_(list(district_variants)),
            func.replace(ScWifiData.service_center, ' ', '') == strip_all_spaces(specialty_center),
        ]

    @classmethod
    async def get_sc_wifi_data_list(
        cls, db: AsyncSession, query_object: ScWifiDataPageQueryModel, is_page: bool = False,
        branch_name: str = "",
        specialty_center: Optional[str] = None, specialty_block_all: bool = False,
        district_variants: Optional[List[str]] = None,
    ):
        """分页查询WiFi数据，支持多条件过滤"""
        city = (query_object.city or "").strip()
        # 去掉末尾"市"后缀，兼容"遂宁市"与"遂宁"等命名差异
        city = city.rstrip("市")
        district = (query_object.district or "").strip()
        service_center = (query_object.service_center or "").strip()
        wifi_mac = (query_object.wifi_mac or "").strip()
        wifi_operator = (query_object.wifi_operator or "").strip()
        task_status = (query_object.task_status or "").strip()
        date_val = (query_object.date or "").strip()

        # 视野范围参数（由 controller 保证四个要么全有要么全无）
        min_lng = getattr(query_object, "min_lng", None)
        min_lat = getattr(query_object, "min_lat", None)
        max_lng = getattr(query_object, "max_lng", None)
        max_lat = getattr(query_object, "max_lat", None)
        has_bbox = all(v is not None for v in (min_lng, min_lat, max_lng, max_lat))

        # 构建查询条件：wifi_mac 模糊匹配，其余精确匹配
        filters = []
        if city:
            filters.append(ScWifiData.city.like(f"{city}%"))  # 仅后缀通配，可利用索引)
        if district:
            filters.append(ScWifiData.district == district)
        if service_center:
            filters.append(ScWifiData.service_center == service_center)
        if wifi_mac:
            filters.append(ScWifiData.wifi_mac.like(f"%{wifi_mac}%"))
        if wifi_operator:
            filters.append(ScWifiData.wifi_operator == wifi_operator)
        if task_status:
            filters.append(ScWifiData.task_status == task_status)
        if date_val:
            filters.append(ScWifiData.date == date_val)

        # ── 视野范围过滤（经纬度 bbox） ──
        if has_bbox:
            filters.append(ScWifiData.longitude >= min_lng)
            filters.append(ScWifiData.longitude <= max_lng)
            filters.append(ScWifiData.latitude >= min_lat)
            filters.append(ScWifiData.latitude <= max_lat)

        # ── 分支权限过滤：仅限本人归属区县 ──
        # district 的历史取值带“区/县/市”后缀（如“蓬溪县”），与分公司名无法精确相等，
        # 因此按归一化后的核心区县做包含匹配（蓬溪/蓬溪县/蓬溪分公司均可命中）。
        # 前端传入的 district 参数与此条件为 AND 关系，无法借参数扩大数据范围。
        branch_district = cls._branch_district(branch_name)
        if branch_district:
            filters.append(ScWifiData.district.like(f"%{branch_district}%"))

        # ── 专业管理员过滤：本区县 AND 本服务中心（仅 specialty 身份传参生效） ──
        filters.extend(cls._specialty_filters(specialty_center, specialty_block_all, district_variants))

        # ── 不分页模式：全量返回 ──
        if not is_page:
            query = select(ScWifiData)
            if filters:
                query = query.where(*filters)
            query = query.order_by(ScWifiData.id.desc())
            result = await db.execute(query)
            return SqlalchemyUtil.serialize_result(result.scalars().all())

        # ── 分页模式：延迟关联优化 ──
        page_num = query_object.page_num
        page_size = query_object.page_size
        offset = (page_num - 1) * page_size

        # 1. 优化 COUNT：直接查表，无子查询、无 ORDER BY
        count_stmt = select(func.count(ScWifiData.id))
        if filters:
            count_stmt = count_stmt.where(*filters)
        total = (await db.execute(count_stmt)).scalar() or 0

        # 2. 延迟关联：子查询只扫描 id 列（若复合索引覆盖则为纯索引扫描）
        id_subq = (
            select(ScWifiData.id)
            .where(*filters)
            .order_by(ScWifiData.id.asc())
            .offset(offset)
            .limit(page_size)
        ).subquery()

        data_query = (
            select(ScWifiData)
            .join(id_subq, ScWifiData.id == id_subq.c.id)
            .order_by(ScWifiData.id.asc())
        )
        result = await db.execute(data_query)
        rows = result.scalars().all()

        has_next = math.ceil(total / page_size) > page_num if total > 0 else False
        return PageResponseModel(
            rows=SqlalchemyUtil.serialize_result(rows),
            page_num=page_num,
            page_size=page_size,
            total=total,
            has_next=has_next,
        )

    @classmethod
    async def get_sc_wifi_data_detail_by_id(cls, db: AsyncSession, row_id: int):
        """根据ID获取单条记录"""
        result = await db.execute(select(ScWifiData).where(ScWifiData.id == row_id))
        return result.scalars().first()

    @classmethod
    async def add_sc_wifi_data(cls, db: AsyncSession, data: ScWifiDataModel):
        """新增WiFi数据记录"""
        payload = data.model_dump(exclude_unset=True, exclude={"id", "created_at", "updated_at"})
        db_obj = ScWifiData(**payload)
        db.add(db_obj)
        await db.flush()
        return db_obj

    @classmethod
    async def delete_all_sc_wifi_data(cls, db: AsyncSession):
        """清空WiFi数据表所有记录"""
        result = await db.execute(delete(ScWifiData))
        return result.rowcount

    @classmethod
    async def bulk_insert_sc_wifi_data(cls, db: AsyncSession, rows: List[dict], batch_size: int = 1000):
        """批量插入WiFi数据记录

        Args:
            db: 数据库会话
            rows: 待插入的数据字典列表，每个字典包含ScWifiData的字段
            batch_size: 每批次插入的行数，默认1000行

        Returns:
            int: 成功插入的总行数
        """
        if not rows:
            return 0

        total_inserted = 0
        # 排除自增ID和时间戳字段（由数据库自动生成）
        exclude_fields = {"id", "created_at", "updated_at"}

        # 分批插入，每批batch_size条
        for i in range(0, len(rows), batch_size):
            batch = rows[i:i + batch_size]
            # 过滤掉排除字段
            filtered_batch = [
                {k: v for k, v in row.items() if k not in exclude_fields}
                for row in batch
            ]
            # 使用SQLAlchemy的insert进行批量插入
            await db.execute(insert(ScWifiData), filtered_batch)
            total_inserted += len(filtered_batch)

        return total_inserted

    @classmethod
    async def get_sc_wifi_data_ids_by_macs(cls, db: AsyncSession, macs: list) -> dict:
        """按 wifi_mac 批量查询已存在记录的 id，返回 {wifi_mac: id}（批量导入 upsert 用）

        IN 子句按 500 个一批拆分，避免超长 SQL 参数列表。
        """
        id_map = {}
        unique_macs = list(dict.fromkeys(macs))
        for i in range(0, len(unique_macs), 500):
            chunk = unique_macs[i:i + 500]
            rows = await db.execute(
                select(ScWifiData.id, ScWifiData.wifi_mac).where(ScWifiData.wifi_mac.in_(chunk))
            )
            for row_id, mac in rows.fetchall():
                id_map[mac] = row_id
        return id_map

    @classmethod
    async def get_sc_wifi_data_operators_by_ids(cls, db: AsyncSession, ids: List[int]) -> List[tuple]:
        """按主键批量查询点位运营商（地图派单详情抽屉的 A/B 标识用）

        WHY: 点位可能跨区县，前端当前区县的点位集合无法覆盖任务的全部点位；
        这里只取 id / 运营商 / 归属，用于徽标展示，不返回整行数据。
        IN 子句按 500 个一批拆分，避免超长 SQL 参数列表。

        Returns:
            [(id, wifi_operator, district, service_center), ...]
        """
        rows: List[tuple] = []
        unique_ids = list(dict.fromkeys(int(i) for i in ids))
        for i in range(0, len(unique_ids), 500):
            chunk = unique_ids[i:i + 500]
            result = await db.execute(
                select(
                    ScWifiData.id,
                    ScWifiData.wifi_operator,
                    ScWifiData.district,
                    ScWifiData.service_center,
                ).where(ScWifiData.id.in_(chunk))
            )
            rows.extend(result.fetchall())
        return rows

    @classmethod
    async def bulk_update_sc_wifi_data(cls, db: AsyncSession, rows: List[dict]) -> int:
        """批量更新WiFi数据记录（按 id 定位，Core UPDATE executemany）

        不同行的字段集合可能不同（Excel 各列填充情况不一致），
        按字段集合分组后每组一次 executemany。

        Args:
            db: 数据库会话
            rows: [{"id": ..., 其他字段: 值}, ...]，每行必须包含 id

        Returns:
            int: 更新的总行数
        """
        if not rows:
            return 0

        groups = {}
        for row in rows:
            params = dict(row)
            params.pop("id", None)
            if not params:
                continue
            fields = tuple(sorted(params))
            groups.setdefault(fields, []).append({"id": row["id"], **params})

        total = 0
        for fields, group in groups.items():
            # ORM 按主键批量 UPDATE：参数字典携带主键 id，逐行 WHERE id = ? 更新，
            # 批量 executemany 无法做 ORM 对象同步，显式关闭
            stmt = (
                update(ScWifiData)
                .values({field: bindparam(field) for field in fields})
                .execution_options(synchronize_session=False)
            )
            await db.execute(stmt, group)
            total += len(group)
        return total

    @classmethod
    async def edit_sc_wifi_data(cls, db: AsyncSession, row_id: int, payload: dict):
        """更新WiFi数据记录（部分字段），使用 ORM 方式确保 before_update 事件触发"""
        result = await db.execute(select(ScWifiData).where(ScWifiData.id == row_id))
        record = result.scalars().first()
        if record is None:
            return
        for key, value in payload.items():
            setattr(record, key, value)
        await db.flush()

    @classmethod
    async def get_sc_wifi_data_by_ids(cls, db: AsyncSession, ids: list):
        """根据ID列表批量查询WiFi数据记录"""
        if not ids:
            return []
        result = await db.execute(
            select(ScWifiData).where(ScWifiData.id.in_(ids))
        )
        return result.scalars().all()

    @classmethod
    async def delete_sc_wifi_data(cls, db: AsyncSession, ids: list):
        """批量删除WiFi数据记录"""
        await db.execute(delete(ScWifiData).where(ScWifiData.id.in_(ids)))

    @classmethod
    async def get_sync_meta(
        cls, db: AsyncSession, city: str = "", district: str = "",
        branch_name: str = "",
        specialty_center: Optional[str] = None, specialty_block_all: bool = False,
        district_variants: Optional[List[str]] = None,
    ):
        """获取数据集摘要: total / max_id / max_updated_at"""
        city = city.strip().rstrip("市")
        district = district.strip()

        filters = []
        if city:
            filters.append(ScWifiData.city.like(f"{city}%"))
        if district:
            filters.append(ScWifiData.district == district)

        # ── 分支权限过滤：与列表接口共用同一套区县归一化规则 ──
        # 无论前端是否传 district 参数，本人归属区县条件都始终生效，
        # 避免借 sync-meta 扩大可查询的数据范围。
        branch_district = cls._branch_district(branch_name)
        if branch_district:
            filters.append(ScWifiData.district.like(f"%{branch_district}%"))

        # ── 专业管理员过滤：与列表接口共用同一套条件，防止借 sync-meta 扩大范围 ──
        filters.extend(cls._specialty_filters(specialty_center, specialty_block_all, district_variants))

        stmt = select(
            func.count(ScWifiData.id).label("total"),
            func.coalesce(func.max(ScWifiData.id), 0).label("max_id"),
            func.max(ScWifiData.updated_at).label("max_updated_at"),
        )
        if filters:
            stmt = stmt.where(*filters)

        row = (await db.execute(stmt)).one()
        return {
            "total": int(row.total or 0),
            "max_id": int(row.max_id or 0),
            "max_updated_at": row.max_updated_at.isoformat() if row.max_updated_at else None,
        }
