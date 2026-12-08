#!/bin/bash

# Redis 启动脚本
REDIS_SERVER="/usr/local/bin/redis-server"
REDIS_CONF="/etc/redis/redis.conf"
REDIS_BIND_ADDRS=("127.0.0.1" "::1")

echo "正在启动 Redis 服务..."

# 检查是否已经运行
if pgrep -x "redis-server" > /dev/null; then
    echo "Redis 已经在运行中。"
    exit 0
fi

# 如果配置文件存在则使用配置文件启动，否则以后台模式启动
if [ -f "$REDIS_CONF" ]; then
    sudo "$REDIS_SERVER" "$REDIS_CONF" --bind "${REDIS_BIND_ADDRS[@]}" --protected-mode yes --daemonize yes --dbfilename redis_cache.rdb
else
    echo "未找到 /etc/redis/redis.conf，将使用默认配置以后台模式启动..."
    sudo "$REDIS_SERVER" --bind "${REDIS_BIND_ADDRS[@]}" --protected-mode yes --daemonize yes --dbfilename redis_cache.rdb
fi

if [ $? -eq 0 ]; then
    echo "Redis 启动成功！"
else
    echo "Redis 启动失败，请检查权限或日志。"
fi
