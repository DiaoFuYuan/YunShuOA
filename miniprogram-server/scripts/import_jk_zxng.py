"""
Excel 数据导入 jk_zxng 表
用法: python scripts/import_jk_zxng.py /path/to/临期清单.xlsx
"""
import sys
import os
import math

import pandas as pd
from dotenv import load_dotenv

# 确保 backend 目录在 sys.path 中
sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
load_dotenv()

from app.core.database import BizSessionLocal


def safe_int(val):
    """安全转 int，处理 NaN 和浮点"""
    if val is None or (isinstance(val, float) and math.isnan(val)):
        return None
    return int(float(val))


def safe_str(val):
    """安全转 string，处理 NaN"""
    if val is None or (isinstance(val, float) and math.isnan(val)):
        return None
    s = str(val).strip()
    return s or None


def safe_phone(val):
    """电话号码: float 转 11 位字符串，去 .0"""
    if val is None or (isinstance(val, float) and math.isnan(val)):
        return None
    s = str(int(float(val)))
    return s or None


def safe_decimal(val):
    """安全转 Decimal 可用值"""
    if val is None or (isinstance(val, float) and math.isnan(val)):
        return None
    return round(float(val), 2)


def main():
    if len(sys.argv) < 2:
        print("用法: python scripts/import_jk_zxng.py <excel_path>")
        sys.exit(1)

    excel_path = sys.argv[1]
    if not os.path.exists(excel_path):
        print(f"文件不存在: {excel_path}")
        sys.exit(1)

    df = pd.read_excel(excel_path)
    df.columns = [c.strip() for c in df.columns]

    # 列映射: Excel列名 → jk_zxng表字段
    col_map = {
        "区县": "district",
        "客户经理": "customer_manager",
        "开户人员姓名": "account_person_name",
        "开户人员联系方式": "account_person_contact",
        "集团代码": "group_code",
        "集团名称": "group_name",
        "专线号码": "line_number",
        "专线分类": "line_type",
        "资费名称": "tariff_name",
        "是否年套餐": "is_annual_package",
        "专线开户（年）": "line_open_year",
        "专线开户（月）": "line_open_month",
        "资费金额": "tariff_amount",
    }

    # 验证列存在
    missing = [col for col in col_map if col not in df.columns]
    if missing:
        print(f"Excel 缺少列: {missing}")
        sys.exit(1)

    session = BizSessionLocal()

    try:
        # 1) 清空旧数据
        from sqlalchemy import text
        old_count = session.execute(text("SELECT COUNT(*) FROM jk_zxng")).scalar()
        print(f"现有记录数: {old_count}")

        if old_count > 0:
            confirm = input(f"是否清空 {old_count} 条旧数据? (yes/no): ").strip()
            if confirm.lower() != "yes":
                print("已取消")
                return
            session.execute(text("DELETE FROM jk_zxng"))
            session.commit()
            print("旧数据已清空")

        # 2) 批量导入
        total = len(df)
        batch_size = 500
        imported = 0

        for start in range(0, total, batch_size):
            batch = df.iloc[start : start + batch_size]
            rows = []
            for _, row in batch.iterrows():
                rows.append({
                    "district": safe_str(row.get("区县")),
                    "customer_manager": safe_str(row.get("客户经理")),
                    "account_person_name": safe_str(row.get("开户人员姓名")),
                    "account_person_contact": safe_phone(row.get("开户人员联系方式")),
                    "group_code": safe_str(row.get("集团代码")),
                    "group_name": safe_str(row.get("集团名称")),
                    "line_number": safe_str(row.get("专线号码")),
                    "line_type": safe_str(row.get("专线分类")),
                    "tariff_name": safe_str(row.get("资费名称")),
                    "is_annual_package": safe_str(row.get("是否年套餐")),
                    "line_open_year": safe_int(row.get("专线开户（年）")),
                    "line_open_month": safe_int(row.get("专线开户（月）")),
                    "tariff_amount": safe_decimal(row.get("资费金额")),
                    # is_renewal 和 situation_description Excel 中无对应列，留空
                })
            session.execute(
                text(
                    "INSERT INTO jk_zxng (district, customer_manager, account_person_name, "
                    "account_person_contact, group_code, group_name, line_number, line_type, "
                    "tariff_name, is_annual_package, line_open_year, line_open_month, tariff_amount) "
                    "VALUES (:district, :customer_manager, :account_person_name, "
                    ":account_person_contact, :group_code, :group_name, :line_number, :line_type, "
                    ":tariff_name, :is_annual_package, :line_open_year, :line_open_month, :tariff_amount)"
                ),
                rows,
            )
            session.commit()
            imported += len(rows)
            print(f"  已导入 {imported}/{total} ({imported*100//total}%)")

        # 3) 验证
        new_count = session.execute(text("SELECT COUNT(*) FROM jk_zxng")).scalar()
        print(f"\n导入完成! 总计 {new_count} 条记录")

        # 抽样验证
        sample = session.execute(text("SELECT * FROM jk_zxng LIMIT 3")).fetchall()
        print("\n抽样数据 (前3条):")
        for row in sample:
            print(f"  id={row[0]}, district={row[1]}, manager={row[2]}, phone={row[4]}, "
                  f"group={row[6]}, line={row[7]}, type={row[8]}, tariff={row[9]}, "
                  f"annual={row[10]}, year={row[11]}, month={row[12]}, amount={row[13]}")

    finally:
        session.close()

    print("\\nDone!")


if __name__ == "__main__":
    main()
