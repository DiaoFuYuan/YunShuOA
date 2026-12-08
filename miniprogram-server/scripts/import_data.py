import pandas as pd
import sys
import os

PROJECT_ROOT = os.path.dirname(
    os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
)
sys.path.append(PROJECT_ROOT)
os.chdir(PROJECT_ROOT)


def normalize_column_name(column_name: object) -> str:
    return "".join(str(column_name).strip().split())


def drop_secondary_header_row(df: pd.DataFrame) -> pd.DataFrame:
    if df.empty:
        return df
    first_row_values = [v for v in df.iloc[0].tolist() if pd.notna(v)]
    text = " ".join(str(v) for v in first_row_values)
    underscore_tokens = sum(
        1 for v in first_row_values if isinstance(v, str) and "_" in v
    )
    if "develop_login" in text or underscore_tokens >= 3:
        return df.iloc[1:].reset_index(drop=True)
    return df


def read_excel_first_sheet(file_path: str) -> tuple[str, pd.DataFrame]:
    xls = pd.ExcelFile(file_path)
    sheet_name = xls.sheet_names[0]
    df = pd.read_excel(file_path, sheet_name=sheet_name)
    df.columns = [normalize_column_name(c) for c in df.columns]
    df = df.dropna(how="all")
    df = drop_secondary_header_row(df)
    df = df.where(pd.notna(df), None)
    return sheet_name, df


def import_excel_to_table(file_path: str, table_name: str) -> int:
    from backend.app.core.database import engine

    if not os.path.exists(file_path):
        raise FileNotFoundError(file_path)

    sheet_name, df = read_excel_first_sheet(file_path)
    print(
        f"Importing {os.path.basename(file_path)} (sheet={sheet_name}) -> table={table_name}"
    )
    df.to_sql(
        name=table_name,
        con=engine,
        if_exists="replace",
        index=False,
        chunksize=1000,
        method="multi",
    )
    return len(df.index)


def import_all() -> None:
    tasks = [
        (r"E:\Item\wxapp\宽带发展酬金.xlsx", "宽带发展酬金"),
        (r"E:\Item\wxapp\家庭市场价值提升.xlsx", "家庭市场价值提升"),
    ]
    total = 0
    for file_path, table_name in tasks:
        rows = import_excel_to_table(file_path=file_path, table_name=table_name)
        print(f"Imported {rows} rows into {table_name}")
        total += rows
    print(f"Done. Total rows imported: {total}")


if __name__ == "__main__":
    import_all()
