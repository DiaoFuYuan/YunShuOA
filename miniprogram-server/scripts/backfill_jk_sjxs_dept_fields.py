from __future__ import annotations

import argparse
import sys
from pathlib import Path
from typing import Dict, Optional

from sqlalchemy import bindparam, text

PROJECT_ROOT = Path(__file__).resolve().parents[1]
if str(PROJECT_ROOT) not in sys.path:
    sys.path.insert(0, str(PROJECT_ROOT))

from app.core.database import BizSessionLocal, SharedSessionLocal


DEPT_FIELDS = ("dept_l1", "dept_l2", "dept_l3", "dept_l4")


def build_dept_snapshot_map(user_ids: list[int]) -> Dict[int, Dict[str, Optional[str]]]:
    if not user_ids:
        return {}

    with SharedSessionLocal() as shared_db:
        user_stmt = text(
            """
            SELECT user_id, dept_id
            FROM sys_user
            WHERE user_id IN :user_ids
            """
        ).bindparams(bindparam("user_ids", expanding=True))
        user_rows = shared_db.execute(user_stmt, {"user_ids": user_ids}).mappings().all()
        user_dept_map = {
            int(row["user_id"]): int(row["dept_id"])
            for row in user_rows
            if row.get("user_id") and row.get("dept_id")
        }

        dept_ids = sorted(set(user_dept_map.values()))
        if not dept_ids:
            return {}

        dept_stmt = text(
            """
            SELECT dept_id, ancestors, dept_name
            FROM sys_dept
            WHERE dept_id IN :dept_ids
            """
        ).bindparams(bindparam("dept_ids", expanding=True))
        dept_rows = shared_db.execute(dept_stmt, {"dept_ids": dept_ids}).mappings().all()
        dept_info_map = {int(row["dept_id"]): row for row in dept_rows if row.get("dept_id")}

        all_ancestor_ids: set[int] = set()
        for dept_row in dept_info_map.values():
            all_ancestor_ids.update(
                int(item)
                for item in str(dept_row.get("ancestors") or "").split(",")
                if item and item.strip() and item.strip() != "0"
            )

        ancestor_name_map: Dict[int, str] = {}
        if all_ancestor_ids:
            ancestor_stmt = text(
                """
                SELECT dept_id, dept_name
                FROM sys_dept
                WHERE dept_id IN :dept_ids
                """
            ).bindparams(bindparam("dept_ids", expanding=True))
            ancestor_rows = shared_db.execute(
                ancestor_stmt, {"dept_ids": sorted(all_ancestor_ids)}
            ).mappings().all()
            ancestor_name_map = {
                int(row["dept_id"]): str(row["dept_name"]).strip()
                for row in ancestor_rows
                if row.get("dept_id") and row.get("dept_name")
            }

    snapshot_map: Dict[int, Dict[str, Optional[str]]] = {}
    for user_id, dept_id in user_dept_map.items():
        dept_row = dept_info_map.get(dept_id)
        if not dept_row:
            continue

        parts: list[str] = []
        ancestor_ids = [
            int(item)
            for item in str(dept_row.get("ancestors") or "").split(",")
            if item and item.strip() and item.strip() != "0"
        ]
        parts.extend(ancestor_name_map[dept_id] for dept_id in ancestor_ids if ancestor_name_map.get(dept_id))

        leaf_name = str(dept_row.get("dept_name") or "").strip()
        if leaf_name:
            parts.append(leaf_name)

        parts = parts[:4]
        snapshot_map[user_id] = {
            "dept_l1": parts[0] if len(parts) > 0 else None,
            "dept_l2": parts[1] if len(parts) > 1 else None,
            "dept_l3": parts[2] if len(parts) > 2 else None,
            "dept_l4": parts[3] if len(parts) > 3 else None,
        }

    return snapshot_map


def main(apply_changes: bool) -> int:
    with BizSessionLocal() as biz_db:
        missing_rows = biz_db.execute(
            text(
                """
                SELECT id, user_id, dept_l1, dept_l2, dept_l3, dept_l4
                FROM jk_sjxs
                WHERE
                    dept_l1 IS NULL OR TRIM(COALESCE(dept_l1, '')) = ''
                    OR dept_l2 IS NULL OR TRIM(COALESCE(dept_l2, '')) = ''
                    OR dept_l3 IS NULL OR TRIM(COALESCE(dept_l3, '')) = ''
                    OR dept_l4 IS NULL OR TRIM(COALESCE(dept_l4, '')) = ''
                ORDER BY id ASC
                """
            )
        ).mappings().all()

        if not missing_rows:
            print("未发现需要回填的商机记录。")
            return 0

        user_ids = sorted({int(row["user_id"]) for row in missing_rows if row.get("user_id")})
        snapshot_map = build_dept_snapshot_map(user_ids)

        matched = 0
        updated = 0
        skipped = 0
        already_synced = 0

        update_stmt = text(
            """
            UPDATE jk_sjxs
            SET
                dept_l1 = :dept_l1,
                dept_l2 = :dept_l2,
                dept_l3 = :dept_l3,
                dept_l4 = :dept_l4
            WHERE id = :id
            """
        )

        for row in missing_rows:
            row_id = int(row["id"])
            user_id = row.get("user_id")
            if not user_id:
                skipped += 1
                print(f"[SKIP] id={row_id} user_id为空")
                continue

            snapshot = snapshot_map.get(int(user_id))
            if not snapshot or not any(snapshot.values()):
                skipped += 1
                print(f"[SKIP] id={row_id} user_id={user_id} 未找到可用部门链路")
                continue

            current_snapshot = {field: row.get(field) for field in DEPT_FIELDS}
            normalized_current = tuple((current_snapshot[field] or "").strip() for field in DEPT_FIELDS)
            normalized_target = tuple((snapshot[field] or "").strip() for field in DEPT_FIELDS)
            if normalized_current == normalized_target:
                already_synced += 1
                continue

            matched += 1
            print(
                f"[MATCH] id={row_id} user_id={user_id} -> "
                f"{snapshot['dept_l1'] or '-'} / {snapshot['dept_l2'] or '-'} / "
                f"{snapshot['dept_l3'] or '-'} / {snapshot['dept_l4'] or '-'}"
            )
            if apply_changes:
                biz_db.execute(update_stmt, {"id": row_id, **snapshot})
                updated += 1

        if apply_changes:
            biz_db.commit()
            if updated == 0:
                print(f"未发现需要更新的记录；已同步{already_synced}条，跳过{skipped}条。")
            else:
                print(
                    f"回填完成：扫描{len(missing_rows)}条，匹配{matched}条，更新{updated}条，"
                    f"已同步{already_synced}条，跳过{skipped}条。"
                )
        else:
            biz_db.rollback()
            if matched == 0:
                print(f"未发现需要回填的记录；已同步{already_synced}条，跳过{skipped}条。")
            else:
                print(
                    f"演练完成：扫描{len(missing_rows)}条，匹配{matched}条，可更新{matched}条，"
                    f"已同步{already_synced}条，跳过{skipped}条。"
                )

    return 0


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description="回填 jk_sjxs 一级到四级归属字段")
    parser.add_argument("--apply", action="store_true", help="执行实际更新；不传时仅演练")
    args = parser.parse_args()
    raise SystemExit(main(apply_changes=args.apply))
