"""
身份授权服务 — 以 sys_role_menu + sys_func_menu 为权限源，不再依赖 sys_auth 表。

permission_id 编码方案（合成 ID，无需 DB 存储）:
    permission_id = role_id * 10_000 + manifest_index
解码:
    role_id  = permission_id // 10_000
    index    = permission_id % 10_000
"""
import json
import re
from typing import Any, Dict, List, Optional, Tuple

from sqlalchemy import delete, or_, select, update
from sqlalchemy.ext.asyncio import AsyncSession

from datetime import datetime
from module_admin.dao.sys_dao.config_dao import ConfigDao
from module_admin.dao.sys_dao.role_dao import RoleDao
from module_admin.entity.do.sys_do.dept_do import SysDept
from module_admin.entity.do.sys_do.menu_do import SysMenu
from module_admin.entity.do.sys_do.role_do import SysRole, SysRoleDept, SysRoleMenu
from module_admin.entity.do.sys_do.user_do import AdminUserJk, SysUserRole
from module_admin.entity.vo.sys_vo.config_vo import ConfigModel
from module_admin.entity.vo.sys_vo.user_vo import CurrentUserModel

# 业务菜单定义统一来自 menu_registry，新增模块只需在那里修改
from config.menu_registry import (
    build_tab_menu_perms_map,
    build_form_tab_key_map,
    build_form_menu_perms_map,
    build_default_rules,
    SYSTEM_TAB_NAMES,
    SYSTEM_FORM_NAMES,
)


class SysAuthService:
    # ─────────────────────────────────────────────────
    # 常量定义（与原服务完全一致）
    # ─────────────────────────────────────────────────
    # 以下三个映射从 menu_registry 动态构建，新增模块无需在此修改
    # 仅当需要自定义生成逻辑时才需改动

    TAB_MENU_PERMS_MAP = build_tab_menu_perms_map()
    FORM_TAB_KEY_MAP = build_form_tab_key_map()
    FORM_MENU_PERMS_MAP = build_form_menu_perms_map()
    DEFAULT_RULES = build_default_rules()
    FORM_ACTION_PERM_SUFFIX_MAP = {
        'query': 'list',
        'create': 'add',
        'edit': 'edit',
        'delete': 'remove',
        'export': 'export',
        'import': 'import',
        'reset_password': 'resetPwd',
    }

    IDENTITY_NICKNAME_CONFIG_KEY = 'sys.auth.identityNicknameMap'
    USER_FORM_RESET_PASSWORD_DEFAULT_STATUS = {
        'super_admin': '0',
        'system_admin': '0',
        'customer_admin': '1',
        'cloud_network_admin': '1',
        'market_admin': '1',
        'market_specialty_admin': '1',
    }
    IDENTITY_OPTIONS = [
        {'label': '超级管理员', 'value': 'super_admin'},
        {'label': '系统管理员', 'value': 'system_admin'},
        {'label': '集客管理员', 'value': 'customer_admin'},
        {'label': '云网管理员', 'value': 'cloud_network_admin'},
        {'label': '市场管理员', 'value': 'market_admin'},
        {'label': '专业管理员', 'value': 'market_specialty_admin'},
        {'label': '倒三角管理员', 'value': 'inverted_triangle_admin'},
    ]

    # DEFAULT_RULES 已从 menu_registry 动态构建（见上方类变量定义）

    # identity_key → role_key 映射
    IDENTITY_KEY_TO_ROLE_KEY: Dict[str, str] = {
        'super_admin': 'admin',
        'system_admin': 'system_admin',
        'customer_admin': 'customer_admin',
        'cloud_network_admin': 'cloud_network_admin',
        'market_admin': 'market_admin',
        'market_specialty_admin': 'market_specialty_admin',
        'inverted_triangle_admin': 'inverted_triangle_admin',
    }

    # 稳定权限清单缓存（permission_id 编码依赖它）
    _PERM_MANIFEST: Optional[List[Tuple[str, str, str]]] = None

    # ─────────────────────────────────────────────────
    # 稳定权限清单
    # ─────────────────────────────────────────────────
    @classmethod
    def _get_perm_manifest(cls) -> List[Tuple[str, str, str]]:
        """返回稳定有序的 (permission_type, resource_key, action) 元组列表。
        索引用于编码 permission_id，顺序不可变。"""
        if cls._PERM_MANIFEST is not None:
            return cls._PERM_MANIFEST
        manifest: List[Tuple[str, str, str]] = [('tab', 'dashboard', 'access')]
        for tab_key in cls.TAB_MENU_PERMS_MAP:
            manifest.append(('tab', tab_key, 'access'))
        for form_key in cls.FORM_TAB_KEY_MAP:
            for action in cls.FORM_ACTION_PERM_SUFFIX_MAP:
                manifest.append(('form', form_key, action))
        cls._PERM_MANIFEST = manifest
        return manifest

    @classmethod
    def _build_perm_string_from_base(cls, base_perm: str, action: str) -> Optional[str]:
        base = str(base_perm or '').strip()
        if not base:
            return None
        if action == 'access':
            return base
        suffix = cls.FORM_ACTION_PERM_SUFFIX_MAP.get(action)
        if not suffix:
            return None
        if base.endswith(':list'):
            return re.sub(r':list$', f':{suffix}', base)
        parts = base.split(':')
        if len(parts) < 2:
            return None
        parts[-1] = suffix
        return ':'.join(parts)

    @classmethod
    def _select_base_perm_for_tab(cls, perm_list: List[str]) -> Optional[str]:
        if not perm_list:
            return None
        for p in perm_list:
            if str(p).strip().endswith(':list'):
                return str(p).strip()
        return str(perm_list[0]).strip()

    @classmethod
    def _form_base_perm_list(
        cls,
        form_key: str,
        tab_key: Optional[str],
        tab_menu_perms_map: Dict[str, List[str]],
    ) -> List[str]:
        """返回表单的基础 perms 列表。

        WHY: 数据报表一个 tab 下挂了多个三级选项卡（场景化触客/弃降/办结 +
        非场景化触客/弃降）。如果统一取 tab 的首个 perms，所有选项卡都会被映射成
        system:sc_ckxs 上的同一条权限，无法分别授权。表单自身已注册 perms 时优先使用；
        未注册的表单仍回退到所属 tab 的 perms，保持原有行为。
        """
        own_perms = cls.FORM_MENU_PERMS_MAP.get(form_key)
        if own_perms:
            return list(own_perms)
        if not tab_key:
            return []
        return list(tab_menu_perms_map.get(tab_key, []) or [])

    @classmethod
    def _build_runtime_manifest(cls, all_menus: List[SysMenu]) -> List[Tuple[str, str, str, str]]:
        schema_items = cls._build_permission_schema_items(all_menus)
        manifest: List[Tuple[str, str, str, str]] = []
        for item in schema_items:
            tab_key = str(item.get('tab_key') or '').strip()
            tab_name = str(item.get('tab_name') or tab_key).strip() or tab_key
            if tab_key:
                manifest.append(('tab', tab_key, 'access', tab_name))
        for item in schema_items:
            for form in item.get('forms', []) or []:
                form_key = str(form.get('form_key') or '').strip()
                form_name = str(form.get('form_name') or form_key).strip() or form_key
                if not form_key:
                    continue
                for action in cls.FORM_ACTION_PERM_SUFFIX_MAP.keys():
                    manifest.append(('form', form_key, action, form_name))
        return manifest

    # ─────────────────────────────────────────────────
    # 内部辅助方法
    # ─────────────────────────────────────────────────
    @classmethod
    async def _get_role_id_for_identity(cls, db: AsyncSession, identity_key: str) -> Optional[int]:
        """将 identity_key 解析为 role_id。role_N 格式直接返回 N。"""
        if identity_key.startswith('role_'):
            try:
                return int(identity_key[5:])
            except ValueError:
                return None
        role_key = cls.IDENTITY_KEY_TO_ROLE_KEY.get(identity_key)
        if not role_key:
            return None
        res = await db.execute(
            select(SysRole.role_id).where(SysRole.role_key == role_key, SysRole.del_flag == '0')
        )
        return res.scalars().first()

    @classmethod
    def _build_perm_string(cls, tab_key: str, action: str) -> Optional[str]:
        """由 tab_key + action 构造权限字符串，如 'system:user:add'。"""
        base_perms = cls.TAB_MENU_PERMS_MAP.get(tab_key, [])
        if not base_perms:
            return None
        base = base_perms[0]
        if action == 'access':
            return base
        suffix = cls.FORM_ACTION_PERM_SUFFIX_MAP.get(action)
        if not suffix:
            return None
        return re.sub(r':list$', f':{suffix}', base)

    @classmethod
    def _collect_parent_menu_ids(cls, menu_id: int, menu_by_id: Dict[int, SysMenu]) -> set:
        """递归收集菜单的所有祖先 menu_id。

        WHY: 跳过「带业务 perms 的 C 型祖先」。
        「SC数据报表」(611) 这类容器菜单的 perms 与某个三级选项卡共用
        （611 → system:sc_ckxs:list）。如果启用「非场景化弃降管理」时把 611
        一起加进 sys_role_menu，就等于顺带授予了触客蓄水的查询权限，导致：
          1. 取消某个选项卡后它又被别的操作「带回来」；
          2. 只想给弃降管理权限的身份凭空多出触客蓄水权限。
        目录型（M）祖先的 perms 为空，保留它们不影响权限判定。
        """
        result: set = set()
        current = menu_by_id.get(menu_id)
        visited: set = set()
        while current and current.parent_id and current.parent_id not in visited:
            parent_id = int(current.parent_id)
            visited.add(parent_id)
            parent = menu_by_id.get(parent_id)
            if not parent:
                break
            parent_type = str(getattr(parent, 'menu_type', '') or '')
            parent_perms = str(getattr(parent, 'perms', '') or '').strip()
            if not (parent_type == 'C' and parent_perms):
                result.add(parent_id)
            current = parent
        return result

    @classmethod
    async def _get_enabled_menus(cls, db: AsyncSession) -> List[SysMenu]:
        return (
            (
                await db.execute(
                    select(SysMenu)
                    .where(SysMenu.status == '0')
                    .distinct()
                    .order_by(SysMenu.order_num, SysMenu.menu_id)
                )
            )
            .scalars()
            .all()
        )

    @classmethod
    async def _get_perm_to_menu_ids(cls, db: AsyncSession) -> Dict[str, List[int]]:
        """返回 perms字符串 → menu_id 列表的映射（全量）。"""
        res = await db.execute(
            select(SysMenu.perms, SysMenu.menu_id).where(
                SysMenu.perms.isnot(None), SysMenu.perms != ''
            )
        )
        result: Dict[str, List[int]] = {}
        for perm, menu_id in res.all():
            perm_text = str(perm or '').strip()
            if not perm_text:
                continue
            result.setdefault(perm_text, [])
            if menu_id not in result[perm_text]:
                result[perm_text].append(menu_id)
        return result

    # ─────────────────────────────────────────────────
    # 动态 schema 构建（保留原有逻辑）
    # ─────────────────────────────────────────────────
    @classmethod
    def _normalize_route_segment(cls, value: str) -> str:
        segment = str(value or '').strip().strip('/')
        if not segment or segment == '#':
            return ''
        return segment

    @classmethod
    def _build_menu_route_key(cls, menu: SysMenu, menu_by_id: Dict[int, SysMenu]) -> str:
        current_path = cls._normalize_route_segment(getattr(menu, 'path', ''))
        if current_path:
            return current_path
        current: Optional[SysMenu] = menu
        visited: set = set()
        while current:
            menu_id = int(getattr(current, 'menu_id', 0) or 0)
            if menu_id in visited:
                break
            visited.add(menu_id)
            segment = cls._normalize_route_segment(getattr(current, 'path', ''))
            if segment:
                return segment
            parent_id = int(getattr(current, 'parent_id', 0) or 0)
            if parent_id <= 0:
                break
            current = menu_by_id.get(parent_id)
        return ''

    @classmethod
    def _derive_form_key_from_perm(cls, perm: str, tab_key: str) -> str:
        raw_perm = str(perm or '').strip()
        base_perm = raw_perm.rsplit(':', 1)[0] if ':' in raw_perm else raw_perm
        form_base = base_perm.split(':')[-1] if base_perm else str(tab_key or '')
        normalized = re.sub(r'[^0-9a-zA-Z_]+', '_', form_base).strip('_')
        if not normalized:
            normalized = re.sub(r'[^0-9a-zA-Z_]+', '_', str(tab_key or '')).strip('_')
        return f'{normalized or "module"}_form'

    @classmethod
    def _build_dynamic_permission_schema(cls, all_menus: List[SysMenu]) -> Dict[str, Any]:
        static_tabs = cls.DEFAULT_RULES.get('super_admin', {}).get('tabs', {})
        static_forms = cls.DEFAULT_RULES.get('super_admin', {}).get('forms', {})
        static_tab_keys = set(cls.TAB_MENU_PERMS_MAP.keys()) | set(static_tabs.keys())
        static_form_keys = set(cls.FORM_TAB_KEY_MAP.keys()) | set(static_forms.keys())
        menu_by_id: Dict[int, SysMenu] = {
            int(menu.menu_id): menu for menu in all_menus if getattr(menu, 'menu_id', None) is not None
        }
        dynamic_tabs: Dict[str, str] = {}
        dynamic_forms: Dict[str, str] = {}
        dynamic_tab_menu_perms_map: Dict[str, List[str]] = {}
        dynamic_form_tab_key_map: Dict[str, str] = {}
        dynamic_tab_form_map: Dict[str, List[str]] = {}
        button_base_perms: set = set()

        for menu in all_menus:
            if str(getattr(menu, 'menu_type', '')) != 'F':
                continue
            button_perm = str(getattr(menu, 'perms', '') or '').strip()
            if not button_perm or ':' not in button_perm:
                continue
            button_base_perms.add(button_perm.rsplit(':', 1)[0])

        for menu in all_menus:
            if str(getattr(menu, 'menu_type', '')) != 'C':
                continue
            tab_key = cls._build_menu_route_key(menu, menu_by_id)
            if not tab_key or tab_key in static_tab_keys:
                continue
            tab_name = str(getattr(menu, 'menu_name', '') or '').strip() or tab_key
            if tab_key not in dynamic_tabs:
                dynamic_tabs[tab_key] = tab_name
            dynamic_tab_form_map.setdefault(tab_key, [])

            perm = str(getattr(menu, 'perms', '') or '').strip()
            if not perm:
                continue
            perm_list = dynamic_tab_menu_perms_map.setdefault(tab_key, [])
            if perm not in perm_list:
                perm_list.append(perm)

            perm_base = perm.rsplit(':', 1)[0] if ':' in perm else ''
            if not perm_base or perm_base not in button_base_perms:
                continue

            form_key = cls._derive_form_key_from_perm(perm, tab_key)
            if form_key in static_form_keys:
                continue
            if form_key not in dynamic_form_tab_key_map:
                dynamic_form_tab_key_map[form_key] = tab_key
                dynamic_forms[form_key] = f'{tab_name}表单'
            if form_key not in dynamic_tab_form_map[tab_key]:
                dynamic_tab_form_map[tab_key].append(form_key)

        return {
            'tabs': dynamic_tabs,
            'forms': dynamic_forms,
            'tab_menu_perms_map': dynamic_tab_menu_perms_map,
            'form_tab_key_map': dynamic_form_tab_key_map,
            'tab_form_map': dynamic_tab_form_map,
        }

    @classmethod
    def _get_tab_menu_perms_map(cls, all_menus: Optional[List[SysMenu]] = None) -> Dict[str, List[str]]:
        tab_menu_perms_map = {key: list(value) for key, value in cls.TAB_MENU_PERMS_MAP.items()}
        if all_menus is None:
            return tab_menu_perms_map
        for tab_key, perm_list in cls._build_dynamic_permission_schema(all_menus).get('tab_menu_perms_map', {}).items():
            target_list = tab_menu_perms_map.setdefault(tab_key, [])
            for perm in perm_list:
                if perm not in target_list:
                    target_list.append(perm)
        return tab_menu_perms_map

    @classmethod
    def _get_form_tab_key_map(cls, all_menus: Optional[List[SysMenu]] = None) -> Dict[str, str]:
        form_tab_key_map = dict(cls.FORM_TAB_KEY_MAP)
        if all_menus is None:
            return form_tab_key_map
        form_tab_key_map.update(cls._build_dynamic_permission_schema(all_menus).get('form_tab_key_map', {}))
        return form_tab_key_map

    @classmethod
    def _build_permission_schema_items(cls, all_menus: List[SysMenu]) -> List[Dict[str, Any]]:
        super_conf = cls.DEFAULT_RULES.get('super_admin', {})
        static_tabs = super_conf.get('tabs', {})
        static_forms = super_conf.get('forms', {})
        tab_form_map: Dict[str, List[Dict[str, str]]] = {}
        for form_key, tab_key in cls.FORM_TAB_KEY_MAP.items():
            tab_form_map.setdefault(tab_key, [])
            tab_form_map[tab_key].append(
                {
                    'form_key': form_key,
                    'form_name': (
                        SYSTEM_FORM_NAMES.get(form_key)
                        or static_forms.get(form_key)
                        or f'{form_key}表单'
                    ),
                }
            )

        items: List[Dict[str, Any]] = []
        for tab_key, tab_name in static_tabs.items():
            items.append(
                {
                    'tab_key': tab_key,
                    'tab_name': tab_name,
                    'forms': tab_form_map.get(tab_key, []),
                }
            )

        dynamic_schema = cls._build_dynamic_permission_schema(all_menus)
        dynamic_forms = dynamic_schema.get('forms', {})
        for tab_key, tab_name in dynamic_schema.get('tabs', {}).items():
            items.append(
                {
                    'tab_key': tab_key,
                    'tab_name': tab_name,
                    'forms': [
                        {
                            'form_key': form_key,
                            'form_name': dynamic_forms.get(form_key, f'{tab_name}表单'),
                        }
                        for form_key in dynamic_schema.get('tab_form_map', {}).get(tab_key, [])
                    ],
                }
            )
        return items

    # ─────────────────────────────────────────────────
    # 昵称/身份映射（保留原有逻辑，移除 ConfigDao 依赖）
    # ─────────────────────────────────────────────────
    @classmethod
    def _default_identity_nickname_map(cls) -> Dict[str, List[str]]:
        return {
            'super_admin': ['超级管理员'],
            'system_admin': ['系统管理员'],
            'customer_admin': ['集客管理员', '部门管理员'],
            'cloud_network_admin': ['云网管理员'],
            'market_admin': ['市场管理员'],
            'market_specialty_admin': ['专业管理员'],
            'inverted_triangle_admin': ['倒三角管理员'],
        }

    @classmethod
    def _build_identity_order(cls, identity_map: Optional[Dict[str, List[str]]] = None) -> List[str]:
        default_order = [item.get('value') for item in cls.IDENTITY_OPTIONS if item.get('value')]
        configured_order = list((identity_map or {}).keys())
        ordered: List[str] = []
        for key in configured_order + default_order:
            if key and key not in ordered:
                ordered.append(key)
        return ordered

    @classmethod
    def _parse_identity_nickname_map(cls, raw_value: str) -> Dict[str, List[str]]:
        if not raw_value:
            return cls._default_identity_nickname_map()
        loaded = None
        try:
            loaded = json.loads(raw_value)
        except Exception:
            loaded = None
        if not isinstance(loaded, dict):
            return cls._default_identity_nickname_map()
        result: Dict[str, List[str]] = {}
        for identity_key, raw_aliases in loaded.items():
            if isinstance(raw_aliases, list):
                aliases = [str(item).strip() for item in raw_aliases if str(item).strip()]
            elif isinstance(raw_aliases, str):
                aliases = [item.strip() for item in re.split(r'[,\n;；，]+', raw_aliases) if item.strip()]
            else:
                aliases = []
            # WHY: 键存在于 config 即保留（含空别名数组/纯空白值）——运营方显式清空
            # 别名代表"禁用该身份的昵称匹配"，不能在下方合并时被默认别名复活。
            result[str(identity_key)] = aliases
        # WHY: 合并语义（config 键优先、代码默认兜底）。
        # 存量库的 config 行是旧版本 JSON，不含代码新引入的身份键；若整体替换，
        # 新身份（如 market_specialty_admin）的昵称会解析不到。此处仅补齐缺失键；
        # config 中已存在的键（含自定义别名/清空禁用）仍完全以 config 为准。
        for default_key, default_aliases in cls._default_identity_nickname_map().items():
            if default_key not in result:
                result[default_key] = default_aliases
        return result or cls._default_identity_nickname_map()

    @classmethod
    async def _get_identity_nickname_map(cls, db: AsyncSession) -> Dict[str, List[str]]:
        config = await ConfigDao.get_config_detail_by_info(
            db, ConfigModel(config_key=cls.IDENTITY_NICKNAME_CONFIG_KEY)
        )
        config_value = ''
        if config:
            config_value = str(getattr(config, 'config_value', '') or '')
        return cls._parse_identity_nickname_map(config_value)

    @classmethod
    def _identity_by_nick_name(
        cls, nick_name: str, identity_map: Optional[Dict[str, List[str]]] = None
    ) -> Optional[str]:
        value = str(nick_name or '')
        if not value:
            return None
        mapping = identity_map or cls._default_identity_nickname_map()
        for identity_key in cls._build_identity_order(mapping):
            aliases = mapping.get(identity_key, [])
            if any(alias and alias in value for alias in aliases):
                return identity_key
        return None

    @classmethod
    def get_identity_by_current_user(
        cls, current_user: CurrentUserModel, identity_map: Optional[Dict[str, List[str]]] = None
    ) -> str:
        nick_name = ''
        if current_user and current_user.user:
            nick_name = str(getattr(current_user.user, 'nick_name', '') or '')
        nick_name_identity = cls._identity_by_nick_name(nick_name, identity_map)
        if nick_name_identity:
            return nick_name_identity
        role_key_list = [str(role_key).lower() for role_key in (current_user.roles or [])]
        role_name_list: List[str] = []
        for role_info in current_user.user.role or []:
            role_name = ''
            if isinstance(role_info, dict):
                role_name = str(role_info.get('role_name') or '')
            else:
                role_name = str(getattr(role_info, 'role_name', '') or '')
            role_name_list.append(role_name.lower())
        if 'admin' in role_key_list or any('超级管理员' in role_name for role_name in role_name_list):
            return 'super_admin'
        if any('system_admin' in role_key for role_key in role_key_list) or any(
            '系统管理员' in role_name for role_name in role_name_list
        ):
            return 'system_admin'
        if any('customer_admin' in role_key for role_key in role_key_list) or any(
            '集客管理员' in role_name for role_name in role_name_list
        ):
            return 'customer_admin'
        if any('cloud_network_admin' in role_key for role_key in role_key_list) or any(
            '云网管理员' in role_name for role_name in role_name_list
        ):
            return 'cloud_network_admin'
        if any('inverted_triangle_admin' in role_key for role_key in role_key_list) or any(
            '倒三角管理员' in role_name for role_name in role_name_list
        ):
            return 'inverted_triangle_admin'
        if any('market_specialty_admin' in role_key for role_key in role_key_list) or any(
            '专业管理员' in role_name for role_name in role_name_list
        ):
            return 'market_specialty_admin'
        if any('market_admin' in role_key for role_key in role_key_list) or any(
            '市场管理员' in role_name for role_name in role_name_list
        ):
            return 'market_admin'
        if any('dept_admin' in role_key for role_key in role_key_list) or any(
            '部门管理员' in role_name for role_name in role_name_list
        ):
            return 'customer_admin'
        if 'common' in role_key_list:
            return 'market_admin'
        return 'system_admin'

    @classmethod
    def _get_explicit_identity_by_current_user(
        cls, current_user: CurrentUserModel, identity_map: Optional[Dict[str, List[str]]] = None
    ) -> Optional[str]:
        nick_name = ''
        if current_user and current_user.user:
            nick_name = str(getattr(current_user.user, 'nick_name', '') or '')
        nick_name_identity = cls._identity_by_nick_name(nick_name, identity_map)
        if nick_name_identity:
            return nick_name_identity

        role_key_list = [str(role_key).lower() for role_key in (current_user.roles or [])]
        role_name_list: List[str] = []
        for role_info in current_user.user.role or []:
            role_name = ''
            if isinstance(role_info, dict):
                role_name = str(role_info.get('role_name') or '')
            else:
                role_name = str(getattr(role_info, 'role_name', '') or '')
            role_name_list.append(role_name.lower())

        if 'admin' in role_key_list or any('超级管理员' in role_name for role_name in role_name_list):
            return 'super_admin'
        if any('system_admin' in role_key for role_key in role_key_list) or any(
            '系统管理员' in role_name for role_name in role_name_list
        ):
            return 'system_admin'
        if any('customer_admin' in role_key for role_key in role_key_list) or any(
            '集客管理员' in role_name for role_name in role_name_list
        ):
            return 'customer_admin'
        if any('cloud_network_admin' in role_key for role_key in role_key_list) or any(
            '云网管理员' in role_name for role_name in role_name_list
        ):
            return 'cloud_network_admin'
        if any('inverted_triangle_admin' in role_key for role_key in role_key_list) or any(
            '倒三角管理员' in role_name for role_name in role_name_list
        ):
            return 'inverted_triangle_admin'
        if any('market_specialty_admin' in role_key for role_key in role_key_list) or any(
            '专业管理员' in role_name for role_name in role_name_list
        ):
            return 'market_specialty_admin'
        if any('market_admin' in role_key for role_key in role_key_list) or any(
            '市场管理员' in role_name for role_name in role_name_list
        ):
            return 'market_admin'
        if any('dept_admin' in role_key for role_key in role_key_list) or any(
            '部门管理员' in role_name for role_name in role_name_list
        ):
            return 'customer_admin'
        if 'common' in role_key_list:
            return 'market_admin'
        return None

    @classmethod
    def _identity_name(cls, identity_key: str) -> str:
        for item in cls.IDENTITY_OPTIONS:
            if item['value'] == identity_key:
                return item['label']
        return identity_key

    # ─────────────────────────────────────────────────
    # 公开 API
    # ─────────────────────────────────────────────────
    @classmethod
    async def get_identity_options(cls, db: AsyncSession) -> List[Dict]:
        """返回固定身份选项列表（IDENTITY_OPTIONS）。"""
        return list(cls.IDENTITY_OPTIONS)

    @classmethod
    async def get_role_identity_options(cls, db: AsyncSession) -> List[Dict]:
        """返回 sys_admin_role 中所有角色作为身份选项。"""
        roles = await RoleDao.get_role_list_with_all_status(db)
        options: List[Dict] = []
        for role in roles:
            role_id = getattr(role, 'role_id', None)
            role_name = getattr(role, 'role_name', None)
            if role_id is None or not role_name:
                continue
            options.append(
                {
                    'label': role_name,
                    'value': f'role_{role_id}',
                    'role_id': role_id,
                    'role_key': getattr(role, 'role_key', None),
                }
            )
        return options

    @classmethod
    async def get_identity_permissions(cls, db: AsyncSession, identity_key: str) -> List[Dict]:
        """
        从 sys_role_menu + sys_func_menu 动态计算权限清单。
        每条记录含合成 permission_id，可传回 delete_permissions。
        """
        role_id = await cls._get_role_id_for_identity(db, identity_key)

        # 解析身份名称
        identity_name = cls._identity_name(identity_key)
        if identity_key.startswith('role_'):
            for item in await cls.get_role_identity_options(db):
                if item['value'] == identity_key:
                    identity_name = item['label']
                    break

        # 获取该角色已启用的 menu_ids
        enabled_menu_ids: set = set()
        if role_id is not None:
            res = await db.execute(
                select(SysRoleMenu.menu_id).where(SysRoleMenu.role_id == role_id)
            )
            enabled_menu_ids = {r[0] for r in res.all()}

        perm_to_menu_ids = await cls._get_perm_to_menu_ids(db)
        all_menus = await cls._get_enabled_menus(db)
        tab_menu_perms_map = cls._get_tab_menu_perms_map(all_menus)
        form_tab_key_map = cls._get_form_tab_key_map(all_menus)
        manifest = cls._build_runtime_manifest(all_menus)
        records: List[Dict] = []
        for index, (perm_type, resource_key, action, resource_name) in enumerate(manifest):
            perm_id = (role_id or 0) * 10_000 + index

            if perm_type == 'tab' and resource_key == 'dashboard':
                records.append({
                    'permission_id': perm_id,
                    'identity_key': identity_key,
                    'identity_name': identity_name,
                    'permission_type': 'tab',
                    'resource_key': 'dashboard',
                    'resource_name': '首页',
                    'action': 'access',
                    'status': '0',
                })
                continue

            if perm_type == 'tab':
                perm_list = tab_menu_perms_map.get(resource_key, [])
                # WHY:
                # - 同一个 tab 下面可能存在多个菜单节点共用同一条 perms，例如“集团业务”目录、
                #   “业务明细”和“收入地图”都共用 system:jk_jkyw:list。
                # - 如果这里只取一个 menu_id，权限页会误判成“已禁用”，但 my-access 仍会因为其他同 perms
                #   节点存在而继续放行，造成页面显示与实际访问不一致。
                menu_ids_for_tab = [
                    menu_id
                    for perm in perm_list
                    for menu_id in perm_to_menu_ids.get(perm, [])
                ]
                # WHY: data_reports / collection_management 的 tab 级 perms 与第一个
                # 三级选项卡共用。只看 tab 级 perms 时，取消一个选项卡就会把整个 tab
                # 判为禁用，权限页的子项也会整体置灰无法再勾选。这里叠加子表单权限。
                child_form_keys = [
                    fk for fk, tk in form_tab_key_map.items() if tk == resource_key
                ]
                for child_form_key in child_form_keys:
                    child_base = cls._select_base_perm_for_tab(
                        cls._form_base_perm_list(
                            child_form_key, resource_key, tab_menu_perms_map
                        )
                    )
                    for act in cls.FORM_ACTION_PERM_SUFFIX_MAP:
                        child_perm_str = (
                            cls._build_perm_string_from_base(child_base, act)
                            if child_base
                            else None
                        )
                        if child_perm_str:
                            menu_ids_for_tab.extend(
                                perm_to_menu_ids.get(child_perm_str, [])
                            )
                status = '0' if any(mid in enabled_menu_ids for mid in menu_ids_for_tab) else '1'
            else:
                tab_key = form_tab_key_map.get(resource_key)
                base_perm = cls._select_base_perm_for_tab(
                    cls._form_base_perm_list(resource_key, tab_key, tab_menu_perms_map)
                )
                perm_str = cls._build_perm_string_from_base(base_perm, action) if base_perm else None
                menu_ids_for_form = perm_to_menu_ids.get(perm_str, []) if perm_str else []
                status = '0' if any(menu_id in enabled_menu_ids for menu_id in menu_ids_for_form) else '1'

            records.append({
                'permission_id': perm_id,
                'identity_key': identity_key,
                'identity_name': identity_name,
                'permission_type': perm_type,
                'resource_key': resource_key,
                'resource_name': resource_name or resource_key,
                'action': action,
                'status': status,
            })

        return records

    @classmethod
    async def get_permission_schema(cls, db: AsyncSession) -> List[Dict]:
        """返回 tab/form 结构定义（用于前端展示权限管理 UI）。"""
        all_menus = await cls._get_enabled_menus(db)
        return cls._build_permission_schema_items(all_menus)

    @classmethod
    async def save_permission(
        cls,
        db: AsyncSession,
        identity_key: str,
        permission_type: str,
        resource_key: str,
        resource_name: str,
        action: str,
        status: str,
        permission_id: int = None,
    ) -> Dict:
        """启用/禁用权限 → 直接写入 sys_role_menu。
        禁用 tab 时级联禁用其下所有 form action 权限。"""
        role_id = await cls._get_role_id_for_identity(db, identity_key)
        if role_id is None:
            return {'is_success': False, 'message': '角色不存在'}

        all_menus = await cls._get_enabled_menus(db)
        tab_menu_perms_map = cls._get_tab_menu_perms_map(all_menus)
        form_tab_key_map = cls._get_form_tab_key_map(all_menus)

        if permission_type == 'tab':
            # ── 安全：拒绝未注册的资源 key，防止静默"假保存" ──
            if resource_key not in tab_menu_perms_map:
                if resource_key == 'dashboard':
                    # dashboard 是虚拟条目，始终放行
                    return {'is_success': True, 'message': '保存成功'}
                return {
                    'is_success': False,
                    'message': f'未注册的权限资源 "{resource_key}"，请在 menu_registry.py 的 SYSTEM_TAB_MENU_PERMS 中添加映射',
                }
            perm_strs = tab_menu_perms_map.get(resource_key, []) or []

            # ── 级联：禁用 tab 时，同时禁用其下所有 form action ──
            if status == '1':
                child_form_keys = [fk for fk, tk in form_tab_key_map.items() if tk == resource_key]
                for form_key in child_form_keys:
                    child_tab_key = form_tab_key_map.get(form_key)
                    base_perm = cls._select_base_perm_for_tab(
                        cls._form_base_perm_list(form_key, child_tab_key, tab_menu_perms_map)
                    )
                    for act in cls.FORM_ACTION_PERM_SUFFIX_MAP.keys():
                        child_perm_str = cls._build_perm_string_from_base(base_perm, act) if base_perm else None
                        if child_perm_str:
                            child_menu_res = await db.execute(
                                select(SysMenu.menu_id).where(SysMenu.perms == child_perm_str)
                            )
                            child_menu_ids = [r[0] for r in child_menu_res.all()]
                            if child_menu_ids:
                                await db.execute(
                                    delete(SysRoleMenu).where(
                                        SysRoleMenu.role_id == role_id,
                                        SysRoleMenu.menu_id.in_(child_menu_ids),
                                    )
                                )
        else:
            tab_key = form_tab_key_map.get(resource_key)
            if not tab_key:
                return {
                    'is_success': False,
                    'message': f'未注册权限 {resource_key}:{action}，请在 menu_registry.py 中注册该表单资源',
                }
            base_perm = cls._select_base_perm_for_tab(
                cls._form_base_perm_list(resource_key, tab_key, tab_menu_perms_map)
            )
            perm_str = cls._build_perm_string_from_base(base_perm, action) if base_perm else None
            perm_strs = [perm_str] if perm_str else []

        if not perm_strs:
            return {
                'is_success': False,
                'message': f'未注册权限 {resource_key}:{action}，请在 menu_registry.py 中注册该操作',
            }

        # 查找对应 menu_ids
        res = await db.execute(
            select(SysMenu.menu_id).where(SysMenu.perms.in_(perm_strs))
        )
        leaf_menu_ids = [r[0] for r in res.all()]

        # ── 安全：perms 字符串已注册但 sys_menu 表中无对应记录，应报错而非静默跳过 ──
        if not leaf_menu_ids:
            return {
                'is_success': False,
                'message': (
                    f'权限资源 "{resource_key}" 对应的菜单项（perms: {",".join(perm_strs)}）'
                    f'在 sys_menu 表中不存在或已被禁用，请检查菜单配置'
                ),
            }

        if status == '0':
            # 启用：添加叶节点及其祖先到 sys_role_menu
            all_menus = await cls._get_enabled_menus(db)
            menu_by_id = {int(m.menu_id): m for m in all_menus}

            existing_res = await db.execute(
                select(SysRoleMenu.menu_id).where(SysRoleMenu.role_id == role_id)
            )
            already_in = {r[0] for r in existing_res.all()}

            to_add: set = set(leaf_menu_ids)
            for mid in leaf_menu_ids:
                to_add.update(cls._collect_parent_menu_ids(mid, menu_by_id))

            added_count = 0
            for menu_id in sorted(to_add):
                if menu_id not in already_in:
                    db.add(SysRoleMenu(role_id=role_id, menu_id=menu_id))
                    added_count += 1
        else:
            # ── 安全：禁用前检查共享 perms，防止误删其他 Tab 的菜单权限 ──
            # WHY: 多个 Tab 可能共享同一个 perms（如 permission_management / apps / authorization
            #      都映射到 system:auth:list）。直接 DELETE 会导致其他已启用的 Tab 被连带关闭。
            perm_to_menu_ids = await cls._get_perm_to_menu_ids(db)

            # 找出当前 role 已启用的所有 menu_ids
            enabled_res = await db.execute(
                select(SysRoleMenu.menu_id).where(SysRoleMenu.role_id == role_id)
            )
            current_enabled_menu_ids = {r[0] for r in enabled_res.all()}

            # 找出本次要禁用的 menu_ids 中，有哪些被其他已启用 Tab 共享
            target_menu_ids = set(leaf_menu_ids)
            conflicting_tabs: list = []
            for other_tab, other_perms in tab_menu_perms_map.items():
                if other_tab == resource_key:
                    continue
                other_menu_ids = set()
                for p in other_perms:
                    other_menu_ids.update(perm_to_menu_ids.get(p, []))
                # 其他 Tab 与当前 Tab 共享了至少一个 menu_id，且该 Tab 当前处于启用状态
                if target_menu_ids & other_menu_ids and (other_menu_ids & current_enabled_menu_ids):
                    conflicting_tabs.append(other_tab)

            if conflicting_tabs:
                return {
                    'is_success': False,
                    'message': (
                        f'无法单独禁用 "{resource_key}"，因为它与以下已启用的 Tab 共享菜单权限：'
                        f'{", ".join(conflicting_tabs[:5])}。'
                        f'请在 menu_registry.py 中为这些 Tab 分配独立的 perms 后再试。'
                    ),
                }

            # 安全：仅移除叶节点
            result = await db.execute(
                delete(SysRoleMenu).where(
                    SysRoleMenu.role_id == role_id,
                    SysRoleMenu.menu_id.in_(leaf_menu_ids),
                )
            )
            added_count = result.rowcount if hasattr(result, 'rowcount') else len(leaf_menu_ids)

        await db.commit()
        return {'is_success': True, 'message': '保存成功'}

    @classmethod
    async def delete_permissions(cls, db: AsyncSession, permission_ids: str) -> Dict:
        """批量删除（禁用）权限，通过合成 permission_id 解码目标。"""
        if not permission_ids:
            return {'is_success': False, 'message': '未选择需要删除的权限'}
        id_list = [int(x) for x in str(permission_ids).split(',') if str(x).strip().isdigit()]
        if not id_list:
            return {'is_success': False, 'message': '参数错误'}

        all_menus = await cls._get_enabled_menus(db)
        tab_menu_perms_map = cls._get_tab_menu_perms_map(all_menus)
        form_tab_key_map = cls._get_form_tab_key_map(all_menus)
        manifest = cls._build_runtime_manifest(all_menus)
        perm_to_menu_ids = await cls._get_perm_to_menu_ids(db)

        for perm_id_val in id_list:
            role_id = perm_id_val // 10_000
            index = perm_id_val % 10_000
            if index >= len(manifest) or role_id <= 0:
                continue
            perm_type, resource_key, action, _resource_name = manifest[index]

            if perm_type == 'tab':
                perm_strs = tab_menu_perms_map.get(resource_key, []) or []
            else:
                tab_key = form_tab_key_map.get(resource_key)
                base_perm = cls._select_base_perm_for_tab(
                    cls._form_base_perm_list(resource_key, tab_key, tab_menu_perms_map)
                )
                perm_str = cls._build_perm_string_from_base(base_perm, action) if base_perm else None
                perm_strs = [perm_str] if perm_str else []

            leaf_menu_ids = [
                menu_id
                for perm in perm_strs
                for menu_id in perm_to_menu_ids.get(perm, [])
            ]
            if leaf_menu_ids:
                await db.execute(
                    delete(SysRoleMenu).where(
                        SysRoleMenu.role_id == role_id,
                        SysRoleMenu.menu_id.in_(leaf_menu_ids),
                    )
                )

        await db.commit()
        return {'is_success': True, 'message': '删除成功'}

    @classmethod
    def _form_perms_hit(
        cls,
        form_key: str,
        tab_key: Optional[str],
        tab_menu_perms_map: Dict[str, List[str]],
        enabled_perms: set,
    ) -> bool:
        """判断某个表单是否拥有任意已启用的操作权限。

        WHY: 数据报表 / 收集管理的 tab 级 perms 与第一个三级选项卡共用
        （如 data_reports ↔ system:sc_ckxs:list）。如果只看 tab 级 perms，
        管理员取消「场景化触客蓄水」时会连带把整个数据报表菜单隐藏，
        权限页也会整体变禁用而无法继续操作。这里用子表单权限做兜底。
        """
        base_perms = cls._form_base_perm_list(form_key, tab_key, tab_menu_perms_map)
        for base in base_perms:
            if ':' not in base:
                continue
            for action in cls.FORM_ACTION_PERM_SUFFIX_MAP:
                perm_str = cls._build_perm_string_from_base(base, action)
                if perm_str and perm_str in enabled_perms:
                    return True
        return False

    @classmethod
    def _resolve_enabled_tabs(
        cls,
        tab_menu_perms_map: Dict[str, List[str]],
        form_tab_key_map: Dict[str, str],
        enabled_perms: set,
    ) -> List[str]:
        """计算启用的 tab 列表（含子表单权限兜底）。"""
        tabs: List[str] = ['dashboard']
        for tab_key, perm_list in tab_menu_perms_map.items():
            if any(p in enabled_perms for p in perm_list) and tab_key not in tabs:
                tabs.append(tab_key)
        for form_key, form_tab in form_tab_key_map.items():
            if form_tab in tabs:
                continue
            if cls._form_perms_hit(form_key, form_tab, tab_menu_perms_map, enabled_perms):
                tabs.append(form_tab)
        return tabs

    @classmethod
    async def get_identity_access_map(cls, db: AsyncSession, identity_key: str) -> Dict:
        """
        从 sys_role_menu + sys_func_menu 计算 {identity, tabs, forms}。
        dashboard 对所有用户始终开放。
        """
        role_id = await cls._get_role_id_for_identity(db, identity_key)

        enabled_perms: set = set()
        if role_id is not None:
            res = await db.execute(
                select(SysMenu.perms).where(
                    SysMenu.menu_id.in_(
                        select(SysRoleMenu.menu_id).where(SysRoleMenu.role_id == role_id)
                    ),
                    SysMenu.perms.isnot(None),
                    SysMenu.perms != '',
                    SysMenu.status == '0',
                )
            )
            enabled_perms = {r[0] for r in res.all()}

        all_menus = await cls._get_enabled_menus(db)
        tab_menu_perms_map = cls._get_tab_menu_perms_map(all_menus)
        form_tab_key_map = cls._get_form_tab_key_map(all_menus)

        tabs: List[str] = cls._resolve_enabled_tabs(
            tab_menu_perms_map, form_tab_key_map, enabled_perms
        )

        forms: Dict[str, List[str]] = {}
        for form_key, tab_key in form_tab_key_map.items():
            if tab_key not in tabs:
                continue
            base_perms = cls._form_base_perm_list(form_key, tab_key, tab_menu_perms_map)
            base_list = [p.rsplit(':', 1)[0] for p in base_perms if ':' in p]
            actions: List[str] = []
            for action, suffix in cls.FORM_ACTION_PERM_SUFFIX_MAP.items():
                for base in base_list:
                    if f'{base}:{suffix}' in enabled_perms:
                        actions.append(action)
                        break
            if actions:
                forms[form_key] = actions

        return {'identity': identity_key, 'tabs': tabs, 'forms': forms}

    @classmethod
    async def get_current_user_access(cls, db: AsyncSession, current_user: CurrentUserModel) -> Dict:
        """计算登录用户的访问地图。"""
        identity_map = await cls._get_identity_nickname_map(db)
        system_identity_key = cls.get_identity_by_current_user(current_user, identity_map)

        if '*:*:*' in (current_user.permissions or []):
            all_menus = await cls._get_enabled_menus(db)
            tab_menu_perms_map = cls._get_tab_menu_perms_map(all_menus)
            form_tab_key_map = cls._get_form_tab_key_map(all_menus)
            tabs = list(tab_menu_perms_map.keys())
            forms: Dict[str, List[str]] = {}
            for form_key in form_tab_key_map:
                forms[form_key] = list(cls.FORM_ACTION_PERM_SUFFIX_MAP.keys())
            return {
                'identity': system_identity_key,
                'tabs': sorted(tabs),
                'forms': {k: sorted(v) for k, v in forms.items()},
                'role_keys': current_user.roles or [],
            }

        explicit_identity_key = cls._get_explicit_identity_by_current_user(current_user, identity_map)

        if explicit_identity_key:
            identity_keys = [explicit_identity_key]
        elif system_identity_key in cls.IDENTITY_KEY_TO_ROLE_KEY:
            # WHY:
            # - 身份授权管理页配置的是 system_identity_key（如 customer_admin / market_admin）。
            # - 如果这里退回到“合并用户全部角色权限”，会出现页面里明明把某模块禁用了，
            #   但登录后又被其他角色的菜单权限并集带出来，导致菜单显示与身份授权页不一致。
            # - 对集客/市场/云网这类固定身份，登录态访问口径必须与身份授权页保持一致。
            identity_keys = [system_identity_key]
        else:
            role_infos = (current_user.user.role or []) if current_user.user else []
            identity_keys = []
            for role_info in role_infos:
                if isinstance(role_info, dict):
                    role_id = role_info.get('role_id')
                else:
                    role_id = getattr(role_info, 'role_id', None)
                if role_id is not None:
                    identity_keys.append(f'role_{int(role_id)}')
            if not identity_keys:
                identity_keys = [system_identity_key]

        tabs = []
        forms = {}
        for identity_key in identity_keys:
            access = await cls.get_identity_access_map(db, identity_key)
            tabs.extend(access.get('tabs', []) or [])
            for form_key, action_list in (access.get('forms', {}) or {}).items():
                forms.setdefault(form_key, [])
                forms[form_key].extend(action_list or [])

        return {
            'identity': system_identity_key,
            'tabs': sorted(list(set(tabs))),
            'forms': {k: sorted(list(set(v))) for k, v in forms.items()},
            'role_keys': current_user.roles or [],
        }


    # ─────────────────────────────────────────────────
    # 区县数据范围权限
    # ─────────────────────────────────────────────────

    # 固定的区县部门列表（dept_id 与 sys_dept 对应）
    DISTRICT_DEPTS: List[Dict[str, Any]] = [
        {'dept_id': 110, 'dept_name': '市公司'},
        {'dept_id': 101, 'dept_name': '船山分公司'},
        {'dept_id': 102, 'dept_name': '安居分公司'},
        {'dept_id': 115, 'dept_name': '射洪分公司'},
        {'dept_id': 116, 'dept_name': '大英分公司'},
        {'dept_id': 117, 'dept_name': '蓬溪分公司'},
    ]

    @classmethod
    async def get_identity_data_scope(cls, db: AsyncSession, identity_key: str) -> Dict:
        """查询身份对应角色当前配置的区县数据范围。
        返回 {data_scope, dept_ids, districts}。"""
        # 专业管理员（市场端）数据范围跟人走：按用户所在第4级服务中心实时计算
        # （见 utils/data_scope_util.get_business_scope_context），不按身份固定区县。
        # 这里不查 sys_role/sys_role_dept（查到的固定清单会误导前端展示“选区县”控件），
        # 返回 scope_level='specialty' 提示前端隐藏区县选择并按用户部门取区县；
        # 现有字段保留默认值，保证旧解析（data_scope/dept_ids/districts）不报错。
        if identity_key == 'market_specialty_admin':
            return {
                'identity': 'market_specialty_admin',
                'data_scope': '2',
                'dept_ids': [],
                'districts': cls.DISTRICT_DEPTS,
                'scope_level': 'specialty',
                'note': '专业管理员实际范围=其所在第4级服务中心（按用户部门实时计算），非按身份固定',
            }

        role_id = await cls._get_role_id_for_identity(db, identity_key)
        if not role_id:
            return {'data_scope': '2', 'dept_ids': [], 'districts': cls.DISTRICT_DEPTS}

        role_row = (
            await db.execute(
                select(SysRole.data_scope).where(SysRole.role_id == role_id, SysRole.del_flag == '0')
            )
        ).scalars().first()
        data_scope = str(role_row or '2')

        if data_scope == '1':
            dept_ids = [d['dept_id'] for d in cls.DISTRICT_DEPTS]
        else:
            dept_rows = (
                await db.execute(select(SysRoleDept.dept_id).where(SysRoleDept.role_id == role_id))
            ).all()
            dept_ids = [row[0] for row in dept_rows]

        return {'data_scope': data_scope, 'dept_ids': dept_ids, 'districts': cls.DISTRICT_DEPTS}

    @classmethod
    async def save_identity_data_scope(
        cls, db: AsyncSession, identity_key: str, scope_type: str, dept_ids: List[int], update_by: str = 'admin'
    ) -> Dict:
        """更新角色数据范围。
        scope_type: '1'=全部, '2'=自定义区县（需指定 dept_ids）, '3'=本部门, '4'=本部门及以下, '5'=仅本人"""
        if scope_type not in ('1', '2', '3', '4', '5'):
            raise ValueError(f'无效的 scope_type: {scope_type}')
        role_id = await cls._get_role_id_for_identity(db, identity_key)
        if not role_id:
            raise ValueError(f'未找到身份 {identity_key} 对应的角色')

        # 清除旧的自定义部门绑定
        await db.execute(delete(SysRoleDept).where(SysRoleDept.role_id == role_id))

        saved_dept_ids: List[int] = []
        if scope_type == '2':
            all_district_ids = {d['dept_id'] for d in cls.DISTRICT_DEPTS}
            selected = set(dept_ids) & all_district_ids
            for dept_id in selected:
                db.add(SysRoleDept(role_id=role_id, dept_id=dept_id))
            saved_dept_ids = list(selected)

        # 更新角色 data_scope 字段
        await db.execute(
            update(SysRole)
            .where(SysRole.role_id == role_id)
            .values(data_scope=scope_type, update_by=update_by, update_time=datetime.now())
        )
        await db.commit()
        return {'data_scope': scope_type, 'dept_ids': saved_dept_ids}

    @classmethod
    async def search_identity_users(
        cls, db: AsyncSession, identity_key: str, keyword: str = ''
    ) -> List[Dict]:
        """搜索指定身份下的用户，支持按用户名/昵称关键字过滤。
        返回 [{user_id, user_name, nick_name, dept_id, dept_name}]"""
        role_id = await cls._get_role_id_for_identity(db, identity_key)
        if not role_id:
            return []

        query = (
            select(
                AdminUserJk.user_id,
                AdminUserJk.nick_name,
                AdminUserJk.dept_id,
                SysDept.dept_name,
            )
            .join(SysUserRole, SysUserRole.user_id == AdminUserJk.user_id)
            .outerjoin(SysDept, SysDept.dept_id == AdminUserJk.dept_id)
            .where(
                SysUserRole.role_id == role_id,
                AdminUserJk.del_flag == '0',
                AdminUserJk.status == '0',
            )
        )
        if keyword.strip():
            kw = f'%{keyword.strip()}%'
            query = query.where(
                or_(AdminUserJk.nick_name.like(kw), AdminUserJk.phonenumber.like(kw))
            )
        rows = (await db.execute(query)).all()
        return [
            {
                'user_id': row.user_id,
                'user_name': row.phonenumber,
                'nick_name': row.nick_name,
                'dept_id': row.dept_id,
                'dept_name': row.dept_name or '未分配',
            }
            for row in rows
        ]

    @classmethod
    async def set_user_dept_scope(
        cls, db: AsyncSession, user_id: int, dept_id: Optional[int], update_by: str = 'admin'
    ) -> Dict:
        """更新用户所属部门（影响 data_scope='4' 下的数据过滤范围）。"""
        await db.execute(
            update(AdminUserJk)
            .where(AdminUserJk.user_id == user_id)
            .values(dept_id=dept_id, update_by=update_by, update_time=datetime.now())
        )
        await db.commit()
        return {'user_id': user_id, 'dept_id': dept_id}

    # ─────────────────────────────────────────────────
    # 存根方法（sys_auth 同步逻辑已移除）
    # ─────────────────────────────────────────────────
    @classmethod
    async def ensure_defaults(cls, db: AsyncSession):
        """no-op：sys_role_menu 本身即权限源，无需初始化默认值。"""
        pass

    @classmethod
    async def ensure_role_identity_defaults(cls, db: AsyncSession):
        """no-op。"""
        pass

    @classmethod
    async def sync_role_menu_grants(cls, db: AsyncSession, identity_key: Optional[str] = None) -> Dict:
        """no-op：sys_role_menu 已是权限源，无需同步。"""
        return {'changed_role_ids': [], 'synced_role_ids': []}

    @classmethod
    async def sync_role_menu_grants_by_system_identity(cls, db: AsyncSession, identity_key: str) -> Dict:
        """no-op。"""
        return {'changed_role_ids': [], 'synced_role_ids': []}

    @classmethod
    async def search_users_by_phone(cls, db: AsyncSession, phone: str) -> List[Dict]:
        """按电话号码搜索用户，返回用户信息及当前角色/身份。"""
        if not phone.strip():
            return []
        kw = f'%{phone.strip()}%'
        rows = (
            await db.execute(
                select(
                    AdminUserJk.user_id,
                    AdminUserJk.nick_name,
                    AdminUserJk.phonenumber,
                    AdminUserJk.dept_id,
                    SysDept.dept_name,
                )
                .outerjoin(SysDept, SysDept.dept_id == AdminUserJk.dept_id)
                .where(
                    AdminUserJk.phonenumber.like(kw),
                    AdminUserJk.del_flag == '0',
                )
            )
        ).all()

        result = []
        for row in rows:
            role_row = (
                await db.execute(
                    select(SysRole.role_id, SysRole.role_name, SysRole.role_key)
                    .join(SysUserRole, SysUserRole.role_id == SysRole.role_id)
                    .where(SysUserRole.user_id == row.user_id, SysRole.del_flag == '0')
                )
            ).first()
            result.append({
                'user_id': row.user_id,
                'user_name': row.phonenumber,
                'nick_name': row.nick_name,
                'phonenumber': row.phonenumber or '',
                'dept_id': row.dept_id,
                'dept_name': row.dept_name or '未分配',
                'current_role_id': role_row.role_id if role_row else None,
                'current_role_name': role_row.role_name if role_row else '未分配',
                'current_role_key': role_row.role_key if role_row else None,
            })
        return result

    @classmethod
    async def set_user_identity(
        cls, db: AsyncSession, user_id: int, identity_key: str, update_by: str = 'admin'
    ) -> Dict:
        """更新用户所属身份（角色），同步 sys_user_role 和 sys_admin_user_post.user_type。"""
        role_id = await cls._get_role_id_for_identity(db, identity_key)
        if not role_id:
            raise ValueError(f'identity {identity_key} has no matching role')
        await db.execute(delete(SysUserRole).where(SysUserRole.user_id == user_id))
        db.add(SysUserRole(user_id=user_id, role_id=role_id))
        await db.execute(
            update(AdminUserJk)
            .where(AdminUserJk.user_id == user_id)
            .values(user_type=str(role_id), update_by=update_by, update_time=datetime.now())
        )
        await db.commit()
        return {'user_id': user_id, 'role_id': role_id, 'identity_key': identity_key}
