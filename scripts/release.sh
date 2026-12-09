#!/bin/sh
#
# 发布前检查 / 构建的一条命令入口。
#
# 设计边界：
#   - **不自动打 tag、不 push、不上传 Release**。这些是对外动作，必须由人来做。
#   - 版本号一致性已有机器守卫（tests/unit/docsConsistency.test.ts），
#     这里再做一次快速检查，是为了在第一秒就失败，而不是跑完测试才发现。
#   - 不假装验证过：「冒烟跑不了」就明说，并要求补跑，不放过。
#
# 用法：
#   sh scripts/release.sh              # 默认 --check：只检查，不产出安装包
#   sh scripts/release.sh --build      # 完整检查 + 构建 DMG/ZIP + 校验和 + 基线
#
# 本机环境注入 ELECTRON_RUN_AS_NODE=1 时 Electron 会按 node 模式启动，
# 冒烟无法运行。--check 会跳过并提示；--build 会直接失败。
# 若只是想复用现有 node_modules 跑一遍（不做干净安装验证），
# 设 PM_REUSE_NODE_MODULES=1。

set -eu

ROOT=$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)
cd "$ROOT"

MODE=${1:---check}
VERSION=$(node -p "require('./package.json').version")

fail() {
  printf '✗ %s\n' "$*" >&2
  exit 1
}
info() {
  printf '→ %s\n' "$*"
}
ok() {
  printf '✓ %s\n' "$*"
}

info "版本 $VERSION · 模式 $MODE"

# ---------------------------------------------------------------- 1. 版本对账
if [ -n "$(git status --porcelain)" ]; then
  fail '工作区不干净：发布前先提交或 stash（否则 tag 与代码对不上）'
fi
ok '工作区干净'

for doc in README.md AGENTS.md ROADMAP.md CHANGELOG.md; do
  grep -q "$VERSION" "$doc" || fail "$doc 中没有版本号 $VERSION"
done
ok 'README / AGENTS / ROADMAP / CHANGELOG 均含当前版本'

if git rev-parse -q --verify "refs/tags/v$VERSION" >/dev/null; then
  info "tag v$VERSION 已存在"
else
  info "tag v$VERSION 尚未创建 —— 本脚本不自动打 tag / push"
fi

# ---------------------------------------------------------------- 2. 可复现检查
run_verify() {
  if [ "${PM_REUSE_NODE_MODULES:-0}" = "1" ]; then
    info 'PM_REUSE_NODE_MODULES=1：用现有 node_modules 跑 verify'
    npm run verify
  else
    info '干净安装校验：npm ci → verify → build'
    npm run verify:ci
  fi
}

run_verify
ok '类型检查 / lint / 格式 / 三层测试 / 构建通过'

info '恢复演练（临时 HOME / 临时 userData）'
npm run test:recovery
ok '.bak 恢复 / 路径重连 / 回收站撤销 / 配置导入导出 全部通过'

# ---------------------------------------------------------------- 3. 真启动冒烟
SMOKE_SKIPPED=0
SMOKE_NO_SANDBOX=0
if [ "${ELECTRON_RUN_AS_NODE:-}" = "1" ]; then
  SMOKE_SKIPPED=1
  info 'ELECTRON_RUN_AS_NODE=1：冒烟无法在本环境运行'
  if [ "$MODE" = '--build' ]; then
    fail '构建发布必须在正常终端跑过冒烟：请在干净终端执行 npm run verify:release'
  fi
else
  if [ "${PHOTOMINDER_DISABLE_SANDBOX:-0}" = "1" ]; then
    # 受限环境（CI / 沙箱容器）里 Chromium 的 sandbox 无法初始化，Electron 会以
    # SIGTRAP 退出。项目本来就有 no-sandbox 变体，这里沿用同一条判定：
    # 仍然真启动、仍然断言 0 CSP 违规 / 0 控制台错误，只是关掉进程隔离。
    info 'PHOTOMINDER_DISABLE_SANDBOX=1：以 no-sandbox 变体跑冒烟（受限环境）'
    npm run test:smoke:no-sandbox
    ok 'Electron 真启动冒烟通过（no-sandbox 变体）'
    SMOKE_NO_SANDBOX=1
  else
    npm run test:smoke
    ok 'Electron 真启动冒烟通过'
  fi
fi

# ---------------------------------------------------------------- 4. 构建与基线
case "$MODE" in
--check)
  node scripts/capture-baseline.mjs
  ;;
--build)
  info '构建 DMG / ZIP 并生成 SHA256SUMS'
  npm run dist:mac
  ok '发布产物已生成在 release/'
  node scripts/capture-baseline.mjs --write
  ;;
*)
  fail "未知模式：$MODE（可用 --check / --build）"
  ;;
esac

# ---------------------------------------------------------------- 5. 人工清单
printf '\n机器检查到此为止。发布前还需要人做：\n'
printf '  1. 七个可用性脚本至少跑 6 个（ROADMAP §6.3，含「陌生下载 + 首次导入」「整理 100 张」「换机 / 迁移」）\n'
printf '  2. v0.7.3 回归基线六项（ROADMAP §9 / F68）：500 张键盘过片、标记删除失败逐项可见、退出回原网格且选择态与滚动位置不变、深浅主题、960×640 窄窗口、含视频混合库\n'
printf '  3. 浏览 / 去重 / 重命名三组核心回归脚本\n'
printf '  4. 打 tag v%s，上传 DMG + ZIP + SHA256SUMS，核对 Release 与 tag 一致\n' "$VERSION"
if [ "$SMOKE_SKIPPED" = '1' ]; then
  printf '\n  ⚠ 本环境未跑真启动冒烟，发布前必须补跑 npm run verify:release\n'
fi
if [ "$SMOKE_NO_SANDBOX" = '1' ]; then
  printf '\n  ⚠ 冒烟以 no-sandbox 变体通过（受限环境）：发布前建议在正常终端补跑 npm run verify:release\n'
fi
printf '\n完成。发布动作（tag / push / 上传）由人执行。\n'
