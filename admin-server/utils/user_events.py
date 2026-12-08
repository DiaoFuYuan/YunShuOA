"""
用户变更事件总线

设计意图（WHY）：
- 业务表冗余存储了用户姓名/电话/部门，用户信息变更后需同步更新这些冗余字段
- 使用事件驱动解耦：UserService 只负责发事件，各业务模块自行订阅处理
- 新增业务表无需修改 UserService，只需在对应模块中注册一个 handler 即可
"""
from __future__ import annotations

from dataclasses import dataclass
from typing import Callable, Coroutine, Any, List

from sqlalchemy.ext.asyncio import AsyncSession


@dataclass
class UserChangedEvent:
    """用户信息变更事件，携带变更前后信息供各业务模块自行决定更新策略"""

    user_id: int
    # 变更前信息（用于旧值匹配）
    old_display_name: str | None
    old_phone: str | None
    # 变更后信息（用于写入新值）
    new_display_name: str | None
    new_phone: str | None
    # 变更标记
    name_changed: bool = False
    phone_changed: bool = False
    dept_changed: bool = False
    # 部门快照（仅 jk_sjxs 需要，dept_changed 时由 UserService 预填）
    dept_l1: str | None = None
    dept_l2: str | None = None
    dept_l3: str | None = None
    dept_l4: str | None = None


# 事件处理器签名: async (AsyncSession, UserChangedEvent) -> None
_Handler = Callable[[AsyncSession, UserChangedEvent], Coroutine[Any, Any, None]]
_subscribers: List[_Handler] = []


def on_user_changed(handler: _Handler) -> _Handler:
    """
    装饰器：注册为用户变更事件监听器

    用法：
        @on_user_changed
        async def _sync_my_table(db: AsyncSession, event: UserChangedEvent):
            ...
    """
    _subscribers.append(handler)
    return handler


async def fire_user_changed(db: AsyncSession, event: UserChangedEvent) -> None:
    """
    触发用户变更事件，通知所有订阅者

    由 UserService.edit_user_services 在同一数据库事务中调用
    """
    for handler in _subscribers:
        await handler(db, event)
