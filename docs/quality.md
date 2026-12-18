# 质量基线

> **最后更新**：2026-12-17 · **适用版本**：0.7.10
> **事实源**：`package.json` 的 `scripts`、`tests/`、`vitest.config.mts`
>
> **一条命令证明没改坏：`npm run verify`。**
> 本文只写「怎么验证、验证什么、什么算完成」，不写会漂移的测试数量 —— 数字以命令输出为准。

---

## 1. 命令

| 命令 | 作用 | 什么时候跑 |
| --- | --- | --- |
| `npm run verify` | `typecheck` + `lint` + `format:check` + `test` | 每次提交前（默认） |
| `npm run check` | `verify` 的静默包装：日志落 `.logs/verify.log`，成功只回一行 | agent / 脚本调用（省上下文，判定标准不变） |
| `npm run verify:fails` | 不重跑验证，从 `.logs/verify.log` 抽去重后的失败要点（前 30 条） | `check` 失败后定位；agent 默认后续动作 |
| `npm run verify:stats` | 读 `.logs/verify-runs.log`：命令级通过率、平均 / 中位耗时 | 回看验证成本趋势（不参与判定） |
| `npm run verify:full` | `verify` + `build` | 改构建 / 打包 / 入口时 |
| `npm run verify:ci` | `npm ci` → `verify` → 恢复演练 → `build` | 干净机器 / 换机复现；与 CI 同链路 |
| `npm run release:check` | 清单对账 → 真启动冒烟（**不产出安装包**） | 打包前的预检 |
| `npm run release:build` | `release:check` + `dist:mac` + SHA256SUMS + 写入基线 | 真正出包时（发版主命令） |
| `npm run release:checklist` | 秒级、只读：把 §9 里机器能判定的部分逐项核对，判不了的标「需人工」 | 发版前先跑一次；随时想确认状态时 |
| `npm run baseline` | 只采集并对比 dist / 发布产物体积 | 查体积回归 |
| `npm run baseline:times` | 手动记录启动 / 首屏时间到当前版本基线 | 有真实测量结果时 |
| `npm run verify:release` | `verify:full` + `test:smoke`（真沙箱） | 发版前；受限环境改用 `test:smoke:no-sandbox` |
| `npm run test:main -- <关键字>` | 只跑文件名匹配的主进程测试 | 调试单个测试 |
| `npm run test:e2e` | 构建后用 Playwright 启动真实 Electron：主链路回归 + 六张截图基线 + 启动预算 | 改动 UI / 窗口 / 主题时，以及发版前 |
| `npm run test:e2e:update` | 同上，并重写截图基线 | 确认样式变化是有意的之后 |
| `npm run ipc:gen` | 从 `electron/ipc-manifest.cjs` 生成 preload 与 IPC 类型面 | 改了 IPC 清单后；产物过期会被 `ipc-generated` 守卫拦下 |

其余脚本（`typecheck` / `lint` / `format:check` / `test:unit` / `test:main` / `test:smoke` / `build` / `electron:build`）见 `package.json` 的 `scripts` —— 那里是唯一源，本文不复制。

### 为什么有 `npm run check`

`verify` 的输出在千行量级（`test:main` 一个命令就占绝大部分）。人读没问题，
agent 把整段读进上下文等于每次验证烧掉上万 token，而且噪声会淹没真正的错误。

`npm run check` **只是 `verify` 的包装**，判定标准一字不改：

- 成功：`OK verify 7s`（一行）；
- 失败：`error TS` / `×` / `FAIL` / `AssertionError` 命中行（前 40 条）+ 日志末尾 40 行；
  agent 只想要失败要点时跑 `npm run verify:fails`（只读同一份日志、去重、不重跑、不带末尾输出）；
- 全量日志永远在 `.logs/verify.log`（已 gitignore），复核用 `grep -n "error TS" .logs/verify.log`。

它不替代 `verify`：脚本调用的仍是同一条命令，`release.sh` / CI 也继续用 `verify`。

### 为什么只有一个 linter

`npm run lint` = `oxlint --type-aware .`，一个工具覆盖 JS / CJS / MJS / TS / TSX。

历史上是两层（ESLint 守 JS/CJS、oxlint 守 TS），原因是 `typescript-eslint` 的 peer 范围
与 TypeScript 7 不兼容。oxlint 自带 TS 解析器，加上 `oxlint-tsgolint` 后连类型相关规则
也覆盖 —— 分层的前提消失了，2026-12-14 移除 ESLint（连带 4 个 devDependency）。

规则集以 `.oxlintrc.json` 为唯一源，其中 62 条逐条移植自 `@eslint/js` 的 `recommended`
（severity 不变），只缺 oxlint 未实现的 `no-dupe-args`（ESLint 9 起已移交 parser）
与 `no-octal`（只抓 `010` 这类遗留八进制字面量）。

**不要打开 `categories.correctness`**：它的实际内容比 `recommended` 激进得多，含
`unbound-method` / `no-floating-promises` / react-compiler 的 `set-state-in-effect` 等，
一次性会冒出数百条与「修 lint」无关的报错。要升级到那套规则，单独开一轮。

类型感知规则（`await-thenable` / `no-unnecessary-type-assertion`）对 `**/*.cjs` 关闭：
tsgolint 走 `require()` 的跨模块推断在 CJS 侧不可靠（实测 7 处全是误报）。CJS 侧的能力
边界因此与旧 ESLint 一致 —— 只跑非类型规则。

### 发布脚本的边界

`scripts/release.sh` 是发布检查的**唯一入口**，`npm run release:check` / `release:build` 都走它。
它做三件事：对账（工作区干净 + 清单机器项）、冒烟（真启动 Electron）、出包（`--build` 才有：构建 + 校验和 + 写基线）。
它**不做**三件事：不打 tag、不 push、不上传 Release —— 对外动作必须由人来做。

**它刻意不重跑 `verify` 与恢复演练**：这两件事每次提交（`npm run check`）和每次 push（CI）都已经做过，
在出包时再装一遍依赖、再跑一遍测试，只是多等 2–5 分钟，不提供任何新信息。
换机或「我这儿碰巧能跑」的怀疑，用 `npm run verify:ci` 单独证明，不塞进发版链路。
发版链路只保留 CI 覆盖不到的两件事：**真启动冒烟**（CI 没有窗口环境）与**打包**。

- 环境注入 `ELECTRON_RUN_AS_NODE=1` 时 Electron 按 node 模式启动，冒烟跑不了：
  两种模式都直接失败，不允许「没冒烟就出包」。
- 受限环境（CI / 沙箱容器里 Chromium sandbox 无法初始化）设 `PHOTOMINDER_DISABLE_SANDBOX=1`，
  脚本改跑 `test:smoke:no-sandbox`：仍然真启动、仍然断言 0 CSP 违规 / 0 控制台错误，只是关掉进程隔离；
  收尾会提示「发布前建议在正常终端补跑 `npm run verify:release`」。
- 启动时间 / 首屏时间不在脚本里伪造：`capture-baseline.mjs` 只采 dist 与发布产物体积；
  真正测到之后用 `npm run baseline:times -- --startup <ms> --first-screen <ms>` 手动记入，
  基线条目会标 `timesSource: 'manual'`。基线一旦掺假，之后所有「有没有回归」的判断都失去意义。

### 发布清单：机器项与人工项分开

`npm run release:checklist`（F68）是 §9 人工清单的**机器可判定部分**，也是 `release.sh` 的第一道闸：

- `release.sh` **真跑**冒烟、构建与校验和，慢但完整；
- `release:checklist` 只核对状态与产物是否就位（版本号对账、`[Unreleased]`、工作区干净、tag、lock、CI 与本地链路一致、`.nvmrc`、
  体积基线、恢复与冒烟套件是否在）。秒级、只读，随时可跑。
- **判不了的项一律标 ☐ / [人工]，绝不打勾**：首启、主链路四步、误操作恢复、换机迁移、可用性与外观、分发完整性。
  守卫是 `tests/unit/releaseChecklist.test.ts`（挂载点、只读、`ok: null` 不被当成通过）。

### 文档守卫也在 verify 里

`tests/unit/docsConsistency.test.ts` 随 `test:unit` 运行，所以 `npm run verify` 天然覆盖文档：

- 版本号在 README / AGENTS / ROADMAP / CHANGELOG 一致；
- 所有 Markdown 链接可解析；
- 文档中反引号引用的仓库路径真实存在；
- `docs/` 每篇分层文档都有「最后更新 / 适用版本」；
- `docs/` 顶层文档与根入口文档全部登记在 `docs/README.md` 的文档地图；
- `README.md` 保留必备章节标题（重排不破引用锚点）；
- 架构文档覆盖 `electron/main`、`electron/lib` 的全部模块与 `src/lib` 的领域目录；
- 根 `CHANGELOG.md` 只保留当前主线系列（0.7.x 及以后），更早版本在 `docs/archive/` 且不重复维护（ADR-036）。

**不需要额外加 `verify:docs` 脚本**——多一条命令就多一个被遗忘的入口。

### 文档 / 约定守卫有预算（棘轮）

单一事实源救了 agent coding，但「改一处代码要同步五处」的成本也开始反噬：分层文档与 `AGENTS.md` 已经相当可观，测试里也有一批只守文档与约定的文件。它们能拦住真实漂移（版本号、链接、品牌口径），但**不是所有约定都值得写测试**——守卫太多，改代码前要先改五个文档，人就开始绕路。

预算按**条数**卡，与测试总量无关（总量会涨，比例会骗人）：

- 文档 / 约定守卫 **不超过 12 个测试文件**（当前清单见 `docsConsistency.test.ts` 的 `GUARD_FILES`，它同时是唯一清单）；
- 新增前先答一句：**这条漂移真的会造成损失吗？** 答案是「读者不习惯」就不写测试，写进文档即可；
- 清单只降不升：删掉一条守卫不需要理由，加一条需要说明它拦住了什么。

**为什么不按总测试数算比例**：加了 20 个算法测试就能顺手多塞 2 个守卫，预算形同虚设。条数是硬上限。

**球门在测试里**：`docsConsistency.test.ts` 同时断言「清单里的文件真实存在」与「条数不超预算」，防止「删掉守卫也算达标」。

---

## 2. 测试分层

| 层 | 位置 | 运行方式 | 适合测什么 | 不适合测什么 |
| --- | --- | --- | --- | --- |
| 纯函数单测 | `tests/unit/*.test.ts` | Vitest，自动发现 | 算法、筛选、时间语义、布局、格式化、静态断言 | DOM、IPC、文件系统 |
| 主进程集成 | `tests/main-process/*.test.cjs` | Node + 打桩 electron，自动发现 | IPC 契约、安全边界、存储、迁移、更新、崩溃、人脸算法 | 真实窗口、真实渲染 |
| 端到端冒烟 | `tests/smoke/electron-smoke.cjs` | 真启动 Electron（临时 `appData`，不碰真实配置） | 启动、CSP、控制台错误、基本渲染 | 细粒度逻辑 |
| 端到端回归 | `tests/e2e/*.spec.mjs` | Playwright 启动真实 Electron（临时 `appData` + 生成样张）；`npm run test:e2e` | 主链路、截图基线、启动与详情首帧预算 | 纯函数细节、CI 上的像素比对 |
| 恢复演练 | `tests/recovery/run.cjs` | Node + 打桩 electron，临时 HOME / userData | `.bak` 恢复、`orphans` 重连、废纸篓撤销、配置导入导出 | 真实 GUI 操作 |
| 静态守卫 | 混在上两层 | 读源码断言 | 分层、唯一入口、品牌、文档一致、设计令牌、网络出口、授权写入点、持久化身份 | 运行时行为 |

### 自动发现

- **单测**：`vitest.config.mts` 的 `include: ['tests/unit/**/*.test.ts']`。
- **主进程**：`tests/main-process/run.cjs` 扫描同目录 `*.test.cjs`，按文件名排序，每个文件独立进程；
  默认最多 4 路并发（不超过 CPU 核数；`PM_TEST_CONCURRENCY=1` 退回串行），输出按文件名顺序回放：
  通过的文件只回一行 `PASS <file> <ms>`，失败的文件整块输出（`PM_TEST_VERBOSE=1` 全量回放）。
  一个文件几十行 PASS 对 agent 是纯噪声，会淹没真正的失败行；判定只认退出码。
- **e2e**：`playwright.config.mjs` 的 `testDir: tests/e2e` + `*.spec.mjs`，串行单 worker；
  截图基线在 `tests/e2e/__screenshots__/`，绑定当前 macOS arm64 的字体渲染，样式改动确认无误后用
  `npm run test:e2e:update` 重写。

新增测试**不需要改 `package.json`**。这是为了避免「加了测试但忘了挂进脚本」的基线漏洞。

### 主进程测试的四条硬约束

1. 用 `tests/main-process/harness.cjs` 的 `loadMainProcess()`，不要真启动 Electron。
2. 一个文件一个进程：harness 在同一进程里不能二次 `require(main.cjs)`。
3. 断言失败要给出可定位信息（文件:行号 / 实际 vs 期望），不要只写 `assert failed`。
4. 等启动装配用 `waitForStartup(userData)`，等窗口用 `waitForMainWindow(app)`，**不要写固定延时**。

**为什么不能用固定延时**：窗口与守卫都建在 `ready` 的异步链上（读配置 → 密钥迁移 → 结构迁移 → create），
实测建窗 70–80ms，机器有负载时更久。写死 `setTimeout(50)` 会在发版跑全量时假失败
（2026-12-01 先后在单实例与导航守卫两处复现）。更隐蔽的是 `setTimeout(80)`：
它可能让测试在**迁移写盘之前**就存入配置，迁移随后把刚写的数据当成旧结构拆进 `orphans`
（2026-12-09 在 `storage-recovery.test.cjs` 复现，表现为随机失败）。
`waitForStartup` 以 `migration-report.json`（装配链的最后一个落盘动作）为准，不猜时间。

---

## 3. 棘轮（ratchet）规则

有些历史债务无法一次清零，用「基线 + 只降不升」的棘轮管理：

- 基线写在守卫测试里（如 `layering.test.cjs` 的 `BASELINE`）。
- **基线内允许，基线外一律失败。**
- 修完一处后下调对应数字；**不允许上调**。
- 新增文件不在基线内，出现即失败。
- 基线不是认可，是还款计划；每笔都要在测试注释里记录日期与原因。

---

## 4. Definition of Done

按改动规模选档位，**不要给 XS 改动套完整走查**：

| 档位 | 判据 | 必须做 |
| --- | --- | --- |
| XS | 单文件：文案 / 样式 / 注释 / 测试 | 定向测试 + `npm run check` |
| S / M | 多文件，但不写盘、不改持久化 | `npm run check` + 改动面对应的 1 条手动路径 |
| L / 触盘 | 文件写盘、持久化、迁移、IPC 契约、授权 | `npm run check` + 完整走查：导入 → 选择 → 操作 → 制造一次失败 → 重启恢复 |

`npm run check` 已经覆盖 typecheck / lint / format / 单测 / 主进程测试 / 文档守卫，不再逐条复述。此外：

- [ ] 改构建 / 打包 / 入口 / 窗口 / 协议时 `npm run verify:full` 通过，必要时跑 `test:smoke`
- [ ] 新增纯逻辑有单测；新增 IPC / 权限 / 迁移 / 写盘有主进程测试
- [ ] 同步文档：行为 → `README.md`；任务 → `ROADMAP.md` §10；用户可感知 → `CHANGELOG.md`；方向 → `ROADMAP.md` §4；关键取舍 → `docs/decisions.md`（先加 ADR 再改代码）；架构 → `docs/architecture.md`

> 提交前最省事的顺序：`npm run check`（一行输出）→ 按档位手动验证 → `npm run verify:full`（如涉及构建）。

---

## 5. 环境注意事项

| 事项 | 说明 |
| --- | --- |
| Node.js | 24.x / 26+（23、25 不支持；`package.json` 的 `engines` 与 README 一致） |
| 端口 | `vite.config.mts` 的 `server.port` 与 `electron:dev` 的 `ELECTRON_START_URL` 必须一致（当前 3000） |
| 沙箱 | 本机可能无法初始化 Chromium 沙箱。开发用 `PHOTOMINDER_DISABLE_SANDBOX=1`；冒烟用 `test:smoke:no-sandbox`。**打包产物永远强制开启沙箱。** |
| 网络 | 主进程测试全部打桩，不联网；更新测试用注入的 `fetchImpl` |
| 构建 | 打包仅 macOS arm64；`electron:build` 会跑 `afterPack` 瘦身与 DMG 重压 |

---

## 6. 基线数字怎么查

不要在文档里写死测试数量：直接看 `npm run test:unit` / `npm run test:main` 的输出。
历史文档里的数字是**当时快照**，保留不回改；当前基线只认 `npm run verify` 的退出码与输出。

### Agent 效率读数

| 指标 | 怎么取 |
| --- | --- |
| 验证命令通过率 / 耗时 | `npm run verify:stats`（每次 `npm run check` 向 `.logs/verify-runs.log` 追加一行，仅命令级近似） |
| 单任务 token / 轮次 | 会话记录，任务卡收尾时人工记一句；本地无法自动采集 |
| 返工率 | `git show --stat` 对照任务卡白名单 + 人工走查打回次数 |
| 任务卡覆盖与证据完整率 | `docs/tasks/` 在用卡数 vs 当期任务；`[x]` 必须附命令输出或截图，否则记「未取得 + 原因」 |

---

## 7. CI 与本地验证

**托管 CI 已存在**：`.github/workflows/ci.yml` 在 `macos-latest` 上跑 `npm ci → npm run verify → npm run build`，
覆盖 typecheck / lint / format / 单测 / 主进程测试 / 生产构建；**不跑真启动冒烟**（需要真实 Electron 窗口环境）。
Node 版本由 `.nvmrc` 提供，时区在 `vitest.config.mts` 里钉死，与 clean runner 对齐。

- `npm run verify:ci` 把同样的链路固化成一条本地命令，换一台干净机器就能证明「不是我这儿碰巧能跑」。
- CI **不做**签名、公证、打 tag、上传 Release；发布前仍必须本地跑 `release:build`（含真启动冒烟与打包）。
- 人工发布清单共 6 项（写在 `ROADMAP.md` §9，`release:checklist` 同步列出）：首启、主链路四步、误操作恢复、换机迁移、可用性与外观、分发完整性。
  §6.3 的七个可用性脚本已并进这 6 项，不单列。
- 干净 clone 的基线是 CI 绿；签名 / 公证等账号相关步骤由 F36 接管，不进 CI。
