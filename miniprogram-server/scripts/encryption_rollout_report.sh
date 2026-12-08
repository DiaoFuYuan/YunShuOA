#!/bin/bash
# =============================================================================
# 加密通道升级率报告（回答「小程序是否已发版 / 用户是否已升级」）
#
# 数据来源：Functions_web 后端埋点
#   encryption_mode_usage_5m        → 每 5 分钟的模式分布
#   encryption_new_client_first_seen→ 新通道首次出现（发版生效的铁证）
#   encryption_mode_undeclared_legacy → 单条 legacy 请求
#
# 用法:
#   bash scripts/encryption_rollout_report.sh      # 今天
#   bash scripts/encryption_rollout_report.sh 7    # 最近 7 天
# =============================================================================
set -uo pipefail

_REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../../.." && pwd)"
LOG_DIR="${LOG_DIR:-$_REPO_ROOT/logs/Functions_web}"
DAYS="${1:-1}"
# SINCE: 统计起点（"YYYY-MM-DD HH:MM:SS"）。缺省时读取 .encryption_baseline，
# 用于排除「埋点口径修正前」的历史噪声（例如 devtools 曾被误判成 wechat-webview）。
SINCE="${2:-}"
if [ -z "$SINCE" ] && [ -f "$LOG_DIR/.encryption_baseline" ]; then
    SINCE="$(cat "$LOG_DIR/.encryption_baseline" 2>/dev/null || true)"
fi

FILES=()
[ -f "$LOG_DIR/app.log" ] && FILES+=("$LOG_DIR/app.log")
if [ "$DAYS" -gt 1 ]; then
    while IFS= read -r f; do FILES+=("$f"); done \
      < <(find "$LOG_DIR" -maxdepth 1 -name 'app.log.*' -mtime "-${DAYS}" 2>/dev/null | sort)
fi

# read_logs <keyword>：读取匹配行，并按 SINCE 过滤
read_logs() {
    local kw="$1"
    for f in "${FILES[@]}"; do
        grep -h "$kw" "$f" 2>/dev/null || true
    done | if [ -n "${SINCE:-}" ]; then
        awk -v s="$SINCE" '{ if (substr($0,2,19) >= s) print }'
    else
        cat
    fi
}

echo "=============================================================="
echo " 加密通道升级率（H1 决策依据）"
echo " 范围: ${FILES[*]:-<无日志>}"
echo " 起点: ${SINCE:-<全部历史>}"
echo "=============================================================="

echo
echo "--- 1) 新通道首次出现（发版生效的铁证）---"
HIT=0
out=$(read_logs "encryption_new_client_first_seen" \
      | grep -v "ua_kind=script" | grep -v "ua_kind=devtools" \
      | grep -vi "wechatdevtools" || true)
[ -n "$out" ] && { echo "$out"; HIT=1; }
[ "$HIT" -eq 0 ] && echo "（无）尚未观察到任何真实用户端的 gcm / cbc-hmac 请求"

echo
echo "--- 1b) 研发工具自测记录（证明代码已支持，但不是发版证据）---"
DEV=0
out=$(read_logs "encryption_devtools_new_mode")
[ -n "$out" ] && { echo "$out" | tail -3; DEV=1; }
[ "$DEV" -eq 0 ] && echo "（无）"

echo
echo "--- 2) 最新一次 5 分钟模式分布 ---"
LAST=$(read_logs "encryption_mode_usage_5m" | tail -1)
if [ -n "$LAST" ]; then echo "$LAST"; else echo "（无，需等埋点运行满 5 分钟且有流量）"; fi

echo
echo "--- 3) 累积分布（按 模式/客户端类别 分组求和）---"
echo "    说明: devtools=研发自测(不算发版)  script=本机脚本  miniapp/wechat-webview=真实用户"
read_logs "encryption_mode_usage_5m" \
| grep -oE "'(legacy|gcm|cbc-hmac|none)/[a-z-]+': [0-9]+" \
| sed -E "s/'([a-z/-]+)': ([0-9]+)/\1 \2/" \
| awk '{s[$1]+=$2} END {for (k in s) printf "  %-28s %d\n", k, s[k]}' \
| sort -k2 -rn

echo
echo "--- 4) 结论 ---"
ALL_MODES=$(read_logs "encryption_mode_usage_5m")

# 真实用户端的新通道（排除 devtools / script）
NEW_REAL=$(printf '%s\n' "$ALL_MODES" \
  | grep -oE "'(gcm|cbc-hmac)/(miniapp|wechat-webview)': [0-9]+" \
  | sed -E "s/.*: ([0-9]+)/\1/" | awk '{s+=$1} END{print s+0}')
# 真实用户端的 legacy（排除 script；devtools 不会走 legacy）
LEG_REAL=$(printf '%s\n' "$ALL_MODES" \
  | grep -oE "'legacy/(miniapp|wechat-webview|other)': [0-9]+" \
  | sed -E "s/.*: ([0-9]+)/\1/" | awk '{s+=$1} END{print s+0}')
# 研发自测（仅作参考）
NEW_DEV=$(printf '%s\n' "$ALL_MODES" \
  | grep -oE "'(gcm|cbc-hmac)/devtools': [0-9]+" \
  | sed -E "s/.*: ([0-9]+)/\1/" | awk '{s+=$1} END{print s+0}')

echo "  真实用户端: 新通道 ${NEW_REAL:-0} 次 / legacy ${LEG_REAL:-0} 次"
echo "  研发自测:   新通道 ${NEW_DEV:-0} 次（不计入）"

if [ "${NEW_REAL:-0}" -gt 0 ]; then
    TOTAL=$((NEW_REAL + LEG_REAL))
    RATE=$(awk -v n="$NEW_REAL" -v t="$TOTAL" 'BEGIN{printf "%.1f", (t>0? n*100/t : 0)}')
    echo "  ✅ 真实用户已使用新通道，覆盖率约 ${RATE}%"
    echo "     → 小程序发版已生效；待覆盖率接近 100% 再开严格模式"
else
    echo "  ⛔ 真实用户端 0 次新通道请求 —— 只有研发自测"
    echo "     → 线上仍是旧版小程序：或未发版，或用户未更新"
    echo "     → 禁止开启 ENCRYPTION_SESSION_ONLY=true"
fi
