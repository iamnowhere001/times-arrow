#!/bin/sh
# Agent 专用验证入口：只回「过 / 没过 + 失败要点」，不把 1000 行进度条塞进上下文。
#
# 为什么需要它：`npm run verify` 一次正常输出约 1100 行 / 39 KB（仅 test:main 就占 1000 行），
# 而 agent 真正需要的只有三样东西 —— 退出码、失败在哪个文件、第一条错误是什么。
# 全量日志始终落到 .logs/verify.log，人排障时再看。
#
# 用法：
#   npm run check              # 全量验证，成功只打一行
#   npm run check -- <关键字>   # 透传给 test:main？不支持——要定点调试请用 test:unit / test:main
set -u

ROOT=$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd) || exit 1
LOG="$ROOT/.logs/verify.log"
mkdir -p "$ROOT/.logs" || exit 1

start=$(date +%s)
cd "$ROOT" || exit 1
npm run verify >"$LOG" 2>&1
status=$?
elapsed=$(( $(date +%s) - start ))

# 每次验证只追加一行，供 `npm run verify:stats` 读命令级通过率与耗时；
# 只落到 .logs/（已 gitignore），不进仓库，也不参与任何判定。
if [ "$status" -eq 0 ]; then outcome=OK; else outcome=FAIL; fi
printf '%s %s %s\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$outcome" "$elapsed" >> "$ROOT/.logs/verify-runs.log"

if [ "$status" -eq 0 ]; then
  echo "OK verify ${elapsed}s"
  exit 0
fi

echo "FAIL verify ${elapsed}s · 完整日志 .logs/verify.log"
echo "--- 失败要点 ---"
# 只留真正的失败行：tsc / oxlint / vitest / prettier。
# 刻意不匹配 PASS 行与「(0 errors, N warnings)」，否则失败要点会被无害输出淹没。
grep -nE 'error TS[0-9]+|FAIL |AssertionError|Code style issues|SyntaxError|^ ×' "$LOG" \
  | grep -vE '\(0 errors' \
  | head -30
echo "--- 末尾 40 行 ---"
tail -40 "$LOG"
exit "$status"
