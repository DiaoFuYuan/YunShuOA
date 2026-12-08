"""
统一日志配置模块

日志输出策略：
- app.log     : 应用日志，按天轮转，保留 30 天（INFO 及以上）
- error.log   : 错误日志，按天轮转，保留 90 天（ERROR 及以上，含 Traceback）
- ocr.log     : OCR 诊断日志，按天轮转，保留 7 天（OCR 详情，生产可关闭）

所有日志文件统一存放在 /opt/yunshuoa/logs/Functions_web 目录下
（可用环境变量 LOG_DIR 覆盖）。

用法：
    from app.common.logger import setup_logging
    setup_logging()  # main.py 启动时调用一次

    import logging
    logger = logging.getLogger(__name__)
    logger.info("xxx")
"""
from __future__ import annotations

import logging
import os
from logging.handlers import TimedRotatingFileHandler
from pathlib import Path

# 日志根目录：统一放 /opt/yunshuoa/logs/Functions_web（可用环境变量 LOG_DIR 覆盖）
_LOG_DIR = Path(os.environ.get("LOG_DIR") or "/opt/yunshuoa/logs/Functions_web")

# 日志格式：时间 | 级别 | 模块:行号 | 消息
_LOG_FORMAT = logging.Formatter(
    "[%(asctime)s] %(levelname)-7s %(name)s:%(lineno)d | %(message)s",
    datefmt="%Y-%m-%d %H:%M:%S",
)
# 简洁格式（OCR 日志用，不打印模块行号）
_OCR_FORMAT = logging.Formatter(
    "[%(asctime)s] %(message)s",
    datefmt="%H:%M:%S",
)


def _make_rotating_handler(
    filename: str,
    level: int,
    fmt: logging.Formatter = _LOG_FORMAT,
    backup_count: int = 30,
    when: str = "midnight",
    encoding: str = "utf-8",
) -> TimedRotatingFileHandler:
    """创建按天轮转的文件处理器"""
    filepath = _LOG_DIR / filename
    handler = TimedRotatingFileHandler(
        filename=str(filepath),
        when=when,
        interval=1,
        backupCount=backup_count,
        encoding=encoding,
    )
    handler.setLevel(level)
    handler.setFormatter(fmt)
    return handler


def setup_logging() -> None:
    """初始化统一日志体系

    应在应用启动入口（main.py）调用一次。
    重复调用是安全的（先清空已有 handler 再重新配置）。
    """
    # 确保日志目录存在
    _LOG_DIR.mkdir(parents=True, exist_ok=True)

    # 获取根 logger，清空已有 handler（防止重复注册）
    root = logging.getLogger()
    for h in list(root.handlers):
        root.removeHandler(h)

    root.setLevel(logging.INFO)

    # ── 应用日志：INFO + 按天轮转 30 天 ──
    root.addHandler(_make_rotating_handler("app.log", logging.INFO, backup_count=30))

    # ── 错误日志：ERROR + 按天轮转 90 天 ──
    root.addHandler(_make_rotating_handler("error.log", logging.ERROR, backup_count=90))

    # ── 控制台输出：开发/调试时可用（生产环境可通过环境变量关闭） ──
    if os.getenv("LOG_TO_CONSOLE", "1") == "1":
        console = logging.StreamHandler()
        console.setLevel(logging.INFO)
        console.setFormatter(_LOG_FORMAT)
        root.addHandler(console)

    # 降低第三方库日志噪音
    logging.getLogger("httpx").setLevel(logging.WARNING)
    logging.getLogger("httpcore").setLevel(logging.WARNING)
    logging.getLogger("uvicorn.access").setLevel(logging.WARNING)
    logging.getLogger("sqlalchemy.engine").setLevel(logging.WARNING)


def setup_ocr_logger() -> logging.Logger:
    """为 OCR 诊断输出创建专用 logger

    日志写入 logs/ocr.log，按天轮转保留 7 天。
    """
    _LOG_DIR.mkdir(parents=True, exist_ok=True)
    ocr_logger = logging.getLogger("app.ocr")
    ocr_logger.setLevel(logging.DEBUG)
    # 禁止向根 logger 传播（避免重复输出到 app.log）
    ocr_logger.propagate = False
    # 清空已有 handler 避免重复
    for h in list(ocr_logger.handlers):
        ocr_logger.removeHandler(h)
    ocr_logger.addHandler(
        _make_rotating_handler("ocr.log", logging.DEBUG, fmt=_OCR_FORMAT, backup_count=7)
    )
    return ocr_logger
