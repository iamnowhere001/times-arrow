# AGENTS.md

> 在本仓库工作的 AI 编码代理（以及新加入的人类）的操作手册。
> **先读这份，再动代码。** 它与 `README.md`（功能事实）、`ROADMAP.md`（产品方向 §4 + 任务清单 §10）、`docs/archive/CODE_REVIEW.md`（技术审查）分工不同，不要用其中一份替代另一份。
>
> 文档地图与单一事实源见 [`docs/README.md`](./docs/README.md)；分层 / 依赖方向 / 扩展手册见 [`docs/architecture.md`](./docs/architecture.md)；验证基线与 DoD 见 [`docs/quality.md`](./docs/quality.md)；关键取舍见 [`docs/decisions.md`](./docs/decisions.md)。

---

## 1. 项目速览

| 项 | 内容 |
| --- | --- |
| 产品 | 界面显示名「显影」（副标题「本地照片整理工作台」）；仓库 / 英文名 / `appId` / 数据目录保留 PhotoMinder：macOS 优先的**本地**照片整理工作台 |
| 定位 | **公开发布**的 macOS 本地照片整理工作台；不做云同步、账号、遥测；签名 / 公证 / 密钥安全按 ROADMAP v0.7.3 推进；不做静默自动更新 |
| 核心承诺 | 文件操作直接作用于磁盘；除显式触发的 AI 分析、可关闭的更新检查、人像模型首次下载外，不发起网络请求 |
| 技术栈 | Electron 44 · React 19 · TypeScript 7 · Vite 8 · Tailwind CSS 4 |
| 主进程 | Node.js / CommonJS（`electron/**/*.cjs`） |
| 渲染进程 | React + TypeScript ESM（`src/`） |
| 数据目录 | macOS：`~/Library/Application Support/PhotoMinder/` |
| 当前版本 | `0.7.2`（2026-12-01 已发布，tag `v0.7.2`：浏览版——文件夹树 · 框选 · 位置条 · 万级库缩略图调度 · HEIC 硬解） |
| 质量基线 | `npm run verify` 全绿（typecheck / lint / format / test）；测试数量以命令输出为准，不写死 |

**产品判断与优先级以 `ROADMAP.md` §4 为准；任务级状态以 `ROADMAP.md` §10 为准；行为描述以 `README.md` 为准；历史技术结论以 `docs/archive/CODE_REVIEW.md` 为准。**

---

## 2. 常用命令

```bash
npm install            # Node.js 20.19+ 或 22.12+
npm run dev            # 仅 Web，http://127.0.0.1:3000
npm run electron:dev   # Electron 桌面应用
npm run verify         # 提交前唯一必跑：typecheck + lint + format:check + test
```

其余命令、测试分层、lint 为什么分两层、本机沙箱限制、棘轮规则，统一见 [`docs/quality.md`](./docs/quality.md)。不要在本文件维护第二份命令表。

---

## 3. 代码地图

`electron/`（主进程：组合根 + 领域模块 + IPC 注册 + 基础设施）· `src/`（渲染进程）· `tests/`（unit / main-process / smoke）· `docs/` · `build/`。

逐目录职责、分层边界、允许的依赖方向见 [`docs/architecture.md`](./docs/architecture.md) §2 / §3 —— 本文件不再维护第二份代码地图。
依赖方向违规由 `tests/main-process/layering.test.cjs` 拦，不要靠约定。

---

## 4. 不可破坏的不变式

### 4.1 本地与隐私

- 除显式触发的 AI 分析、可关闭的更新检查、人像页首次使用的模型下载外，**不引入任何网络请求**：不上报、不拉配置、不接第三方 SDK、不做遥测 / 崩溃收集 / 云同步。
- 更新检查只由主进程请求 GitHub Releases（`electron/main/updater.cjs`）；下载地址必须来自 API 且 host 在 `github.com` / `objects.githubusercontent.com` / `release-assets.githubusercontent.com` 白名单内；只下载 `.app.zip` / DMG，zip 必须 SHA256 校验通过且**用户显式点「安装并重启」**才替换，不静默覆盖 `/Applications`；渲染层不得直连 GitHub。
- 替换运行中的应用由 `electron/main/update-helper.cjs` 生成脱离父进程的 shell helper 完成：等主进程退出 → 备份旧 app → 放入新 app → 重启；失败回滚并把原因写进 `userData/update-helper-error.txt`，下次启动在界面反馈。helper 的所有路径由主进程推导，**不接收渲染层路径**；写入 shell 脚本前必须经 `shellQuote()` 转义。macOS 不允许替换运行中的 bundle，「退出 → 替换 → 重启」不可省，只能自动化。
- 人脸模型只由主进程下载：优先走 GitHub 加速镜像、最后回落 InsightFace 官方 Release，**任何线路都必须通过写死的 SHA256 校验**才解压到 `userData/models/`；模型、特征向量与封面都只留在本机，不上传照片或人脸特征，渲染层只拿人物摘要与 `fileId`。
- AI 密钥只允许主进程读取。`ai-config-get` 只返回 `hasApiKey` + 尾号掩码，**不得**把明文回传给渲染层；不得把密钥写进日志、错误信息或导出的配置。
- 导出的配置**不包含 AI 密钥**。

### 4.2 路径授权与 IPC

- 任何接收渲染层路径的 IPC handler，入口**必须**调用 `isPathAuthorized()` 并拒绝未授权路径。
- 只有 5 个入口能产生授权：导入对话框、选择目录、扫描目录、监听目录、拖放授权。不要新增“隐式信任”的入口。
- **路径探测不是授权入口**（v0.7.1 起）：`check-paths` 只回答「在不在」，不写白名单。恢复图库由渲染层显式调 `authorize-paths`，授权因此只发生在用户确认恢复这一个动作上。
- `pm://file/...` 每次请求都要做白名单校验；未授权返回 403。
- IPC 注册必须走 `handle()`（统一异常兜底 + 重复注册检测），**不要**直接 `ipcMain.handle`。
- 返回统一为 `IpcResult<T>`：`{ ok: true, data }` / `{ ok: false, error, code? }`。“用户取消”是 `{ ok: true, data: null }`，不是失败。
- 改 IPC 时五处必须同步（preload / `global.d.ts` / 注册 / 冻结清单 / 调用点），完整步骤与历史教训见 [`docs/ipc.md`](./docs/ipc.md) §1。
- 更新类 IPC（`update-*`）**不接收渲染层路径**：下载目录与文件名由主进程决定，打开 / 显示 / 安装替换也只使用主进程内部记录的路径。不要为了“方便”新增 path 参数。

### 4.3 身份与持久化

- **品牌口径（2026-11-06 拍板，2026-11-21 扩展，2026-11-30 更名为「显影」）**：用户看得见的名字统一为「显影」（副标题「本地照片整理工作台」），Finder / Dock 下的名字由 `package.json` 的 `mac.extendInfo.CFBundleDisplayName` 提供。`productName` / `appId` / `.app` 文件名 / DMG 文件名 / 导出文件的 `payload.app` 一律保持 `PhotoMinder`。
- **`CFBundleName` 不要覆盖**：Electron 用它拼 Helper 进程名（`<CFBundleName> Helper.app`）。2026-11-21 实测把它改成中文会让应用启动即 `FATAL: Unable to find helper app`。中文名只写 `CFBundleDisplayName`，`branding.test.ts` 里有断言守着。
- **`userData` 必须显式钉死**：`electron/main.cjs` 里 `app.setPath('userData', path.join(app.getPath('appData'), 'PhotoMinder'))`，且必须在第一次 `getPath('userData')` 之前执行。原因是 `CFBundleDisplayName` 为中文时 `app.name` 会变，`userData` 默认会跟着迁到中文目录 —— 不钉死就等于丢数据。**不要删除或后移这一行。**
- **图标单一源**：`build/icon-source.svg`（1024×1024，macOS 大圆角规格）→ `npm run icon:build` → `build/icon.icns`。不要手改 icns，也不要在别处复制一份 SVG。
以上四条由 `tests/unit/branding.test.ts` 静态断言守住。
- `Photo.fileId` = **内容指纹**（`sha256(size + 头尾各 64KB)` 截 128 bit），是跨会话、跨重命名 / 移动的稳定身份。
- `Photo.id` 只是会话内唯一 id，**不要**拿它做持久化键。
- 收藏 / 标签 / 时间修正 / 智能相簿 / AI 结果都按 `fileId` 记录。不要重新引入按路径记录、`rekeyPathData` / `dropPathData` 那条补丁链。
- 配置写盘：临时文件 + rename 原子替换；写前轮转 `config.json.bak` / `.bak.1`；解析失败备份为 `config.json.corrupt-<timestamp>` 并 Toast 告知。
- 迁移器产生的 `orphans` 是给“路径重连”用的，不要静默丢弃。
- **位置（来源 / 文件夹）不按路径持久化，也不并进 `PhotoFilters`**（v0.7.2 · ADR-018）：`LibraryLocation` 只在会话内存在，回答「我在哪」；筛选回答「我要什么」。混在一起会让智能相簿存下「哪个文件夹」，改名 / 移动即失效。位置收窄由 `src/lib/filter/location.ts` 唯一实现，路径包含关系复用 `isSameOrInsideDir`（段边界，不用裸 `startsWith`）。

### 4.4 文件操作

- 文件名校验与规范化**唯一入口**：`src/lib/fs/pathUtils.ts`（`validateFilename` / `sanitizeFilename` / `validateRenameTarget`）。不变式：校验通过 ⟹ 规范化后原样不变（有测试守）。单张重命名必须**先校验再落盘**，不要静默规范化用户的输入。
- 重命名**只有一个命名来源**：`src/lib/fs/renamePlan.ts` 的 `buildRenamePlan()`。弹窗预览与执行链消费同一份 `RenamePlan`；磁盘同名由 `applyRenameProbeToPlan()` 写回同一份计划。不要在组件或 hook 里再写一套「名字怎么生成」。
- 冲突符号不要合并：批内重名用 `_1`、磁盘同名用 `-1`（`reserveUniquePath` 的序列），两套语义在文案上必须分得清。
- 一次批量重命名共用一个 `batchId`（`rename-file` 第三参数），日志据此聚组；撤销走 `undo-rename-batch`，按逆序回滚。
- 写入占位用 `reserveUniquePath()`（`open(path, 'wx')`），不要“先 exists 再写”。
- **绝不覆盖**同名文件：目标已存在且不是自身时追加 `-1`、`-2`…，并把最终文件名回传 UI。
- 删除走系统回收站（`shell.trashItem`）；撤销取回要按“文件名 + 体积 + mtime”三重校验，失败必须明确报错。
- 所有失败路径都要有用户可见的反馈（Toast / 行内错误 / 重试），**不得静默吞错**。

### 4.5 时间与哈希

- 照片时间语义唯一入口：`src/lib/media/photoTime.ts`。
  - `photoTakenTime`：2 级链，面向展示。
  - `photoOriginalTime`：3 级链，面向原图判定。
  - `calendarDayKey` 用本地日历日，不用 UTC 日界。
  - 不要在调用点内联回退链（有静态扫描断言）。
- dHash 唯一实现：`electron/lib/dhash.cjs`。渲染层只在主进程解不了时降级使用，不要复制算法。

### 4.6 缓存、媒体与性能

- 进程内缓存统一用 `createLruCache()`（命中刷新 + 逐项淘汰 + volatile/sticky）。不要写“Map 满了 clear()”。
- 大图 / 视频**不得**以 base64 常驻渲染进程。原图与缩略图走 `pm://` 流式协议；视频要实现 HTTP Range（206）。
- 缩略图按需生成，不导入时批量预生成；磁盘缓存 + LRU + 内存压力裁剪。
- 缩略图请求走 `src/lib/cache/thumbQueue.ts` 的**双优先级队列**（视口内 `high` / 预取 `low`，同 key 去重、可就提升级、未开始可取消），不要再写「一个计数 + 一条 FIFO 等待链」（v0.7.2 · F20 / ADR-019）。快速滚动状态由 `VirtualGrid` 判定并下发，卡片据此延后请求。
- **任何缩略图请求都必须返回一个会落定的 promise**：同 key 已在执行时复用那次执行的 promise（`scheduled: false`），不要返回 `Promise.resolve()` 再让调用方干等 —— 那会让卡片永久转圈（2026-12-01 真实故障）。
- **低优先级只能吃剩余产能**：队列给 `low` 设保留位（当前 8/12），预取还要防抖（300ms）。预取占用全部并发会让前台排到整批之后 —— 这是「切换文件夹要等半天」的根因。
- **视频抓帧不与图片缩略图共用槽位**：`useVideoPoster` 自带 2 路并发；抓帧最坏要等超时，共用槽位会堵住整屏照片。兜底 `<video>` 必须有超时，不得无限转圈。
- 长列表必须虚拟化；滚动事件用 rAF 节流；行组件避免 `backdrop-filter`（惯性滚动会掉帧）。
- 主进程重活（扫描 / EXIF / dHash / 缩略图 / 人脸检测 / HEIC 兜底转码）必须限流；不要把同步解码塞回渲染进程。HEIC 显示走渲染层 WebCodecs（`src/lib/heic/`，VideoToolbox 硬解）；libheif 兜底转码必须跑在 `electron/lib/heic-worker.cjs` 的 worker 线程里，不得留在主进程主线程。

### 4.7 设计与文案

- 界面文案、注释、文档统一用**中文**；代码标识符用英文。
- 主题令牌有两处声明：`styles.css` 的 `@theme` 与 `:root` / `.light-theme`。改色必须同步，新增颜色优先复用语义变量（`--text-*` / `--bg-*` / `--accent-*` / `--border-*`），不要在组件里新写十六进制色值。
- Tailwind v4：基础规则必须放在 `@layer base`；未分层样式会压掉 utilities。
- **不要**把 `--blur-*` 主题令牌命名成 `--blur-sm`（与 Tailwind 命名空间冲突，会生成非法 `blur(blur(...))`）。
- 通用图标只收“图形相同且被两处以上使用”的；尺寸 / 线宽由调用点传参，不在图标库里写死。
- `EmptyStates.tsx`、`Stat.tsx`、`DotField.tsx`、`ImmersiveView.tsx` **不是死代码**：它们是 K27–K30 已实现但尚未完全接线的设计资产，不要删除；接线任务见 `ROADMAP.md`。

### 4.8 代码组织

- `src/utils/index.ts` 是纯再导出 barrel，**不得**加实现（`tests/unit/utilsBarrel.test.ts` 会失败）。新代码直接 import 具体模块。
- `App.tsx` 只做组合与路由；新功能逻辑放对应 `hooks/` 或 `lib/`。
- 复用既有唯一入口：文件名、时间语义、dHash、搜索匹配（`matchesSearch`）、LRU、IPC 返回类型。
- 不引入 `any`（oxlint 会报错）；不关闭 `react-hooks/exhaustive-deps` 来“消音”，要写清依赖或说明为什么稳定。
- 新增依赖前先问：能否用现有实现？是否破坏“纯本地”？是否会显著增大 DMG？

---

## 5. 改动流程

### 改动前

1. 读相关文档与代码，确认“唯一入口”在哪里。
2. 用 `grep` / `glob` 找现有测试与同类实现，不要另起一套。
3. 明确这次改动是否触及：路径授权、数据模型 / 迁移、文件写盘、IPC 契约、安全边界。触及任一项，先看 `docs/archive/CODE_REVIEW.md` 对应附录。

### 改动中

- 一次只做一件事；行为变更与全量格式化**不要**混在同一提交。
- 保留现有结构与命名；注释解释“为什么”，不是“是什么”。
- 破坏性操作默认加二次确认或可撤销；能撤销的优先做撤销，而不是只加确认。
- UI 变更要同时考虑：空状态、加载态、失败态、窄窗口、深浅主题、键盘可达性。

### 改动后（Definition of Done）

完整清单见 [`docs/quality.md`](./docs/quality.md) §4；该改哪份文档见 [`docs/README.md`](./docs/README.md) §5。这里只留三条底线：

- [ ] `npm run verify` 通过（改主进程额外跑 `test:main`；改构建 / 入口跑 `npm run build`）
- [ ] 新增纯逻辑有单测；新增 IPC / 权限 / 迁移有主进程测试
- [ ] 手动走一遍：导入 → 选择 → 操作 → 制造一次失败 → 重启恢复

---

## 6. 文档怎么改

**唯一源：[`docs/README.md`](./docs/README.md)** —— 文档地图、单一事实源登记、每份文档回答什么问题、冲突裁决顺序都在那里，本文件不重复。

改完代码按两句话判断该动哪里：

- 这份文档**该由谁回答**变了 → 改 `docs/README.md`。
- 需要**一起改的代码位置**（IPC 五处、持久化、主题令牌、品牌口径）→ [`docs/architecture.md`](./docs/architecture.md) §9。

---

## 7. 提交规范

- Conventional Commits：`feat` / `fix` / `refactor` / `docs` / `chore` / `style` / `test`，可带 scope（如 `feat(data):`）。
- 一次提交只做一件事；重构与行为变更分开；全量 Prettier 单独提交。
- 提交信息写“为什么”，不要只写“update”。
- 不提交 `dist/`、`release/`、`default.profraw`、密钥、`node_modules/`。

---

## 8. 常见陷阱

| 陷阱 | 正确做法 |
| --- | --- |
| 直接 `ipcMain.handle` | 用项目封装的 `handle()`，返回 `IpcResult<T>` |
| 新 IPC 忘了鉴权 | 入口调用 `isPathAuthorized()` |
| 用路径当持久化键 | 用 `Photo.fileId`（内容指纹） |
| 改名后标注丢失 | 不要重新引入按路径 rekey；测迁移 / 重连 |
| 写文件先 `existsSync` 再写 | 用 `reserveUniquePath()` 原子占位 |
| 用 `Map` 满了 `clear()` | 用 `createLruCache()` |
| 把大图转 base64 传渲染层 | 用 `pm://` 流式 + 缩略图 |
| 为了消 lint 加 `eslint-disable` | 先修根因；确需禁用要写明原因 |
| 在长列表行里用 `backdrop-filter` | 改用不透明实色 / 简化材质 |
| 在 `utils/index.ts` 加实现 | 放到 `src/lib/<domain>/`，barrel 只 re-export |
| 删除“没被引用”的设计组件 | 先查 `ROADMAP.md` K27–K30，它们是有意预留 |
| 改端口只改一处 | `vite.config.mts` 与 `electron:dev` 同步 |
| 关闭沙箱图省事 | 仅本地显式环境变量；打包产物强制开启 |
| 全量格式化混进功能提交 | 单独提交，避免数千行 diff 淹没 review |
| 在文档里复制字段名 / 通道清单 / 测试数量 | 只写「为什么 + 去哪看」，清单归代码与守卫；复制即漂移 |

---

## 9. 需要先问、不要擅自做的事

以下改动影响面大，动手前先向维护者确认：

- 修改数据模型、迁移策略、内容指纹算法。
- 放宽路径授权 / CSP / 沙箱 / 体积闸门。
- 批量删除、覆盖、移动的语义变化。
- 引入新依赖、网络能力、遥测、云服务。
- 提升 / 变更版本号、改产品名 / `appId` / 包名。
- 大规模重命名、全量格式化、删除文件或整个模块。
- 改变 `ROADMAP.md` 的版本主题与优先级。

---

## 10. 快速定位

| 我要改… | 先看 |
| --- | --- |
| 导入 / 扫描 / 缩略图 / EXIF | `electron/main/media-pipeline.cjs`、`src/hooks/useIngestPipeline.ts`、`useLibraryImport.ts` |
| 文件重命名 / 删除 / 导出 / 移动 | `src/hooks/useFileOperations.ts`、`src/lib/fs/fileOperations.ts`、`electron/main/data-assets.cjs` |
| 收藏 / 标签 / 相簿 / 时间修正 | `src/hooks/usePersistedLibraryData.ts`、`src/lib/persistence/persistence.ts`、`src/lib/media/photoIdentity.ts` |
| 搜索 / 筛选 | `src/lib/filter/filters.ts`、`src/components/filter/FilterPanel.tsx` |
| 虚拟网格 / 列表 / 卡片 | `src/components/grid/ImageGrid.tsx`（工具栏与组合）、`VirtualGrid.tsx`、`VirtualList.tsx`、`ImageCard.tsx`、`src/hooks/useVirtualViewport.ts` |
| QuickLook / 视频 | `src/components/detail/QuickLook.tsx`、`VideoPlayer.tsx`、`src/hooks/useQuickLook.ts` |
| 时光画廊 / 地图 / 人像 | `src/components/timeline/TimelineGallery.tsx`、`src/components/map/LocationMap.tsx`、`src/components/people/PeopleView.tsx`、`src/lib/geo/`、`electron/main/face/` |
| 重复检测 | `src/components/duplicate/DuplicateDetector.tsx`、`src/lib/duplicate/duplicateDetection.ts`、`electron/lib/dhash.cjs` |
| AI / 检查更新 | `electron/main/ai.cjs`、`updater.cjs`、`src/services/aiService.ts`、`src/hooks/useUpdateChecker.ts`、`src/components/modal/AiSettingsModal.tsx` / `UpdateModal.tsx` |
| 主题 / 视觉 | `src/styles/styles.css`、`src/components/common/`、`src/components/icons/` |
| 打包 / 体积 | `package.json` 的 `build` 字段、`build/afterPack.js`、`build/recompressDmg.js` |
| 应用菜单能触发什么 | `electron/main/menu.cjs`（发送端）+ `src/hooks/useAppMenuEvents.ts`（订阅端），两处对照 |
| 加一个弹窗 / 改整页视图 | 开关加在 `src/hooks/useAppModals.ts`；渲染加在 `src/components/layout/AppOverlays.tsx`（全部弹层）或 `AppViews.tsx`（五个整页视图） |
| 安全边界 | `electron/main/authorization.cjs`、`electron/lib/csp.cjs`、`docs/archive/CODE_REVIEW.md` 附录 A / B |

**新增一类东西**（整页视图 / hook / IPC 通道 / 持久化字段 / 纯逻辑与测试 / 主进程测试 / 文件操作 / 主题）的分步清单，见 [`docs/architecture.md`](./docs/architecture.md) §6。

---

**最后一条**：这个项目最值钱的不是功能数量，而是“不丢数据、可取消、可恢复、可解释”的工程习惯。任何改动如果让这四件事变差，就不算完成。
