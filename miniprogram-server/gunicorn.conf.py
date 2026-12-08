"""
Gunicorn 配置 —— 修复 `--preload` 模式下 fork 继承数据库连接导致的问题

WHY (2026-09-23):
    `manage_services.sh` 与 `start.sh` 都以 `--preload` 启动 gunicorn（为的是让
    PaddleOCR 模型只在 master 加载一次，避免每个 worker 各占 300-400MB）。

    但 preload 也意味着 `app/core/database.py` 里的三个引擎在 **master 进程**中被创建，
    并且 `app/main.py` 模块级的 `create_all()` 会**真的建立连接**。随后 fork 出 N 个
    worker，每个 worker 都继承了同一个连接池对象 —— 包括那条已经打开的 MySQL socket。

    结果：多个 worker 共用同一条 socket 向 MySQL 发请求，互相踩踏，表现为
    `Broken pipe` / `Lost connection to MySQL server during query`，
    在应用日志中就是 `Unhandled exception`（500）。

    实测表现：**每次重启后的首批请求必然失败**，随后连接池各自重建而自愈。
    例如 2026-09-23 09:18:03 重启后，09:18:07 与 09:18:19 各有若干 500
    （`/sc_qjgl/`、`/sc_xcbj/`、`/sc_ckxs/`），之后恢复正常。

    注意 `pool_pre_ping=True` **治不了这个问题** —— 它只能探测到"连接已断"，
    但跨进程共享的 socket 上做 ping 本身就不可靠。

修复：
    在每个 worker fork 出来之后，丢弃从 master 继承的连接池，强制本进程建立
    属于自己的连接。必须用 `dispose(close=False)`：`close=True` 会在 worker 里
    关闭那条**与 master 及其他 worker 共享**的 socket，反而会打断它们。

参考: SQLAlchemy 官方文档 "Using Connection Pools with Multiprocessing or os.fork()"
"""


def post_fork(server, worker):  # noqa: ARG001 — 签名由 gunicorn 约定
    """worker fork 后丢弃继承来的数据库连接池（每个 worker 调用一次）"""
    try:
        from app.core.database import biz_engine, shared_engine, workflow_engine

        for engine in (shared_engine, biz_engine, workflow_engine):
            # close=False：不关闭继承自 master 的连接（那些 socket 是共享的），
            # 只把连接池整体替换掉，让本进程后续新建自己的连接。
            engine.dispose(close=False)

        worker.log.info(
            "post_fork: 已丢弃继承的数据库连接池 (worker pid=%s)", worker.pid
        )
    except Exception as exc:  # noqa: BLE001 — 不能因清理失败而让 worker 起不来
        worker.log.warning("post_fork: 连接池清理失败（不影响启动）: %s", exc)
