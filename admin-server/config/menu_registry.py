"""
业务菜单注册中心 — 单一定义点，被 menus.py 和 sys_auth_service.py 共同引用。

新增模块只需在此文件添加一条 MENU 条目，无需修改其他文件。

条目字段说明:
  menu_name        : sys_menu.menu_name，菜单名称
  parent_menu_name : 父菜单名称（用于查找 parent_id），如 "功能管理"、"系统管理"、"系统工具"
  order_num        : 同父下的排序号
  path             : sys_menu.path，前端路由路径
  component        : sys_menu.component
  perms            : sys_menu.perms，主权限标识（如 system:sc_ckxs:list）
  icon             : antd 图标名
  remark           : 备注

  # ── 权限映射（供 sys_auth_service 使用）
  tab_key          : 前端 Tab 权限 key，对应前端路由
  form_key         : 前端 Form 权限 key
  form_name        : 表单展示名

  # ── 按钮权限
  button_defs      : [(按钮名, perms, order_num), ...]

  # ── 默认授权身份
  identity_grants  : ["super_admin", "system_admin", ...] 哪些身份默认拥有此菜单
"""
from typing import Any, Dict, List

# ── 系统固定菜单（不常变动，仅用于 sys_auth_service 的 tab/form 映射） ──
SYSTEM_TAB_MENU_PERMS: Dict[str, List[str]] = {
    # (tab_key, [perms])
    # ── 系统管理 ──
    'users': ['system:user:list'],
    'roles': ['system:role:list'],
    'menus': ['system:menu:list'],
    'positions': ['system:post:list'],
    'departments': ['system:dept:list'],
    'settings': ['system:config:list'],
    'notices': ['system:notice:list'],
    'logs': ['monitor:operlog:list', 'monitor:logininfor:list'],
    'apps': ['system:auth:list'],
    'authorization': ['system:auth:list'],
    'online': ['monitor:online:list'],
    'tasks': ['monitor:job:list'],
    'monitor': ['monitor:server:list'],
    'redis': ['monitor:cache:list'],
    'waf': ['tool:waf:list'],
    'support': ['system:sys_dict:list'],
    'workflow': ['workflow:definition:list'],
    # ── SC 市场部页面 ──
    'map_management': ['system:sc_map:list'],
    'operation_data': ['system:sc_operation:list'],
    'data_reports': ['system:sc_ckxs:list'],
    'team_management': ['system:sc_team:list'],
    'permission_management': ['system:permission_management:list'],   # 独立 perms，不共享 system:auth:list
    'organization_management': ['system:organization_management:list'], # 独立 perms，不共享 system:dept:list
    # 收集管理 Tab 只做「菜单容器」，使用独立 perms；
    # 真实接口权限由各三级选项卡的隐藏菜单承载（sc_ljsj:* / sc_qzsj_*:*）。
    # WHY: 若 tab 与某个 form 共用 perms，禁用该 form 会连带删掉 tab 的菜单授权，
    # 后端「共享 perms 保护」也会直接拒绝保存。
    'collection_management': ['system:sc_collection_menu:list'],
}

SYSTEM_FORM_TAB_MAP: Dict[str, str] = {
    # (form_key, tab_key)
    # ── 系统管理 ──
    'user_form': 'users',
    'role_form': 'roles',
    'menu_form': 'menus',
    'post_form': 'positions',
    'dept_form': 'departments',
    'config_form': 'settings',
    'notice_form': 'notices',
    'auth_form': 'authorization',
    'task_form': 'tasks',
    'support_form': 'support',
    'login_log_form': 'logs',
    'oper_log_form': 'logs',
    'exception_log_form': 'logs',
    'app_auth_form': 'apps',
    'online_form': 'online',
    'workflow_form': 'workflow',
    # ── SC 市场部表单 ──
    'map_form': 'map_management',
    'operation_form': 'operation_data',
    # 数据报表：一个 tab 下挂 5 个三级选项卡（场景化 3 个 + 非场景化 2 个）
    'sc_ckxs_form': 'data_reports',
    'sc_qjgl_form': 'data_reports',
    'sc_xcbj_form': 'data_reports',
    'sc_non_scenario_ckxs_form': 'data_reports',
    'sc_non_scenario_qjgl_form': 'data_reports',
    'team_form': 'team_management',
    'permission_form': 'permission_management',
    'org_form': 'organization_management',
    # 收集管理：一个 tab 下挂 4 个三级选项卡
    # WHY: 刻意不再注册旧的聚合表单 sc_collection_form——它会把 4 个选项卡
    # 合并成一项，导致权限页无法按选项卡分别授权。
    'sc_ljsj_form': 'collection_management',
    'sc_qzsj_propaganda_form': 'collection_management',
    'sc_qzsj_handling_form': 'collection_management',
    'sc_qzsj_violation_form': 'collection_management',
}

SYSTEM_TAB_NAMES: Dict[str, str] = {
    'dashboard': '首页',
    'users': '用户管理',
    'roles': '角色管理',
    'menus': '菜单管理',
    'positions': '岗位管理',
    'departments': '部门管理',
    'settings': '参数设置',
    'notices': '通知公告',
    'logs': '日志管理',
    'apps': '应用授权管理',
    'authorization': '身份授权管理',
    'online': '在线用户',
    'tasks': '定时任务',
    'monitor': '服务监控',
    'redis': '缓存监控',
    'waf': '雷池WAF',
    'support': 'DICT支撑',
    'workflow': '流程管理',
    'business/yhzz': '隐患整治',
    # ── SC 市场部页面 ──
    'map_management': '地图管理',
    'operation_data': '运营数据',
    'data_reports': '数据报表',
    'team_management': '团队管理',
    'permission_management': '权限管理',
    'organization_management': '组织设置',
    'collection_management': '收集管理',
}

SYSTEM_FORM_NAMES: Dict[str, str] = {
    'user_form': '用户表单',
    'role_form': '角色表单',
    'menu_form': '菜单表单',
    'post_form': '岗位表单',
    'dept_form': '部门表单',
    'config_form': '参数表单',
    'notice_form': '公告表单',
    'auth_form': '授权表单',
    'task_form': '任务表单',
    'support_form': 'DICT支撑表单',
    'login_log_form': '登录日志表单',
    'oper_log_form': '操作日志表单',
    'exception_log_form': '异常日志表单',
    'app_auth_form': '应用授权表单',
    'online_form': '在线用户表单',
    'workflow_form': '流程管理表单',
    'yw_yhzz_form': '隐患整治表单',
    # ── SC 市场部表单 ──
    'map_form': '地图管理表单',
    'operation_form': '运营数据表单',
    # 名称与前端「数据报表」三级选项卡保持一致
    'sc_ckxs_form': '场景化触客蓄水',
    'sc_qjgl_form': '场景化弃降管理',
    'sc_xcbj_form': '场景化现场办结',
    'sc_non_scenario_ckxs_form': '非场景化触客蓄水',
    'sc_non_scenario_qjgl_form': '非场景化弃降管理',
    'team_form': '团队管理表单',
    'permission_form': '权限管理表单',
    'org_form': '组织设置表单',
    'sc_collection_form': '收集管理表单',
    # 名称与前端「收集管理」三级选项卡保持一致
    'sc_ljsj_form': '蓝军收集',
    'sc_qzsj_propaganda_form': '宣传取证',
    'sc_qzsj_handling_form': '办理取证',
    'sc_qzsj_violation_form': '违规取证',
}

# ── 表单自身的基础 perms（form_key → [perms]） ──
# WHY: 授权服务默认用「form 所属 tab」的首个 perms 推导表单操作权限。
# 数据报表一个 tab 下挂了多个三级选项卡（场景化触客/弃降/办结 + 非场景化触客/弃降），
# 若统一取 tab 的 perms，所有选项卡都会落到 system:sc_ckxs 上，无法分别授权。
# 这里为每个表单显式指定自己的 perms；未列出的表单仍回退到 tab 的 perms。
SYSTEM_FORM_MENU_PERMS: Dict[str, List[str]] = {
    'sc_ckxs_form': ['system:sc_ckxs:list'],
    'sc_qjgl_form': ['system:sc_qjgl:list'],
    'sc_xcbj_form': ['system:sc_xcbj:list'],
    'sc_non_scenario_ckxs_form': ['system:sc_non_scenario_ckxs:list'],
    'sc_non_scenario_qjgl_form': ['system:sc_non_scenario_qjgl:list'],
    # 蓝军收集沿用现有真实接口权限；三类取证各自独立（接口按 type 鉴权）
    'sc_ljsj_form': ['system:sc_ljsj:list'],
    'sc_qzsj_propaganda_form': ['system:sc_qzsj_propaganda:list'],
    'sc_qzsj_handling_form': ['system:sc_qzsj_handling:list'],
    'sc_qzsj_violation_form': ['system:sc_qzsj_violation:list'],
}


def build_form_menu_perms_map() -> Dict[str, List[str]]:
    """构建 form_key → 基础 perms 映射（供授权服务解析表单操作权限）。"""
    return {key: list(value) for key, value in SYSTEM_FORM_MENU_PERMS.items()}

# ── 业务菜单注册列表（常变动，新增模块在此追加） ──
# 格式: (menu_name, parent_menu_name, order_num, path, component, perms, icon, remark,
#        tab_key, form_key, form_name, button_defs, identity_grants)
MENU: List[Dict[str, Any]] = [
    # ── 集客部 ──
    {
        "menu_name": "商机管理",
        "parent_menu_name": "功能管理",
        "order_num": 2,
        "path": "jk_sjxs",
        "component": "system.jk_sjxs",
        "perms": "system:jk_sjxs:list",
        "icon": "antd-rocket",
        "remark": "商机管理菜单",
        "tab_key": "business/opportunity",
        "form_key": "opportunity_form",
        "form_name": "商机表单",
        "button_defs": [
            ("商机新增", "system:jk_sjxs:add", 0),
            ("商机修改", "system:jk_sjxs:edit", 1),
            ("商机删除", "system:jk_sjxs:remove", 2),
            ("商机查询", "system:jk_sjxs:query", 3),
            ("商机导出", "system:jk_sjxs:export", 4),
            ("商机导入", "system:jk_sjxs:import", 5),
        ],
        "identity_grants": ["super_admin", "system_admin"],
    },
    {
        "menu_name": "集团业务",
        "parent_menu_name": "功能管理",
        "order_num": 3,
        "path": "group-business",
        "component": None,
        "perms": "system:jk_jkyw:list",  # 目录型菜单，perms 用于 tab 权限映射（子菜单也复用此权限）
        "icon": "antd-bar-chart",
        "remark": "集团业务目录",
        "tab_key": "business/group",
        "form_key": None,  # 目录型菜单，无直接表单
        "form_name": None,
        "button_defs": [],
        "identity_grants": ["super_admin", "system_admin"],
    },
    {
        "menu_name": "专线纳管",
        "parent_menu_name": "功能管理",
        "order_num": 4,
        "path": "jk_zxng",
        "component": "system.jk_zxng",
        "perms": "system:jk_zxng:list",
        "icon": "antd-cable",
        "remark": "专线纳管菜单",
        "tab_key": "business/zhuanxian",
        "form_key": "jk_zxng_form",
        "form_name": "专线纳管表单",
        "button_defs": [
            ("专线新增", "system:jk_zxng:add", 0),
            ("专线修改", "system:jk_zxng:edit", 1),
            ("专线删除", "system:jk_zxng:remove", 2),
            ("专线查询", "system:jk_zxng:query", 3),
        ],
        "identity_grants": ["super_admin", "system_admin"],
    },
    {
        "menu_name": "集客工单管理",
        "parent_menu_name": "功能管理",
        "order_num": 6,
        "path": "jk_workflow",
        "component": "system.jk_workflow",
        "perms": "system:jk_workflow:list",
        "icon": "antd-assignment",
        "remark": "集客工单管理菜单",
        "tab_key": "workflow/manage",
        "form_key": "jk_workflow_form",
        "form_name": "集客工单管理表单",
        "button_defs": [],
        # 动态菜单，不写入 DEFAULT_RULES
        "identity_grants": [],
    },
    # ── 市场部 ──
    {
        "menu_name": "触客蓄水管理",
        "parent_menu_name": "功能管理",
        "order_num": 5,
        "path": "sc_ckxs",
        "component": "system.sc_ckxs",
        "perms": "system:sc_ckxs:list",
        "icon": "antd-dropbox",
        "remark": "触客蓄水管理菜单",
        "tab_key": "business/customer-engagement",
        "form_key": "sc_ckxs_form",
        "form_name": "触客蓄水表单",
        "button_defs": [
            ("触客新增", "system:sc_ckxs:add", 0),
            ("触客修改", "system:sc_ckxs:edit", 1),
            ("触客删除", "system:sc_ckxs:remove", 2),
            ("触客查询", "system:sc_ckxs:query", 3),
        ],
        "identity_grants": ["super_admin", "system_admin", "market_admin"],
    },
    {
        "menu_name": "弃降管理",
        "parent_menu_name": "功能管理",
        "order_num": 6,
        "path": "sc_qjgl",
        "component": "system.sc_qjgl",
        "perms": "system:sc_qjgl:list",
        "icon": "antd-fall",
        "remark": "弃降管理菜单",
        "tab_key": "business/abandonment",
        "form_key": "sc_qjgl_form",
        "form_name": "弃降管理表单",
        "button_defs": [
            ("弃降新增", "system:sc_qjgl:add", 0),
            ("弃降修改", "system:sc_qjgl:edit", 1),
            ("弃降删除", "system:sc_qjgl:remove", 2),
            ("弃降查询", "system:sc_qjgl:query", 3),
        ],
        "identity_grants": ["super_admin", "system_admin", "market_admin"],
    },
    {
        "menu_name": "客户信息管理",
        "parent_menu_name": "功能管理",
        "order_num": 7,
        "path": "sc_xcbj",
        "component": "system.sc_xcbj",
        "perms": "system:sc_xcbj:list",
        "icon": "antd-contacts",
        "remark": "客户信息管理菜单",
        "tab_key": "business/customer-info",
        "form_key": "sc_xcbj_form",
        "form_name": "客户信息表单",
        "button_defs": [
            ("客户新增", "system:sc_xcbj:add", 0),
            ("客户修改", "system:sc_xcbj:edit", 1),
            ("客户删除", "system:sc_xcbj:remove", 2),
            ("客户查询", "system:sc_xcbj:query", 3),
        ],
        "identity_grants": ["super_admin", "system_admin", "market_admin"],
    },
    {
        "menu_name": "收集管理",
        "parent_menu_name": "SC数据报表",
        "order_num": 3,
        # WHY: path 必须与 tab_key 一致，否则动态 schema 扫描会把同一条菜单
        # 再识别成一个空 tab（历史问题：多出一个 sc_collection）。
        "path": "collection_management",
        "component": "system.sc_collection",
        # 仅作为 Tab 容器权限，不与任何三级选项卡共用
        "perms": "system:sc_collection_menu:list",
        "icon": "antd-collect",
        "remark": "收集管理 Tab 容器（三级选项卡各自独立授权）",
        "tab_key": "collection_management",
        # 容器菜单没有自己的表单权限，显式声明避免从 perms 派生出多余 form_key
        "form_key": None,
        # 真实接口权限由下方「蓝军收集权限」及三类取证隐藏菜单承载，
        # 这里不再挂按钮，避免重复生成 system:sc_ljsj:* / system:sc_qzsj:* 记录。
        "button_defs": [],
        "identity_grants": ["super_admin", "system_admin", "market_admin"],
    },
    # ── 数据报表「非场景化」两个三级选项卡的独立权限载体 ──
    # WHY: 非场景化触客/弃降在侧边栏是独立选项卡，但底层没有自己的菜单权限，
    # 会与场景化共用 system:sc_ckxs / system:sc_qjgl，导致权限页无法分别授权。
    # 这里挂两个隐藏菜单（visible=1）承载独立 perms，path 复用 data_reports 以避免
    # 被动态 schema 扫描成新的 tab；按钮权限由 identity_grants 自动授予角色。
    {
        "menu_name": "非场景化触客蓄水",
        "parent_menu_name": "SC数据报表",
        "order_num": 4,
        "path": "data_reports",
        "component": "system.sc_ckxs",
        "perms": "system:sc_non_scenario_ckxs:list",
        "icon": "antd-dropbox",
        "remark": "非场景化触客蓄水细粒度权限（隐藏菜单）",
        "form_key": "sc_non_scenario_ckxs_form",
        "form_name": "非场景化触客蓄水",
        "button_defs": [
            ("非场景化触客新增", "system:sc_non_scenario_ckxs:add", 0),
            ("非场景化触客修改", "system:sc_non_scenario_ckxs:edit", 1),
            ("非场景化触客删除", "system:sc_non_scenario_ckxs:remove", 2),
        ],
        "identity_grants": [],
        "visible": "1",
    },
    {
        "menu_name": "非场景化弃降管理",
        "parent_menu_name": "SC数据报表",
        "order_num": 5,
        "path": "data_reports",
        "component": "system.sc_qjgl",
        "perms": "system:sc_non_scenario_qjgl:list",
        "icon": "antd-fall",
        "remark": "非场景化弃降管理细粒度权限（隐藏菜单）",
        "form_key": "sc_non_scenario_qjgl_form",
        "form_name": "非场景化弃降管理",
        "button_defs": [
            ("非场景化弃降新增", "system:sc_non_scenario_qjgl:add", 0),
            ("非场景化弃降修改", "system:sc_non_scenario_qjgl:edit", 1),
            ("非场景化弃降删除", "system:sc_non_scenario_qjgl:remove", 2),
        ],
        "identity_grants": [],
        "visible": "1",
    },
    # ── 收集管理「蓝军收集」的独立权限载体 ──
    # WHY: 蓝军收集既是侧边栏三级选项卡，也是真实接口（system:sc_ljsj:*）。
    # 之前它和「收集管理」Tab 共用 system:sc_ljsj:list，禁用该选项卡时后端会
    # 判定「与已启用 Tab 共享菜单权限」并拒绝保存。这里用隐藏菜单单独承载
    # system:sc_ljsj:*，让 Tab 容器权限（system:sc_collection_menu:list）与
    # 表单权限彻底分开，四个 action 可独立开关。
    # identity_grants 为空：存量角色由一次性迁移补授，避免重启回滚取消的勾选。
    {
        "menu_name": "蓝军收集权限",
        "parent_menu_name": "SC数据报表",
        "order_num": 4,
        "path": "collection_management",
        "component": "system.sc_collection",
        "perms": "system:sc_ljsj:list",
        "icon": "antd-collect",
        "remark": "蓝军收集细粒度权限（隐藏菜单）",
        "form_key": "sc_ljsj_form",
        "form_name": "蓝军收集",
        "button_defs": [
            ("蓝军收集查询", "system:sc_ljsj:query", 0),
            ("蓝军收集新增", "system:sc_ljsj:add", 1),
            ("蓝军收集修改", "system:sc_ljsj:edit", 2),
            ("蓝军收集删除", "system:sc_ljsj:remove", 3),
        ],
        "identity_grants": [],
        "visible": "1",
    },
    # ── 收集管理「三类取证」的独立权限载体 ──
    # WHY: 宣传/办理/违规在侧边栏是三个独立选项卡，但接口原本共用
    # system:sc_qzsj:*。这里为每类登记一套 perms（隐藏菜单，visible=1），
    # 由 sc_qzsj_controller 按记录 type 分别校验。
    # identity_grants 故意为空：存量角色由一次性迁移补授，避免每次启动把
    # 管理员已取消的勾选又授回去。
    {
        "menu_name": "宣传取证权限",
        "parent_menu_name": "SC数据报表",
        "order_num": 6,
        "path": "collection_management",
        "component": "system.sc_collection",
        "perms": "system:sc_qzsj_propaganda:list",
        "icon": "antd-bell",
        "remark": "宣传取证细粒度权限（隐藏菜单）",
        "form_key": "sc_qzsj_propaganda_form",
        "form_name": "宣传取证",
        "button_defs": [
            ("宣传取证查询", "system:sc_qzsj_propaganda:query", 0),
            ("宣传取证新增", "system:sc_qzsj_propaganda:add", 1),
            ("宣传取证修改", "system:sc_qzsj_propaganda:edit", 2),
            ("宣传取证删除", "system:sc_qzsj_propaganda:remove", 3),
        ],
        "identity_grants": [],
        "visible": "1",
    },
    {
        "menu_name": "办理取证权限",
        "parent_menu_name": "SC数据报表",
        "order_num": 7,
        "path": "collection_management",
        "component": "system.sc_collection",
        "perms": "system:sc_qzsj_handling:list",
        "icon": "antd-check-circle",
        "remark": "办理取证细粒度权限（隐藏菜单）",
        "form_key": "sc_qzsj_handling_form",
        "form_name": "办理取证",
        "button_defs": [
            ("办理取证查询", "system:sc_qzsj_handling:query", 0),
            ("办理取证新增", "system:sc_qzsj_handling:add", 1),
            ("办理取证修改", "system:sc_qzsj_handling:edit", 2),
            ("办理取证删除", "system:sc_qzsj_handling:remove", 3),
        ],
        "identity_grants": [],
        "visible": "1",
    },
    {
        "menu_name": "违规取证权限",
        "parent_menu_name": "SC数据报表",
        "order_num": 8,
        "path": "collection_management",
        "component": "system.sc_collection",
        "perms": "system:sc_qzsj_violation:list",
        "icon": "antd-warning",
        "remark": "违规取证细粒度权限（隐藏菜单）",
        "form_key": "sc_qzsj_violation_form",
        "form_name": "违规取证",
        "button_defs": [
            ("违规取证查询", "system:sc_qzsj_violation:query", 0),
            ("违规取证新增", "system:sc_qzsj_violation:add", 1),
            ("违规取证修改", "system:sc_qzsj_violation:edit", 2),
            ("违规取证删除", "system:sc_qzsj_violation:remove", 3),
        ],
        "identity_grants": [],
        "visible": "1",
    },
    {
        "menu_name": "SC地图管理",
        "parent_menu_name": "功能管理",
        "order_num": 10,
        "path": "map_management",
        "component": "system.sc_map",
        "perms": "system:sc_map:list",
        "icon": "antd-environment",
        "remark": "地图管理菜单",
        "tab_key": "map_management",
        "form_key": "map_form",
        "form_name": "地图管理表单",
        "button_defs": [
            ("SC地图新增", "system:sc_map:add", 0),
            ("SC地图修改", "system:sc_map:edit", 1),
            ("SC地图删除", "system:sc_map:remove", 2),
            ("SC地图查询", "system:sc_map:query", 3),
        ],
        # 不默认授予 market_admin：删除等操作由“身份授权管理”页面按 map_form:delete 控制，
        # 避免启动同步把已禁用的权限重新带回角色菜单表。
        "identity_grants": ["super_admin", "system_admin"],
    },
    # ── 全业支 ──
    {
        "menu_name": "DICT支撑",
        "parent_menu_name": "功能管理",
        "order_num": 1,
        "path": "sys_dict",
        "component": "system.sys_dict",
        "perms": "system:sys_dict:list",
        "icon": "antd-unordered-list",
        "remark": "DICT支撑菜单",
        "tab_key": "support",
        "form_key": "support_form",
        "form_name": "DICT支撑表单",
        "button_defs": [],
        # WHY:
        # - 全业支的 DICT 支撑不应默认授予集客管理员，否则即使身份授权页里希望禁用，
        #   后续菜单同步也可能再次把默认授权带回角色菜单表。
        # - 集客管理员的数据范围已经按分公司收口，功能权限也应与业务归属保持一致。
        "identity_grants": ["super_admin", "system_admin", "cloud_network_admin", "market_admin"],
    },
    {
        "menu_name": "隐患整治",
        "parent_menu_name": "功能管理",
        "order_num": 2,
        "path": "yw_yhzz",
        "component": "system.yw_yhzz",
        "perms": "system:yw_yhzz:list",
        "icon": "antd-bug",
        "remark": "隐患整治管理菜单",
        "tab_key": "business/yhzz",
        "form_key": "yw_yhzz_form",
        "form_name": "隐患整治表单",
        "button_defs": [
            ("隐患新增", "system:yw_yhzz:add", 0),
            ("隐患修改", "system:yw_yhzz:edit", 1),
            ("隐患删除", "system:yw_yhzz:remove", 2),
            ("隐患查询", "system:yw_yhzz:query", 3),
            ("隐患导出", "system:yw_yhzz:export", 4),
            ("隐患导入", "system:yw_yhzz:import", 5),
        ],
        "identity_grants": ["super_admin", "system_admin"],
    },
]

# ── 身份默认权限配置：使用「继承 + 差异」模式，避免全量复制 super_admin 的 tab/form 列表 ──

# 系统管理类 tabs（所有身份通用基础）
# ── 身份权限差异化配置 ──
# 每个身份显式声明拥有的系统 tab/form key 列表。
# 业务 tab/form 由 MENU registry 的 identity_grants 自动注入，无需在此重复。

# 注意：'workflow' 虽是系统 tab，但不在 _BASE_TABS 中，
# 因为它属于「系统管理-流程管理」，需在需要的身份中显式声明。

IDENTITY_PROFILES: Dict[str, Dict[str, Any]] = {
    'super_admin': {
        'system_tabs': [
            'dashboard', 'users', 'roles', 'menus', 'positions', 'departments',
            'settings', 'notices', 'logs', 'apps', 'authorization',
            'online', 'tasks', 'monitor', 'redis', 'waf', 'workflow',
            # ── SC 市场部页面 ──
            'map_management', 'operation_data', 'data_reports',
            'team_management', 'permission_management', 'organization_management', 'settings',
        ],
        'system_forms': [
            'user_form', 'role_form', 'menu_form', 'post_form', 'dept_form',
            'config_form', 'notice_form', 'auth_form', 'task_form',
            'login_log_form', 'oper_log_form', 'exception_log_form',
            'app_auth_form', 'online_form', 'workflow_form',
            # ── SC 市场部表单 ──
            'map_form', 'operation_form', 'sc_ckxs_form', 'sc_qjgl_form', 'team_form',
            'permission_form', 'org_form', 'config_form',
        ],
        'tab_status': '0',
        'form_actions': {'query': '0', 'create': '0', 'edit': '0', 'delete': '0'},
    },
    'system_admin': {
        'system_tabs': [
            'dashboard', 'users', 'positions', 'departments', 'settings',
            'notices', 'logs', 'apps', 'authorization',
            'online', 'tasks', 'monitor', 'redis', 'waf', 'workflow',
            # ── SC 市场部页面 ──
            'map_management', 'operation_data', 'data_reports',
            'team_management', 'permission_management', 'organization_management', 'settings',
        ],
        'system_forms': [
            'user_form', 'post_form', 'dept_form', 'config_form', 'notice_form',
            'auth_form', 'task_form',
            'login_log_form', 'oper_log_form', 'exception_log_form',
            'app_auth_form', 'online_form', 'workflow_form',
            # ── SC 市场部表单 ──
            'map_form', 'operation_form', 'sc_ckxs_form', 'sc_qjgl_form', 'team_form',
            'permission_form', 'org_form', 'config_form',
        ],
        'tab_status': '0',
        'form_actions': {'query': '0', 'create': '0', 'edit': '0', 'delete': '1'},
    },
    'customer_admin': {
        'system_tabs': ['dashboard', 'users', 'departments', 'notices', 'workflow'],
        'system_forms': ['user_form', 'dept_form', 'notice_form', 'workflow_form'],
        'tab_status': '0',
        'form_actions': {'query': '0', 'create': '0', 'edit': '0', 'delete': '1'},
    },
    'cloud_network_admin': {
        'system_tabs': ['dashboard', 'users', 'departments', 'notices'],
        'system_forms': ['user_form', 'dept_form', 'notice_form'],
        'tab_status': '0',
        'form_actions': {'query': '0', 'create': '0', 'edit': '0', 'delete': '1'},
    },
    'market_admin': {
        'system_tabs': [
            'dashboard', 'users', 'departments', 'notices',
            # ── SC 市场部页面 ──
            'map_management', 'operation_data', 'data_reports',
            'team_management', 'permission_management', 'organization_management', 'settings',
        ],
        'system_forms': [
            'user_form', 'dept_form', 'notice_form',
            # ── SC 市场部表单 ──
            'map_form', 'operation_form', 'sc_ckxs_form', 'sc_qjgl_form', 'team_form',
            'permission_form', 'org_form', 'config_form',
        ],
        'tab_status': '0',
        'form_actions': {'query': '0', 'create': '0', 'edit': '0', 'delete': '1'},
    },
    'market_specialty_admin': {
        'system_tabs': [
            'dashboard',
            # ── SC 市场部页面（默认给业务页，管理员可在权限管理页调整）──
            'map_management', 'operation_data', 'data_reports',
        ],
        'system_forms': [
            'map_form', 'operation_form', 'sc_ckxs_form', 'sc_qjgl_form',
        ],
        'tab_status': '0',
        'form_actions': {'query': '0', 'create': '0', 'edit': '0', 'delete': '1'},
    },
    # ── 倒三角管理员 ──
    # 只在「数据报表」下操作弃降管理：场景化弃降（sc_qjgl_form）+
    # 非场景化弃降（sc_non_scenario_qjgl_form），其余三级选项卡一律不给。
    # WHY: data_reports 的 tab 级 perms 与 sc_ckxs_form 共用，若不授 tab 级权限，
    # 靠 sys_auth_service._resolve_enabled_tabs 的子表单兜底即可让菜单出现，
    # 因此不会顺带获得触客蓄水的查询权限。
    'inverted_triangle_admin': {
        'system_tabs': [
            'dashboard',
            'data_reports',
        ],
        'system_forms': [
            'sc_qjgl_form', 'sc_non_scenario_qjgl_form',
        ],
        'tab_status': '0',
        'form_actions': {'query': '0', 'create': '0', 'edit': '0', 'delete': '0'},
    },
}


# ── 自动派生辅助函数：从 perms 字符串推导 form_key 和 button_defs ──
# 每个有 perms 的模块自动获得标准 CRUD 细粒度操作，无需手动定义

_STANDARD_ACTIONS = [
    ("查询", "query", "list"),
    ("新增", "create", "add"),
    ("修改", "edit", "edit"),
    ("删除", "delete", "remove"),
]


def _derive_form_key(perms: str) -> str:
    """从 perms（如 system:jk_jkyw:list）推导 form_key（如 jk_jkyw_form）"""
    base = perms.rsplit(":", 1)[0] if ":" in perms else perms
    parts = base.split(":")
    form_key_part = parts[-1] if len(parts) > 1 else base
    return f"{form_key_part}_form"


def _derive_button_defs(menu_name: str, perms: str) -> list:
    """从 perms 自动生成标准 CRUD 按钮定义列表 [(按钮名, perms, order_num), ...]"""
    base = perms.rsplit(":", 1)[0]  # system:jk_jkyw
    result = []
    for action_label, _action_key, suffix in _STANDARD_ACTIONS:
        result.append((f"{menu_name}{action_label}", f"{base}:{suffix}", len(result)))
    return result


def _resolve_form_key(menu: Dict[str, Any]) -> str:
    """获取 form_key：优先显式值，否则从 perms 自动派生。

    WHY: 用 `in` 判断是否显式声明。`"form_key": None` 表示「该菜单只作 Tab 容器，
    没有表单权限」，如果按 falsy 判断会从 perms 派生出一个多余的表单键
    （例如 system:sc_collection_menu:list → sc_collection_menu_form）。
    """
    if "form_key" in menu:
        return menu.get("form_key") or ""
    perms = menu.get("perms", "")
    if perms and ":" in perms:
        return _derive_form_key(perms)
    return ""


def _resolve_button_defs(menu: Dict[str, Any]) -> list:
    """获取 button_defs：优先显式值，否则从 perms 自动生成标准 CRUD 按钮。

    WHY: 必须用 `is not None` 判断显式值。`button_defs: []` 表示「本菜单不需要
    按钮」（例如仅作容器用的 Tab），如果按 falsy 判断会退化成从 perms 自动派生，
    凭空生成一批 system:sc_collection_menu:* 的按钮记录。
    """
    explicit = menu.get("button_defs")
    if explicit is not None:
        return explicit
    perms = menu.get("perms")
    if perms and ":" in perms:
        return _derive_button_defs(menu.get("menu_name", ""), perms)
    return []


def build_tab_menu_perms_map() -> Dict[str, List[str]]:
    """构建完整的 tab_key → [perms] 映射（合并系统固定 + 业务 registry 中有 identity_grants 的条目）。
    无 identity_grants 的动态菜单不在此列，由 sys_menu 表扫描发现。
    """
    result = dict(SYSTEM_TAB_MENU_PERMS)
    for menu in MENU:
        tab_key = menu.get("tab_key")
        perms = menu.get("perms")
        grants = menu.get("identity_grants") or []
        if tab_key and perms and grants:
            result[tab_key] = [perms]
    return result


def build_form_tab_key_map() -> Dict[str, str]:
    """构建完整的 form_key → tab_key 映射（含自动派生）"""
    result = dict(SYSTEM_FORM_TAB_MAP)
    for menu in MENU:
        tab_key = menu.get("tab_key")
        form_key = _resolve_form_key(menu)
        if form_key and tab_key:
            result[form_key] = tab_key
    return result


def _lookup_name(system_map: Dict[str, str], key: str, menu_attr: str) -> str:
    """统一名称查找：先查系统映射表，再回退遍历 MENU registry。
    menu_attr: 'tab_key' | 'form_key' — 在 MENU 条目中匹配的字段名。
    """
    name = system_map.get(key)
    if name:
        return name
    for menu in MENU:
        if menu.get(menu_attr) == key:
            if menu_attr == "form_key":
                return menu.get("form_name") or menu.get("menu_name", key)
            return menu.get("menu_name", key)
    return key


def build_default_rules() -> Dict[str, Dict[str, Any]]:
    """从 registry + identity profiles 生成 DEFAULT_RULES，消除手工复制"""

    # 收集各身份的业务授权（从 MENU identity_grants）
    identity_biz_grants: Dict[str, Dict[str, List[str]]] = {}
    for menu in MENU:
        tab_key = menu.get("tab_key")
        form_key = _resolve_form_key(menu)
        for ident in menu.get("identity_grants", []):
            gr = identity_biz_grants.setdefault(ident, {"tabs": [], "forms": []})
            if tab_key and tab_key not in gr["tabs"]:
                gr["tabs"].append(tab_key)
            if form_key and form_key not in gr["forms"]:
                gr["forms"].append(form_key)

    result: Dict[str, Dict[str, Any]] = {}
    for ident_key, profile in IDENTITY_PROFILES.items():
        sys_tabs = profile.get("system_tabs", [])
        sys_forms = profile.get("system_forms", [])
        biz = identity_biz_grants.get(ident_key, {"tabs": [], "forms": []})

        tabs: Dict[str, str] = {}
        for key in sys_tabs + biz["tabs"]:
            if key in tabs:
                continue
            tabs[key] = _lookup_name(SYSTEM_TAB_NAMES, key, "tab_key")

        forms: Dict[str, str] = {}
        for key in sys_forms + biz["forms"]:
            if key in forms:
                continue
            forms[key] = _lookup_name(SYSTEM_FORM_NAMES, key, "form_key")

        result[ident_key] = {
            "tabs": tabs,
            "forms": forms,
            "tab_status": profile.get("tab_status", "0"),
            "form_actions": profile.get("form_actions", {"query": "0", "create": "0", "edit": "0", "delete": "1"}),
        }

    return result
