# AGENTS.md

> 在本仓库工作的 AI 编码代理（以及新加入的人类）的操作手册。**先读这份，再动代码。**
> 文档地图与单一事实源见 [`docs/README.md`](./docs/README.md)；分层 / 依赖方向 / 扩展手册见 [`docs/architecture.md`](./docs/architecture.md)；验证基线与 DoD 见 [`docs/quality.md`](./docs/quality.md)；关键取舍见 [`docs/decisions.md`](./docs/decisions.md)。
>
> **本文件只写「不读会做错、且守卫拦不住」的规则。** 能被 `npm run check` 拦下的一律只留一行指针 —— 守卫会直接指出文件和行号，比这里的长段落更准，也不占每次会话的上下文。

---

## 0. 60 秒接手

**显影 / Proof** 是一个 MIT 许可、开源的 macOS 本地照片整理工作台：整理动作直接作用于磁盘，标注按内容指纹记录，默认不联网。当前是**公开测试分发**（ad-hoc 签名、未公证，首次启动需按 DMG 内「打开前请读.txt」右键「打开」放行），不是 App Store 应用。

开工顺序：

1. `npm install` → `npm run check`：先确认基线是绿的；失败跑 `npm run verify:fails` 看要点。
2. 按 [`docs/README.md`](./docs/README.md) 的「按任务阅读矩阵」找到你那一格，只读那一格指向的 1–2 篇。
3. `grep -rn` 找现有实现与测试，**先复用唯一入口**，不要另起一套。

**三条红线**（其余见 §4）：

- **纯本地**：除 AI 分析、可关闭的更新检查、人物模型首次下载外，不新增任何网络请求、SDK、遥测或云服务。
- **路径先授权**：任何接收渲染层路径的 handler，入口先 `isPathAuthorized()`；不要新增「隐式信任」入口。
- **持久化只认内容**：收藏 / 标签 / 时间修正 / 相簿 / AI 结果按 `fileId` 记录；`Photo.id` 只是会话内 id。

---

## 1. 项目速览

| 项 | 内容 |
| --- | --- |
| 产品 | 界面显示名「显影」，英文名 `Proof`；仓库 / `productName` / `appId` / 数据目录 / DMG 名 / 导出标识保留 `PhotoMinder`（技术标识，不是品牌名） |
| 定位 | MIT、开源、可公开下载的 macOS arm64 **本地**照片整理工作台；不做云同步、账号、遥测、静默自动更新 |
| 技术栈 | Electron 45 · React 19 · TypeScript 7 · Vite 8 · Tailwind 4；主进程 CommonJS（`electron/**/*.cjs`），渲染层 TS ESM（`src/`） |
| 数据目录 | macOS：`~/Library/Application Support/PhotoMinder/` |
| 当前版本 | `0.7.10` |
| 当前批次 | 无在飞产品批次；最近发出、尾款实测与下一批候选只以 [`ROADMAP.md`](./ROADMAP.md) §10 为准（`[x]` 是验收结论，ADR-035） |
| 质量基线 | `npm run check` 全绿；测试数量以命令输出为准，不写死 |

行为以 [`README.md`](./README.md) 为准；架构 / 数据模型 / 取舍 / 外部服务分别以 [`docs/architecture.md`](./docs/architecture.md)、[`docs/data-model.md`](./docs/data-model.md)、[`docs/decisions.md`](./docs/decisions.md)、[`docs/external.md`](./docs/external.md) 为准。

---

## 2. 命令

| 命令 | 用途 |
| --- | --- |
| `npm install` | Node.js 24.x / 26+（23、25 不支持） |
| `npm run dev` / `npm run electron:dev` | 仅 Web（`127.0.0.1:3000`）/ 桌面应用 |
| `npm run check` | **提交前只跑这个**：`verify` 的静默包装，成功一行、失败要点，全量日志 `.logs/verify.log` |
| `npm run verify:fails` | 不重跑，只读 `.logs/verify.log` 抽去重后的失败要点 |
| `npm run test:unit -- <关键字>` / `npm run test:main -- <关键字>` | 只跑文件名匹配的单测 / 主进程测试（秒级） |
| `npm run verify:full` | `verify` + `build`：改构建 / 入口 / 打包配置时 |

发版、冒烟、恢复演练、体积基线与其余脚本见 [`docs/quality.md`](./docs/quality.md) —— 那是命令的唯一源。

**输出纪律**：不要把上千行输出贴进上下文。`check` 失败跑 `verify:fails`；要更多上下文用 `grep -n` 查 `.logs/verify.log`；定点调试用 `test:unit` / `test:main` 的关键字过滤；命令输出只取尾部（`| tail -40`）。

---

## 3. 代码地图

`electron/`（主进程：组合根 + 领域模块 + IPC 注册 + 基础设施）· `src/`（渲染层）· `tests/`（`unit` / `main-process` / `recovery` / `smoke`）· `docs/` · `build/`。

- 逐目录职责、分层边界、允许的依赖方向见 [`docs/architecture.md`](./docs/architecture.md) §2 / §3；违规由 `tests/main-process/layering.test.cjs` 拦，不靠约定。
- 文档版本 / 链接 / 反引号路径 / 架构覆盖由 `tests/unit/docsConsistency.test.ts` 拦。
- 新增一类东西（整页视图 / hook / IPC / 持久化字段 / 测试 / 文件操作 / 主题）的分步清单在 [`docs/architecture.md`](./docs/architecture.md) §6。
- 逐文件定位表在 [`docs/README.md`](./docs/README.md) §1「按模块补充定位」——需要时再按那一格去读，不要整份拉进上下文。

---

## 4. 不可破坏的不变式

> 每节末尾括号里是守卫；`npm run check` 会指出违规文件。为什么这样定，见对应 ADR。

### 4.1 本地与隐私

- 三条网络通道（AI 分析、更新检查、人脸模型下载）之外不引入任何网络请求、SDK、遥测、崩溃上报、云同步；渲染层不直连 GitHub。新增第四条属于 §9「先问」。
- 更新检查只由主进程请求 GitHub Releases：下载地址必须来自 API 且 host 在 `github.com` / `objects.githubusercontent.com` / `release-assets.githubusercontent.com` 白名单内；只下载 `.app.zip` / DMG；zip 必须过 SHA256 且**用户显式点「立即更新」**才下载并替换，不静默覆盖 `/Applications`；更新包只落 `userData/update-cache/`，不向渲染层回传路径。
- 替换运行中的应用由 `electron/main/update-helper.cjs` 生成脱离父进程的 helper（退出 → 备份 → 替换 → 重启，失败回滚并写 `update-helper-error.txt`）；helper 路径全部由主进程推导，写脚本前必须过 `shellQuote()`。
- AI 密钥只允许主进程读取；`ai-config-get` 只回 `hasApiKey` + 尾号掩码，不得回传明文；密钥不进日志、错误信息、诊断与导出的配置。
- 密钥落盘即密文（`safeStorage`）：`ai-config.json` 只写 `apiKeyEnc`；`isEncryptionAvailable()` 为 false 时**拒绝保存新密钥**，绝不退回明文（`secret-store.cjs` + `ai.cjs` 的 `migrateStoredApiKey()`）。
- 人脸模型只由主进程下载（加速镜像 → InsightFace 官方，**任何线路都必须过写死的 SHA256**）；模型、特征向量、封面只留本机，渲染层只拿人物摘要与 `fileId`。
- 崩溃日志只写本机；不要为「方便排查」把照片路径、密钥或操作日志正文送进任何外部服务。

### 4.2 路径授权与 IPC

- 任何接收渲染层路径的 handler，入口**必须**调 `isPathAuthorized()`。只有 5 个入口产生授权：导入对话框、选择目录、扫描目录、监听目录、拖放授权。新增授权写入点必须登记进 `tests/main-process/authorization-boundary.test.cjs` 并说明理由。
- **路径探测不是授权**：`check-paths` 只回答「在不在」，不写白名单；恢复图库由渲染层显式调 `authorize-paths`。
- `pm://file/...` 每次请求都做白名单校验（未授权 403）；`pm://local/face|thumb/...` 只接收 basename，解析后必须落在 `userData` 的对应目录内。
- IPC 注册必须走 `handle()`（统一异常兜底 + 重复注册检测），**不要**直接 `ipcMain.handle`；返回统一 `IpcResult<T>`，用户取消是 `{ ok: true, data: null }`。
- 改 IPC 只改 `electron/ipc-manifest.cjs`，再跑 `npm run ipc:gen` 生成 preload 与 `src/types/ipc-api.generated.d.ts`（产物过期会被守卫拦）；注册仍手写，因为鉴权必须人看。
- 更新 / 备份 / 诊断类 IPC **不接收渲染层路径**：`config-backup-restore` 只接受主进程列出的备份标识，`export-diagnostics` 不接收任何路径。
- `face-scan-start` 接收一批候选，执行时对**每个**路径逐个鉴权；未授权的单张记失败并计入 `failed`，不要改成「只校验第一项」。

### 4.3 身份与持久化

- `Photo.fileId` = **内容指纹**（`sha256(size + 头尾各 64KB)` 截 128 bit），跨会话、跨重命名 / 移动稳定；`Photo.id` 只是会话内 id，**不要**用来持久化。算法唯一实现在 `electron/lib/fingerprint.cjs`。
- 启动索引缓存（`userData/file-ids.json` / `metadata-exif.json`）是按「路径 + 体积 + mtime」的派生备忘录，**不是身份**；文件一改就失效（ADR-032）。
- 收藏 / 标签 / 时间修正 / 手动相簿成员 / AI 结果都按 `fileId` 记录；智能相簿只存筛选条件（ADR-022）。不要重新引入按路径记录、`rekeyPathData` / `dropPathData` 那条补丁链。
- 配置写盘：临时文件 + rename 原子替换；`config.json` 写前轮转 `.bak` / `.bak.1`，解析失败备份为 `.corrupt-<timestamp>` 并 Toast。视图 / 窗口偏好落 `preferences.json`（ADR-041）：`save-config` 按顶层键路由，`load-config` 返回合并后的只读视图；偏好不轮转 `.bak`、不进 `backups/`。升级前快照进 `userData/backups/`（保留 5 份），**恢复前必须先为当前状态再打一份**；运行版本记在 `app-state.json`，不要为记版本去写 `config.json`。细节见 [`docs/data-model.md`](./docs/data-model.md)。
- 诊断包（`electron/main/diagnostics.cjs`）只导出环境 / 配置规模 / 健康 / 崩溃日志 / 联网通道：**不含照片、照片路径、密钥与操作日志正文**；家目录折叠为 `~`。新增字段前先问「这行会不会把用户名或目录结构带出去」。
- 品牌与身份：中文名只写 `CFBundleDisplayName`，**不要覆盖 `CFBundleName`**（Electron 用它拼 Helper 进程名）；`userData` 必须在 `electron/main.cjs` 里显式钉死且早于第一次 `getPath('userData')`；图标只从 `build/icon-source.svg` 生成。
- **当前位置（选中的来源 / 文件夹）不持久化，也不并进 `PhotoFilters`**（ADR-018）：位置回答「我在哪」，筛选回答「我要什么」；路径包含关系复用 `isSameOrInsideDir`（段边界，不用裸 `startsWith`）。
- **两种相簿不要合并**（ADR-022）：智能相簿存筛选条件（`albums`），手动相簿存成员（`manualAlbums[].itemKeys`，按内容指纹）；两者共用侧栏名字空间，查重两边一起比。手动相簿不复制文件、不建目录、不写 EXIF。
- **标签变换只有一处**：`src/lib/tags/tagAdmin.ts`；落盘统一走 `src/lib/tags/applyTagChanges.ts`，撤销按 `before` 反向提交。
- **实况照片合并只在派生层做**：`buildLivePairs` 给出 `pairedVideoIds`，展示集合排除它们，原始 `photos` 保持完整。
- **媒体类型是三态**（`image` / `video` / `audio`）：凡「只处理图片」的路径必须用 `isImagePhoto()`，**不要**写 `!isVideoPhoto()` —— 那会把音频当图片送去解码。

### 4.4 文件操作

- 文件名校验与规范化唯一入口 `src/lib/fs/pathUtils.ts`（`validateFilename` / `sanitizeFilename` / `validateRenameTarget`）。不变式：校验通过 ⟹ 规范化后原样不变；单张重命名**先校验再落盘**，不要静默规范化用户输入。
- 重命名**只有一个命名来源**：`src/lib/fs/renamePlan.ts` 的 `buildRenamePlan()`；弹窗预览与执行链消费同一份 `RenamePlan`，磁盘同名由 `applyRenameProbeToPlan()` 写回。
- 冲突符号不要合并：批内重名用 `_1`、磁盘同名用 `-1`（`reserveUniquePath` 的序列），文案上必须分得清。
- 一次批量重命名共用一个 `batchId`，撤销走 `undo-rename-batch` 按逆序回滚；批量移动的 `batch` 由主进程在 `move-files` 里生成并回传，撤销走 `undo-move-batch` —— 移动也必须可撤销（ADR-023）。
- **撤销必须同时改磁盘与列表**：经 `src/hooks/useUndoRestore.ts` 同步（纯映射在 `src/lib/fs/undoSync.ts`）。只调 IPC 不写回列表，就会出现「磁盘已还原、界面还是新名字」。
- 写入占位用 `reserveUniquePath()`（`open(path, 'wx')`），不要「先 exists 再写」；**绝不覆盖**同名文件，最终文件名要回传 UI。
- 删除走系统回收站（`shell.trashItem`）；撤销取回按「文件名 + 体积 + mtime」三重校验，失败必须明确报错。
- 重命名 / 删除 / 移动走 `src/hooks/useFileOperations.ts`，导出走 `useExportFlow.ts` + `ExportModal`；不要在组件里直接拼 IPC。所有失败路径都要有用户可见的反馈，**不得静默吞错**。

### 4.5 时间与哈希

- 照片时间语义唯一入口 `src/lib/media/photoTime.ts`：`photoTakenTime`（展示）、`photoOriginalTime`（原图判定）、`calendarDayKey`（本地日历日，不用 UTC 日界）。不要在调用点内联回退链（有静态扫描断言）。
- 时间修正**只改应用内记录**，不写回 EXIF（真实写回是 F62，当前冻结）。
- dHash 唯一实现 `electron/lib/dhash.cjs`；渲染层只在主进程解不了时降级使用，不要复制算法。

### 4.6 缓存、媒体与性能

- 渲染进程缓存统一 `createLruCache()`（命中刷新 + 逐项淘汰）；主进程是 CommonJS、用不了它，只能各自实现同语义 LRU（豁免清单见 `tests/unit/lruSingleEntry.test.ts`，别开第三份）。
- 大图 / 视频**不得**以 base64 常驻渲染进程：原图与缩略图走 `pm://` 流式，视频要实现 HTTP Range（206）。
- 缩略图按需生成（不在导入时批量预生成），磁盘缓存 + LRU；请求走 `src/lib/cache/thumbQueue.ts` 的双优先级队列（视口内 `high` / 预取 `low`，同 key 去重、可就地升级、未开始可取消）。
- **任何缩略图请求都必须返回一个会落定的 promise**：同 key 已在执行时复用那次执行的 promise；返回 `Promise.resolve()` 会让卡片永久转圈。
- **低优先级只能吃剩余产能**：`low` 最多占 8/12 个槽（始终留 4 个给视口内请求），预取还要防抖（300ms）。
- **视频抓帧不与图片缩略图共用槽位**：`useVideoPoster` 自带 2 路并发；兜底 `<video>` 必须有超时。
- 长列表必须虚拟化；滚动事件用 rAF 节流；行组件避免 `backdrop-filter`。
- 主进程重活（扫描 / EXIF / dHash / 缩略图 / 人脸 / HEIC 兜底）必须限流，不要把同步解码塞回渲染进程；libheif 兜底必须跑在 `electron/lib/heic-worker.cjs` 的 worker 线程。

### 4.7 设计与文案

- 视觉与交互以 [`docs/design-baseline.md`](./docs/design-baseline.md) 为基准（ADR-045）：**琥珀只出现在当前项 / 主操作 / 进行中 / 键盘焦点**，悬停只用中性明度；改基准先写 ADR，再改令牌与组件。
- 界面文案、注释、文档统一用**中文**；代码标识符用英文。
- **注释里不写内部工单编号**（`K19` / `F38` / `R7-17` 这类）：注释要写「为什么现在这样」，历史背景写成一句可独立成立的因果。
- 基础色只在 `src/styles/styles.css` 的 `@theme` 声明；`:root` / `.light-theme` / `.darkroom-surface` 只做语义映射，不要在组件里写十六进制色值。
- 字号只用令牌阶梯（`text-micro` … `text-display-*`）；不要再用 Tailwind 默认的 `text-xs` / `text-sm`（ADR-038）。
- **布局偏好与可见性分离**：窄窗侧栏让位是按窗口宽派生的（`src/lib/state/effectiveLayout.ts`），**不要写回 `leftPaneOpen`**；侧栏开关统一走 `useEffectiveLayout()`（ADR-037）。
- **沉浸态不等于深色**：浏览类整页视图跟随主题，只有逐张查看（QuickLook / 幻灯片）用 `.darkroom-surface` 固定深底。
- Tailwind v4：基础规则放 `@layer base`；不要把 `--blur-*` 令牌命名成 `--blur-sm`。
- `src/components/grid/EmptyStates.tsx`、`src/components/common/Stat.tsx`、`DotField.tsx` **不是死代码**，不要删除。

### 4.8 代码组织

- `src/utils/index.ts` 是纯再导出 barrel，**不得**加实现；`src/App.tsx` 只做组合与路由，新功能逻辑放 `hooks/` 或 `lib/`。
- **跨组件共享状态**用 `src/lib/state/` 的领域 store（`createDomainStore` + `useSyncExternalStore`），一个域一个 store；不引第三方状态库、不加 Context、不把照片集合塞进快照。
- 不引入 `any`；不关闭 `react-hooks/exhaustive-deps` 来消音。
- 新增依赖前先问：能否用现有实现？是否破坏「纯本地」？是否显著增大 DMG？

---

## 5. 改动流程

### 5.1 代理工作协议（省上下文，也省返工）

1. **一任务一会话 + 一分支**。收尾 commit 后开新会话；不要在一个长会话里连做多个任务。
2. **开工单默认不落文件**：开工首条消息写 6 行 —— 目标 / 白名单（≤ 5 个文件）/ 唯一入口 / 验证命令 / 停止条件 / 升级条件。只有**规模 L**，或触及**授权 · 迁移 · 写盘 · IPC 契约 · 数据模型**时，才落 `docs/tasks/<编号>.md`（模板见 [`docs/tasks/README.md`](./docs/tasks/README.md)）。写不出白名单通常说明还没想清楚。
3. **读取范围**：开工必读 ≤ 2 篇；单次读取 ≤ 200 行片段；> 400 行文件不整读，先 `grep -n` 定位函数；`docs/decisions.md` / `docs/architecture.md` 只读相关 ADR / §。
4. **搜索外派**：跨 10 个以上文件的「在哪 / 谁在用 / 唯一入口是谁」交给 Explore 子 Agent，主会话只收结论（`路径:行号 + 符号签名 + 一句话`，≤ 30 行）。
5. **先最小验证**：纯逻辑先 `npm run test:unit -- <关键字>`，主进程改 `npm run test:main -- <关键字>`，收尾才 `npm run check`。
6. **重试预算**：同一错误第 2 次即换假设，不要重复同一条命令；3 轮无进展、或需要改白名单外文件 / 触碰 §4 / 新增依赖 → **停下升级**，写清：已试 / 证据（文件:行）/ 当前假设 / 需要人决定什么。
7. **输出裁剪**：命令输出只取尾部或失败行，不贴 > 50 行日志；最终汇报 ≤ 15 行：改动、验证结果、白名单核对、未验证项（未跑就写「未取得 + 原因」，不写 `[x]`）。
8. **文档只改事实源**：不要顺手重排或全量格式化文档。

### 5.2 改动前

读相关文档与代码，确认「唯一入口」在哪；不确定就查 [`docs/README.md`](./docs/README.md) 的阅读矩阵与 [`docs/tasks/`](./docs/tasks/README.md)。触及路径授权、数据模型 / 迁移、文件写盘、IPC 契约、安全边界任一项，先看 §4 与对应 ADR。

### 5.3 改动中

一次只做一件事；行为变更与全量格式化**不要**混在同一提交。破坏性操作默认加二次确认或可撤销。UI 变更要同时考虑空状态、加载态、失败态、窄窗口、深浅主题、键盘可达性。

### 5.4 改动后（DoD）

按规模选验证档位，**不要给 XS 改动套完整走查**：

| 规模 | 判据 | 必须做 |
| --- | --- | --- |
| **XS** | 单文件：文案 / 样式 / 注释 / 测试 | 定向测试 + `npm run check` |
| **S / M** | 多文件，但不写盘、不改持久化 | `npm run check` + 改动面对应的 1 条手动路径 |
| **L / 触盘** | 文件写盘、持久化、迁移、IPC 契约、授权 | `npm run check` + 完整走查：导入 → 选择 → 操作 → 制造一次失败 → 重启恢复 |

- 改构建 / 打包 / 入口 / 窗口 / 协议时加跑 `npm run verify:full`（必要时 `test:smoke`）。
- 新增纯逻辑有单测；新增 IPC / 权限 / 迁移 / 写盘有主进程测试。
- 完整清单见 [`docs/quality.md`](./docs/quality.md) §4。

---

## 6. 文档怎么改

**唯一源：[`docs/README.md`](./docs/README.md)**。三句话判断：

- 这份文档**该由谁回答**变了 → 改 [`docs/README.md`](./docs/README.md)。
- 需要**一起改的代码位置**（IPC 契约、持久化、主题令牌、品牌口径）→ [`docs/architecture.md`](./docs/architecture.md) §9。
- 只在 `README.md` / `AGENTS.md` 写**稳定口径**，不要复制字段名、通道清单、测试数量等会漂移的清单。

`docs/` 顶层新增文档必须先登记到 [`docs/README.md`](./docs/README.md)；`AGENTS.md` 的章节号被 `docs/` 与测试按 `§4.x` 引用，改结构前先全仓搜一遍。归档与数字口径见 ADR-036。

---

## 7. 提交规范

Conventional Commits（`feat` / `fix` / `refactor` / `docs` / `chore` / `style` / `test`，可带 scope）；一次提交只做一件事，重构与行为变更分开；提交前跑 `npm run check`（pre-commit 钩子也会跑）；不提交 `dist/`、`release/`、`.logs/`、密钥、`node_modules/`。

---

## 8. 常见陷阱

原来的陷阱表已删：每一条要么在 §4 有判据，要么由守卫拦下（`npm run check` 会直接指出文件）。**新增一条约定前先判断能不能写成守卫** —— 能写的写守卫，写不了的才进 §4，不要两处都写。

---

## 9. 需要先问、不要擅自做的事

- 修改数据模型、迁移策略、内容指纹算法。
- 放宽路径授权 / CSP / 沙箱 / 体积闸门。
- 批量删除、覆盖、移动的语义变化。
- 引入新依赖、网络能力、遥测、云服务。
- 提升 / 变更版本号、改产品名 / `appId` / 包名。
- 大规模重命名、全量格式化、删除文件或整个模块。
- 改变 `ROADMAP.md` 的版本主题与优先级。
- 重排 `AGENTS.md` 的章节编号（`docs/` 与测试按 `§4.x` 引用）。

---

## 10. 快速定位

- **新增一类东西**（整页视图 / hook / IPC 通道 / 持久化字段 / 纯逻辑与测试 / 主进程测试 / 文件操作 / 主题）的分步清单，见 [`docs/architecture.md`](./docs/architecture.md) §6。
- 安全边界：`electron/main/authorization.cjs`、`electron/lib/csp.cjs`、`docs/architecture.md` §4.6、ADR-004 / ADR-005 / ADR-017。

---

**最后一条**：这个项目最值钱的不是功能数量，而是「不丢数据、可取消、可恢复、可解释」的工程习惯。任何改动如果让这四件事变差，就不算完成。
