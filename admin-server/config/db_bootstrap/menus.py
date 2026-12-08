import json
from datetime import datetime
from typing import Dict, List, Optional, Tuple

from sqlalchemy import func, or_, select, text
from sqlalchemy.ext.asyncio import AsyncSession

from module_admin.entity.do.sys_do.menu_do import SysMenu
from module_admin.entity.do.sys_do.role_do import SysRoleMenu, SysRole as SysAdminRole
from config.menu_registry import MENU, _resolve_button_defs
from utils.log_util import logger


async def seed_default_menus_if_empty(session: AsyncSession):
    menu_count = (await session.execute(select(func.count()).select_from(SysMenu))).scalar() or 0
    if menu_count != 0:
        return

    now = datetime.now()
    menus = [
        SysMenu(
            menu_id=1,
            menu_name='系统管理',
            parent_id=0,
            order_num=1,
            path='system',
            component=None,
            query=None,
            route_name='',
            is_frame=1,
            is_cache=0,
            menu_type='M',
            visible='0',
            status='0',
            perms='',
            icon='antd-setting',
            create_by='system',
            create_time=now,
            update_by='system',
            update_time=now,
            remark='系统管理目录',
        ),
        SysMenu(
            menu_id=2,
            menu_name='系统监控',
            parent_id=0,
            order_num=2,
            path='monitor',
            component=None,
            query=None,
            route_name='',
            is_frame=1,
            is_cache=0,
            menu_type='M',
            visible='0',
            status='0',
            perms='',
            icon='antd-fund-projection-screen',
            create_by='system',
            create_time=now,
            update_by='system',
            update_time=now,
            remark='系统监控目录',
        ),
        SysMenu(
            menu_id=3,
            menu_name='系统工具',
            parent_id=0,
            order_num=3,
            path='tool',
            component=None,
            query=None,
            route_name='',
            is_frame=1,
            is_cache=0,
            menu_type='M',
            visible='0',
            status='0',
            perms='',
            icon='antd-repair',
            create_by='system',
            create_time=now,
            update_by='system',
            update_time=now,
            remark='系统工具目录',
        ),
        SysMenu(
            menu_id=4,
            menu_name='若依官网',
            parent_id=0,
            order_num=4,
            path='http://ruoyi.vip',
            component=None,
            query=None,
            route_name='',
            is_frame=0,
            is_cache=0,
            menu_type='M',
            visible='0',
            status='0',
            perms='',
            icon='antd-send',
            create_by='system',
            create_time=now,
            update_by='system',
            update_time=now,
            remark='若依官网地址',
        ),
        SysMenu(
            menu_id=100,
            menu_name='用户管理',
            parent_id=1,
            order_num=1,
            path='user',
            component='system.user',
            query=None,
            route_name='',
            is_frame=1,
            is_cache=0,
            menu_type='C',
            visible='0',
            status='0',
            perms='system:user:list',
            icon='antd-user',
            create_by='system',
            create_time=now,
            update_by='system',
            update_time=now,
            remark='用户管理菜单',
        ),
        SysMenu(
            menu_id=101,
            menu_name='角色管理',
            parent_id=1,
            order_num=2,
            path='role',
            component='system.role',
            query=None,
            route_name='',
            is_frame=1,
            is_cache=0,
            menu_type='C',
            visible='0',
            status='0',
            perms='system:role:list',
            icon='antd-team',
            create_by='system',
            create_time=now,
            update_by='system',
            update_time=now,
            remark='角色管理菜单',
        ),
        SysMenu(
            menu_id=102,
            menu_name='菜单管理',
            parent_id=1,
            order_num=3,
            path='menu',
            component='system.menu',
            query=None,
            route_name='',
            is_frame=1,
            is_cache=0,
            menu_type='C',
            visible='0',
            status='0',
            perms='system:menu:list',
            icon='antd-app-store-add',
            create_by='system',
            create_time=now,
            update_by='system',
            update_time=now,
            remark='菜单管理菜单',
        ),
        SysMenu(
            menu_id=103,
            menu_name='部门管理',
            parent_id=1,
            order_num=4,
            path='dept',
            component='system.dept',
            query=None,
            route_name='',
            is_frame=1,
            is_cache=0,
            menu_type='C',
            visible='0',
            status='0',
            perms='system:dept:list',
            icon='antd-cluster',
            create_by='system',
            create_time=now,
            update_by='system',
            update_time=now,
            remark='部门管理菜单',
        ),
        SysMenu(
            menu_id=104,
            menu_name='岗位管理',
            parent_id=1,
            order_num=5,
            path='post',
            component='system.post',
            query=None,
            route_name='',
            is_frame=1,
            is_cache=0,
            menu_type='C',
            visible='0',
            status='0',
            perms='system:post:list',
            icon='antd-idcard',
            create_by='system',
            create_time=now,
            update_by='system',
            update_time=now,
            remark='岗位管理菜单',
        ),
        SysMenu(
            menu_id=105,
            menu_name='字典管理',
            parent_id=1,
            order_num=6,
            path='dict',
            component='system.dict',
            query=None,
            route_name='',
            is_frame=1,
            is_cache=0,
            menu_type='C',
            visible='0',
            status='0',
            perms='system:dict:list',
            icon='antd-read',
            create_by='system',
            create_time=now,
            update_by='system',
            update_time=now,
            remark='字典管理菜单',
        ),
        SysMenu(
            menu_id=106,
            menu_name='参数设置',
            parent_id=1,
            order_num=7,
            path='config',
            component='system.config',
            query=None,
            route_name='',
            is_frame=1,
            is_cache=0,
            menu_type='C',
            visible='0',
            status='0',
            perms='system:config:list',
            icon='antd-calculator',
            create_by='system',
            create_time=now,
            update_by='system',
            update_time=now,
            remark='参数设置菜单',
        ),
        SysMenu(
            menu_id=107,
            menu_name='通知公告',
            parent_id=1,
            order_num=8,
            path='notice',
            component='system.notice',
            query=None,
            route_name='',
            is_frame=1,
            is_cache=0,
            menu_type='C',
            visible='0',
            status='0',
            perms='system:notice:list',
            icon='antd-notification',
            create_by='system',
            create_time=now,
            update_by='system',
            update_time=now,
            remark='通知公告菜单',
        ),
        SysMenu(
            menu_id=108,
            menu_name='日志管理',
            parent_id=1,
            order_num=9,
            path='log',
            component=None,
            query=None,
            route_name='',
            is_frame=1,
            is_cache=0,
            menu_type='M',
            visible='0',
            status='0',
            perms='',
            icon='antd-bug',
            create_by='system',
            create_time=now,
            update_by='system',
            update_time=now,
            remark='日志管理目录',
        ),
        SysMenu(
            menu_id=500,
            menu_name='操作日志',
            parent_id=108,
            order_num=1,
            path='operlog',
            component='monitor.operlog',
            query=None,
            route_name='',
            is_frame=1,
            is_cache=0,
            menu_type='C',
            visible='0',
            status='0',
            perms='monitor:operlog:list',
            icon='antd-clear',
            create_by='system',
            create_time=now,
            update_by='system',
            update_time=now,
            remark='操作日志菜单',
        ),
        SysMenu(
            menu_id=501,
            menu_name='登录日志',
            parent_id=108,
            order_num=2,
            path='logininfor',
            component='monitor.logininfor',
            query=None,
            route_name='',
            is_frame=1,
            is_cache=0,
            menu_type='C',
            visible='0',
            status='0',
            perms='monitor:logininfor:list',
            icon='antd-control',
            create_by='system',
            create_time=now,
            update_by='system',
            update_time=now,
            remark='登录日志菜单',
        ),
        SysMenu(
            menu_id=109,
            menu_name='在线用户',
            parent_id=2,
            order_num=1,
            path='online',
            component='monitor.online',
            query=None,
            route_name='',
            is_frame=1,
            is_cache=0,
            menu_type='C',
            visible='0',
            status='0',
            perms='monitor:online:list',
            icon='antd-desktop',
            create_by='system',
            create_time=now,
            update_by='system',
            update_time=now,
            remark='在线用户菜单',
        ),
        SysMenu(
            menu_id=110,
            menu_name='定时任务',
            parent_id=2,
            order_num=2,
            path='job',
            component='monitor.job',
            query=None,
            route_name='',
            is_frame=1,
            is_cache=0,
            menu_type='C',
            visible='0',
            status='0',
            perms='monitor:job:list',
            icon='antd-deployment-unit',
            create_by='system',
            create_time=now,
            update_by='system',
            update_time=now,
            remark='定时任务菜单',
        ),
        SysMenu(
            menu_id=111,
            menu_name='数据监控',
            parent_id=2,
            order_num=3,
            path='druid',
            component='monitor.druid',
            query=None,
            route_name='',
            is_frame=1,
            is_cache=0,
            menu_type='C',
            visible='0',
            status='0',
            perms='monitor:druid:list',
            icon='antd-database',
            create_by='system',
            create_time=now,
            update_by='system',
            update_time=now,
            remark='数据监控菜单',
        ),
        SysMenu(
            menu_id=112,
            menu_name='服务监控',
            parent_id=2,
            order_num=4,
            path='server',
            component='monitor.server',
            query=None,
            route_name='',
            is_frame=1,
            is_cache=0,
            menu_type='C',
            visible='0',
            status='0',
            perms='monitor:server:list',
            icon='antd-cloud-server',
            create_by='system',
            create_time=now,
            update_by='system',
            update_time=now,
            remark='服务监控菜单',
        ),
        SysMenu(
            menu_id=113,
            menu_name='缓存监控',
            parent_id=2,
            order_num=5,
            path='cache',
            component='monitor.cache.control',
            query=None,
            route_name='',
            is_frame=1,
            is_cache=0,
            menu_type='C',
            visible='0',
            status='0',
            perms='monitor:cache:list',
            icon='antd-cloud-sync',
            create_by='system',
            create_time=now,
            update_by='system',
            update_time=now,
            remark='缓存监控菜单',
        ),
        SysMenu(
            menu_id=114,
            menu_name='缓存列表',
            parent_id=2,
            order_num=6,
            path='cacheList',
            component='monitor.cache.list',
            query=None,
            route_name='',
            is_frame=1,
            is_cache=0,
            menu_type='C',
            visible='0',
            status='0',
            perms='monitor:cache:list',
            icon='antd-table',
            create_by='system',
            create_time=now,
            update_by='system',
            update_time=now,
            remark='缓存列表菜单',
        ),
        SysMenu(
            menu_id=115,
            menu_name='表单构建',
            parent_id=3,
            order_num=1,
            path='build',
            component='tool.build',
            query=None,
            route_name='',
            is_frame=1,
            is_cache=0,
            menu_type='C',
            visible='0',
            status='0',
            perms='tool:build:list',
            icon='antd-build',
            create_by='system',
            create_time=now,
            update_by='system',
            update_time=now,
            remark='表单构建菜单',
        ),
        SysMenu(
            menu_id=116,
            menu_name='代码生成',
            parent_id=3,
            order_num=2,
            path='gen',
            component='tool.gen',
            query=None,
            route_name='',
            is_frame=1,
            is_cache=0,
            menu_type='C',
            visible='0',
            status='0',
            perms='tool:gen:list',
            icon='antd-console-sql',
            create_by='system',
            create_time=now,
            update_by='system',
            update_time=now,
            remark='代码生成菜单',
        ),
        SysMenu(
            menu_id=117,
            menu_name='系统接口',
            parent_id=3,
            order_num=3,
            path='swagger',
            component='tool.swagger',
            query=None,
            route_name='',
            is_frame=1,
            is_cache=0,
            menu_type='C',
            visible='0',
            status='0',
            perms='tool:swagger:list',
            icon='antd-api',
            create_by='system',
            create_time=now,
            update_by='system',
            update_time=now,
            remark='系统接口菜单',
        ),
    ]
    session.add_all(menus)
    await session.commit()


async def remove_normal_user_menu(session: AsyncSession):
    await session.execute(
        text(
            "DELETE FROM sys_func_menu WHERE menu_name = '普通用户管理' "
            "OR parent_id IN (SELECT menu_id FROM (SELECT menu_id FROM sys_func_menu WHERE menu_name = '普通用户管理') AS t)"
        )
    )
    await session.commit()


async def ensure_auth_manage_menu(session: AsyncSession):
    auth_menu = (
        (
            await session.execute(
                select(SysMenu).where(SysMenu.menu_name == '授权管理', SysMenu.menu_type == 'C').distinct()
            )
        )
        .scalars()
        .first()
    )
    if not auth_menu:
        auth_menu = SysMenu(
            menu_name='授权管理',
            parent_id=1,
            order_num=10,
            path='auth-manage',
            component='system.auth_manage',
            is_frame=1,
            is_cache=0,
            menu_type='C',
            visible='0',
            status='0',
            perms='system:auth:list',
            icon='antd-safety-certificate',
            create_by='admin',
            create_time=datetime.now(),
            update_by='admin',
            update_time=datetime.now(),
        )
        session.add(auth_menu)
        await session.flush()

    auth_edit_btn = (
        (
            await session.execute(
                select(SysMenu).where(SysMenu.menu_type == 'F', SysMenu.perms == 'system:auth:edit').distinct()
            )
        )
        .scalars()
        .first()
    )
    if auth_edit_btn:
        auth_edit_btn.parent_id = auth_menu.menu_id
    else:
        session.add(
            SysMenu(
                menu_name='授权修改',
                parent_id=auth_menu.menu_id,
                order_num=0,
                path='',
                component=None,
                is_frame=1,
                is_cache=0,
                menu_type='F',
                visible='0',
                status='0',
                perms='system:auth:edit',
                icon='#',
                create_by='admin',
                create_time=datetime.now(),
                update_by='admin',
                update_time=datetime.now(),
            )
        )
    await session.commit()


# ── 通用菜单引导辅助函数 ──

async def _ensure_menu_item(
    session: AsyncSession,
    *,
    parent_id: int,
    name: str,
    order_num: int,
    path: str,
    component: Optional[str],
    perms: str,
    icon: str,
    remark: str = "",
    menu_type: str = "C",
    visible: str = "0",
) -> SysMenu:
    """创建或更新 sys_menu 记录，返回 menu 对象。
    若已存在同名同类型记录则更新字段；若是重复行则保留首条删除其余。
    """
    assert menu_type in ("M", "C"), f"menu_type must be M or C, got {menu_type}"

    existing_list = (
        (await session.execute(
            select(SysMenu).where(SysMenu.menu_name == name, SysMenu.menu_type == menu_type).distinct()
        ))
        .scalars()
        .all()
    )
    # 防御：如果存在多条同名同类型记录，保留第一条，删除其余
    if len(existing_list) > 1:
        for dup in existing_list[1:]:
            await session.delete(dup)
        await session.flush()

    menu: SysMenu
    if not existing_list:
        menu = SysMenu(
            menu_name=name,
            parent_id=parent_id,
            order_num=order_num,
            path=path,
            component=component,
            query=None,
            route_name="",
            is_frame=1,
            is_cache=0,
            menu_type=menu_type,
            visible=visible,
            status="0",
            perms=perms,
            icon=icon,
            create_by="admin",
            create_time=datetime.now(),
            update_by="admin",
            update_time=datetime.now(),
            remark=remark,
        )
        session.add(menu)
        await session.flush()
    else:
        menu = existing_list[0]
        menu.parent_id = parent_id
        menu.order_num = order_num
        menu.menu_type = menu_type
        menu.path = path
        menu.component = component
        menu.perms = perms
        menu.query = None
        menu.route_name = ""
        menu.is_frame = 1
        menu.is_cache = 0
        menu.visible = visible
        menu.status = "0"
        menu.remark = remark
        if not menu.icon or menu.icon == "#":
            menu.icon = icon
    return menu


async def _ensure_buttons(
    session: AsyncSession,
    parent_id: int,
    button_defs: List[Tuple[str, str, int]],
) -> None:
    """批量创建或更新按钮权限菜单（menu_type='F'）。
    一次查询该父菜单下所有已有按钮，避免 N 次 DB 往返。
    """
    if not button_defs:
        return
    perms_set = {p for _, p, _ in button_defs}
    # 批量查出该父菜单下已有按钮
    existing_btns = {
        b.perms: b
        for b in (await session.execute(
            select(SysMenu).where(
                SysMenu.perms.in_(list(perms_set)), SysMenu.menu_type == "F"
            )
        )).scalars().all()
    }
    for btn_name, btn_perm, order_num in button_defs:
        btn = existing_btns.get(btn_perm)
        if btn:
            btn.parent_id = parent_id
            btn.order_num = order_num
        else:
            session.add(
                SysMenu(
                    menu_name=btn_name,
                    parent_id=parent_id,
                    order_num=order_num,
                    path="",
                    component=None,
                    query=None,
                    route_name="",
                    is_frame=1,
                    is_cache=0,
                    menu_type="F",
                    visible="0",
                    status="0",
                    perms=btn_perm,
                    icon="#",
                    create_by="admin",
                    create_time=datetime.now(),
                    update_by="admin",
                    update_time=datetime.now(),
                )
            )


async def ensure_feature_manage_with_dict_support_menu(session: AsyncSession):
    # ── 1. 确保 "功能管理" 父菜单存在 ──
    feature_menu = (
        (await session.execute(
            select(SysMenu).where(SysMenu.menu_name == "功能管理", SysMenu.menu_type == "M").distinct()
        ))
        .scalars()
        .first()
    )
    if not feature_menu:
        feature_menu = SysMenu(
            menu_name="功能管理", parent_id=0, order_num=5, path="feature",
            component=None, query=None, route_name="", is_frame=1, is_cache=0,
            menu_type="M", visible="0", status="0", perms="", icon="antd-app-store",
            create_by="admin", create_time=datetime.now(),
            update_by="admin", update_time=datetime.now(),
            remark="功能管理目录",
        )
        session.add(feature_menu)
        await session.flush()
    else:
        feature_menu.parent_id = 0
        feature_menu.order_num = 5
        feature_menu.menu_type = "M"
        if not feature_menu.path:
            feature_menu.path = "feature"
        if not feature_menu.icon or feature_menu.icon == "#":
            feature_menu.icon = "antd-app-store"

    # ── 2. 从 MENU registry 批量创建/更新业务菜单 ──
    # 默认挂到 "功能管理"；白名单中的条目可挂到其它已存在的父菜单（如「收集管理」
    # 挂到「SC数据报表」下）。父菜单按名称解析，解析不到时回退到 "功能管理"。
    extra_parent_names = ("SC数据报表",)
    parent_menu_cache: Dict[str, SysMenu] = {"功能管理": feature_menu}

    async def resolve_parent(parent_name: str):
        if parent_name in parent_menu_cache:
            return parent_menu_cache[parent_name]
        row = (
            (await session.execute(
                select(SysMenu).where(
                    SysMenu.menu_name == parent_name, SysMenu.menu_type == "C"
                ).distinct()
            ))
            .scalars()
            .first()
        )
        if row is not None:
            parent_menu_cache[parent_name] = row
        return row

    registry_menu_map: Dict[str, SysMenu] = {}
    for entry in MENU:
        parent_name = entry.get("parent_menu_name") or "功能管理"
        if parent_name != "功能管理" and parent_name not in extra_parent_names:
            continue
        parent_menu = await resolve_parent(parent_name) or feature_menu
        if parent_menu is None:
            continue
        if entry.get("parent_menu_name") not in (None, "", "功能管理"):
            # 该条目挂到非默认父菜单，不参与「集团业务」等按名称查找的逻辑
            pass
        name = entry["menu_name"]
        menu_type = "M" if entry["component"] is None else "C"
        menu = await _ensure_menu_item(
            session,
            parent_id=parent_menu.menu_id,
            name=name,
            order_num=entry["order_num"],
            path=entry["path"],
            component=entry["component"],
            perms=entry["perms"],
            icon=entry["icon"],
            remark=entry.get("remark", ""),
            menu_type=menu_type,
            visible=str(entry.get("visible", "0")),
        )
        registry_menu_map[name] = menu

        # 创建按钮（显式定义或从 perms 自动派生标准 CRUD）
        button_defs = _resolve_button_defs(entry)
        if button_defs:
            await _ensure_buttons(session, menu.menu_id, button_defs)

    # ── 3. 集团业务子菜单（不在 MENU registry 中，因为它是目录型菜单下的子项） ──
    group_business_menu = registry_menu_map.get("集团业务")
    if group_business_menu:
        # 业务明细
        await _ensure_menu_item(
            session, parent_id=group_business_menu.menu_id,
            name="业务明细", order_num=1, path="business/group",
            component="feature.group_business.detail", perms="system:jk_jkyw:list",
            icon="antd-table", remark="集团业务明细菜单",
        )
        # 收入地图
        await _ensure_menu_item(
            session, parent_id=group_business_menu.menu_id,
            name="收入地图", order_num=2, path="business/group/map",
            component="feature.group_business.map", perms="system:jk_jkyw:list",
            icon="antd-heat-map", remark="集团业务收入地图菜单",
        )

    await session.commit()

    # ── 4. "流程管理"（父菜单为"系统管理"） ──
    system_manage_menu = (
        (await session.execute(
            select(SysMenu).where(SysMenu.menu_name == "系统管理", SysMenu.menu_type == "M").distinct()
        )).scalars().first()
    )
    sys_parent_id = system_manage_menu.menu_id if system_manage_menu else 0
    wf_menu = await _ensure_menu_item(
        session, parent_id=sys_parent_id, name="流程管理", order_num=9,
        path="workflow", component="system.workflow", perms="workflow:definition:list",
        icon="antd-deployment-unit", remark="流程管理菜单",
    )
    await _ensure_buttons(session, wf_menu.menu_id, [
        ("流程新增", "workflow:definition:add", 0),
        ("流程修改", "workflow:definition:edit", 1),
        ("流程删除", "workflow:definition:remove", 2),
        ("流程查询", "workflow:definition:query", 3),
    ])

    await session.commit()


async def ensure_waf_tool_menu(session: AsyncSession):
    tool_menu = (
        (
            await session.execute(
                select(SysMenu).where(SysMenu.menu_name == '系统工具', SysMenu.menu_type == 'M').distinct()
            )
        )
        .scalars()
        .first()
    )

    if not tool_menu:
        tool_menu = SysMenu(
            menu_name='系统工具',
            parent_id=0,
            order_num=3,
            path='tool',
            component=None,
            query=None,
            route_name='',
            is_frame=1,
            is_cache=0,
            menu_type='M',
            visible='0',
            status='0',
            perms='',
            icon='antd-repair',
            create_by='admin',
            create_time=datetime.now(),
            update_by='admin',
            update_time=datetime.now(),
            remark='系统工具目录',
        )
        session.add(tool_menu)
        await session.flush()
    else:
        tool_menu.parent_id = 0
        tool_menu.order_num = 3
        tool_menu.menu_type = 'M'
        if not tool_menu.path:
            tool_menu.path = 'tool'
        if not tool_menu.icon or tool_menu.icon == '#':
            tool_menu.icon = 'antd-repair'

    waf_menu = (
        (
            await session.execute(
                select(SysMenu).where(SysMenu.perms == 'tool:waf:list', SysMenu.menu_type == 'C').distinct()
            )
        )
        .scalars()
        .first()
    )

    if not waf_menu:
        waf_menu = (
            (
                await session.execute(
                    select(SysMenu).where(SysMenu.menu_name == '雷池WAF', SysMenu.menu_type == 'C').distinct()
                )
            )
            .scalars()
            .first()
        )

    if not waf_menu:
        session.add(
            SysMenu(
                menu_name='雷池WAF',
                parent_id=tool_menu.menu_id,
                order_num=4,
                path='waf',
                component='tool.waf',
                query=None,
                route_name='',
                is_frame=1,
                is_cache=0,
                menu_type='C',
                visible='0',
                status='0',
                perms='tool:waf:list',
                icon='antd-security-scan',
                create_by='admin',
                create_time=datetime.now(),
                update_by='admin',
                update_time=datetime.now(),
                remark='雷池WAF菜单',
            )
        )
    else:
        waf_menu.parent_id = tool_menu.menu_id
        waf_menu.order_num = 4
        waf_menu.path = 'waf'
        waf_menu.component = 'tool.waf'
        waf_menu.menu_type = 'C'
        waf_menu.visible = '0'
        waf_menu.status = '0'
        waf_menu.perms = 'tool:waf:list'
        if not waf_menu.icon or waf_menu.icon == '#':
            waf_menu.icon = 'antd-security-scan'

    await session.commit()


STANDARD_BUTTON_PERMS = [
    ('system:user:list', [
        ('system:user:add', '用户新增'),
        ('system:user:edit', '用户修改'),
        ('system:user:remove', '用户删除'),
        ('system:user:export', '用户导出'),
        ('system:user:import', '用户导入'),
        ('system:user:resetPwd', '重置密码'),
    ]),
    ('system:role:list', [
        ('system:role:add', '角色新增'),
        ('system:role:edit', '角色修改'),
        ('system:role:remove', '角色删除'),
        ('system:role:export', '角色导出'),
    ]),
    ('system:menu:list', [
        ('system:menu:add', '菜单新增'),
        ('system:menu:edit', '菜单修改'),
        ('system:menu:remove', '菜单删除'),
    ]),
    ('system:dept:list', [
        ('system:dept:add', '部门新增'),
        ('system:dept:edit', '部门修改'),
        ('system:dept:remove', '部门删除'),
    ]),
    ('system:post:list', [
        ('system:post:add', '岗位新增'),
        ('system:post:edit', '岗位修改'),
        ('system:post:remove', '岗位删除'),
        ('system:post:export', '岗位导出'),
    ]),
    ('system:dict:list', [
        ('system:dict:add', '字典新增'),
        ('system:dict:edit', '字典修改'),
        ('system:dict:remove', '字典删除'),
        ('system:dict:export', '字典导出'),
    ]),
    ('system:config:list', [
        ('system:config:add', '参数新增'),
        ('system:config:edit', '参数修改'),
        ('system:config:remove', '参数删除'),
        ('system:config:export', '参数导出'),
    ]),
    ('system:notice:list', [
        ('system:notice:add', '公告新增'),
        ('system:notice:edit', '公告修改'),
        ('system:notice:remove', '公告删除'),
    ]),
    ('monitor:operlog:list', [
        ('monitor:operlog:export', '操作日志导出'),
        ('monitor:operlog:remove', '操作日志删除'),
    ]),
    ('monitor:logininfor:list', [
        ('monitor:logininfor:export', '登录日志导出'),
        ('monitor:logininfor:remove', '登录日志删除'),
        ('monitor:logininfor:unlock', '账户解锁'),
    ]),
    # ── SC 市场部 基础设施页面按钮（独立 perms，不与系统 Tab 共享菜单项）──
    ('system:permission_management:list', [
        ('system:permission_management:query', '权限查询'),
        ('system:permission_management:add', '权限新增'),
        ('system:permission_management:edit', '权限修改'),
        ('system:permission_management:remove', '权限删除'),
    ]),
    ('system:organization_management:list', [
        ('system:organization_management:query', '组织查询'),
        ('system:organization_management:add', '组织新增'),
        ('system:organization_management:edit', '组织修改'),
        ('system:organization_management:remove', '组织删除'),
    ]),
]


async def ensure_standard_button_menus(session: AsyncSession):
    now = datetime.now()
    # 查找 "功能管理" 作为新创建菜单的默认父节点
    feature_mgmt = (
        (await session.execute(
            select(SysMenu).where(SysMenu.menu_name == '功能管理', SysMenu.menu_type == 'M').distinct()
        ))
        .scalars()
        .first()
    )
    for parent_perm, buttons in STANDARD_BUTTON_PERMS:
        parent = (
            (await session.execute(
                select(SysMenu).where(SysMenu.perms == parent_perm, SysMenu.menu_type == 'C').distinct()
            ))
            .scalars()
            .first()
        )
        if not parent:
            # ── 父菜单不存在时自动创建 C 类型菜单项，挂到 "功能管理" 下 ──
            # WHY: SC Tab 的独立 perms（如 system:permission_management:list）没有
            #      对应的 MENU registry 条目，需要在此处按需创建。
            if feature_mgmt is None:
                continue
            perm_suffix = parent_perm.split(':')[-1] if ':' in parent_perm else parent_perm
            menu_name = parent_perm.replace(':', ' ').replace('_', ' ').title()
            parent = SysMenu(
                menu_name=menu_name,
                parent_id=int(feature_mgmt.menu_id),
                order_num=99,
                path='',
                component=None,
                is_frame=1,
                is_cache=0,
                menu_type='C',
                visible='0',
                status='0',
                perms=parent_perm,
                icon='#',
                create_by='system',
                create_time=now,
                update_by='system',
                update_time=now,
            )
            session.add(parent)
            await session.flush()
        parent_id = int(parent.menu_id)
        for order, (btn_perm, btn_name) in enumerate(buttons):
            existing = (
                (await session.execute(
                    select(SysMenu).where(SysMenu.perms == btn_perm, SysMenu.menu_type == 'F').distinct()
                ))
                .scalars()
                .first()
            )
            if existing:
                if existing.parent_id != parent_id:
                    existing.parent_id = parent_id
                continue
            session.add(
                SysMenu(
                    menu_name=btn_name,
                    parent_id=parent_id,
                    order_num=order,
                    path='',
                    component=None,
                    is_frame=1,
                    is_cache=0,
                    menu_type='F',
                    visible='0',
                    status='0',
                    perms=btn_perm,
                    icon='#',
                    create_by='system',
                    create_time=now,
                    update_by='system',
                    update_time=now,
                )
            )
    await session.commit()


async def ensure_sync_role_menu_grants(session: AsyncSession) -> int:
    """根据 menu_registry MENU 中的 identity_grants 配置，将菜单+按钮授权同步到 sys_role_menu 表。

    每次 Dash 后端启动时自动执行。新增业务模块只需在 menu_registry.py 的 MENU 列表
    中添加一条记录（含 identity_grants），无需手动操作数据库。
    """
    # identity_grants 中的逻辑名 → sys_admin_role.role_key 的映射
    identity_key_map: dict[str, str] = {
        'super_admin': 'admin',
        'system_admin': 'system_admin',
        'customer_admin': 'customer_admin',
        'cloud_network_admin': 'cloud_network_admin',
        'market_admin': 'market_admin',
        'market_specialty_admin': 'market_specialty_admin',
        'inverted_triangle_admin': 'inverted_triangle_admin',
    }

    # 收集所有需要默认授权的角色 role_key
    all_grant_keys: set[str] = set()
    for entry in MENU:
        for key in entry.get('identity_grants', []):
            all_grant_keys.add(identity_key_map.get(key, key))
    if not all_grant_keys:
        return 0

    # 查询角色 ID
    role_rows = (
        (await session.execute(
            select(SysAdminRole.role_id, SysAdminRole.role_key).where(
                SysAdminRole.role_key.in_(list(all_grant_keys))
            )
        )).all()
    )
    role_key_to_id: dict[str, int] = {rk: rid for rid, rk in role_rows}
    role_ids = list(role_key_to_id.values())
    if not role_ids:
        return 0

    # 只查相关角色的已有授权（避免全表扫描）
    all_existing = (
        (await session.execute(
            select(SysRoleMenu.role_id, SysRoleMenu.menu_id).where(
                SysRoleMenu.role_id.in_(role_ids)
            )
        )).all()
    )
    existing_pairs = {(rid, mid) for rid, mid in all_existing}

    patched = 0
    for entry in MENU:
        grant_keys = entry.get('identity_grants', [])
        if not grant_keys:
            continue

        # 查菜单 + 按钮的 menu_id（按名称，避免依赖自增 ID）
        button_names = [b[0] for b in entry.get('button_defs', [])]
        menu_rows = (
            (await session.execute(
                select(SysMenu.menu_id).where(
                    SysMenu.menu_name.in_([entry['menu_name']] + button_names)
                )
            )).scalars().all()
        )

        for grant_key in grant_keys:
            role_id = role_key_to_id.get(identity_key_map.get(grant_key, grant_key))
            if not role_id:
                logger.warning(f'identity_grants 中的 "{grant_key}" 未匹配到角色，跳过菜单 "{entry["menu_name"]}"')
                continue
            for mid in menu_rows:
                if (role_id, mid) not in existing_pairs:
                    session.add(SysRoleMenu(role_id=role_id, menu_id=mid))
                    existing_pairs.add((role_id, mid))
                    patched += 1

    if patched:
        logger.info(f'sys_role_menu 授权同步完成：{patched} 条新授权')
    return patched


# 场景化/取证权限拆分的一次性迁移标记（写在 sys_config，避免每次启动重复补授）
_SPLIT_SCOPE_MIGRATION_KEY = 'sys.migration.scopeFormSplit'

# 迁移映射：老 perms 前缀 → 新 perms 前缀
# WHY: 拆分前「场景化/非场景化」「宣传/办理/违规取证」共用一套接口权限。
# 拆分后新增了独立 perms，若不补授，存量角色会突然丢失数据可见性。
# 这里把每个角色原本拥有的老 perms 对应到新 perms 一并授予，保持行为不变；
# 之后管理员在身份授权页取消勾选即可生效，且不会被启动同步回滚。
_SPLIT_SCOPE_PERM_MAP: Dict[str, List[str]] = {
    'system:sc_ckxs': ['system:sc_non_scenario_ckxs'],
    'system:sc_qjgl': ['system:sc_non_scenario_qjgl'],
    'system:sc_qzsj': [
        'system:sc_qzsj_propaganda',
        'system:sc_qzsj_handling',
        'system:sc_qzsj_violation',
    ],
}


async def ensure_split_scope_permissions_once(session: AsyncSession) -> int:
    """一次性把共享权限复制到拆分出来的新权限上。

    只在首次启动执行；执行后写入 sys_config 标记，后续不再重复，
    以保证管理员在身份授权页取消的勾选不会被重启回滚。
    """
    from module_admin.entity.do.sys_do.config_do import SysConfig

    marker_exists = (
        await session.execute(
            select(SysConfig.config_id).where(
                SysConfig.config_key == _SPLIT_SCOPE_MIGRATION_KEY
            ).limit(1)
        )
    ).first()
    if marker_exists:
        return 0

    # 老 perms → menu_id（sys_menu 存的是 system:sc_ckxs:list 这类完整串，
    # 必须以 base + ":" 前缀匹配，不能用等值）
    old_perms = list(_SPLIT_SCOPE_PERM_MAP.keys())
    old_rows = (
        await session.execute(
            select(SysMenu.perms, SysMenu.menu_id).where(
                or_(*[SysMenu.perms.like(f'{base}:%') for base in old_perms])
            )
        )
    ).all()
    old_perm_to_menu_ids: Dict[str, List[int]] = {}
    for perm, menu_id in old_rows:
        old_perm_to_menu_ids.setdefault(str(perm), []).append(int(menu_id))

    # 新 perms → menu_id（隐藏菜单的 :list 与按钮级权限一并纳入）
    new_rows = (
        await session.execute(
            select(SysMenu.perms, SysMenu.menu_id).where(
                SysMenu.perms.like('system:sc_non_scenario_%')
                | SysMenu.perms.like('system:sc_qzsj_propaganda:%')
                | SysMenu.perms.like('system:sc_qzsj_handling:%')
                | SysMenu.perms.like('system:sc_qzsj_violation:%')
            )
        )
    ).all()
    new_perm_to_menu_ids: Dict[str, List[int]] = {}
    for perm, menu_id in new_rows:
        new_perm_to_menu_ids.setdefault(str(perm), []).append(int(menu_id))

    if not old_perm_to_menu_ids or not new_perm_to_menu_ids:
        logger.warning('场景化/取证权限拆分迁移跳过：未找到对应的菜单权限记录')
        return 0

    existing_pairs = {
        (int(role_id), int(menu_id))
        for role_id, menu_id in (
            await session.execute(select(SysRoleMenu.role_id, SysRoleMenu.menu_id))
        ).all()
    }

    patched = 0
    for old_base, new_bases in _SPLIT_SCOPE_PERM_MAP.items():
        for action in ('list', 'query', 'add', 'edit', 'remove'):
            old_perm = f'{old_base}:{action}'
            old_menu_ids = old_perm_to_menu_ids.get(old_perm) or []
            if not old_menu_ids:
                continue
            role_ids = {
                int(role_id)
                for role_id, menu_id in existing_pairs
                if int(menu_id) in old_menu_ids
            }
            if not role_ids:
                continue
            for new_base in new_bases:
                new_menu_ids = new_perm_to_menu_ids.get(f'{new_base}:{action}') or []
                for role_id in role_ids:
                    for menu_id in new_menu_ids:
                        if (role_id, menu_id) not in existing_pairs:
                            session.add(SysRoleMenu(role_id=role_id, menu_id=menu_id))
                            existing_pairs.add((role_id, menu_id))
                            patched += 1

    session.add(
        SysConfig(
            config_name='迁移标记-场景化与取证权限拆分',
            config_key=_SPLIT_SCOPE_MIGRATION_KEY,
            config_value='1',
            config_type='N',
            create_by='admin',
            create_time=datetime.now(),
            update_by='admin',
            update_time=datetime.now(),
            remark='写入后不再重复补授拆分权限，避免覆盖管理员在身份授权页的取消操作',
        )
    )
    # ── 补偿：:list 后缀归属 ──
    # WHY: query 动作映射到 :list 后缀，而拆分后的 :list 只由隐藏菜单（C）承载。
    # 老数据里 :list 可能与某个 button 共用 menu_id、也可能缺失，导致 role 拿到了
    # :query 却没拿到 :list，权限页「查询权限」会显示为未启用。
    # 这里按 new_base 展开：拥有该 base 任一按钮权限的角色，补授该 base 的 :list 菜单。
    new_list_menu_ids: Dict[str, List[int]] = {}
    for perm, menu_ids in new_perm_to_menu_ids.items():
        if perm.endswith(':list'):
            new_list_menu_ids[perm.rsplit(':', 1)[0]] = menu_ids

    for old_base, new_bases in _SPLIT_SCOPE_PERM_MAP.items():
        for new_base in new_bases:
            list_menu_ids = new_list_menu_ids.get(new_base) or []
            if not list_menu_ids:
                continue
            # 拥有该 new_base 下任一 action 的角色
            holder_roles: set = set()
            for perm, menu_ids in new_perm_to_menu_ids.items():
                if not perm.startswith(f'{new_base}:'):
                    continue
                if perm.endswith(':list'):
                    continue
                for role_id, menu_id in existing_pairs:
                    if int(menu_id) in menu_ids:
                        holder_roles.add(int(role_id))
            for role_id in holder_roles:
                for list_id in list_menu_ids:
                    if (role_id, list_id) not in existing_pairs:
                        session.add(SysRoleMenu(role_id=role_id, menu_id=list_id))
                        existing_pairs.add((role_id, list_id))
                        patched += 1

    if patched:
        logger.info(f'场景化/取证权限拆分迁移完成：补授 {patched} 条角色权限')
    return patched

# 收集管理 Tab 容器化的一次性迁移标记
_COLLECTION_CONTAINER_MIGRATION_KEY = 'sys.migration.collectionPermSplit'


async def ensure_collection_perm_split_once(session: AsyncSession) -> int:
    """把「收集管理」Tab 与三级选项卡的权限彻底分离后，补授存量角色。

    WHY
    ----
    改前：Tab `collection_management` 与 `sc_ljsj_form` 共用 system:sc_ljsj:list，
    同一个 menu_id，禁用蓝军收集会被「共享 perms 保护」拒绝。
    改后：Tab 使用容器键 system:sc_collection_menu:list，蓝军收集由隐藏菜单
    承载 system:sc_ljsj:*。

    风险：菜单 656 的 perms 从 system:sc_ljsj:list 变成容器键后，
    `system:sc_ljsj:list` 就只由新建的隐藏菜单承载。若不给已有角色补授，
    蓝军收集接口（CheckUserInterfaceAuth("system:sc_ljsj:list")）会全部 403。

    做法：凡是原本拥有旧 system:sc_ljsj:* 的角色，按 action 一对一补授到
    新隐藏菜单；写完标记后不再重复，避免覆盖管理员后续的取消操作。
    """
    from module_admin.entity.do.sys_do.config_do import SysConfig

    marker_exists = (
        await session.execute(
            select(SysConfig.config_id).where(
                SysConfig.config_key == _COLLECTION_CONTAINER_MIGRATION_KEY
            ).limit(1)
        )
    ).first()
    if marker_exists:
        return 0

    # 老 perms（system:sc_ljsj:*）→ 现有 menu_id。
    # 必须同时包含 F（按钮）与 C（菜单）记录：
    #   - F: system:sc_ljsj:query/add/edit/remove
    #   - C: system:sc_ljsj:list（隐藏菜单「蓝军收集权限」）
    # 只查 F 会漏掉 :list，导致权限页的「查询权限」显示为未启用，
    # 且 sc_ljsj_form 的 forms 缺 query。
    old_rows = (
        await session.execute(
            select(SysMenu.perms, SysMenu.menu_id).where(
                SysMenu.perms.like('system:sc_ljsj:%'),
            )
        )
    ).all()
    old_perm_to_menu_ids: Dict[str, List[int]] = {}
    for perm, menu_id in old_rows:
        old_perm_to_menu_ids.setdefault(str(perm), []).append(int(menu_id))

    if not old_perm_to_menu_ids:
        logger.warning('收集管理权限拆分迁移跳过：未找到 system:sc_ljsj:* 按钮记录')
        return 0

    existing_pairs = {
        (int(role_id), int(menu_id))
        for role_id, menu_id in (
            await session.execute(select(SysRoleMenu.role_id, SysRoleMenu.menu_id))
        ).all()
    }

    # 老按钮已在本次启动的 _ensure_buttons 中改挂到新隐藏菜单，
    # 但 sys_role_menu 里对应的 (role, menu_id) 关系仍然存在——
    # 因为 menu_id 未变（同一个按钮记录只是换了 parent_id）。
    # 因此这里主要保证「没有这条授权、但角色拥有同 action 其它 sc_ljsj 记录」
    # 的角色不会漏授：按 action 展开检查即可，幂等。
    # query 动作对应 :list 后缀，而 :list 现在只由隐藏菜单（C）承载。
    # 拥有 :query 按钮的角色必须同时拿到 :list 菜单，否则权限页「查询」会显示关闭。
    query_menu_ids = set(old_perm_to_menu_ids.get('system:sc_ljsj:query', []) or [])
    list_menu_ids = set(old_perm_to_menu_ids.get('system:sc_ljsj:list', []) or [])
    extra_pairs: set = set()
    for role_id, menu_id in existing_pairs:
        if int(menu_id) in query_menu_ids:
            for list_id in list_menu_ids:
                extra_pairs.add((int(role_id), int(list_id)))

    patched = 0
    for perm, menu_ids in old_perm_to_menu_ids.items():
        role_ids = {
            int(role_id)
            for role_id, menu_id in existing_pairs
            if int(menu_id) in menu_ids
        }
        for role_id in role_ids:
            for menu_id in menu_ids:
                if (role_id, menu_id) not in existing_pairs:
                    session.add(SysRoleMenu(role_id=role_id, menu_id=menu_id))
                    existing_pairs.add((role_id, menu_id))
                    patched += 1

    for role_id, menu_id in sorted(extra_pairs):
        if (role_id, menu_id) not in existing_pairs:
            session.add(SysRoleMenu(role_id=role_id, menu_id=menu_id))
            existing_pairs.add((role_id, menu_id))
            patched += 1

    session.add(
        SysConfig(
            config_name='迁移标记-收集管理权限拆分',
            config_key=_COLLECTION_CONTAINER_MIGRATION_KEY,
            config_value='1',
            config_type='N',
            create_by='admin',
            create_time=datetime.now(),
            update_by='admin',
            update_time=datetime.now(),
            remark='写入后不再重复补授蓝军收集权限，避免覆盖身份授权页的取消操作',
        )
    )
    if patched:
        logger.info(f'收集管理权限拆分迁移完成：补授 {patched} 条角色权限')
    return patched

# 「倒三角管理员」身份的一次性初始化标记
_INVERTED_TRIANGLE_MIGRATION_KEY = 'sys.migration.invertedTriangleIdentity'


async def ensure_inverted_triangle_identity_once(session: AsyncSession) -> int:
    """创建「倒三角管理员」角色并授予其唯一的业务权限：弃降管理。

    权限范围（与 IDENTITY_PROFILES['inverted_triangle_admin'] 保持一致）：
      - 场景化弃降     system:sc_qjgl:*              （菜单 616 + 按钮 617-620）
      - 非场景化弃降   system:sc_non_scenario_qjgl:* （隐藏菜单 669 + 按钮 670-672）
      - 不含触客蓄水 / 现场办结 / 收集管理。

    注意：不授予 data_reports 的 tab 级 perms（system:sc_ckxs:list），
    sys_auth_service._resolve_enabled_tabs 会用子表单权限兜底把该 Tab 带出来，
    这样不会顺带获得触客蓄水的查询权限。

    这是一次性初始化，写完 sys_config 标记后不再重复，避免覆盖管理员后续的调整。
    """
    from module_admin.entity.do.sys_do.config_do import SysConfig

    marker_exists = (
        await session.execute(
            select(SysConfig.config_id).where(
                SysConfig.config_key == _INVERTED_TRIANGLE_MIGRATION_KEY
            ).limit(1)
        )
    ).first()
    if marker_exists:
        return 0

    role_key = 'inverted_triangle_admin'
    role = (
        await session.execute(
            select(SysAdminRole).where(SysAdminRole.role_key == role_key).limit(1)
        )
    ).scalars().first()
    if role is None:
        role = SysAdminRole(
            role_name='倒三角管理员',
            role_key=role_key,
            role_sort=9,
            data_scope='1',
            menu_check_strictly=1,
            dept_check_strictly=1,
            status='0',
            del_flag='0',
            create_by='admin',
            create_time=datetime.now(),
            update_by='admin',
            update_time=datetime.now(),
            remark='仅可操作数据报表下的场景化/非场景化弃降管理',
        )
        session.add(role)
        await session.flush()

    # 需要的 perms（含 list/query/add/edit/remove 五个动作）
    target_perms = [
        f'system:sc_qjgl:{suffix}' for suffix in ('list', 'query', 'add', 'edit', 'remove')
    ] + [
        f'system:sc_non_scenario_qjgl:{suffix}'
        for suffix in ('list', 'query', 'add', 'edit', 'remove')
    ]

    perm_rows = (
        await session.execute(
            select(SysMenu.perms, SysMenu.menu_id).where(SysMenu.perms.in_(target_perms))
        )
    ).all()
    leaf_menu_ids = {int(menu_id) for _perm, menu_id in perm_rows}
    if not leaf_menu_ids:
        logger.warning('倒三角管理员初始化跳过：未找到弃降管理相关菜单记录')
        return 0

    all_menus = (
        await session.execute(select(SysMenu))
    ).scalars().all()
    menu_by_id = {int(m.menu_id): m for m in all_menus}

    def collect_ancestors(mid: int) -> set:
        """收集祖先菜单，但只收目录型（menu_type='M'）。

        WHY: 祖先里可能有 C 型菜单带业务 perms。例如「非场景化弃降管理」(669)
        的父是「SC数据报表」(611)，而 611 的 perms 是 system:sc_ckxs:list——
        一并授权等于把触客蓄水的查询权限送出去了，违反「只能操作弃降管理」。
        目录型（M）的 perms 为空，不会引入额外权限。
        """
        result: set = set()
        current = menu_by_id.get(mid)
        visited: set = set()
        while current and current.parent_id and int(current.parent_id) not in visited:
            pid = int(current.parent_id)
            visited.add(pid)
            parent = menu_by_id.get(pid)
            if parent is not None and str(getattr(parent, 'menu_type', '')) == 'M':
                result.add(pid)
            current = parent
        return result

    target_menu_ids = set(leaf_menu_ids)
    for mid in leaf_menu_ids:
        target_menu_ids.update(collect_ancestors(mid))

    existing_pairs = {
        (int(role_id), int(menu_id))
        for role_id, menu_id in (
            await session.execute(
                select(SysRoleMenu.role_id, SysRoleMenu.menu_id).where(
                    SysRoleMenu.role_id == role.role_id
                )
            )
        ).all()
    }

    patched = 0
    for menu_id in sorted(target_menu_ids):
        if (int(role.role_id), menu_id) not in existing_pairs:
            session.add(SysRoleMenu(role_id=role.role_id, menu_id=menu_id))
            existing_pairs.add((int(role.role_id), menu_id))
            patched += 1

    # 昵称映射：让登录用户能按昵称被识别为该身份
    nickname_key = 'sys.auth.identityNicknameMap'
    nickname_config = (
        await session.execute(
            select(SysConfig).where(SysConfig.config_key == nickname_key).limit(1)
        )
    ).scalars().first()
    if nickname_config is not None:
        try:
            mapping = json.loads(str(nickname_config.config_value or '{}') or '{}')
        except Exception:
            mapping = {}
        if not isinstance(mapping, dict):
            mapping = {}
        if 'inverted_triangle_admin' not in mapping:
            mapping['inverted_triangle_admin'] = ['倒三角管理员']
            nickname_config.config_value = json.dumps(
                mapping, ensure_ascii=False, separators=(',', ':')
            )
            nickname_config.update_by = 'admin'
            nickname_config.update_time = datetime.now()

    session.add(
        SysConfig(
            config_name='迁移标记-倒三角管理员身份',
            config_key=_INVERTED_TRIANGLE_MIGRATION_KEY,
            config_value='1',
            config_type='N',
            create_by='admin',
            create_time=datetime.now(),
            update_by='admin',
            update_time=datetime.now(),
            remark='写入后不再重复初始化该角色与授权，避免覆盖后续手工调整',
        )
    )
    logger.info(
        f'倒三角管理员初始化完成：role_id={role.role_id}，补授 {patched} 条菜单权限'
    )
    return patched
