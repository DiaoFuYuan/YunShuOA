"""
数据报表 / 收集管理的细粒度数据权限校验。

WHY
----
数据报表里的「场景化 / 非场景化」共用同一套 `sc_ckxs`、`sc_qjgl` 接口，
记录的区分依据是 `wifi_data_id` 是否为空（非空=场景化点位，空=非场景化）。
收集管理里的「宣传 / 办理 / 违规取证」原本也共用 `system:sc_qzsj:*`。

身份授权页把上述子选项卡作为独立权限项展示，如果接口层不按归属校验，
取消勾选就只是「界面效果」，不会真正拦住数据访问。本模块提供统一的
校验函数，供各 controller 调用。

约定
----
- 超级管理员（`*:*:*`）始终放行。
- `wifi_scope` 取值为前端 `WifiDataScope`：`scenario` / `nonScenario`，空表示不指定。
- 未指定范围时返回「当前用户实际有权限的范围」，用于服务端过滤；
  两种范围都有权限时返回 `None`（不过滤），与拆分前的行为一致。
"""
from typing import List, Optional

from exceptions.exception import PermissionException
from module_admin.service.sys_service.login_service import CurrentUserModel

WIFI_SCOPE_SCENARIO = 'scenario'
WIFI_SCOPE_NON_SCENARIO = 'nonScenario'

# 模块 → (场景化 perms 前缀, 非场景化 perms 前缀)
_SCOPE_PERM_PREFIX = {
    'sc_ckxs': ('system:sc_ckxs', 'system:sc_non_scenario_ckxs'),
    'sc_qjgl': ('system:sc_qjgl', 'system:sc_non_scenario_qjgl'),
}

# 取证类型 → form perms 前缀
_QZSJ_TYPE_PERM_PREFIX = {
    'propaganda': 'system:sc_qzsj_propaganda',
    'handling': 'system:sc_qzsj_handling',
    'violation': 'system:sc_qzsj_violation',
}

# action → perms 后缀
_ACTION_SUFFIX = {
    'list': 'list',
    'query': 'query',
    'add': 'add',
    'edit': 'edit',
    'remove': 'remove',
}


def _user_perms(current_user: Optional[CurrentUserModel]) -> List[str]:
    return list(getattr(current_user, 'permissions', None) or [])


def _has_perm(perms: List[str], perm: str) -> bool:
    return '*:*:*' in perms or perm in perms


def resolve_wifi_scope_permission(
    current_user: Optional[CurrentUserModel],
    module: str,
    wifi_scope: Optional[str] = None,
    action: str = 'list',
) -> Optional[str]:
    """校验并返回本次请求应生效的范围。

    :param module: `sc_ckxs` 或 `sc_qjgl`
    :param wifi_scope: 前端请求的范围（可空）
    :param action: list / query / add / edit / remove
    :return: `scenario` / `nonScenario` / `None`（不过滤）
    """
    if module not in _SCOPE_PERM_PREFIX:
        raise ValueError(f'未注册的数据范围模块: {module}')

    suffix = _ACTION_SUFFIX.get(action, action)
    scenario_base, non_scenario_base = _SCOPE_PERM_PREFIX[module]
    perms = _user_perms(current_user)
    scenario_ok = _has_perm(perms, f'{scenario_base}:{suffix}')
    non_scenario_ok = _has_perm(perms, f'{non_scenario_base}:{suffix}')

    scope = (wifi_scope or '').strip()
    if scope == WIFI_SCOPE_SCENARIO:
        if not scenario_ok:
            raise PermissionException(data='', message='该用户无场景化数据权限')
        return WIFI_SCOPE_SCENARIO
    if scope == WIFI_SCOPE_NON_SCENARIO:
        if not non_scenario_ok:
            raise PermissionException(data='', message='该用户无非场景化数据权限')
        return WIFI_SCOPE_NON_SCENARIO

    if scenario_ok and non_scenario_ok:
        return None
    if scenario_ok:
        return WIFI_SCOPE_SCENARIO
    if non_scenario_ok:
        return WIFI_SCOPE_NON_SCENARIO
    raise PermissionException(data='', message='该用户无数据报表查询权限')


def ensure_record_wifi_scope_permission(
    current_user: Optional[CurrentUserModel],
    module: str,
    wifi_data_id,
    action: str,
) -> None:
    """按记录自身的归属（是否有 wifi_data_id）校验写操作权限。

    :param wifi_data_id: 记录的 `wifi_data_id`，空值表示非场景化记录
    :param action: add / edit / remove / query
    """
    resolve_wifi_scope_permission(
        current_user,
        module,
        WIFI_SCOPE_SCENARIO if wifi_data_id else WIFI_SCOPE_NON_SCENARIO,
        action=action,
    )


def ensure_any_wifi_scope_permission(
    current_user: Optional[CurrentUserModel],
    module: str,
    action: str,
) -> None:
    """记录归属不明确（批量/下载等）时，只要有任一范围权限即放行。"""
    scenario_base, non_scenario_base = _SCOPE_PERM_PREFIX[module]
    suffix = _ACTION_SUFFIX.get(action, action)
    perms = _user_perms(current_user)
    if _has_perm(perms, f'{scenario_base}:{suffix}') or _has_perm(
        perms, f'{non_scenario_base}:{suffix}'
    ):
        return
    raise PermissionException(data='', message='该用户无数据报表操作权限')


def ensure_qzsj_type_permission(
    current_user: Optional[CurrentUserModel],
    qzsj_type: Optional[str],
    action: str,
) -> None:
    """按取证类型校验权限。

    :param qzsj_type: `propaganda` / `handling` / `violation`；空表示未指定，
                      只要任一类有权限即放行（例如列表未筛选类型）。
    """
    suffix = _ACTION_SUFFIX.get(action, action)
    perms = _user_perms(current_user)
    if '*:*:*' in perms:
        return

    value = (qzsj_type or '').strip()
    if value:
        prefix = _QZSJ_TYPE_PERM_PREFIX.get(value)
        if not prefix:
            raise PermissionException(data='', message=f'未知的取证类型: {value}')
        if f'{prefix}:{suffix}' in perms:
            return
        raise PermissionException(data='', message='该用户无此类取证的操作权限')

    if any(f'{prefix}:{suffix}' in perms for prefix in _QZSJ_TYPE_PERM_PREFIX.values()):
        return
    raise PermissionException(data='', message='该用户无取证收集操作权限')
