import uvicorn
from server import app, AppConfig  # noqa: F401


def _resolve_workers() -> int:
    """计算实际 worker 数。

    uvicorn 不允许 reload 与 workers>1 同时使用，因此 reload 开启时强制回落 1。
    """
    if AppConfig.app_reload:
        return 1
    try:
        return max(int(AppConfig.app_workers or 1), 1)
    except (TypeError, ValueError):
        return 1


if __name__ == '__main__':
    workers = _resolve_workers()
    uvicorn.run(
        app='app:app',
        host=AppConfig.app_host,
        port=AppConfig.app_port,
        root_path=AppConfig.app_root_path,
        reload=AppConfig.app_reload,
        workers=workers,
        server_header=False,
    )
