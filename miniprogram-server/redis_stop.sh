#!/bin/bash

# Redis 停止脚本
REDIS_CLI="/usr/local/bin/redis-cli"

echo "正在停止 Redis 服务..."

if ! pgrep -x "redis-server" > /dev/null; then
    echo "Redis 未在运行。"
    exit 0
fi

sudo "$REDIS_CLI" shutdown

if [ $? -eq 0 ]; then
    echo "Redis 已成功停止。"
else
    echo "无法通过 redis-cli 停止，尝试使用 kill 命令..."
    sudo pkill -x redis-server
    if [ $? -eq 0 ]; then
        echo "Redis 已强制停止。"
    else
        echo "停止 Redis 失败。"
    fi
fi
