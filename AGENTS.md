# AGENTS.md

> 在本仓库工作的 AI 编码代理（以及新加入的人类）的操作手册。**先读这份，再动代码。**
> 文档地图与单一事实源见 [`docs/README.md`](./docs/README.md)；分层 / 依赖方向 / 扩展手册见 [`docs/architecture.md`](./docs/architecture.md)；验证基线与 DoD 见 [`docs/quality.md`](./docs/quality.md)；关键取舍见 [`docs/decisions.md`](./docs/decisions.md)。

---

## 0. 60 秒接手

**显影 / Proof** 是一个 MIT 许可、开源的 macOS 本地照片整理工作台：整理动作直接作用于磁盘，标注按内容指纹记录，默认不联网。当前是**公开测试分发**（ad-hoc 签名、未公证，首次启动需按 DMG 内「打开前请读.txt」右键「打开」放行），不是 App Store 应用。

开工就按这个顺序：

1. `npm install` → `npm run check`：先确认基线是绿的；失败先读 `.logs/verify.log` 的 `error TS` / `FAIL` 行。
2. 读 [`docs/README.md`](./docs/README.md) 的「按任务阅读矩阵」，找到你要改的那一格，再读对应任务卡。
3. 用 `grep -rn`（macOS 自带；装了 ripgrep 可用 `rg -n`）找现有实现与测试，**先复用唯一入口**，不要另起一套。

**三条红线**（其余约束见 §4）：

- **纯本地**：除 AI 分析、可关闭的更新检查、人物模型首次下载外，不新增任何网络请求、SDK、遥测或云服务。
- **路径先授权**：任何接收渲染层路径的 handler，入口先 `isPathAuthorized()`；不要新增「隐式信任」入口。
- **持久化只认内容**：收藏 / 标签 / 时间修正 / 相簿 / AI 结果按 `fileId` 记录；`Photo.id` 只是会话内 id。

---

## 1. 项目速览

| 项 | 内容 |
| --- | --- |
| 产品 | 界面显示名「显影」，英文名 `Proof`（本地照片整理工作台）；仓库 / `productName` / `appId` / 数据目录 / DMG 文件名 / 导出格式标识保留 `PhotoMinder` |
| 定位 | **MIT 许可、开源**、可公开下载的 macOS arm64 **本地**照片整理工作台；公开测试分发（ad-hoc 签名 + SHA256 + DMG 内放行说明）；不做云同步、账号、遥测、静默自动更新 |
| 核心承诺 | 文件操作直接作用于磁盘；除显式触发的 AI 分析、可关闭的更新检查、人物模型首次下载外不发起网络请求 |
| 技术栈 | Electron 45 · React 19 · TypeScript 7 · Vite 8 · Tailwind CSS 4；主进程 CommonJS（`electron/**/*.cjs`），渲染进程 TS ESM（`src/`） |
| 数据目录 | macOS：`~/Library/Application Support/PhotoMinder/` |
| 当前版本 | `0.7.10`（2026-12-17 发布，tag `v0.7.10`） |
| 当前批次 | **无在飞产品批次**：体验优化批（时光画廊 v3、QuickLook 两段取图与浏览体验、连拍手动保留与画质评分、拼音搜索、F45 长任务反馈与本地性能读数）随 v0.7.10 发出；「顺手」批（F90 / F91 / F81 尾 / F92）随 v0.7.9 发出，F92 已出包确认 `[x]`、其余待人工走查；尾款剩余为人工实测（F81 p95、F82、F84、F44 尾、F88、F89）。下一批候选：搬得走（F47 / K5）与开源就绪（O1–O4）可并行。产品优先级以 §4 为准，任务状态以 §10 为准；`[x]` 是验收结论（ADR-035） |
| 质量基线 | `npm run check` 全绿；测试数量以命令输出为准，不写死 |

行为以 [`README.md`](./README.md) 为准；架构、数据模型与关键取舍分别以 [`docs/architecture.md`](./docs/architecture.md)、[`docs/data-model.md`](./docs/data-model.md)、[`docs/decisions.md`](./docs/decisions.md) 为准；能连哪些外部服务见 [`docs/external.md`](./docs/external.md)。

---

## 2. 命令

| 命令 | 用途 |
| --- | --- |
| `npm install` | Node.js 24.x / 26+（23、25 不支持） |
| `npm run dev` | 仅 Web（`http://127.0.0.1:3000`） |
| `npm run electron:dev` | Electron 桌面应用（指向 `127.0.0.1:3000`） |
| `npm run check` | **提交前只跑这个**：`verify` 的静默包装，全量日志落 `.logs/verify.log`，成功只回一行；agent 默认入口 |
| `npm run test:unit -- <关键字>` | 只跑文件名匹配的单测（秒级） |
| `npm run test:main -- <关键字>` | 只跑文件名匹配的主进程测试 |
| `npm run verify` | 要看完整输出时：`typecheck` + `lint` + `format:check` + `test` |
| `npm run verify:full` | `verify` + `build`；改构建 / 入口 / 打包配置时 |
| `npx tsc -p tsconfig.app.json --noEmit` | 只查渲染层类型 |

其余脚本（发版、冒烟、恢复演练、体积基线）、测试分层、lint 为什么只有一个工具、本机沙箱限制、棘轮规则，统一见 [`docs/quality.md`](./docs/quality.md) —— 那里是命令的唯一源，本表只列 agent 高频项。

**输出纪律**：不要把上千行命令输出贴进上下文；`npm run check` 失败时只看摘要与 `.logs/verify.log` 里的失败行。要定点调试，用 `test:unit` / `test:main` 的关键字过滤，不要反复跑全量。

---

## 3. 代码地图

`electron/`（主进程：组合根 + 领域模块 + IPC 注册 + 基础设施）· `src/`（渲染进程）· `tests/`（`unit` / `main-process` / `recovery` / `smoke`）· `docs/` · `build/`。

- 逐目录职责、分层边界、允许的依赖方向见 [`docs/architecture.md`](./docs/architecture.md) §2 / §3。
- 依赖方向违规由 `tests/main-process/layering.test.cjs` 拦，不要靠约定。
- 文档版本 / 链接 / 反引号路径 / 架构覆盖由 `tests/unit/docsConsistency.test.ts` 拦。
- 新增一类东西（整页视图 / hook / IPC / 持久化字段 / 测试 / 文件操作 / 主题）的分步清单在 [`docs/architecture.md`](./docs/architecture.md) §6。

---

## 4. 不可破坏的不变式

### 4.1 本地与隐私

- 除显式 AI 分析、可关闭的更新检查、人物模型首次下载外**不引入任何网络请求**：不上报、不拉配置、不接第三方 SDK、不做遥测 / 崩溃上报 / 云同步。三条通道的完整口径以 [`docs/privacy.md`](./docs/privacy.md) 为准；新增第四条属于 §9「先问」。
- 更新检查只由主进程请求 GitHub Releases（`electron/main/updater.cjs`）；下载地址必须来自 API 且 host 在 `github.com` / `objects.githubusercontent.com` / `release-assets.githubusercontent.com` 白名单内；只下载 `.app.zip` / DMG；zip 必须 SHA256 校验通过且**用户显式点「立即更新」**才下载并替换，不静默覆盖 `/Applications`；更新包只落到应用内部缓存（`userData/update-cache/`），安装完成后由 helper 清理，不进入用户的「下载」文件夹，也不向渲染层回传路径；渲染层不得直连 GitHub。
- 替换运行中的应用由 `electron/main/update-helper.cjs` 生成脱离父进程的 shell helper 完成：退出 → 备份 → 替换 → 重启，失败回滚并写 `userData/update-helper-error.txt`。helper 路径全部由主进程推导，**不接收渲染层路径**，写脚本前必须过 `shellQuote()`。
- 人脸模型只由主进程下载（加速镜像 → InsightFace 官方，**任何线路都必须过写死的 SHA256**）；模型、特征向量、封面只留本机，渲染层只拿人物摘要与 `fileId`。
- AI 密钥只允许主进程读取。`ai-config-get` 只返回 `hasApiKey` + 尾号掩码 + 存储形态，**不得**回传明文；密钥不进日志、错误信息、诊断与导出的配置。
- 密钥落盘即密文（`safeStorage`）：`ai-config.json` 只写 `apiKeyEnc`，不写 `apiKey`；启动时迁移旧明文。`safeStorage.isEncryptionAvailable()` 为 false 时**拒绝保存新密钥**，绝不退回明文。改动见 `electron/main/secret-store.cjs` 与 `ai.cjs` 的 `migrateStoredApiKey()`。
- 崩溃日志只写本机；不要为了「方便排查」把照片路径、密钥或操作日志正文塞进遥测 / 外部服务。

### 4.2 路径授权与 IPC

- 任何接收渲染层路径的 handler，入口**必须**调 `isPathAuthorized()`。只有 5 个入口产生授权：导入对话框、选择目录、扫描目录、监听目录、拖放授权 —— 不要新增「隐式信任」入口。实际文件白名单在 `tests/main-process/authorization-boundary.test.cjs`，新增授权写入点必须同步登记并说明理由。
- **路径探测不是授权**：`check-paths` 只回答「在不在」，不写白名单；恢复图库由渲染层显式调 `authorize-paths`。
- `pm://file/...` 每次请求都做白名单校验，未授权返回 403。`pm://local/face|thumb/...` 只接收 basename，解析后必须落在 `userData` 的对应目录内。
- IPC 注册必须走 `handle()`（统一异常兜底 + 重复注册检测），**不要**直接 `ipcMain.handle`。
- 返回统一 `IpcResult<T>`：`{ ok: true, data }` / `{ ok: false, error, code? }`；「用户取消」是 `{ ok: true, data: null }`，不是失败。
- 改 IPC 只改 `electron/ipc-manifest.cjs`，再跑 `npm run ipc:gen` 生成 preload 与 `src/types/ipc-api.generated.d.ts`；注册仍手写（鉴权必须人看），调用点照常接。步骤见 [`docs/ipc.md`](./docs/ipc.md) §1。
- 更新类 IPC（`update-*`）**不接收渲染层路径**：下载目录、文件名、打开 / 显示 / 安装替换只用主进程内部记录的路径。
- 备份 / 诊断类 IPC 同理：`config-backup-restore` 只接受主进程列出的备份标识（`config-backup-<ts>.json` 白名单正则），`export-diagnostics` 不接收任何路径；诊断包的目标路径由保存对话框决定。
- `face-scan-start` 接收一批候选（`{ path, fileId }`），执行时对**每个**路径逐个鉴权；未授权的单张记为失败并计入 `failed`，不要改成「只校验第一项」。`face-model-*` 不接收渲染层路径。

### 4.3 身份与持久化

- **品牌口径**：用户看得见的中文名统一为「显影」（副标题「本地照片整理工作台」），英文名 `Proof`（只出现在关于页与文档）；Finder / Dock 名由 `package.json` 的 `mac.extendInfo.CFBundleDisplayName` 提供；`productName` / `appId` / `.app` 文件名 / DMG 文件名 / 导出 `payload.app` 一律保持 `PhotoMinder` —— 那是技术标识，不是品牌名。
- **`CFBundleName` 不要覆盖**：Electron 用它拼 Helper 进程名，改成中文会让应用启动即 `FATAL: Unable to find helper app`。中文名只写 `CFBundleDisplayName`。
- **`userData` 必须显式钉死**：`electron/main.cjs` 里 `app.setPath('userData', path.join(app.getPath('appData'), 'PhotoMinder'))`，且必须在第一次 `getPath('userData')` 之前执行；`CFBundleDisplayName` 变中文时 `app.name` 会跟着变，不钉死等于丢数据。**不要删除或后移这一行。**
- **图标单一源**：`build/icon-source.svg` → `npm run icon:build` → `build/icon.icns`。不要手改 icns，也不要在别处复制 SVG。
  以上四条由 `tests/unit/branding.test.ts` 静态断言守住。
- **媒体类型是三态**：`kind` 只能是 `image` / `video` / `audio`。凡「只处理图片」的路径（AI 分析、人脸、dHash 去重、导出重编码、幻灯片、缩略图预取）必须用 `isImagePhoto()`，**不要**写 `!isVideoPhoto()` —— 那只对「图片 / 视频」一分为二的世界成立，加进音频后会把音频当成图片送去解码。
- `Photo.fileId` = **内容指纹**（`sha256(size + 头尾各 64KB)` 截 128 bit），跨会话、跨重命名 / 移动稳定；`Photo.id` 只是会话内 id，**不要**用来持久化。算法唯一实现在 `electron/lib/fingerprint.cjs`。
- 启动索引缓存（`userData/file-ids.json` / `metadata-exif.json`）是按 `路径 + 体积 + mtime` 的派生备忘录，命中可跳过读盘；**它不是身份**，标注仍只认内容指纹，文件一改就失效（ADR-032）。
- 收藏 / 标签 / 时间修正 / 手动相簿成员 / AI 结果都按 `fileId` 记录；智能相簿只存筛选条件（ADR-022）。不要重新引入按路径记录、`rekeyPathData` / `dropPathData` 那条补丁链。
- 配置写盘：临时文件 + rename 原子替换；`config.json` 写前轮转 `config.json.bak` / `.bak.1`，解析失败备份为 `config.json.corrupt-<timestamp>` 并 Toast 告知。视图 / 窗口偏好落 `preferences.json`（ADR-041）：`save-config` 按顶层键路由、窗口几何走 `saveWindowState`，`load-config` / `currentConfig()` 返回合并后的只读视图；偏好不轮转 `.bak`、不进 `backups/`，不要直接改 `currentConfig()` 的返回值写盘。迁移器产生的 `orphans` 是给「路径重连」用的，不要静默丢弃。
- 升级前快照进 `userData/backups/`（保留 5 份，由 `electron/main/config-backup.cjs` 管理；快照只含 `config.json` / `ai-cache.json` / `ai-config.json`，不含 `preferences.json`，恢复不覆盖当前布局），**恢复前必须先为当前状态再打一份**（`pre-restore`）。运行版本记在 `app-state.json`，不要为了记版本去写 `config.json` —— 那会轮转 `.bak`，破坏已有的恢复链路。
- 诊断包（`electron/main/diagnostics.cjs`）只导出环境 / 配置规模 / 健康 / 崩溃日志 / 联网通道与下一步建议：**不含照片、照片路径、密钥与操作日志正文**；家目录折叠为 `~`。新增字段前先问「这行会不会把用户名或目录结构带出去」。
- **当前位置（选中的来源 / 文件夹）不持久化，也不并进 `PhotoFilters`**（ADR-018）：`LibraryLocation` 只在会话内存在，回答「我在哪」；筛选回答「我要什么」。来源根目录本身仍由 `sources` 按路径记录，用于重启重扫与路径重连。位置收窄由 `src/lib/filter/location.ts` 唯一实现，路径包含关系复用 `isSameOrInsideDir`（段边界，不用裸 `startsWith`）。
- **两种相簿不要合并**（ADR-022）：智能相簿存筛选条件（`albums`，符合条件自动进来），手动相簿存成员（`manualAlbums[].itemKeys`，按内容指纹，只有显式加入才在）。两者共用侧栏的名字空间，查重必须两边一起比。手动相簿**不复制文件、不建目录、不写 EXIF**。
- **标签变换只有一处**：`src/lib/tags/tagAdmin.ts`。重命名 / 合并 / 删除都是「映射到目标名或空」，不要在组件里另写一套 filter/map。落盘统一走 `src/lib/tags/applyTagChanges.ts`（批量标签与管理面板共用），撤销按 `before` 反向提交。
- **实况照片合并只在派生层做**：`buildLivePairs` 给出 `pairedVideoIds`，展示集合排除它们，原始 `photos` 保持完整（全屏预览要按 id 找回配对视频）。不要为了「隐藏视频」去删数组元素或改 `kind`。

### 4.4 文件操作

- 文件名校验与规范化**唯一入口**：`src/lib/fs/pathUtils.ts`（`validateFilename` / `sanitizeFilename` / `validateRenameTarget`）。不变式：校验通过 ⟹ 规范化后原样不变。单张重命名必须**先校验再落盘**，不要静默规范化用户输入。
- 重命名**只有一个命名来源**：`src/lib/fs/renamePlan.ts` 的 `buildRenamePlan()`；弹窗预览与执行链消费同一份 `RenamePlan`，磁盘同名由 `applyRenameProbeToPlan()` 写回。不要在组件或 hook 里另写一套。
- 冲突符号不要合并：批内重名用 `_1`、磁盘同名用 `-1`（`reserveUniquePath` 的序列），文案上必须分得清。
- 一次批量重命名共用一个 `batchId`（`rename-file` 第三参数）；撤销走 `undo-rename-batch`，按逆序回滚。批量移动同理：`batch` 由主进程在 `move-files` 里生成并回传，撤销走 `undo-move-batch` —— 移动也必须可撤销（ADR-023），不要只给一条成功 Toast。
- **撤销必须同时改磁盘与列表**：`undo-operation` 回报类型与前后路径，渲染层一律经 `src/hooks/useUndoRestore.ts` 同步（路径 / 文件名 / 被摘除的条目），纯映射在 `src/lib/fs/undoSync.ts`。只调 IPC 不写回列表，就会出现「磁盘已还原、界面还是新名字」。
- 写入占位用 `reserveUniquePath()`（`open(path, 'wx')`），不要「先 exists 再写」；**绝不覆盖**同名文件，最终文件名要回传 UI。
- 删除走系统回收站（`shell.trashItem`）；撤销取回按「文件名 + 体积 + mtime」三重校验，失败必须明确报错。
- 重命名 / 删除 / 移动走 `src/hooks/useFileOperations.ts` 的既有链路，导出走 `src/hooks/useExportFlow.ts` + `ExportModal`；不要在组件里直接拼 IPC，也不要另写一套冲突处理。
- 所有失败路径都要有用户可见的反馈（Toast / 行内错误 / 重试），**不得静默吞错**。

### 4.5 时间与哈希

- 照片时间语义唯一入口 `src/lib/media/photoTime.ts`：`photoTakenTime`（2 级链，面向展示）、`photoOriginalTime`（3 级链，面向原图判定）、`calendarDayKey`（本地日历日，不用 UTC 日界）。不要在调用点内联回退链（有静态扫描断言）。
- 重复检测的「推荐保留项」也用 `photoOriginalTime` 的逐字段优先级；不要在去重页另写一套时间排序。
- 时间修正**只改应用内记录**，不写回 EXIF（真实写回是 F62，当前冻结，见 `ROADMAP.md` §10）。
- dHash 唯一实现 `electron/lib/dhash.cjs`；渲染层只在主进程解不了时降级使用，不要复制算法。

### 4.6 缓存、媒体与性能

- **渲染进程**的进程内缓存统一用 `createLruCache()`（命中刷新 + 逐项淘汰 + volatile/sticky）；不要写「Map 满了 clear()」。主进程是 CommonJS、分层守卫禁止 `electron → src`，用不了它，只能各自实现同语义的真 LRU（`electron/main/media-pipeline.cjs` 的 `hashCacheGet/Set` 就是这种）；新增前先看 `tests/unit/lruSingleEntry.test.ts` 的豁免清单，别再开第三份。
- 大图 / 视频**不得**以 base64 常驻渲染进程：原图与缩略图走 `pm://` 流式，视频要实现 HTTP Range（206）。
- 缩略图按需生成（不在导入时批量预生成），磁盘缓存 + LRU + 内存压力裁剪；缓存是可再生数据，删掉必须能重建，不能当成唯一数据源。
- 缩略图请求走 `src/lib/cache/thumbQueue.ts` 的**双优先级队列**（视口内 `high` / 预取 `low`，同 key 去重、可就地升级、未开始可取消）；快速滚动由 `VirtualGrid` 判定（250ms 窗口内累计位移 > 900px）并下发。
- **任何缩略图请求都必须返回一个会落定的 promise**：同 key 已在执行时复用那次执行的 promise（`scheduled: false`），返回 `Promise.resolve()` 会让卡片永久转圈。
- **低优先级只能吃剩余产能**：`low` 最多占 8/12 个槽（始终留 4 个给视口内请求），预取还要防抖（300ms）；否则切换文件夹会排到整批之后。
- **视频抓帧不与图片缩略图共用槽位**：`useVideoPoster` 自带 2 路并发；兜底 `<video>` 必须有超时，不得无限转圈。
- 长列表必须虚拟化；滚动事件用 rAF 节流；行组件避免 `backdrop-filter`。
- 主进程重活（扫描 / EXIF / dHash / 缩略图 / 人脸 / HEIC 兜底转码）必须限流，不要把同步解码塞回渲染进程。HEIC 显示走渲染层 WebCodecs（`src/lib/heic/`）；libheif 兜底必须跑在 `electron/lib/heic-worker.cjs` 的 worker 线程。

### 4.7 设计与文案

- 界面文案、注释、文档统一用**中文**；代码标识符用英文。
- **注释里不写内部工单编号**（`K19`、`F38`、`R7-17`、`P2-4` 这类）。它们在 `ROADMAP.md` / `CHANGELOG.md` 之外没有定义，对任何新读者（包括 agent）都是不可解析的噪音。注释要写的是「为什么现在这样」，不是「这对应哪个历史任务」。历史背景确实重要时，写一句可独立成立的因果（「LRU 曾退化成 FIFO，因为…」），不要写编号。
- **基础色只在 `src/styles/styles.css` 的 `@theme` 声明**；`:root` / `.light-theme` / `.darkroom-surface` 只做语义映射并引用 `var(--color-*)`，不要在组件里写十六进制色值。`tests/unit/designTokens.test.ts` 会守住 hex 与 rgb 通道值的一致性。
- **字号只用令牌阶梯**：`text-micro` / `text-caption` / `text-body` / `text-body-lg` / `text-subhead` / `text-title` / `text-heading` / `text-display-*`；不要再用 Tailwind 默认的 `text-xs` / `text-sm`。未分层的旧排版类不得声明 `font-size`（会压过令牌，ADR-038）。
- **布局偏好与可见性分离**：窄窗侧栏自动让位是按窗口宽派生的（`src/lib/state/effectiveLayout.ts`），**不要写回 `leftPaneOpen`**；侧栏开关统一走 `useEffectiveLayout()`（ADR-037）。
- **沉浸态不等于深色**：浏览类整页视图（时光画廊 / 按地点 / 人物 / 连拍 / 重复检测）跟随主题，只有逐张查看（QuickLook / 幻灯片）用 `.darkroom-surface` 固定深底。不要为了「让照片更突出」把整窗钉成黑色——浅色主题下那不是界面退后，是一次整窗色相反转。
- Tailwind v4：基础规则放 `@layer base`；不要把 `--blur-*` 令牌命名成 `--blur-sm`（会与 v4 的 blur 工具类冲突），模糊值用 `--blur-soft` 这类名字。
- 通用图标只收「图形相同且被两处以上使用」的，尺寸 / 线宽由调用点传参。
- `src/components/grid/EmptyStates.tsx`、`src/components/common/Stat.tsx`、`DotField.tsx` **不是死代码**（为后续视图预留的设计资产，当前没有调用点），不要删除。

### 4.8 代码组织

- `src/utils/index.ts` 是纯再导出 barrel，**不得**加实现（`tests/unit/utilsBarrel.test.ts` 会失败）。新代码 import 具体模块。
- `src/App.tsx` 只做组合与路由；新功能逻辑放对应 `hooks/` 或 `lib/`。
- **跨组件共享状态**用 `src/lib/state/` 的领域 store（`createDomainStore` + `useSyncExternalStore`），一个域一个 store；不引第三方状态库、不加 Context、不把照片集合塞进快照。步骤见 [`docs/architecture.md`](./docs/architecture.md) §6.10。
- 复用既有唯一入口：文件名、时间语义、dHash、搜索匹配（`matchesSearch`）、LRU、IPC 返回类型。
- 不引入 `any`；不关闭 `react-hooks/exhaustive-deps` 来消音，要写清依赖或说明为什么稳定。
- 新增依赖前先问：能否用现有实现？是否破坏「纯本地」？是否显著增大 DMG？

---

## 5. 改动流程

### 5.1 代理工作协议（省上下文，也省返工）

1. **一任务一会话 + 一分支**。任务收尾 commit 后开新会话；不要在一个长会话里连做多个任务（上下文越长越贵、越容易跑偏）。
2. **搜索外派**：跨 10 个以上文件的「在哪 / 谁在用」用 explore 子代理，主会话只收结论。
3. **读文件纪律**：先 `grep -rn` 定位再按行段读；不要整读 >800 行的文件，不要 `cat` 整个目录。
4. **先跑最小验证**：改纯逻辑先 `npm run test:unit -- <关键字>`，收尾才 `npm run check`；不要每改一行跑全量。
5. **按任务卡开工**：`docs/tasks/` 里有一页式的改动面、必读、验证命令；没有任务卡时先补一页再动手（模板见 [`docs/tasks/README.md`](./docs/tasks/README.md)）。
6. **文档只改事实源**：不要顺手重排或全量格式化文档 —— 数千行 diff 会让下一次读到的全是噪声。

### 5.2 改动前

1. 读相关文档与代码，确认「唯一入口」在哪；不确定就查 `docs/tasks/` 与 [`docs/README.md`](./docs/README.md) 的按任务阅读矩阵。
2. 用 `grep -rn` / glob 找现有测试与同类实现，不要另起一套。
3. 触及路径授权、数据模型 / 迁移、文件写盘、IPC 契约、安全边界任一项，先看 §4 的不变式、[`docs/architecture.md`](./docs/architecture.md) §6 与 [`docs/decisions.md`](./docs/decisions.md) 中对应的 ADR。

### 5.3 改动中

- 一次只做一件事；行为变更与全量格式化**不要**混在同一提交。
- 保留现有结构与命名；注释解释「为什么」，不是「是什么」。
- 破坏性操作默认加二次确认或可撤销；能撤销的优先撤销。
- UI 变更要同时考虑：空状态、加载态、失败态、窄窗口、深浅主题、键盘可达性。

### 5.4 改动后（DoD）

完整清单见 [`docs/quality.md`](./docs/quality.md) §4。底线三条：

- [ ] `npm run check` 通过（改构建 / 入口 / 打包配置时加跑 `npm run verify:full`）
- [ ] 新增纯逻辑有单测；新增 IPC / 权限 / 迁移 / 文件写盘有主进程测试
- [ ] 手动走一遍：导入 → 选择 → 操作 → 制造一次失败 → 重启恢复

发版、冒烟、恢复演练与发布包检查不在日常循环里，按 [`docs/quality.md`](./docs/quality.md) 与 `ROADMAP.md` §9 的发布清单执行。

---

## 6. 文档怎么改

**唯一源：[`docs/README.md`](./docs/README.md)**（文档地图、单一事实源、冲突裁决顺序）。三句话判断：

- 这份文档**该由谁回答**变了 → 改 [`docs/README.md`](./docs/README.md)。
- 需要**一起改的代码位置**（IPC 契约清单与生成物、持久化、主题令牌、品牌口径）→ [`docs/architecture.md`](./docs/architecture.md) §9。
- 只在 `README.md` / `AGENTS.md` 写**稳定口径**，不要复制字段名、通道清单、测试数量等会漂移的清单；清单归代码与守卫。

`docs/` 下每篇分层文档开头必须有「最后更新 / 适用版本」，本地链接与反引号里的仓库路径必须存在（`tests/unit/docsConsistency.test.ts` 会检查）。`docs/` 顶层新增文档必须先登记到 [`docs/README.md`](./docs/README.md)（守卫检查覆盖）；`README.md` 的必备章节标题被守卫钉住，重排时保留。`AGENTS.md` 的章节号被 `docs/` 与测试按 `§4.x` 引用，改结构前先全仓搜一遍引用。

**归档与数字**（ADR-036）：根 `CHANGELOG.md` 只保留当前主线系列（0.7.x 及以后），更早版本搬进 `docs/archive/`（只搬不改写，修相对链接）；分层文档不写死行数 / 调用点数等会漂移的数字，需要时写命令。

---

## 7. 提交规范

- Conventional Commits：`feat` / `fix` / `refactor` / `docs` / `chore` / `style` / `test`，可带 scope（如 `feat(data):`）。
- 一次提交只做一件事；重构与行为变更分开；全量 Prettier 单独提交；提交信息写「为什么」。
- 提交前跑 `npm run check`；不提交 `dist/`、`release/`、`.logs/`、`default.profraw`、密钥、`node_modules/`。

---

## 8. 常见陷阱（其余已由守卫测试拦住）

| 陷阱 | 正确做法 |
| --- | --- |
| 直接 `ipcMain.handle` / 新 IPC 忘了鉴权 | 用 `handle()`，入口调 `isPathAuthorized()` |
| 为了消 lint 加 `eslint-disable` | 先修根因；确需禁用要写明原因 |
| 改端口只改一处 | `package.json` 的 dev `--port`、`vite.config.mts` 的 `server.port` 与 `electron:dev` 的 `ELECTRON_START_URL` 三处同步 |
| 关闭沙箱图省事 | 仅本地显式 `PHOTOMINDER_DISABLE_SANDBOX=1`；打包产物强制开启 |
| 在文档里复制字段名 / 通道清单 / 测试数量 | 只写「为什么 + 去哪看」，清单归代码与守卫；旧版本 CHANGELOG 进 `docs/archive/`（ADR-036） |
| 用 Tailwind 默认 `text-xs` / `text-sm` 或写死字号覆盖令牌 | 用字号令牌阶梯；未分层旧类只补字重与字距（ADR-038） |
| 把窄窗自动收起写回 `leftPaneOpen` 偏好 | 可见性走 `useEffectiveLayout()` 派生，偏好只存用户意图（ADR-037） |
| 用路径当持久化键 / 先 `existsSync` 再写 | 用 `fileId`；用 `reserveUniquePath()` 的 `wx` 占位 |
| `Map` 满了 `clear()` / barrel 加实现 / 删设计组件 | 用 `createLruCache()`；barrel 只再导出；K27–K30 资产保留 |

分层、品牌、文档一致、唯一入口、网络出口、授权写入点、持久化身份、预留设计组件这几类违规不用记 —— `npm run check` 会直接失败并指出文件。
守卫白名单在 `tests/unit/invariants.test.ts` 与 `tests/main-process/authorization-boundary.test.cjs`：新增网络调用或授权入口时，先在这两份清单里显式登记并说明为什么允许。

---

## 9. 需要先问、不要擅自做的事

- 修改数据模型、迁移策略、内容指纹算法。
- 放宽路径授权 / CSP / 沙箱 / 体积闸门。
- 批量删除、覆盖、移动的语义变化。
- 引入新依赖、网络能力、遥测、云服务。
- 提升 / 变更版本号、改产品名 / `appId` / 包名。
- 大规模重命名、全量格式化、删除文件或整个模块。
- 改变 `ROADMAP.md` 的版本主题与优先级。
- 重排 `AGENTS.md` 的章节编号（`docs/` 与测试按 `§4.x` 引用），除非同步改完所有引用。

---

## 10. 快速定位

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
| 设置 / 关于 / 更新入口 | `src/components/settings/SettingsView.tsx`、`src/components/about/AboutView.tsx`、`src/hooks/useUpdateChecker.ts` |
| 数据与备份 / 诊断包 | `src/components/modal/DataAssetsModal.tsx`、`electron/main/data-assets.cjs`、`electron/main/config-backup.cjs`、`electron/main/diagnostics.cjs` |
| 主题 / 视觉 | `src/styles/styles.css`、`src/components/common/`、`src/components/icons/` |
| 布局 / 窄窗侧栏让位 | `src/lib/state/effectiveLayout.ts`、`src/hooks/useEffectiveLayout.ts`、`src/lib/state/layout.ts` |
| 设置页搜索与导航 | `src/components/settings/SettingsView.tsx`、`src/lib/ui/searchResultNav.ts` |
| 打包 / 体积 | `package.json` 的 `build` 字段、`build/afterPack.js`、`build/recompressDmg.js`、`build/makeUpdateChecksums.js` |
| 应用菜单能触发什么 | `electron/main/menu.cjs`（发送端）+ `src/hooks/useAppMenuEvents.ts`（订阅端），两处对照 |
| 加一个弹窗 / 改整页视图 | 开关加在 `src/hooks/useAppModals.ts`；渲染加在 `src/components/layout/AppOverlays.tsx` 或 `AppViews.tsx` |
| 安全边界 | `electron/main/authorization.cjs`、`electron/lib/csp.cjs`、`docs/architecture.md` §4.6、`docs/decisions.md` ADR-004 / ADR-005 / ADR-017 |

**新增一类东西**（整页视图 / hook / IPC 通道 / 持久化字段 / 纯逻辑与测试 / 主进程测试 / 文件操作 / 主题）的分步清单，见 [`docs/architecture.md`](./docs/architecture.md) §6。

---

**最后一条**：这个项目最值钱的不是功能数量，而是「不丢数据、可取消、可恢复、可解释」的工程习惯。任何改动如果让这四件事变差，就不算完成。
