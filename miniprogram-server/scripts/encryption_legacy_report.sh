#!/bin/bash
# =============================================================================
# H1「固定弱密钥」迁移进度报告
#
# 用途：统计还有多少请求走 legacy（固定密钥 AES-128-CBC）通道。
#      ENCRYPTION_SESSION_ONLY=true 开启后会直接 400 拒绝这些请求，
#      因此开启前必须确认「业务 JSON 接口」的 legacy 数量已为 0。
#
# 用法：
#   bash scripts/encryption_legacy_report.sh      # 统计当前 app.log
#   bash scripts/encryption_legacy_report.sh 7    # 统计最近 7 天（含轮转日志）
# =============================================================================
set -uo pipefail

_REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../../.." && pwd)"
LOG_DIR="${LOG_DIR:-$_REPO_ROOT/logs/Functions_web}"
DAYS="${1:-1}"

if [ ! -d "$LOG_DIR" ]; then
    echo "日志目录不存在: $LOG_DIR" >&2
    exit 1
fi

FILES=()
[ -f "$LOG_DIR/app.log" ] && FILES+=("$LOG_DIR/app.log")
if [ "$DAYS" -gt 1 ]; then
    while IFS= read -r f; do
        FILES+=("$f")
    done < <(find "$LOG_DIR" -maxdepth 1 -name 'app.log.*' -mtime "-${DAYS}" 2>/dev/null | sort)
fi

echo "=============================================================="
echo " H1 legacy（固定密钥）通道使用情况"
echo " 统计范围: ${FILES[*]:-<无日志>}"
echo "=============================================================="

TOTAL=0
for f in "${FILES[@]}"; do
    n=$(grep -c "encryption_mode_undeclared_legacy" "$f" 2>/dev/null || true)
    TOTAL=$((TOTAL + ${n:-0}))
done

echo
echo "legacy 请求总数: $TOTAL"
echo
echo "--- 路径分布（TOP 20）---"
{ for f in "${FILES[@]}"; do
    grep -o "encryption_mode_undeclared_legacy path=[^ ]*" "$f" 2>/dev/null || true
  done; } \
| sed -E 's/^.*path=//; s#/[0-9]+(/|$)#/{id}\1#g' \
| sort | uniq -c | sort -rn | head -20

echo
JSON_HITS=0
while IFS= read -r line; do
    case "$line" in
        */files/*) : ;;
        "") : ;;
        *) JSON_HITS=$((JSON_HITS + 1)) ;;
    esac
done < <({ for f in "${FILES[@]}"; do
    grep -o "encryption_mode_undeclared_legacy path=[^ ]*" "$f" 2>/dev/null || true
  done; })

echo "--- 结论 ---"
if [ "$TOTAL" -eq 0 ]; then
    echo "OK 未发现 legacy 请求，可以开启 ENCRYPTION_SESSION_ONLY=true。"
    echo "   开启后建议："
    echo "   1) 轮换（并最终删除）CRYPTO_AES_KEY / CRYPTO_AES_IV"
    echo "   2) 观察 encryption_mode_undeclared_rejected 是否为 0"
    exit 0
fi

echo "业务 JSON 接口 legacy 请求: $JSON_HITS 条"
if [ "$JSON_HITS" -gt 0 ]; then
    echo "BLOCK 仍有用固定密钥的业务客户端（小程序未升级）。"
    echo "   现在开启 ENCRYPTION_SESSION_ONLY=true 会让这些客户端收到"
    echo "   「客户端版本过旧：请升级后重试」(HTTP 400)。"
    echo "   请先完成小程序发版，再重新执行本脚本。"
    exit 2
fi

echo "INFO 仅剩文件下载类 legacy 请求（/files/），已在加密中间件中跳过，"
echo "     不计入加密通道，可以直接开启 ENCRYPTION_SESSION_ONLY=true。"
