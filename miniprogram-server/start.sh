#!/bin/bash

# 获取脚本所在目录的绝对路径
SCRIPT_DIR="$( cd "$( dirname "${BASH_SOURCE[0]}" )" && pwd )"
cd "$SCRIPT_DIR"

# 定义 Python 环境路径
PYTHON_ENV="/opt/conda/envs/yunshuoa/bin/python"
PYTHON_BIN_DIR="/opt/conda/envs/yunshuoa/bin"

# 统一日志目录
LOG_DIR="/opt/yunshuoa/logs/Functions_web"
mkdir -p "$LOG_DIR"

# 检查环境是否存在
if [ ! -f "$PYTHON_ENV" ]; then
    echo "错误: 未找到 Python 环境 $PYTHON_ENV"
    exit 1
fi

echo "正在启动 FastAPI 后端服务..."
echo "目录: $SCRIPT_DIR"
echo "环境: $PYTHON_ENV"

# 1. 启动前配置自检
"$PYTHON_ENV" check_config.py
if [ $? -ne 0 ]; then
    echo "❌ 环境自检未通过，启动终止。"
    exit 1
fi

# 2. 清理旧进程，确保端口 36474 可用
echo "清理旧的后端进程..."
fuser -k 36474/tcp > /dev/null 2>&1
sleep 2 # 等待端口完全释放

# 启动服务
# 使用 Gunicorn + UvicornWorker 实现高并发 (生产环境推荐)
# 计算工作进程数：建议为 (CPU核心数 * 2) + 1，但设置上限防止高核服务器进程爆炸
CPU_CORES=$(nproc)
WORKERS=$((CPU_CORES * 2 + 1))
MAX_WORKERS=16 # 生产环境 16 个 worker 已经足够支撑极高并发

if [ $WORKERS -gt $MAX_WORKERS ]; then
    echo "检测到系统核心数较多 ($CPU_CORES 核)，将工作进程数限制为 $MAX_WORKERS"
    WORKERS=$MAX_WORKERS
fi

echo "启动工作进程数: $WORKERS"

nohup "$PYTHON_BIN_DIR/gunicorn" app.main:app \
    --workers $WORKERS \
    --worker-class uvicorn.workers.UvicornWorker \
    --bind 127.0.0.1:36474 \
    --timeout 3600 \
    --graceful-timeout 3600 \
    --keep-alive 75 \
    --log-level info \
    --preload \
    --access-logfile "$LOG_DIR/gunicorn_access.log" \
    --error-logfile "$LOG_DIR/gunicorn_error.log" \
    > "$LOG_DIR/gunicorn_stdout.log" 2>&1 &
echo "Gunicorn 已启动 (PID: $!)"
