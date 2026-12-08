import os

# ORM 表绑定的库名（schema）。
# WHY: 生产库名固定为 sys_AppData / biz_CoreData / workflow_db；测试环境通过环境变量
# （SHARED_DB_SCHEMA / BUSINESS_DB_SCHEMA / WORKFLOW_DB_SCHEMA，见 .env.test）重定向到
# *_test 克隆库，避免测试实例的 ORM 读写打到生产数据。未设置时行为与历史版本完全一致。
SHARED_DB_SCHEMA = os.getenv('SHARED_DB_SCHEMA', 'sys_AppData').strip() or 'sys_AppData'
BUSINESS_DB_SCHEMA = os.getenv('BUSINESS_DB_SCHEMA', 'biz_CoreData').strip() or 'biz_CoreData'
WORKFLOW_DB_SCHEMA = os.getenv('WORKFLOW_DB_SCHEMA', 'workflow_db').strip() or 'workflow_db'


def bind_table_schema(model_cls, schema_name: str):
    table = getattr(model_cls, '__table__', None)
    if table is not None:
        table.schema = schema_name
    return model_cls


def qualify_table(table_name: str, schema_name: str) -> str:
    return f'`{schema_name}`.`{table_name}`'
