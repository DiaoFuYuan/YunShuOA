#!/bin/bash

echo "正在停止 FastAPI 后端服务..."

# 查找并停止占用 36474 端口的进程
PID=$(lsof -t -i:36474)

if [ -z "$PID" ]; then
    echo "未发现正在运行的后端服务 (端口 36474)。"
else
    echo "发现进程 PID: $PID，正在终止..."
    fuser -k 36474/tcp
    echo "服务已停止。"
fi
