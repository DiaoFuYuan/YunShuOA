"""
运营数据汇总脏标记工具（sc_datasummary_dirty 单行序号表）

- mark_dirty：业务写入事务内调用，dirty_seq 自增 1；与业务写入同 commit，
  原子生效。后台重算任务（module_task/datasummary_recalc_job.py）对比
  dirty_seq 与 last_processed_seq 判断是否需要重算。
- mark_dirty_sync：供 SQLAlchemy ORM 事件（connection.execute）在 flush 事务内调用。
- Dash 异步引擎默认库是 sys_AppData，业务表必须显式带 biz_CoreData 库名前缀
  （与 sc_visit_time_util / sc_wifi_data_do 的写法保持一致）。

放在 utils/ 而非 service/ 是为了避免 DO 层反向依赖 service 层：
sc_wifi_data_do 的 ORM 事件同样需要打标记。
"""
from sqlalchemy import text

# 标记脏数据：序号自增（单行表 id=1；行不存在时创建）
MARK_DIRTY_SQL = text(
    "INSERT INTO biz_CoreData.sc_datasummary_dirty (id, dirty_seq, last_processed_seq) "
    "VALUES (1, 1, 0) "
    "ON DUPLICATE KEY UPDATE dirty_seq = dirty_seq + 1"
)


async def mark_dirty(session) -> None:
    """业务写入事务内标记脏数据（不自 commit，随调用方事务提交）。

    :param session: AsyncSession（事务进行中）
    """
    await session.execute(MARK_DIRTY_SQL)


def mark_dirty_sync(connection) -> None:
    """同步版本：供 SQLAlchemy ORM 事件（connection.execute）在 flush 事务内调用。

    :param connection: 同步 Connection（flush 中，与 ORM 变更同事务）
    """
    connection.execute(MARK_DIRTY_SQL)
