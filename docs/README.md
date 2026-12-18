# 文档地图

> **最后更新**：2026-12-18 · **适用版本**：0.7.10
> **事实源**：文档体系本身以本文件为准；版本号以 `package.json` 的 `version` 为准
> 这份索引回答四件事：**遇到问题该看哪份文档、哪份文档说了算、改完代码要同步哪里、文档怎么长期维护。**
> 面向 AI 代理与新贡献者。先读 [`AGENTS.md`](../AGENTS.md)，再按本文的阅读顺序进入。
> **本文不回答**：产品用法（→ [`README.md`](../README.md)）、代码分层（→ [`architecture.md`](./architecture.md)）、排期与任务状态（→ [`ROADMAP.md`](../ROADMAP.md)）。

---

## 1. 按任务阅读（agent coding）

> **不要开题就通读全部文档。** 分层文档里大半与当前改动无关；
> 按任务取最小集，能省下每个任务数万 token 的上下文预算。

**开工前必读**：[`AGENTS.md`](../AGENTS.md) §4（不变式）+ 开工单（规模 L 或触及授权 / 迁移 / 写盘 / IPC 契约时，才落成 [`docs/tasks/`](./tasks/README.md) 任务卡）。

| 我要改 | 先读（按序） | 明确不读 |
| --- | --- | --- |
| 文件重命名 / 删除 / 导出 | `AGENTS.md` §4.4 → `src/lib/fs/` → `src/hooks/useFileOperations.ts` | decisions、ROADMAP |
| 身份 / 持久化 / 迁移 | [`data-model.md`](./data-model.md) → `src/lib/persistence/` | architecture、ipc |
| 新增 / 修改 IPC | [`ipc.md`](./ipc.md) → `electron/main/authorization.cjs` | decisions、ROADMAP |
| 搜索 / 筛选 / 位置 | `AGENTS.md` §4.3 → `src/lib/filter/` | ipc、external |
| 缩略图 / 媒体 / 性能 | `AGENTS.md` §4.6 → `src/lib/cache/` → `electron/main/media-pipeline.cjs` | decisions |
| 主题 / 视觉 | [`design-baseline.md`](./design-baseline.md) → `AGENTS.md` §4.7 → `src/styles/styles.css` → `src/components/common/` | 其余全部 |
| 动效 / 交互反馈 | [`design-baseline.md`](./design-baseline.md) → [`motion.md`](./motion.md) → `src/styles/styles.css` → `AGENTS.md` §4.7 | decisions、ROADMAP |
| 人脸 / 重复检测 / 连拍挑片 | [`architecture.md`](./architecture.md) 对应节 → `electron/main/face/`、`src/lib/duplicate/` 或 `src/lib/culling/` | external |
| 打包 / 发布 / 版本 | [`quality.md`](./quality.md) §1 → `build/` → `scripts/release.sh` | data-model、ipc |
| 产品方向 / 任务状态 | [`ROADMAP.md`](../ROADMAP.md) §4 / §10（最近批次看 §4.11） | 其余全部 |
| 项目状态 / 路线判断 | [`README.md`](../README.md)「项目状态」→ [`ROADMAP.md`](../ROADMAP.md) §0.1 / §4.11 / §10.2 | 其余全部 |
| 用户可感知的行为 | [`README.md`](../README.md) | 其余全部 |
| 外部依赖 / 网络边界 | [`external.md`](./external.md) | 其余全部 |
| 跨领域 / 结构性改动 | [`architecture.md`](./architecture.md) → [`decisions.md`](./decisions.md) → [`quality.md`](./quality.md) | README |
| 查历史版本 / 维护文档 | [`CHANGELOG.md`](../CHANGELOG.md) → [`archive/CHANGELOG-0.4-0.6.md`](./archive/CHANGELOG-0.4-0.6.md) → 本文 §2 / §6 | 其余全部 |

**新贡献者第一次进入**：按 `AGENTS.md` → `architecture.md` → `data-model.md` → `ipc.md` → `quality.md` 顺序通读一遍，之后按上表取用。
**写提交说明 / 复盘**：[`CHANGELOG.md`](../CHANGELOG.md)。

### 按模块补充定位（从 AGENTS.md 迁入的逐文件入口）

| 我要改… | 先看 |
| --- | --- |
| 导入 / 扫描 / 缩略图 / EXIF | `electron/main/media-pipeline.cjs`、`src/hooks/useIngestPipeline.ts`、`src/hooks/useLibraryImport.ts`、`src/hooks/useDragAndDrop.ts` |
| 文件重命名 / 删除 / 移动 / 导出 | `src/hooks/useFileOperations.ts`、`src/lib/fs/fileOperations.ts`、`src/lib/fs/renamePlan.ts`、`electron/main/data-assets.cjs` |
| 收藏 / 标签 / 相簿 / 时间修正 | `src/hooks/usePersistedLibraryData.ts`、`src/lib/persistence/persistence.ts`、`src/lib/media/photoIdentity.ts`、`src/lib/tags/tagAdmin.ts` |
| 搜索 / 筛选 / 位置 | `src/lib/filter/filters.ts`、`src/lib/filter/location.ts`、`src/components/filter/FilterPanel.tsx` |
| 虚拟网格 / 列表 / 卡片 | `src/components/grid/ImageGrid.tsx`、`VirtualGrid.tsx`、`VirtualList.tsx`、`ImageCard.tsx`、`src/hooks/useVirtualViewport.ts` |
| QuickLook / 视频 | `src/components/detail/QuickLook.tsx`、`VideoPlayer.tsx`、`src/hooks/useQuickLook.ts` |
| 时光画廊 / 地图 / 人物 | `src/components/timeline/TimelineGallery.tsx`、`src/components/map/LocationMap.tsx`、`src/components/people/PeopleView.tsx`、`src/lib/geo/`、`src/lib/people/`、`electron/main/face/` |
| 重复检测 | `src/components/duplicate/DuplicateDetector.tsx`、`src/lib/duplicate/duplicateDetection.ts`、`electron/lib/dhash.cjs` |
| 连拍挑选 / 画质 | `src/components/culling/BurstView.tsx`、`src/lib/culling/burst.ts`、`src/lib/culling/quality.ts` |
| AI / 检查更新 | `electron/main/ai.cjs`、`updater.cjs`、`src/services/aiService.ts`、`src/hooks/useUpdateChecker.ts`、`src/components/modal/AiSettingsModal.tsx` / `src/components/about/AboutView.tsx`（设置 · 关于） |
| 设置 / 关于 / 更新入口 | `src/components/settings/SettingsView.tsx`、`src/components/settings/CachePanel.tsx`、`src/components/about/AboutView.tsx`、`src/hooks/useUpdateChecker.ts` |
| 数据与备份 / 诊断包 | `src/components/modal/DataAssetsModal.tsx`、`electron/main/data-assets.cjs`、`electron/main/config-backup.cjs`、`electron/main/diagnostics.cjs` |
| 主题 / 视觉 | `src/styles/styles.css`、`src/components/common/`、`src/components/icons/` |
| 布局 / 窄窗侧栏让位 | `src/lib/state/effectiveLayout.ts`、`src/hooks/useEffectiveLayout.ts`、`src/lib/state/layout.ts` |
| 设置页搜索与导航 | `src/components/settings/SettingsView.tsx`、`src/lib/ui/searchResultNav.ts` |
| 打包 / 体积 | `package.json` 的 `build` 字段、`build/afterPack.js`、`build/recompressDmg.js`、`build/makeUpdateChecksums.js` |
| 应用菜单能触发什么 | `electron/main/menu.cjs`（发送端）+ `src/hooks/useAppMenuEvents.ts`（订阅端），两处对照 |
| 加一个弹窗 / 改整页视图 | 开关加在 `src/hooks/useAppModals.ts`；渲染加在 `src/components/layout/AppOverlays.tsx` 或 `AppViews.tsx` |
| 安全边界 | `electron/main/authorization.cjs`、`electron/lib/csp.cjs`、`docs/architecture.md` §4.6、`docs/decisions.md` ADR-004 / ADR-005 / ADR-017 |

新增一类东西（整页视图 / hook / IPC 通道 / 持久化字段 / 纯逻辑与测试 / 主进程测试 / 文件操作 / 主题）的分步清单，见 [`architecture.md`](./architecture.md) §6。

### 必读与参考

文档分两层，**通读不是默认动作**：

| 层 | 内容 | 什么时候读 |
| --- | --- | --- |
| **必读** | [`AGENTS.md`](../AGENTS.md) §4 的不变式 + 本次任务的任务卡 | 每次开工前；改什么读什么，只读相关那一节 |
| **参考** | 其余分层文档（architecture / data-model / ipc / external / privacy / quality / decisions / 审查快照） | 需要解释「为什么」或「改一处要动哪里」时按上表查 |

一份文档如果只是在复述代码能回答的事实，它属于参考，不属于必读；反过来，凡是「不看就会写坏」的约束，必须在 `AGENTS.md` §4 里有一句话，而不是散布在别处。

---

## 2. 文档分层与命名规范

按「读者是谁、多久看一次」分四层，**层决定命名、头部与修改纪律**：

| 层 | 位置 | 读者与目的 | 修改纪律 |
| --- | --- | --- | --- |
| **入口文档** | 根目录：`README.md` / `AGENTS.md` / `ROADMAP.md` / `CHANGELOG.md` | 用户、贡献者、代理的第一落点；只写稳定口径与导航 | 随功能 / 发布同步；结构改动先看 §4 引用关系 |
| **分层参考** | `docs/*.md`（architecture / data-model / ipc / external / privacy / quality / decisions / motion） | 解释「为什么」与「改一处要动哪里」 | 必须带头部四行；事实变了就改，不保留过时措辞 |
| **任务卡** | `docs/tasks/<编号>.md` | 单个任务从开工到收尾的改动面、必读、验证 | 随任务走：完成后删除或缩成一行结论，**不是状态源** |
| **快照与归档** | `docs/<主题>-review-<日期>.md`、`docs/archive/` | 特定时点的审查结论与历史记录 | **只增不改**：复审另起新文件；归档只搬不改写、修相对链接 |

### 命名与格式约定

- **文件名**：根文档固定大写名；`docs/` 下分层文档用小写 kebab-case（如 `data-model.md`）；审查快照用 `<主题>-review-<YYYY-MM>` 或 `<主题>-review-<YYYY-MM-DD>`（同月多轮补日期，旧文件不改名）；任务卡用编号（`docs/tasks/F36.md`）。
- **分层文档头部**（前 600 字符内，`docsConsistency.test.ts` 会检查）：

```text
> **最后更新**：YYYY-MM-DD · **适用版本**：x.y.z
> **事实源**：<代码路径或命令>
> 本文回答：… **不回答**：…（→ 去哪看）
```

- **入口文档**：`README.md` / `AGENTS.md` / `ROADMAP.md` 必须有一行「当前版本」且与 `package.json` 一致；`README.md` 的必备章节（项目状态 / 快速开始 / 功能 / 快捷键 / 配置与数据 / 隐私与安全 / 技术架构 / 已知限制 / 常见问题）被守卫钉住，重排时保留标题。
- **新增文档**：先在本文 §4 职责边界与 §7 目录登记，再写正文；`docs/` 顶层文件必须全部在本文出现（守卫检查），未登记的新文件会让 `npm run check` 失败。
- **新 ADR**：`docs/decisions.md` 末尾追加，同步更新顶部索引表与「最后更新」；ADR 编号只增不复用。

---

## 3. 单一事实源

同一件事只允许一个地方说「算数」，其余地方只能是快照或引用。

| 事实 | 唯一事实源 | 其他文档的角色 |
| --- | --- | --- |
| 版本号 | `package.json` 的 `version` | README / AGENTS / ROADMAP / CHANGELOG 只引用，由 `docsConsistency.test.ts` 校验一致 |
| 现在能做什么 | 代码 + [`README.md`](../README.md) | ROADMAP 只谈方向，不重复功能清单；隐私细节归 [`privacy.md`](./privacy.md) |
| 任务状态 | [`ROADMAP.md`](../ROADMAP.md) §10 | §4 的批次节只写退出标准；CHANGELOG 只写已交付 |
| 产品方向 / 优先级 | [`ROADMAP.md`](../ROADMAP.md) §4 | §10 的任务不得自行改变 §4 的优先级 |
| 项目状态 / 路线范围 | [`ROADMAP.md`](../ROADMAP.md) §4.11 + [`README.md`](../README.md)「项目状态」 | §10 的任务清单 |
| 已交付事实 | [`CHANGELOG.md`](../CHANGELOG.md) | 历史日期与数字是快照，不回改 |
| 架构、分层、依赖方向 | [`docs/architecture.md`](./architecture.md) + `layering.test.cjs` | 口头约定不算数，测试才算 |
| 领域类型与字段 | `src/types/index.ts` | 文档只解释「为什么」，不复制字段表 |
| 落盘文件与迁移规则 | [`docs/data-model.md`](./data-model.md) + `migrations.cjs` | 文档解释职责与失败语义 |
| IPC 通道清单 | `tests/main-process/ipc-contract.test.cjs` 的 `CHANNELS` | [`docs/ipc.md`](./ipc.md) 只讲规则，不列通道名 |
| 外部依赖清单 | `package.json` | [`docs/external.md`](./external.md) 只讲边界与理由 |
| 验证基线 | [`docs/quality.md`](./quality.md) + `package.json` scripts | 文档不写死测试数量，以命令输出为准 |
| 设计基准（品味 / 视觉 / 交互取舍） | [`docs/design-baseline.md`](./design-baseline.md) + `src/styles/styles.css` 令牌 | 审查快照与 `motion.md` 是历史与执行细则；冲突时以基准与令牌为准 |
| 关键决策 | [`docs/decisions.md`](./decisions.md) | 决策变更先加 ADR，再改代码 |

### 冲突处理

1. 方向与优先级冲突 → `ROADMAP.md` §4。
2. 任务状态冲突 → `ROADMAP.md` §10。
3. 行为冲突 → 代码 + `README.md`，并立即修正文档。
4. 数字冲突 → 以命令输出为准；文档里的历史数字标注「当时口径」。
5. 不要靠「以后再同步」留下互相矛盾的文档。

---

## 4. 文档职责边界

| 文档 | 回答什么问题 | **不回答**（去哪看） | 什么时候必须改 |
| --- | --- | --- | --- |
| `README.md` | 用户能做什么、怎么用、边界在哪（**只写用户可感知的稳定行为**，不写实现细节） | 技术实现（→ docs/）、隐私完整口径（→ `privacy.md`）、排期（→ ROADMAP） | 功能 / 快捷键 / 配置 / 已知限制变化 |
| `AGENTS.md` | 代理与新人怎么安全地改 | 细节分层（→ architecture / ipc / data-model） | 命令、不变式、陷阱、禁区变化 |
| `architecture.md` | 怎么分层、改一处要动哪里 | 字段（→ types）、通道名（→ 冻结清单） | 目录 / 依赖方向 / 扩展流程 / 结构性债务变化 |
| `data-model.md` | 数据以什么为身份、存哪、怎么迁移 | 字段 schema（→ types / store） | 身份语义、落盘文件、迁移规则变化 |
| `ipc.md` | 一个通道要同步哪几处、返回什么 | 通道清单（→ `CHANNELS`） | 契约规则、授权规则变化 |
| `external.md` | 能连什么、为什么只有这些 | 依赖版本（→ `package.json`） | 新增 / 移除外部能力 |
| `privacy.md` | 面向用户：碰哪些数据、三条联网通道、哪些事不做、密钥与诊断包边界 | 功能用法（→ README）、字段（→ types） | 联网通道、密钥存储、诊断包范围变化 |
| `quality.md` | 怎么证明没改坏 | 具体测试用例（→ `tests/`） | 命令、测试分层、DoD、棘轮规则变化 |
| `decisions.md` | 为什么是现在这样 | 实现细节 | 关键取舍变化 |
| `design-baseline.md` | 显影的品味、审美与视觉 / 交互取舍；新增界面怎样不偏离；什么算改基准 | 动效编排细则（→ `motion.md`）、令牌取值（→ `styles.css`）、排期（→ `ROADMAP.md` §4）、历史审查（→ 快照与归档） | 色板 / 字体 / 圆角 / 动效 / 布局模型 / 材质分层等基准变化（先写 ADR） |
| `motion.md` | 动效怎么编排、为什么这么走、哪些地方刻意不动 | 令牌取值（→ `styles.css`）、排期（→ `ROADMAP.md` §4） | 交互节奏、开合顺序、固定预览与分区导航的规则变化 |
| `design-review-2026-12.md` | 展示与交互的审查结论、优化方案、验收口径 | 实现细节（→ 组件代码）、排期（→ `ROADMAP.md` §4） | 复审时另起新文件，不改旧快照 |
| `critical-review-2026-12.md` | 第一轮工程与架构的对抗性审查：会伤到用户的缺陷、架构内聚、过度工程、修复优先级 | 展示与交互（→ `design-review-2026-12.md`）、排期（→ `ROADMAP.md` §4） | 复审时另起新文件，不改旧快照 |
| `critical-review-2026-12-11.md` | 第二轮审查：修复核验、启动与预览成本、可以突破的约束、下一批优先级 | 第一轮完整论证（→ `critical-review-2026-12.md`）、排期（→ `ROADMAP.md` §4） | 复审时另起新文件，不改旧快照 |
| `craft-review-2026-12-15.md` | 工艺与界面细节复审：实机截图与 DOM 实测下的已修项、未修项（窄窗让位、字号双轨等）与方案 | 工程架构（→ `critical-review-2026-12-11.md`）、排期（→ `ROADMAP.md` §4） | 复审时另起新文件，不改旧快照 |
| `tasks/` | 一个任务从开工到收尾：改动面、必读、验证命令、验收信号 | 任务状态（→ `ROADMAP.md` §10）、方向（→ §4） | 任务开工 / 收尾、验收口径变化 |
| `ROADMAP.md` | 为什么做（§4）、具体任务与状态（§10） | 已交付事实（→ CHANGELOG） | 定位、优先级、批次主题、任务状态变化 |
| `CHANGELOG.md` | 当前主线系列（0.7.x 及以后）每个版本交付了什么 | 更早版本逐版细节（→ `archive/`）、未交付计划（→ ROADMAP） | 每次发布；开启新主线系列时把上一系列归档 |
| `archive/` | 历史快照：旧版 CHANGELOG（v0.4.0–v0.6.9）、历史评审与性能基线（`archive/reports/`），不参与日常阅读路径 | 当前状态（→ 根文档与代码） | 归档时只搬不改写；相对链接同步调整 |

**README 的边界**（2026-12-17 收口）：README 是用户手册与对外门面，不是实现说明书。判断一条内容该不该进 README：

- 用户能直接观察到、或影响用户决策（功能、快捷键、数据存哪、联网边界、已知限制）→ 写；
- 只有改代码的人才关心（内部队列、缓存结构、迁移步骤、组件拆分）→ 留在 `docs/`；
- 已在 `privacy.md` / `quality.md` 完整展开的细则 → README 只留速查表与链接，不复制论证。

---

## 5. 写作铁律

这五条是「单一事实源」能维持下去的原因，不是文风偏好。

1. **代码能回答的一律不复制**：字段名、通道名、文件清单、数量、行数、默认值、依赖版本。写进去的那一刻就开始漂移。
2. **只写三类内容**：**为什么**（取舍与理由）、**边界**（不做什么、失败怎么表现）、**导航**（改 X 去哪、看哪个文件）。
3. **每篇开头声明**：最后更新、适用版本、事实源路径，以及「本文不回答什么」。
4. **数字不写死**：需要快照时标注日期与口径，并在下一次改动时按快照保留而非回改。
5. **约定不是都值得写测试**：文档 / 约定守卫有预算（见 [`quality.md`](./quality.md)），新增前先答「这条漂移真的会造成损失吗」；答不上的写进文档，不写测试。

---

## 6. 变更同步（文档侧）

代码侧必改的位置（IPC 契约清单与生成物、持久化、主题令牌、品牌口径）见 [`architecture.md`](./architecture.md) §9。这里只管「哪份文档该改」。

| 你改了 | 必须同步 |
| --- | --- |
| 用户能感知的行为 | `README.md` + `CHANGELOG.md` |
| 任务状态 | `ROADMAP.md` §10（完成后从活跃清单移除，交付事实看 `CHANGELOG.md`） |
| 方向 / 优先级 | `ROADMAP.md` §4 |
| 分层 / 目录 / 依赖方向 | `architecture.md` |
| 身份语义 / 落盘 / 迁移 | `data-model.md` |
| 契约规则 / 授权规则 | `ipc.md` |
| 外部能力 / 依赖边界 | `external.md` |
| 命令 / 测试分层 / DoD | `quality.md` |
| 关键取舍 | `decisions.md` |
| 视觉 / 交互基准 | `design-baseline.md`（改基准同时补 ADR、守卫与视觉基线） |
| 动效 / 交互节奏 | `motion.md` |
| 开启新主线版本系列 | 把上一系列的 CHANGELOG 节移进 `docs/archive/`（只搬不改写，修相对链接），根文件保留总览与归档入口；`docsConsistency.test.ts` 会校验（ADR-036） |
| 文档本身增删 | 本文 §4 + §7 + 检查 `AGENTS.md` §6 的链接是否仍成立 |

---

## 7. 维护机制

### 日常：改代码时顺手改事实源

- **改哪份、看 §6**；文档与代码在同一个提交里改，不攒到「以后统一同步」。
- 只改事实源那一段，**不要顺手重排或全量格式化文档**（大 diff 会淹没真正的改动）。
- 拿不准某段内容该进 README 还是 `docs/`，用 §4 的三条判断；拿不准是否该加守卫，先问「这条漂移会造成损失吗」。
- 收尾跑 `npm run check`：文档一致性、链接、反引号路径、分层覆盖、文档地图覆盖、README 必备章节都在 `tests/unit/docsConsistency.test.ts` 里随单测一起跑，**没有单独的 `verify:docs`**。

### 发布时：五处回写

按 `ROADMAP.md` §11.2 的发布清单回写：§0.1 成本表、§4.2 状态列、§4.11 当前批次、§10.2 / §10.3、§6.1 实测列；同时更新 `README.md` 的「当前版本」与「项目状态」、`CHANGELOG.md` 的版本节、`AGENTS.md` 的「当前版本 / 当前批次」。漏任何一处都算发布未完成。

### 过期、归档与删除

| 对象 | 过期信号 | 处理 |
| --- | --- | --- |
| 任务卡 | 任务交付并验收 | 删除或缩成一行结论；交付事实进 `CHANGELOG.md`（留在仓库里的过期卡比没有卡更贵） |
| 审查快照 | 新一轮复审开始 | 旧快照保留原文不改；新快照另起文件并登记到本文 §4 / §7 |
| `CHANGELOG.md` | 开启新主线系列（如 0.8.x） | 上一系列搬进 `docs/archive/`（ADR-036），根文件只留当前主线与版本总览 |
| 分层文档中的数字 | 每次读到它 | 不写死；需要快照时带日期与口径，历史数字不回改 |
| 已被取代的 ADR | 决策变更 | 保留原文，标注「由 ADR-xxx 取代」，顶部索引状态同步 |

### 文档守卫（可执行的部分）

文档治理不靠记性，靠 `tests/unit/docsConsistency.test.ts` 在 `npm run verify` 里拦：

- 版本号在 README / AGENTS / ROADMAP / CHANGELOG 一致；根 CHANGELOG 只保留当前主线（ADR-036）；
- 本地 Markdown 链接可解析；反引号里的仓库路径存在；不引用已删除的 TODO 编号；
- `docs/` 分层文档都有「最后更新 / 适用版本」头；`docs/` 顶层文档都登记在本文（文档地图覆盖）；
- `README.md` 保留必备章节标题（重排不破锚点与引用）；
- 架构文档覆盖 `electron/main`、`electron/lib` 全部模块与 `src/lib` 领域目录；
- 守卫文件数量不超预算（棘轮，见 [`quality.md`](./quality.md) §1）。

新增文档时先登记本文；新增守卫时先确认它拦得住真实漂移，并接受预算约束。

---

## 8. 目录

```text
docs/
├── README.md            # 本文件：文档地图、分层与命名、单一事实源、写作铁律、维护机制
├── architecture.md      # 分层、依赖方向、数据流、扩展手册、结构性债务
├── data-model.md        # 身份语义、落盘文件、迁移规则
├── ipc.md               # 跨进程契约、授权、新增通道步骤
├── external.md          # 网络边界、运行时依赖、新增依赖判断
├── privacy.md           # 面向用户：数据、联网通道、密钥与诊断包边界
├── quality.md           # 验证基线、测试分层、DoD、棘轮
├── decisions.md         # ADR：关键决策与守卫
├── design-baseline.md   # 设计基准：品味、三律、尺度、界面范式、防漂移机制
├── motion.md            # 交互与动效编排：节奏、开合顺序、固定预览与分区导航、降级
├── design-review-2026-12.md  # 设计与交互审查：发现、方案、验收（快照）
├── critical-review-2026-12.md # 工程与架构批判性审查：缺陷、架构、优先级（快照）
├── critical-review-2026-12-11.md # 第二轮：修复核验、启动与预览成本、可突破的约束（快照）
├── craft-review-2026-12-15.md # 工艺与界面细节复审：已修 7 项、未修与方案（快照）
├── release-baseline.json # 发布产物体积基线（`npm run baseline` 维护）
├── tasks/               # 任务卡：一页式的改动面 / 必读 / 验证（状态仍在 ROADMAP §10）
│   └── README.md           #   模板与索引
└── archive/             # 历史快照，不参与阅读顺序与事实源
    ├── CHANGELOG-0.4-0.6.md  # v0.4.0–v0.6.9 逐版细节（ADR-036）
    └── reports/         # 历史评审、方案与性能基线（2026-12 起）
```
