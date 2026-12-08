"""
业务数据范围过滤工具
- 超级管理员(admin)、系统管理员(system_admin)、倒三角管理员
  (inverted_triangle_admin) 不受分公司限制，可查看全市数据
- 其他业务身份按“部门树二级归属”自动收敛到所在分公司
- 专业管理员(market_specialty_admin)额外收敛到部门树第4级服务中心
"""
from dataclasses import dataclass, field
from typing import List, Optional

from sqlalchemy import or_, text
from sqlalchemy.ext.asyncio import AsyncSession

from utils.log_util import logger

# 不受「二级归属分公司」收敛的角色。
# WHY: inverted_triangle_admin 定位为全市视角的弃降管理专员，若不加进豁免，
# get_business_scope_context 会按用户所在部门算出区县分公司，导致只能看到本区县数据。
_BYPASS_ROLES = {'admin', 'system_admin', 'inverted_triangle_admin'}

# 专业管理员（市场端）：数据范围=部门树第4级服务中心
SPECIALTY_ADMIN_ROLES = {'market_specialty_admin'}


def collapse_spaces(value: Optional[str]) -> str:
    """把任意连续空白折叠为单个空格（兼容 dept_full_name 历史双空格存储）。"""
    return ' '.join(str(value or '').split())


def strip_all_spaces(value: Optional[str]) -> str:
    """去除全部空白（服务中心短名/全路径比对用，容忍任意空格差异）。"""
    return ''.join(str(value or '').split())

# 遂宁现网五个区县的核心名称（与 sc_wifi_data.district 的历史取值一一对应）
DISTRICT_NAME_ROOTS = ('船山', '安居', '射洪', '大英', '蓬溪')

# 核心区县 → 前端地图卡片 ID（sc_wifi_tasklist.filter_conditions.districts 中记录的值）
DISTRICT_TO_MAP_CARD_IDS = {
    '船山': ['map-chuanshan'],
    '安居': ['map-anju'],
    '射洪': ['map-shehong'],
    '大英': ['map-daying'],
    '蓬溪': ['map-pengxi'],
}


@dataclass
class BusinessScopeContext:
    """统一承载业务数据范围，避免各控制器重复拼装分公司过滤参数。"""

    apply_scope: bool
    branch_dept_id: Optional[int] = None
    branch_name: Optional[str] = None
    branch_aliases: List[str] = field(default_factory=list)
    core_district: Optional[str] = None
    allowed_user_ids: List[int] = field(default_factory=list)
    allowed_phones: List[str] = field(default_factory=list)

    # ── 专业管理员（服务中心粒度）──
    scope_level: str = 'district'            # 'district' | 'specialty'
    specialty_active: bool = False           # True=第4级中心范围生效；False=回退仅本人
    specialty_dept_id: Optional[int] = None
    specialty_center_name: Optional[str] = None
    specialty_full_path: Optional[str] = None


def should_apply_scope(roles: List[str]) -> bool:
    """如果角色列表中包含 bypass 角色则不限制"""
    return not bool(set(roles) & _BYPASS_ROLES)


def _normalize_name(value: Optional[str]) -> str:
    return str(value or '').strip()


def normalize_district_name(value: Optional[str]) -> Optional[str]:
    """把分公司/部门名归一化为核心区县名（蓬溪分公司 / 蓬溪县 / 蓬溪 → 蓬溪）。

    无法识别为已知区县（如“市公司”、“集团客户部”）时返回 None。
    WHY: 业务表 district 的历史取值带“区/县/市”后缀，与部门树里的“XX分公司”
    永远无法精确相等，导致按精确匹配的数据权限过滤把本区县数据全部滤掉。
    """
    normalized = _normalize_name(value)
    if not normalized:
        return None
    candidate = normalized.removesuffix('分公司')
    for suffix in ('区', '县', '市'):
        candidate = candidate.removesuffix(suffix)
    return candidate if candidate in DISTRICT_NAME_ROOTS else None


def _build_branch_aliases(branch_name: Optional[str]) -> List[str]:
    """构造分公司名称的常见别名，兼容“船山”与“船山分公司”两类历史数据。"""
    normalized = _normalize_name(branch_name)
    if not normalized:
        return []
    candidates = [normalized]
    if normalized.endswith('分公司'):
        candidates.append(normalized.removesuffix('分公司'))
    else:
        candidates.append(f'{normalized}分公司')
    return [name for name in dict.fromkeys(item for item in candidates if item)]


async def _get_dept_basic_info(db: AsyncSession, dept_id: int) -> Optional[dict]:
    sql = text("""
        SELECT dept_id, parent_id, ancestors, dept_name, dept_full_name
        FROM sys_dept
        WHERE dept_id = :dept_id
          AND del_flag = '0'
        LIMIT 1
    """)
    result = await db.execute(sql, {'dept_id': dept_id})
    row = result.mappings().first()
    return dict(row) if row else None


def _parse_lineage_ids(dept_info: dict) -> List[int]:
    """解析部门 lineage：非 0 祖先链 + 自己（二级分公司 / 第4级服务中心判定共用）。"""
    ancestor_ids = [
        int(item)
        for item in str(dept_info.get('ancestors') or '').split(',')
        if item and item.strip() and item.strip() != '0'
    ]
    return ancestor_ids + [int(dept_info['dept_id'])]


async def get_district_dept_id(db: AsyncSession, user_dept_id: Optional[int]) -> Optional[int]:
    """
    按四级部门树的“二级归属”取分公司部门 ID。

    WHY:
    - 你当前的业务规则不是看用户当前叶子部门，而是看其二级归属分公司。
    - ancestors 存的是祖先链，结合当前 dept_id 后，第二个非 0 节点就是“分公司层”。
    - 这样就不再依赖硬编码 root_id，后续部门树层级调整时更稳。
    """
    if not user_dept_id:
        return None
    dept_info = await _get_dept_basic_info(db, user_dept_id)
    if not dept_info:
        return None
    lineage_ids = _parse_lineage_ids(dept_info)
    if not lineage_ids:
        return None
    if len(lineage_ids) >= 2:
        return lineage_ids[1]
    return lineage_ids[0]


async def get_specialty_dept_info(db: AsyncSession, user_dept_id: Optional[int]) -> Optional[dict]:
    """
    取专业管理员所在的部门树第4级服务中心节点信息。

    WHY:
    - 专业管理员（market_specialty_admin）的数据范围不是二级分公司，而是第4级服务中心。
    - lineage（非0祖先+自己）恰好为 4 级时，说明用户直接挂在服务中心节点上，
      返回该节点完整 dept 信息；否则视为挂载不合法，由调用方回退为仅本人数据。
    """
    if not user_dept_id:
        return None
    dept_info = await _get_dept_basic_info(db, user_dept_id)
    if not dept_info:
        return None
    return dept_info if len(_parse_lineage_ids(dept_info)) == 4 else None


async def get_district_market_dept_id(db: AsyncSession, district_dept_id: Optional[int]) -> Optional[int]:
    """
    返回区县部门下的“市场部”节点 dept_id（递归查找，取层级最近的一条）。

    WHY:
    - 区县管理员新增部门的范围=本人所属区县“市场部”节点及其下级（业务口径）。
    - 定位必须基于用户部门树推导出的区县，而不是信任前端传入的 parent_id。
    - 递归查找是为了兼容“市场部”直接挂在区县下、或中间还有层级两种结构。
    """
    if not district_dept_id:
        return None
    sql = text("""
        WITH RECURSIVE sub_depts AS (
            SELECT dept_id, dept_name, ancestors
            FROM sys_dept
            WHERE dept_id = :dept_id AND del_flag = '0'
            UNION ALL
            SELECT d.dept_id, d.dept_name, d.ancestors
            FROM sys_dept d
            INNER JOIN sub_depts s ON d.parent_id = s.dept_id
            WHERE d.del_flag = '0'
        )
        SELECT dept_id
        FROM sub_depts
        WHERE dept_name = '市场部' AND dept_id != :dept_id
        ORDER BY LENGTH(ancestors), dept_id
        LIMIT 1
    """)
    result = await db.execute(sql, {'dept_id': district_dept_id})
    row = result.first()
    return int(row[0]) if row else None


async def get_dept_user_ids(db: AsyncSession, dept_id: int) -> List[int]:
    """
    获取某部门（含子部门递归）下所有用户的 user_id 列表。
    """
    sql = text("""
        WITH RECURSIVE sub_depts AS (
            SELECT dept_id FROM sys_dept WHERE dept_id = :dept_id
            UNION ALL
            SELECT d.dept_id FROM sys_dept d
            INNER JOIN sub_depts s ON d.parent_id = s.dept_id
        )
        SELECT user_id FROM sys_user WHERE dept_id IN (SELECT dept_id FROM sub_depts) AND del_flag = '0'
    """)
    result = await db.execute(sql, {'dept_id': dept_id})
    return [row[0] for row in result.fetchall()]


async def get_dept_phones(db: AsyncSession, dept_id: int) -> List[str]:
    """
    获取某部门（含子部门递归）下所有用户的 phonenumber 列表。
    """
    sql = text("""
        WITH RECURSIVE sub_depts AS (
            SELECT dept_id FROM sys_dept WHERE dept_id = :dept_id
            UNION ALL
            SELECT d.dept_id FROM sys_dept d
            INNER JOIN sub_depts s ON d.parent_id = s.dept_id
        )
        SELECT phonenumber FROM sys_user
        WHERE dept_id IN (SELECT dept_id FROM sub_depts)
          AND del_flag = '0'
          AND phonenumber IS NOT NULL
          AND phonenumber != ''
    """)
    result = await db.execute(sql, {'dept_id': dept_id})
    return [row[0] for row in result.fetchall()]


async def get_level4_full_path_by_phone(db: AsyncSession, phone: Optional[str]) -> Optional[str]:
    """按手机号反查用户所在部门树的第4级全路径（单空格分隔）。

    WHY:
    - 任务派发时前端只传第4级服务中心短名（如“沱牌服务中心”），
      service_center 写入端需要以被指派人/创建人手机号反查
      sys_user（del_flag='0'）→ sys_dept（del_flag='0'）.dept_full_name 自动补全。
    - 仅当路径恰为 4 级时返回，查不到/非 4 级返回 None，调用方保持原值（绝不降级）。
    """
    if not phone:
        return None
    sql = text("""
        SELECT d.dept_full_name
        FROM sys_user u
        INNER JOIN sys_dept d ON d.dept_id = u.dept_id AND d.del_flag = '0'
        WHERE u.phonenumber = :phone AND u.del_flag = '0'
        LIMIT 1
    """)
    result = await db.execute(sql, {'phone': phone})
    row = result.first()
    if not row or not row[0]:
        return None
    path = collapse_spaces(row[0])
    # 层级数 = 斜杠数 + 1；只补真实的第4级服务中心全路径
    return path if path.count('/') == 3 else None


async def get_district_user_ids(db: AsyncSession, district_dept_id: int) -> List[int]:
    """
    获取某区县下所有部门中的用户 user_id 列表
    """
    return await get_dept_user_ids(db, district_dept_id)


async def get_district_phones(db: AsyncSession, district_dept_id: int) -> List[str]:
    """
    获取某区县下所有用户的 phonenumber 列表
    """
    return await get_dept_phones(db, district_dept_id)


async def get_business_scope_context(
    db: AsyncSession,
    roles: List[str],
    user_dept_id: Optional[int],
    current_user_id: Optional[int] = None,
    current_user_phone: Optional[str] = None,
) -> BusinessScopeContext:
    """
    统一解析当前登录人的业务数据范围。

    WHY:
    - 以前每个业务控制器都要重复“算分公司 -> 查用户/手机号”的流程，容易漏掉新模块。
    - 这里统一产出 branch_name / allowed_user_ids / allowed_phones，后续 DAO 只消费上下文即可。
    """
    if not should_apply_scope(roles):
        return BusinessScopeContext(apply_scope=False)

    if SPECIALTY_ADMIN_ROLES & set(roles):
        return await _build_specialty_scope(db, user_dept_id, current_user_id, current_user_phone)

    branch_dept_id = await get_district_dept_id(db, user_dept_id)
    if not branch_dept_id:
        return BusinessScopeContext(apply_scope=True)

    branch_info = await _get_dept_basic_info(db, branch_dept_id)
    branch_name = _normalize_name((branch_info or {}).get('dept_name'))
    branch_aliases = _build_branch_aliases(branch_name)
    allowed_user_ids = await get_district_user_ids(db, branch_dept_id)
    allowed_phones = await get_district_phones(db, branch_dept_id)
    return BusinessScopeContext(
        apply_scope=True,
        branch_dept_id=branch_dept_id,
        branch_name=branch_name,
        branch_aliases=branch_aliases,
        core_district=normalize_district_name(branch_name),
        allowed_user_ids=allowed_user_ids,
        allowed_phones=allowed_phones,
    )


async def _build_specialty_scope(
    db: AsyncSession,
    user_dept_id: Optional[int],
    current_user_id: Optional[int],
    current_user_phone: Optional[str],
) -> BusinessScopeContext:
    """
    构造专业管理员（market_specialty_admin）的数据范围上下文。

    WHY:
    - 专业管理员的范围=部门树第4级服务中心（含子部门）用户，而非二级分公司。
    - 未挂在第4级时不能放全量数据，回退为“仅本人”（靠调用方传入的当前用户 id/手机号），
      宁可少看也不能越权。
    - 区县信息照常产出，供“区县+服务中心”双条件守卫防跨区县同名中心误放行。
    - 部门基本信息只查一次：二级分公司与第4级服务中心都从同一条 lineage 推导，
      避免对同一行主键重复查询（命中 4 次查询，回退 2 次）。
    """
    dept_info = await _get_dept_basic_info(db, user_dept_id) if user_dept_id else None
    lineage_ids = _parse_lineage_ids(dept_info) if dept_info else []

    # 二级分公司，口径与 get_district_dept_id 一致：>=2 级取第 2 级，否则取自己
    branch_dept_id = lineage_ids[1] if len(lineage_ids) >= 2 else (lineage_ids[0] if lineage_ids else None)
    branch_info = await _get_dept_basic_info(db, branch_dept_id) if branch_dept_id else None
    branch_name = _normalize_name((branch_info or {}).get('dept_name'))

    # 第4级服务中心，口径与 get_specialty_dept_info 一致：lineage 恰为 4 级才算合法挂载
    if len(lineage_ids) != 4:
        logger.warning('专业管理员(user_dept_id=%s)未挂在部门树第4级服务中心，回退为仅本人数据', user_dept_id)
        return BusinessScopeContext(
            apply_scope=True,
            scope_level='specialty',
            specialty_active=False,
            branch_dept_id=branch_dept_id,
            branch_name=branch_name,
            branch_aliases=_build_branch_aliases(branch_name),
            core_district=normalize_district_name(branch_name),
            allowed_user_ids=[current_user_id] if current_user_id else [],
            allowed_phones=[current_user_phone] if current_user_phone else [],
        )

    specialty_dept_id = int(dept_info['dept_id'])
    return BusinessScopeContext(
        apply_scope=True,
        scope_level='specialty',
        specialty_active=True,
        branch_dept_id=branch_dept_id,
        branch_name=branch_name,
        branch_aliases=_build_branch_aliases(branch_name),
        core_district=normalize_district_name(branch_name),
        specialty_dept_id=specialty_dept_id,
        specialty_center_name=_normalize_name(dept_info.get('dept_name')),
        specialty_full_path=collapse_spaces(dept_info.get('dept_full_name')),
        allowed_user_ids=await get_dept_user_ids(db, specialty_dept_id),
        allowed_phones=await get_dept_phones(db, specialty_dept_id),
    )


def build_branch_name_filter(column, branch_name: Optional[str], branch_aliases: Optional[List[str]] = None):
    """
    为历史业务表构造分公司模糊过滤条件。

    WHY:
    - 现网业务表对“分公司”的存储并不统一，有的写“船山”，有的写“船山分公司”，
      有的存整条路径（如“遂宁分公司/船山分公司/集客部”）。
    - 因此这里统一兼容别名和路径匹配，避免只改一张表格式时数据权限失效。
    """
    aliases = branch_aliases or _build_branch_aliases(branch_name)
    if not aliases:
        return True
    conditions = []
    for alias in aliases:
        like = f'%{alias}%'
        conditions.extend([
            column == alias,
            column.like(like),
        ])
    return or_(*conditions)


def matches_branch_name(value: Optional[str], branch_name: Optional[str], branch_aliases: Optional[List[str]] = None) -> bool:
    """用于详情/编辑等按 ID 接口的兜底校验。"""
    aliases = branch_aliases or _build_branch_aliases(branch_name)
    if not aliases:
        return True
    normalized_value = _normalize_name(value)
    if not normalized_value:
        return False
    return any(alias in normalized_value for alias in aliases)


def matches_branch_fields(values: List[Optional[str]], branch_name: Optional[str], branch_aliases: Optional[List[str]] = None) -> bool:
    """
    同时校验多级部门快照字段。

    WHY:
    - 商机等历史业务表的归属字段可能分散在 dept_l1~dept_l4 中，不能只赌某一个字段永远完整。
    - 这里把多个字段统一兜底匹配，避免旧数据因快照不完整而误伤本分公司管理员。
    """
    return any(matches_branch_name(value, branch_name, branch_aliases) for value in values if value)


def matches_allowed_value(value: Optional[str], allowed_values: Optional[List[str]]) -> bool:
    """用于手机号等精确值权限校验。"""
    if not allowed_values:
        return False
    normalized_value = _normalize_name(value)
    return bool(normalized_value and normalized_value in {item.strip() for item in allowed_values if item})


def allow_if_district(scope: 'BusinessScopeContext', value: Optional[str]) -> bool:
    """按记录的区县字段校验是否属于当前登录人的归属区县。

    与列表接口的过滤口径一致：core_district 无法识别时（如市公司）不额外限制，
    避免与“全市管理权限”等既有配置冲突。
    """
    if not scope.apply_scope or not scope.core_district:
        return True
    return normalize_district_name(value) == scope.core_district


def matches_service_center(value, scope: 'BusinessScopeContext') -> bool:
    """服务中心归属匹配：兼容短名与含双空格的全路径两种历史存储。"""
    if not scope.specialty_active:
        return False
    collapsed = strip_all_spaces(value)
    if not collapsed:
        return False
    if collapsed == strip_all_spaces(scope.specialty_center_name):
        return True
    path = strip_all_spaces(scope.specialty_full_path)
    return bool(path and collapsed == path)
