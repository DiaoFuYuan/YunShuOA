import os
import time
from loguru import logger

# 统一日志目录（可用环境变量 LOG_DIR 覆盖）
log_path = os.environ.get('LOG_DIR') or '/opt/yunshuoa/logs/Dash-FastAPI-Admin-master'
if not os.path.exists(log_path):
    os.mkdir(log_path)

log_path_error = os.path.join(log_path, f'{time.strftime("%Y-%m-%d")}_error.log')

logger.add(log_path_error, rotation='50MB', encoding='utf-8', enqueue=True, compression='zip')
