"""
回填 jk_sjxs 表的 submitter / submitter_phone 冗余字段
用法: python scripts/backfill_jk_sjxs_submitter.py [--dry-run]
"""
from __future__ import annotations

import argparse
import sys
from pathlib import Path

from sqlalchemy import text

PROJECT_ROOT = Path(__file__).resolve().parents[1]
if str(PROJECT_ROOT) not in sys.path:
    sys.path.insert(0, str(PROJECT_ROOT))

from app.core.database import BizSessionLocal, SharedSessionLocal


def main():
    parser = argparse.ArgumentParser(description='回填 jk_sjxs 的 submitter 字段')
    parser.add_argument('--dry-run', action='store_true', help='仅预览，不实际写入')
    args = parser.parse_args()

    # 1) 从 sys_user 获取所有用户名称映射
    with SharedSessionLocal() as shared_db:
        user_rows = shared_db.execute(
            text("SELECT user_id, real_name, nick_name, phonenumber FROM sys_user")
        ).mappings().all()
        user_map = {
            row['user_id']: (
                (row['real_name'] or row['nick_name']),
                row['phonenumber'],
            )
            for row in user_rows
        }
    print(f'已加载 {len(user_map)} 个用户信息')

    # 2) 分页更新 jk_sjxs 中 submitter 为空的记录
    batch_size = 500
    total_updated = 0
    offset = 0

    with BizSessionLocal() as biz_db:
        while True:
            # 同时修复 submitter 为空和 submitter 为默认值"用户"的记录
            # "用户" 是 user_name 的默认值，当 real_name/nick_name 为空时 fallback 写入了这个无意义值
            rows = biz_db.execute(
                text(
                    "SELECT id, user_id FROM jk_sjxs WHERE submitter IS NULL OR submitter = '用户' "
                    "LIMIT :limit OFFSET :offset"
                ),
                {'limit': batch_size, 'offset': offset},
            ).mappings().all()

            if not rows:
                break

            update_count = 0
            for row in rows:
                user_info = user_map.get(row['user_id'])
                if user_info:
                    submitter, phone = user_info
                    if not args.dry_run:
                        biz_db.execute(
                            text(
                                "UPDATE jk_sjxs SET submitter = :s, submitter_phone = :p WHERE id = :id"
                            ),
                            {'s': submitter, 'p': phone, 'id': row['id']},
                        )
                    update_count += 1

            if not args.dry_run:
                biz_db.commit()

            total_updated += update_count
            print(f'  已处理 {total_updated} 条' + (' (预览模式，未写入)' if args.dry_run else ''))
            offset += batch_size

    print(f'回填完成，共更新 {total_updated} 条记录')


if __name__ == '__main__':
    main()
