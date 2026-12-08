"""
jk_sjxs 异网业务子表迁移脚本

将旧的扁平字段 (other_operator, current_other_business, other_handling_path,
other_business_price, other_contract_expire_date) 迁移到新的三层结构:
  jk_sjxs_operator  (运营商子表)
  jk_sjxs_business  (业务明细子表)

迁移后主表 current_other_business 更新为 JSON 格式的运营商ID映射。
旧字段在数据迁移完成后自动 DROP 删除。
"""

import json
import logging
import re
from decimal import Decimal, InvalidOperation

from sqlalchemy import text

logger = logging.getLogger(__name__)


_OPERATOR_MAP = {
    "电信": "telecom",
    "联通": "unicom",
    "广电": "guangdian",
}

_BUSINESS_TYPE_MAP = {
    "专线": "zhuanxian",
    "宽带": "kuandai",
    "宽带类": "kuandai",
    "公有云": "gongyouyun",
    "物联网": "wulianwang",
    "IDC": "idc",
    "FTTO": "ftto",
    "千里眼": "qianliyan",
    "短彩类": "duancai",
    "短彩": "duancai",
}


def _parse_operator_value_pairs(raw: str, sep: str = ";") -> dict[str, str]:
    """解析 '电信：值;联通：值' 格式，返回 {运营商名: 值}"""
    result = {}
    if not raw or not raw.strip():
        return result
    for segment in raw.split(sep):
        segment = segment.strip()
        if not segment:
            continue
        for delim in ["：", ":"]:
            if delim in segment:
                parts = segment.split(delim, 1)
                key = parts[0].strip()
                val = parts[1].strip()
                if key:
                    result[key] = val
                break
    return result


def _parse_business_types(raw: str) -> dict[str, list[str]]:
    """解析 '电信：千里眼、公有云;联通：专线' 格式，返回 {运营商名: [业务类型列表]}"""
    result = {}
    if not raw or not raw.strip():
        return result
    for segment in raw.split(";"):
        segment = segment.strip()
        if not segment:
            continue
        for delim in ["：", ":"]:
            if delim in segment:
                parts = segment.split(delim, 1)
                op_name = parts[0].strip()
                biz_str = parts[1].strip()
                if not op_name:
                    break
                biz_list = []
                for biz in re.split(r"[、,，/]", biz_str):
                    biz = biz.strip()
                    if biz:
                        biz_list.append(biz)
                if biz_list:
                    result[op_name] = biz_list
                break
    return result


def _parse_price(val: str):
    if not val:
        return None
    cleaned = re.sub(r"[^\d.]", "", val)
    if not cleaned:
        return None
    try:
        return Decimal(cleaned)
    except InvalidOperation:
        return None


def _resolve_operator_type(name: str) -> str:
    for cn, en in _OPERATOR_MAP.items():
        if cn in name:
            return en
    return "other"


def _resolve_business_type(name: str) -> str:
    for cn, en in _BUSINESS_TYPE_MAP.items():
        if cn in name:
            return en
    return name.lower().replace(" ", "_")


def migrate_jk_sjxs_sub_tables(engine) -> None:
    """主迁移函数：创建子表 + 迁移历史数据"""
    try:
        engine_url = str(engine.url)
        if not engine_url.startswith("mysql"):
            logger.info("jk_sjxs sub-table migration skipped (non-mysql)")
            return

        with engine.begin() as conn:
            sjxs_exists = conn.execute(
                text(
                    """
                    SELECT COUNT(*) FROM information_schema.TABLES
                    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'jk_sjxs'
                    """
                )
            ).scalar()
            if int(sjxs_exists or 0) == 0:
                logger.info("jk_sjxs table not found, skip migration")
                return

            operator_exists = conn.execute(
                text(
                    """
                    SELECT COUNT(*) FROM information_schema.TABLES
                    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'jk_sjxs_operator'
                    """
                )
            ).scalar()

            if int(operator_exists or 0) == 0:
                conn.execute(text("""
                    CREATE TABLE jk_sjxs_operator (
                        id INT AUTO_INCREMENT PRIMARY KEY,
                        sjxs_id INT NOT NULL COMMENT '商机ID',
                        operator_type VARCHAR(20) NOT NULL COMMENT '运营商类型',
                        operator_name VARCHAR(100) NULL COMMENT '运营商名称(仅other类型)',
                        create_time DATETIME DEFAULT CURRENT_TIMESTAMP,
                        update_time DATETIME DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
                        INDEX idx_sjxs_id (sjxs_id),
                        FOREIGN KEY (sjxs_id) REFERENCES jk_sjxs(id) ON DELETE CASCADE
                    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='商机异网运营商子表'
                """))
                logger.info("Created jk_sjxs_operator table")

            business_exists = conn.execute(
                text(
                    """
                    SELECT COUNT(*) FROM information_schema.TABLES
                    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'jk_sjxs_business'
                    """
                )
            ).scalar()

            if int(business_exists or 0) == 0:
                conn.execute(text("""
                    CREATE TABLE jk_sjxs_business (
                        id INT AUTO_INCREMENT PRIMARY KEY,
                        operator_id INT NOT NULL COMMENT '运营商ID',
                        business_type VARCHAR(20) NOT NULL COMMENT '业务类型',
                        path TEXT NULL COMMENT '办理路径',
                        price DECIMAL(15,2) NULL COMMENT '资费价格',
                        expire VARCHAR(20) NULL COMMENT '合约到期时间',
                        create_time DATETIME DEFAULT CURRENT_TIMESTAMP,
                        update_time DATETIME DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
                        INDEX idx_operator_id (operator_id),
                        FOREIGN KEY (operator_id) REFERENCES jk_sjxs_operator(id) ON DELETE CASCADE
                    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='商机异网业务明细子表'
                """))
                logger.info("Created jk_sjxs_business table")

            has_old_column = conn.execute(
                text(
                    """
                    SELECT COUNT(*) FROM information_schema.COLUMNS
                    WHERE TABLE_SCHEMA = DATABASE()
                      AND TABLE_NAME = 'jk_sjxs'
                      AND COLUMN_NAME = 'other_operator'
                    """
                )
            ).scalar()

            if int(has_old_column or 0) == 0:
                _drop_legacy_columns_if_exist(conn)
                logger.info("jk_sjxs sub-table migration already done, skip")
                return

            rows = conn.execute(
                text(
                    """
                    SELECT id, other_operator, current_other_business,
                           other_handling_path, other_business_price, other_contract_expire_date
                    FROM jk_sjxs
                    WHERE other_operator IS NOT NULL AND other_operator != ''
                    """
                )
            ).all()

            if not rows:
                logger.info("No legacy data to migrate")
            else:
                logger.info(f"Migrating {len(rows)} jk_sjxs rows to sub-tables...")

            operator_count = 0
            business_count = 0

            for row in rows:
                row_id = row[0]
                other_operator_raw = row[1] or ""
                current_other_biz_raw = row[2] or ""
                path_raw = row[3] or ""
                price_raw = row[4] or ""
                expire_raw = row[5] or ""

                operator_names = [n.strip() for n in re.split(r"[,，;；]", other_operator_raw) if n.strip()]
                if not operator_names:
                    continue

                biz_map = _parse_business_types(current_other_biz_raw)
                path_map = _parse_operator_value_pairs(path_raw)
                price_map = _parse_operator_value_pairs(price_raw)
                expire_map = _parse_operator_value_pairs(expire_raw)

                operator_ids = []

                for op_name in operator_names:
                    op_type = _resolve_operator_type(op_name)
                    op_display_name = op_name if op_type == "other" else None

                    conn.execute(
                        text("""
                            INSERT INTO jk_sjxs_operator (sjxs_id, operator_type, operator_name)
                            VALUES (:sjxs_id, :op_type, :op_name)
                        """),
                        {"sjxs_id": row_id, "op_type": op_type, "op_name": op_display_name},
                    )
                    op_id = conn.execute(text("SELECT LAST_INSERT_ID()")).scalar()
                    operator_ids.append(op_id)
                    operator_count += 1

                    biz_types = biz_map.get(op_name, [])
                    if not biz_types:
                        biz_types = list(_BUSINESS_TYPE_MAP.values())

                    op_path = path_map.get(op_name, "")
                    op_price = _parse_price(price_map.get(op_name, ""))
                    op_expire = expire_map.get(op_name, "")

                    for biz_name in biz_types:
                        biz_type = _resolve_business_type(biz_name)
                        conn.execute(
                            text("""
                                INSERT INTO jk_sjxs_business
                                    (operator_id, business_type, path, price, expire)
                                VALUES (:op_id, :biz_type, :path, :price, :expire)
                            """),
                            {
                                "op_id": op_id,
                                "biz_type": biz_type,
                                "path": op_path or None,
                                "price": op_price,
                                "expire": op_expire or None,
                            },
                        )
                        business_count += 1

                mapping = {op_type: op_id for op_type, op_id in zip(
                    [_resolve_operator_type(n) for n in operator_names], operator_ids
                )}
                conn.execute(
                    text("UPDATE jk_sjxs SET current_other_business = :mapping WHERE id = :row_id"),
                    {"mapping": json.dumps(mapping, ensure_ascii=False), "row_id": row_id},
                )

            logger.info(f"Migration done: {operator_count} operators, {business_count} businesses")

            _drop_legacy_columns_if_exist(conn)

    except Exception as e:
        logger.error(f"jk_sjxs sub-table migration failed: {e}")


def _drop_legacy_columns_if_exist(conn) -> None:
    """删除 jk_sjxs 表中所有已废弃的旧字段（包括原始列和 _legacy 后缀列）"""
    columns_to_drop = [
        "other_operator",
        "other_operator_legacy",
        "other_handling_path",
        "other_handling_path_legacy",
        "other_business_price",
        "other_business_price_legacy",
        "other_contract_expire_date",
        "other_contract_expire_date_legacy",
    ]
    for col in columns_to_drop:
        exists = conn.execute(
            text(
                """
                SELECT COUNT(*) FROM information_schema.COLUMNS
                WHERE TABLE_SCHEMA = DATABASE()
                  AND TABLE_NAME = 'jk_sjxs'
                  AND COLUMN_NAME = :col
                """
            ),
            {"col": col},
        ).scalar()
        if int(exists or 0) > 0:
            conn.execute(text(f"ALTER TABLE jk_sjxs DROP COLUMN `{col}`"))
            logger.info(f"Dropped jk_sjxs.{col}")
