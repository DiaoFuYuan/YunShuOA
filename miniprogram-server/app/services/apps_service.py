from fastapi import HTTPException
from sqlalchemy import inspect, text
from sqlalchemy.orm import Session

from ..models.user import User

CATEGORY_ICONS = {
    "0": "https://cdn.jsdelivr.net/npm/@fortawesome/fontawesome-free@6.5.1/svgs/solid/shop.svg",
    "1": "https://cdn.jsdelivr.net/npm/@fortawesome/fontawesome-free@6.5.1/svgs/solid/users-gear.svg",
    "2": "https://cdn.jsdelivr.net/npm/@fortawesome/fontawesome-free@6.5.1/svgs/solid/cloud.svg",
    "3": "https://cdn.jsdelivr.net/npm/@fortawesome/fontawesome-free@6.5.1/svgs/solid/network-wired.svg",
}


def get_user_app_list(db: Session, current_user: User | None) -> dict:
    """获取当前用户的应用列表。

    未登录时：仅查 sys_app，所有应用 authorized=false（只展示入口，不鉴权访问）。
    已登录时：查 sys_app + sys_app_permission，根据 permission.status 判断 authorized。

    - sys_app       控制入口是否展示
    - sys_app_permission 控制登录用户是否可访问（status='0' 启用）
    """
    if db.bind is None:
        return {"categories": [], "appsByCategory": {}}
    inspector = inspect(db.bind)
    if not inspector.has_table("sys_app"):
        return {"categories": [], "appsByCategory": {}}

    apps = (
        db.execute(
            text(
                """
            SELECT app_id, app_name, category_id, category_name, icon, tap_action, sort
            FROM sys_app
            ORDER BY category_id, sort
            """
            )
        )
        .mappings()
        .all()
    )

    # 已登录时，查询用户的应用权限记录
    perm_map: dict[str, str] = {}
    if current_user is not None:
        user_id = current_user.id
        if user_id and inspector.has_table("sys_app_permission"):
            rows = (
                db.execute(
                    text(
                        "SELECT app_id, status FROM sys_app_permission WHERE user_id = :user_id"
                    ),
                    {"user_id": user_id},
                )
                .mappings()
                .all()
            )
            perm_map = {r["app_id"]: r["status"] for r in rows if r.get("app_id")}

    categories_by_id: dict[str, dict] = {}
    apps_by_category: dict[str, list] = {}

    for app in apps:
        category_id = str(app.get("category_id") or "")
        category_name = app.get("category_name") or ""
        if category_id not in categories_by_id:
            categories_by_id[category_id] = {
                "id": category_id,
                "name": category_name,
                "icon": CATEGORY_ICONS.get(category_id, ""),
            }
            apps_by_category[category_id] = []

        if current_user is None:
            # 未登录：统一返回 false
            authorized = False
        else:
            # 已登录：有权限记录且 status='0' 才授权
            status = perm_map.get(app["app_id"], "1")
            authorized = status == "0"

        apps_by_category[category_id].append(
            {
                "id": app["app_id"],
                "name": app.get("app_name") or "",
                "icon": app.get("icon") or "",
                "tap": app.get("tap_action") or "",
                "path": app.get("tap_action") or "",
                "authorized": authorized,
            }
        )

    categories = list(categories_by_id.values())
    apps_by_category_out = {
        c["id"]: apps_by_category.get(c["id"], []) for c in categories
    }

    return {"categories": categories, "appsByCategory": apps_by_category_out}


def toggle_app_authorization(
    db: Session, current_user: User, app_id: str, authorized: bool
) -> dict:
    """切换当前用户对指定应用的授权状态（写入 sys_app_permission）

    status='0' 启用，status='1' 禁用。
    """
    if db.bind is None:
        raise HTTPException(status_code=500, detail="数据库连接不可用")

    inspector = inspect(db.bind)
    if not inspector.has_table("sys_app"):
        raise HTTPException(status_code=404, detail="应用表不存在")

    # 校验 app_id 是否存在
    app_row = db.execute(
        text("SELECT app_id FROM sys_app WHERE app_id = :app_id"),
        {"app_id": app_id},
    ).first()
    if not app_row:
        raise HTTPException(status_code=404, detail=f"应用 {app_id} 不存在")

    if not inspector.has_table("sys_app_permission"):
        raise HTTPException(status_code=500, detail="权限表不存在")

    user_id = current_user.id
    if not user_id:
        raise HTTPException(status_code=400, detail="用户ID为空，无法授权")

    new_status = "0" if authorized else "1"

    existing = db.execute(
        text(
            "SELECT id FROM sys_app_permission WHERE user_id = :user_id AND app_id = :app_id"
        ),
        {"user_id": user_id, "app_id": app_id},
    ).first()

    if existing:
        db.execute(
            text(
                "UPDATE sys_app_permission SET status = :status WHERE user_id = :user_id AND app_id = :app_id"
            ),
            {"status": new_status, "user_id": user_id, "app_id": app_id},
        )
    else:
        db.execute(
            text(
                "INSERT INTO sys_app_permission (user_id, app_id, status, create_time, update_time) "
                "VALUES (:user_id, :app_id, :status, NOW(), NOW())"
            ),
            {"user_id": user_id, "app_id": app_id, "status": new_status},
        )

    db.commit()
    return {"app_id": app_id, "authorized": authorized}
