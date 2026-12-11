#!/bin/sh
#
# 出包的一条命令入口：检查 → 冒烟 → 构建 DMG/ZIP → 校验和 → 基线。
#
# 设计边界：
#   - **不自动打 tag、不 push、不上传 Release**。这些是对外动作，必须由人来做。
#   - **不重复上游已经跑过的验证**：`npm run check`（每次提交）与 CI（每次 push main / PR）
#     都跑过 verify + 恢复演练 + 构建。出包时只跑它们覆盖不到的两件事：真启动冒烟与打包，
#     外加秒级的 `release:checklist` 状态对账。重装依赖再验一遍不提供额外信息，只是多等 2–5 分钟。
#   - 不假装验证过：「冒烟跑不了」就明说，并要求补跑，不放过。
#
# 用法：
#   sh scripts/release.sh              # 默认 --build：检查 + 冒烟 + 出包
#   sh scripts/release.sh --check      # 只做清单 + 冒烟，不产出安装包（打包前预检）
#
# 要在「干净机器」上证明依赖能装，用 npm run verify:ci —— 那是换机复现的命令，不是发版步骤。
#
# 本机环境注入 ELECTRON_RUN_AS_NODE=1 时 Electron 会按 node 模式启动，
# 冒烟无法运行：两种模式都直接失败，不允许「没冒烟就出包」。

set -eu

ROOT=$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)
cd "$ROOT"

MODE=${1:---build}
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

# ---------------------------------------------------------------- 1. 状态对账
if [ -n "$(git status --porcelain)" ]; then
  fail '工作区不干净：发布前先提交或 stash（否则 tag 与代码对不上）'
fi
ok '工作区干净'

# 清单脚本负责版本号对账（README / AGENTS / ROADMAP / CHANGELOG）、遗留 [Unreleased]、
# tag、lock、CI 链路、.nvmrc 与体积基线；这里不重复实现同一批判定。
node scripts/release-checklist.cjs || fail '发布清单有机器项未通过（见上）'
ok '发布清单机器项通过'

# ---------------------------------------------------------------- 2. 真启动冒烟
# 冒烟是这条链路上唯一「本地必须亲自跑」的验证：CI 没有真实窗口环境，跑不了它。
[ "${ELECTRON_RUN_AS_NODE:-}" = '1' ] &&
  fail 'ELECTRON_RUN_AS_NODE=1：冒烟无法运行。去掉该变量后重跑（不要在 `npm run xxx` 串联里跑冒烟）'

SMOKE_NO_SANDBOX=0
if [ "${PHOTOMINDER_DISABLE_SANDBOX:-0}" = '1' ]; then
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

# ---------------------------------------------------------------- 3. 构建与基线
case "$MODE" in
--check)
  info '预检模式：不产出安装包'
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

# ---------------------------------------------------------------- 4. 人工清单
printf '\n机器检查到此为止。发布前还需要人做（ROADMAP §9，共 6 项）：\n'
printf '  1. 干净 macOS 账户首启：下载 DMG → 右键「打开」放行 → 首启向导 → 导入文件夹 → 从照片定位到来源\n'
printf '  2. 主链路：浏览 1000 张、清重复 100 张、批量重命名 100 张、整理 100 张（标签 / 手动相簿）\n'
printf '  3. 误操作恢复：删除后撤销、清空回收站再撤销、重命名后撤销\n'
printf '  4. 换机 / 迁移：导出整理档案 → 清空配置 → 重新导入 → 核对收藏 / 标签 / 相簿 / 时间修正\n'
printf '  5. 可用性与外观：500 张键盘过片、退出回原网格且选择态与滚动位置不变、深浅主题、960×640 窄窗口、含视频混合库\n'
printf '  6. 分发完整性：更新包 SHA256 通过、坏包拒绝、升级与回滚各走一遍；⚠ 发布说明只写用户能感知的变化\n'
if [ "$SMOKE_NO_SANDBOX" = '1' ]; then
  printf '\n  ⚠ 冒烟以 no-sandbox 变体通过（受限环境）：发布前建议在正常终端补跑 npm run verify:release\n'
fi
printf '\n完成。发布动作（打 tag v%s / push / 上传 DMG + ZIP + SHA256SUMS）由人执行。\n' "$VERSION"
