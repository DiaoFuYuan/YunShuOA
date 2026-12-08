"""
登记表（sc_ckxs / sc_qjgl / sc_xcbj 型）专业管理员（服务中心粒度）共享守卫。

三表均无 service_center 字段，归属判定 = wifi_data_id 关联点位属本中心
OR submitter_phone 在白名单（xcbj 无 submitter 字段，getattr 缺省 None，
自动退化为仅点位判定）。

WHY 独立成模块：
- 守卫依赖 ScWifiDataService 反查点位归属（service 层依赖），不适合放进
  business_scope 通用切面；
- 三表 controller / 单测共用同一组函数对象，避免复制粘贴造成口径漂移。
"""
from module_admin.aspect.business_scope import allow_if_specialty_phone, allow_if_specialty_wifi
from module_admin.service.sc_service.sc_wifi_data_service import (
    ScWifiDataService,
    build_district_variants,
)


def specialty_params_for_record_table(scope):
    """从 scope 解包专业管理员（服务中心粒度）的列表过滤参数（ckxs/qjgl 共用）。

    返回 (specialty_center, specialty_block_all, district_variants, allowed_phones)：
    - 非 specialty 身份 → 全空：区县管理员/超管路径不传参，现有行为一字不变
    - 回退（specialty_active=False，未挂第4级服务中心）→ 中心信息无效，
      但 ckxs/qjgl 有提交人字段，白名单已收敛为仅本人手机号，
      "submitter_phone IN 白名单"即可表达"仅本人数据"，无需 block_all；
      本人手机号缺失时白名单为空列表，DAO 的 IN([]) 编译为恒 False，fail-closed
    - 激活但中心短名/核心区县缺失（病态配置）→ block_all：
      前者让 wifi 子查询与写校验形同虚设，后者拦不住跨区县同名中心
    """
    if not (scope.apply_scope and scope.scope_level == 'specialty'):
        return None, False, None, None
    if not scope.specialty_active:
        return None, False, None, list(scope.allowed_phones or [])
    if not scope.specialty_center_name or not scope.core_district:
        return None, True, None, None
    return (scope.specialty_center_name, False,
            build_district_variants(scope.core_district), list(scope.allowed_phones or []))


async def wifi_in_specialty_scope(db, scope, wifi_data_id) -> bool:
    """按 wifi_data_id 反查关联点位是否属本中心（区县+中心双条件，防跨区县同名）。

    - 回退场景（specialty_active=False）allow_if_specialty_wifi 恒 False：
      中心信息无效，无法证明点位归属 → fail-closed
    - 点位查不到时 service 返回空 truthy 模型，须以 id 判真伪（Task 5 教训）
    """
    if not wifi_data_id:
        return False
    wifi = await ScWifiDataService.get_sc_wifi_data_detail_services(db, wifi_data_id)
    if not wifi or not wifi.id:
        return False
    return allow_if_specialty_wifi(scope, wifi.district, wifi.service_center)


async def record_in_specialty_scope(db, scope, record) -> bool:
    """ckxs/qjgl/xcbj 单条记录的 specialty 归属守卫（提交人 OR 关联点位）。

    与列表口径对称：submitter_phone 在白名单（回退时白名单=仅本人），
    或 wifi_data_id 关联点位属本中心，满足其一即放行；
    xcbj 模型无 submitter_phone 字段（getattr 缺省 None），自动退化为仅点位判定。
    detail 空模型（id 为假）与 None 记录恒 False（fail-closed）。

    注意：守卫口径是列表口径的"放宽超集"——列表还叠加 branch_name 区县 LIKE
    （冗余字段过滤），守卫只看归属判定、不叠加该过滤。方向安全（守卫放行的
    记录集合 ⊇ 列表可见集合，不存在列表看不见却能越权操作的场景），勿当 bug 修复。
    """
    if record is None or not getattr(record, 'id', None):
        return False
    submitter_phone = getattr(record, 'submitter_phone', None)
    if submitter_phone and allow_if_specialty_phone(scope, submitter_phone):
        return True
    return await wifi_in_specialty_scope(db, scope, getattr(record, 'wifi_data_id', None))


async def record_add_in_specialty_scope(db, scope, add_data) -> tuple[bool, str]:
    """add 归属校验（ckxs/qjgl/xcbj 共用）：与列表查询口径 OR 对称。

    - 激活：submitter_phone 在中心白名单 OR wifi_data_id 属本中心，满足其一即可
      （xcbj 无 submitter 字段 → 仅剩 wifi 维度，点位必须属本中心）
    - 回退：白名单=仅本人（提交人必须是本人手机号），wifi 判定恒 False；
      xcbj 无提交人维度 → 回退场景 add 一律拒绝（无归属人字段无法表达"仅本人"）
    """
    submitter_phone = getattr(add_data, 'submitter_phone', None)
    if submitter_phone and allow_if_specialty_phone(scope, submitter_phone):
        return True, ''
    if await wifi_in_specialty_scope(db, scope, getattr(add_data, 'wifi_data_id', None)):
        return True, ''
    if scope.specialty_active:
        return False, '仅允许登记本服务中心的数据（提交人须为本中心用户，或关联点位属本中心）'
    # 回退文案对三表统一中性表述：ckxs/qjgl 回退等价"仅本人名下"，
    # xcbj 回退是无归属维度可直接表达的整体拒绝，均归结为"专业范围受限"
    return False, '专业管理员未挂接服务中心，当前身份无权登记该数据（专业范围受限）'


async def record_edit_move_ok(db, scope, edit_data) -> tuple[bool, str]:
    """edit 归属字段搬移校验（ckxs/qjgl/xcbj 共用，与 Task 5/6 搬移教训同口径）。

    - payload 携带 submitter_phone（换提交人）→ 新提交人须在白名单内；
      回退场景白名单=仅本人，即只允许改成本人
    - payload 携带 wifi_data_id（换关联点位）→ 新点位必须属本中心；
      回退场景中心信息无效、无法证明新点位归属 → 拒绝（fail-closed）
    - 未携带或显式传 null（部分更新语义，与 Task 5/6 口径一致）→ 不校验
    """
    new_phone = getattr(edit_data, 'submitter_phone', None)
    if new_phone is not None and not allow_if_specialty_phone(scope, new_phone):
        return False, '不允许修改提交人，仅限本服务中心用户名下的记录'
    new_wifi_id = getattr(edit_data, 'wifi_data_id', None)
    if new_wifi_id is not None and not await wifi_in_specialty_scope(db, scope, new_wifi_id):
        return False, '关联点位必须属于本服务中心'
    return True, ''
