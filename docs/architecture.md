# 架构说明

> **最后更新**：2026-12-16 · **适用版本**：0.7.10
> **事实源**：`electron/main.cjs`、`electron/main/`、`electron/lib/`、`src/`（分层与依赖方向由 `tests/main-process/layering.test.cjs` 断言）
>
> 这是「系统怎么分层、依赖往哪走、改一处要动哪些地方」的唯一技术地图。
> 产品方向与任务状态看 [`ROADMAP.md`](../ROADMAP.md)（§4 方向与退出标准、§10 任务清单），用户行为看 [`README.md`](../README.md)。
> **守卫列写的是可执行测试；写「代码审查」的条目目前只靠人工把关，不要当成已被机器守住。**

---

## 1. 设计目标

| 目标 | 在架构上的体现 |
| --- | --- |
| 纯本地 | 除可选的 AI 分析与可关闭的更新检查外，无网络能力；没有账号 / 遥测 / 云同步依赖 |
| 不丢数据 | 写盘原子替换 + 备份轮转；删除进废纸篓；内容指纹做持久化主键；迁移失败留 `orphans` |
| 可取消、可恢复 | 扫描 / 导入 / 导出 / 重复检测都有取消链路；跨卷移动有 `partial` 中间态 |
| 主进程管重活 | 扫描、EXIF、dHash、缩略图、HEIC 兜底转码都在主进程限流执行；HEIC 显示由渲染层 WebCodecs（VideoToolbox）硬解；渲染层只拿地址与元数据 |
| 唯一入口 | 文件名、时间语义、dHash、搜索、LRU、IPC 返回类型各只有一份实现 |
| agent 友好 | 领域目录清晰、单文件职责可读、边界由静态测试守住、验证只需一条命令 |

---

## 2. 进程与分层

```text
┌──────────────────────────── 渲染进程（React / ESM） ────────────────────────────┐
│  main.tsx                                                                        │
│    └─ App.tsx                 组合与视图路由                                     │
│        ├─ components/*        UI：布局 / 网格 / 整页视图 / 弹窗 / 详情           │
│        ├─ hooks/*             状态编排：导入、选择、文件操作、筛选、更新…         │
│        ├─ services/*          可复用的跨进程用例封装（AI / 文件 / 数据资产）       │
│        ├─ lib/*               领域与基础设施纯逻辑                               │
│        ├─ types/*             领域类型 + window.electronAPI 契约                 │
│        └─ utils/index.ts      纯再导出 barrel（不得加实现）                       │
└───────────────────────────────────┬─────────────────────────────────────────────┘
                                    │ contextBridge（preload.cjs）
                                    │ IpcResult<T>：{ok:true,data} / {ok:false,error,code?}
┌───────────────────────────────────┴─────────────────────────────────────────────┐
│ 主进程（Node / CommonJS）                                                        │
│  electron/main.cjs             组合根：装配依赖、生命周期、崩溃上报              │
│    ├─ main/*.cjs              领域服务：window / menu / protocol / security /   │
│    │                          watch / fs-ops / memory-watchdog / ai /          │
│    │                          authorization / media-pipeline / store /         │
│    │                          data-assets / migrations / updater /             │
│    │                          crash-report / health / face/                    │
│    ├─ main/ipc/               registry（ok / fail / handle）+ 按域通道注册      │
│    └─ lib/*.cjs               基础设施：csp / fingerprint / dhash / logger        │
└─────────────────────────────────────────────────────────────────────────────────┘
```

### 2.1 渲染进程各层职责

| 层 | 路径 | 负责 | 不负责 |
| --- | --- | --- | --- |
| 入口 | `src/main.tsx` | 挂载 React、顶层 ErrorBoundary | 业务逻辑 |
| 组合 | `src/App.tsx` | 组合 hooks、视图路由、跨域连线 | 新业务规则（应下沉到 hook / lib） |
| UI | `src/components/` | 渲染、交互、可访问性 | 持久化、文件系统、算法 |
| 编排 | `src/hooks/` | 状态机、副作用、取消、进度 | 直接写 DOM / 直接算领域规则 |
| 用例 | `src/services/` | 跨进程用例**复用**封装：AI 分析 / 文件读写 / 数据资产。只收「多处调用或需要统一错误处理」的用例，不是强制通道（ADR-029） | UI 状态、组件、业务规则 |
| 领域 | `src/lib/` | 纯函数、算法、缓存、持久化、格式 | React、组件、hooks |
| 契约 | `src/types/` | 领域类型、`IpcResult`、`electronAPI` | 运行时依赖 |
| 兼容层 | `src/utils/index.ts` | 纯再导出 | 任何实现 |

### 2.2 主进程各层职责

| 层 | 路径 | 负责 |
| --- | --- | --- |
| 组合根 | `electron/main.cjs` | 装配依赖、`app` 生命周期、崩溃上报；**不放业务逻辑** |
| 领域服务 | `electron/main/*.cjs` | 授权、存储、媒体管线、AI、更新、数据资产、迁移、崩溃、健康、窗口、菜单、协议、安全、监听、落盘工具 |
| 人物域 | `electron/main/face/` | 模型下载与校验、SCRFD 检测、五点对齐、ArcFace 特征、余弦聚类、索引与 IPC |
| IPC 注册 | `electron/main/ipc/` | `registry.cjs` 提供 `ok` / `fail` / `handle`（全进程唯一）；通道按域分组注册 |
| 基础设施 | `electron/lib/*.cjs` | CSP、内容指纹、dHash、日志 |
| 契约桥 | `electron/preload.cjs` | `contextBridge` 暴露 `window.electronAPI` |

### 2.3 允许的依赖方向

```text
components ──→ hooks ──→ lib ──→ types
     │           │        ↑
     ├───────────┴────────┘
     └──→ services ──→ lib / types

electron/main.cjs ──→ electron/main/*.cjs ──→ electron/lib/*.cjs
```

| from \ 到 | components | hooks | services | lib | types |
| --- | --- | --- | --- | --- | --- |
| components | ✅（同域） | ✅ | ✅（按域 service） | ✅ | ✅ |
| hooks | ❌ | ✅ | ✅（复用用例；`window.electronAPI` 是既有惯例） | ✅ | ✅ |
| services | ❌ | ❌ | ✅ | ✅ | ✅ |
| lib | ❌ | ❌ | ❌ | ✅（同层跨域） | ✅ |
| types | ❌ | ❌ | ❌ | ❌ | ✅ |

**守卫**：`tests/main-process/layering.test.cjs`。组件直连 `window.electronAPI` 是硬性断言：**组件不得直连 IPC**，一律经 `services/`。hooks 不套同一条规则 —— 它们是编排层，直接调 `window.electronAPI` 是既有惯例，`services/` 只承担需要复用或需要统一错误处理的用例（口径见 ADR-029）。

### 2.4 跨进程契约

同一份 IPC 契约的同步点（清单 → 生成的 preload / 类型面 → 手写注册）、返回语义、授权规则见 [`ipc.md`](./ipc.md)。这里只记结构事实：`electron/ipc-manifest.cjs` 是唯一源，`preload.cjs` 与 `types/ipc-api.generated.d.ts` 由 `npm run ipc:gen` 生成，注册只能在 `electron/main.cjs` / `main/*.cjs`。

**守卫**：`tests/main-process/ipc-contract.test.cjs` 静态解析四处并比对冻结通道清单。新增 / 删除通道必须显式改清单 —— 这是刻意的变更成本。

---

### 2.5 技术选型

| 分类 | 选型 | 落点 |
| --- | --- | --- |
| 桌面壳 | Electron 45 | `electron/main.cjs` 组合根 + `electron/main/` 领域模块 + `electron/preload.cjs` |
| 前端 | React 19 · TypeScript 7 | `src/` |
| 构建 | Vite 8（`@vitejs/plugin-react`） | `vite.config.mts` |
| 样式 | Tailwind CSS 4（CSS-first `@theme`）+ CSS 变量 | `src/styles/styles.css` |
| 元数据 | exifreader（只读前 512KB） | `electron/main/media-pipeline.cjs` |
| 图片格式 | HEIC/HEIF：渲染层自解析容器 + WebCodecs（VideoToolbox 硬解，`src/lib/heic/`）；heic-convert 仅兜底，且必须跑在 worker 线程 | `src/lib/heic/`、`electron/lib/heic-converter.cjs` |
| 内容指纹 | `sha256(size + 头尾各 64KB)` 截 128 bit | `electron/lib/fingerprint.cjs` |
| AI | 兼容 OpenAI 协议的视觉模型接口，无第三方 SDK，主进程代理 | `electron/main/ai.cjs` |
| 人脸识别 | onnxruntime-node + InsightFace buffalo_sc（SCRFD + ArcFace），前后处理在 JS 中实现；模型首次按需下载 | `electron/main/face/` |
| 测试 | Vitest + 自建主进程 runner + Electron 冒烟 | `tests/` |

依赖边界（能连什么、不能连什么）见 [`external.md`](./external.md)。

---

## 3. 目录地图

> 只记**每个目录/模块负责什么**。逐文件清单会随重构漂移，以 `ls` 与 `docs/architecture.md` 的分层规则为准；
> 新增 `src/lib/<domain>` 或主进程模块时必须回来补一行（`docsConsistency.test.ts` 会检查覆盖）。

```text
electron/
├── main.cjs / preload.cjs      组合根（只装配）+ contextBridge → window.electronAPI
├── main/                     领域服务（CommonJS）
│   ├── window.cjs            主窗口 / 尺寸记忆 / 多屏保护
│   ├── appearance.cjs        外观事实桥：系统「降低透明度」→ 渲染层（深浅色不走这里）
│   ├── menu.cjs              应用菜单（只把点击翻译成窗口事件）
│   ├── navigation.cjs        导航守卫（will-navigate / window.open / 权限请求一律拒绝）
│   ├── protocol.cjs          pm:// 协议（流式 + Range + raw 原字节 + 每次请求授权校验）
│   ├── security.cjs          CSP 安装（响应头那一半）+ 权限请求全拒
│   ├── watch.cjs             目录监听（扩展名过滤 + 防抖聚合）
│   ├── fs-ops.cjs            落盘：不覆盖 / 原子占位 / 跨卷移动
│   ├── memory-watchdog.cjs   内存看门狗（两级回收 + 广播冷却）
│   ├── ai.cjs                AI 接口代理 / AI 配置 / 密钥掩码
│   ├── authorization.cjs     会话级路径白名单
│   ├── crash-report.cjs      异常落盘与下次启动提示
│   ├── data-assets.cjs       指纹 / 导入导出 / 重连 / 日志 / 备份
│   ├── health.cjs            数据健康检查与迁移报告
│   ├── secret-store.cjs      safeStorage 封装（可用性 / 加解密；不碰文件）
│   ├── config-backup.cjs     升级前快照 / 列表 / 恢复 / 运行版本记录
│   ├── diagnostics.cjs       诊断包：脱敏汇总环境 / 配置规模 / 健康 / 性能汇总 / 崩溃 / 下一步
│   ├── perf.cjs              本地性能计量：阶段分位数 / 命中计数 / 读写字节 / 事件循环延迟（纯内存）
│   ├── activity.cjs          长任务平台反馈：Dock 进度条 / 窗口不在前台时的完成本地通知
│   ├── media-pipeline.cjs    媒体管线组合根（缓存 / 限流器 / 两服务装配 + IPC 注册）
│   ├── livp.cjs              .livp 实况照片包解析（主图 / 视频条目偏移，不解压落盘）
│   ├── migrations.cjs        config / ai-cache 的版本迁移
│   ├── store.cjs             JSON 存储、原子写、损坏备份
│   ├── updater.cjs           GitHub Release 检查 / zip·DMG 下载 / SHA256 校验 / 安装入口
│   ├── update-helper.cjs     自动安装：生成 shell helper / 脱离父进程启动 / 回滚与错误落盘
│   ├── media/exif.cjs        EXIF 与图片尺寸解析（纯 Buffer）
│   ├── media/derived-cache.cjs  派生缓存的通用磁盘载体（路径 + 体积 + mtime 键，原子写）
│   ├── media/size-cache.cjs  图片尺寸磁盘缓存（重启免重解码；派生数据，不进配置）
│   ├── media/identity-cache.cjs  内容指纹备忘录（启动免重算；不是身份，见 ADR-032）
│   ├── media/full-preview.cjs  整图预览编码口径（最长边 2560 / q0.82）
│   ├── media/hash-index.cjs  dHash 跨会话索引（`fileId → 哈希`）的校验与裁剪（派生数据，不进配置）
│   ├── media/audio-tags.cjs  音频标签与封面解析（零依赖：ID3v2 / MP4 ilst / FLAC 块；时长可估）
│   ├── media/extensions.cjs  媒体扩展名三表与 MIME 映射（主进程唯一来源；与渲染层同名表对齐）
│   ├── media/limiter.cjs     并发限流器（磁盘 / 解码密集任务共用）
│   ├── media/thumb-cache.cjs 缩略图缓存字节预算、淘汰纯函数与缓存 URL
│   ├── media/hash-cache.cjs  感知哈希共享缓存（内存 LRU + 派生缓存）
│   ├── media/thumbnail-service.cjs  缩略图服务：磁盘缓存 / HEIC·livp 整图预览转码 / 方向校正 / 淘汰
│   ├── media/index-service.cjs  索引服务：目录扫描 / 尺寸·EXIF 元数据 / 导入准备 / dHash
│   ├── face/                 model-store.cjs（下载+校验）· scrfd.cjs（检测）·
│   │                         arcface.cjs（对齐+特征）· cluster.cjs（聚类）·
│   │                         service.cjs（索引 / 扫描 / 封面 / IPC）
│   └── ipc/                  registry.cjs（ok / fail / handle）+ files.cjs + dialog.cjs
└── lib/                      csp.cjs · dhash.cjs（+ d.cts）· fingerprint.cjs · logger.cjs ·
                              heic-converter.cjs / heic-worker.cjs（HEIC 兜底转码，WASM 不进主线程）
src/
├── App.tsx / main.tsx        组合根（状态装配 + 布局骨架）/ 挂载入口
├── components/               layout（侧栏 / 工具栏 / 视图路由 / 浮层）· grid（网格 / 列表 / 卡片 /
│                             缩略图 / 空态）· timeline · map · detail（详情 / QuickLook / 播放器）·
│                             duplicate · culling · people · about · filter · modal · common · icons
├── hooks/                    功能域状态编排（导入 / 选择 / 文件操作 / 筛选 / 更新 / 人脸…）
├── services/                 aiService（分析 + 配置）· fileService（读写 / 选目录 / 访达定位）·
│                             dataAssetsService（日志 / 重连 / 导入导出 / 备份）——均经 IPC 走主进程
├── lib/                      领域与基础设施：about/ album/ cache/ culling/ dataAssets/ drag/ duplicate/ filter/
│                             format/ fs/ geo/ grid/ heic/ media/ people/ perf/ persistence/ platform/ state/ tags/ ui/
│                             watcher/ + concurrency.ts / contextMenuActions.ts / logger.ts
├── types/                    index.ts（领域类型）+ global.d.ts（共享契约类型）+ ipc-api.generated.d.ts（IPC 类型面，生成）
├── utils/index.ts            纯再导出 barrel（不得加实现）
└── styles/styles.css         主题令牌与基础样式（Tailwind v4 CSS-first）
tests/                        unit（纯函数）· main-process（打桩 electron）· smoke（真启动）
docs/ build/                  分层文档 / 打包资源与钩子
```

---

## 4. 关键运行链路

### 4.1 导入与扫描

```text
用户选择 / 拖放 / 恢复来源
  → 主进程授权入口登记路径（authorization.cjs）
  → media-pipeline.cjs 递归扫描（限深、跳过隐藏与符号链接、扩展名白名单）
  → 读文件头尺寸 + EXIF/GPS（只读前 512KB）
  → 计算内容指纹（fingerprint.cjs）→ Photo.fileId
  → 渲染层 useIngestPipeline 接收分批结果、显示进度、可取消
  → 扫描结果写入常驻来源（sources），重启时自动恢复
```

**边界**：扫描失败必须返回失败明细，不能吞成空结果；取消后不得回写半状态。

**取消必须贯穿 stat 阶段**：遍历时 stat 任务按 256 一批落地（`SCAN_STAT_BATCH`），批次边界与每个任务体内都检查取消。把整棵树的 stat 压进一次 `Promise.all` 会让「进入该阶段之后」的取消完全失效 —— 3 万张的库上表现为点了取消还要等数十秒。`tests/main-process/scan-cancel.test.cjs` 同时守行为与源码结构。

### 4.2 媒体访问（`pm://`）

```text
渲染层 <img src="pm://file/<base64url>" />
  → 主进程 protocol.handle('pm') 校验会话白名单
  → 未授权 403
  → 图片 / 视频以流返回；视频支持 HTTP Range（206）
  → 缩略图按需生成，落盘缓存 + LRU + 内存压力裁剪
```

**边界**：大图 / 视频不得以 base64 常驻渲染进程；`pm://` 每次请求都要校验。

### 4.3 持久化

```text
收藏 / 标签 / 时间修正 / 智能相簿 / 手动相簿 / 来源 / 低频用户配置
  → 键 = Photo.fileId（内容指纹），不是路径、不是会话 id
  → config.json（临时文件 + rename 原子替换）
  → 写前轮转 config.json.bak / .bak.1
  → 解析失败备份为 config.json.corrupt-<timestamp> 并 Toast 告知

视图偏好（主题 / 排序 / 缩放 / 面板宽度 / 上次位置）与窗口几何
  → preferences.json（同样临时文件 + rename 原子写；不轮转 .bak，不进 backups/ 快照）
  → load-config 拼回同一个 PersistedConfig；save-config 按顶层键路由；窗口几何走 saveWindowState
  → 旧布局的 preferences / windowBounds / windowMaximized 启动时由 splitPreferencesOut 迁出
    （先写新文件再清旧字段，在结构迁移之前执行）
```

**迁移**：`migrations.cjs` 把 v1 路径键换算成指纹；不可达记录进 `orphans`，供「路径重连」使用，不得静默丢弃。

### 4.4 IPC

```text
渲染层 window.electronAPI.xxx(args)
  → preload 转发 ipcRenderer.invoke('channel', args)
  → 主进程 handle('channel') 包装：异常兜底 + 重复注册检测
  → 文件类 handler 入口 isPathAuthorized()
  → 返回 IpcResult<T>
```

**约定**：用户取消是 `{ok:true, data:null}`；失败必须有 `error`，可选 `code`。

### 4.5 网络边界

| 能力 | 触发 | 限制 |
| --- | --- | --- |
| AI 分析 | 用户显式点击 / 配置 | 主进程代理；密钥只在主进程；读取只回掩码；20MB base64 闸门 |
| 更新检查 | 启动静默一次 + 手动 | 只请求 GitHub Releases；下载 host 白名单；zip 校验 SHA256 后由用户点「立即更新」触发一键替换重启；可关闭 |
| 人脸模型 | 首次进入人物页并确认下载 | 只从 InsightFace 官方 GitHub Release 下载 zip；校验 SHA256 后解压到 `userData/models/`；可取消；之后完全离线 |

其余任何网络请求都不应存在。新增网络能力前先读 `ROADMAP.md` 的产品边界。

---

### 4.6 安全边界

Electron 默认配置偏松，下面九个面是逐项收紧后的现状。规则本体（不可破坏的约束）在 [`AGENTS.md`](../AGENTS.md) §4.1 / §4.2，本表只说明「收紧在哪一层」。

| 面 | 做法 | 落点 |
| --- | --- | --- |
| 沙箱 | 默认开启；仅未打包且显式 `PHOTOMINDER_DISABLE_SANDBOX=1` 时关闭；打包产物强制开启 | `electron/main.cjs` |
| 路径授权 | 会话级 `authorizedRoots` / `authorizedFiles`；只有 5 个入口能产生授权（列举见 [`AGENTS.md`](../AGENTS.md) §4.2）；`check-paths` 只探测不授权 | `electron/main/authorization.cjs` |
| 协议 | `pm://file/<base64url>` 每次请求校验白名单，未授权 403 | `electron/main.cjs` |
| 导航 | `will-navigate` 只放行应用自身地址；`window.open` 一律 deny；权限请求全拒 | `electron/main/navigation.cjs`、`main/security.cjs` |
| IPC | 文件类 handler 入口 `isPathAuthorized()`；统一返回 `IpcResult<T>` | `electron/main.cjs` + `main/*.cjs` |
| CSP | 唯一定义，响应头与构建期 `<meta>` 共用；生产 `script-src` 不含 `unsafe-inline` | `electron/lib/csp.cjs` |
| 体积闸门 | 读取前先 `stat`：`read-file` 64MB、`ai-analyze` 20MB base64 | `electron/main.cjs` |
| 写盘 | `reserveUniquePath()` 用 `open(path,'wx')` 原子占位，消除 TOCTOU | `electron/main/data-assets.cjs` |
| AI 密钥 | 主进程读取并代理；读取只回 `hasApiKey` + 尾号掩码 | `electron/main/ai.cjs` |
| 更新检查 | 只由主进程请求 GitHub；下载 host 白名单；zip 必须 SHA256 校验通过且由用户显式点「立即更新」触发；更新包只留内部缓存并自动清理；更新类 IPC 不收渲染层路径 | `electron/main/updater.cjs` + `main/update-helper.cjs` |
| 人物 | `face-scan-start` 对每个候选路径逐个 `isPathAuthorized()`，未授权单张记为失败并上报 `failed`；封面走 `pm://local/face/<basename>`，只读 `userData/faces/covers`，不接受任意路径 | `electron/main/face/service.cjs`、`electron/main/protocol.cjs` |

> 这层防的是**内容级攻击**（被当作图片加载的 SVG 等能构造 `pm://` 请求但无法调用 IPC）。渲染进程若被完全攻破，攻击者天然拥有全部 IPC 能力，需要靠 CSP 与沙箱收敛。

---

### 4.7 渲染层性能约定

长列表的性能不是「优化项」，是正确性的一部分：做不到就会在万级图库上卡死。

| 约定 | 做法 | 落点 |
| --- | --- | --- |
| 缩略图 | 按需生成（卡片进视口才请求），不在导入时批量预生成；并发上限 + 同 key 去重 + 先解码后替换避免闪烁；请求尺寸按**渲染盒最长边 × DPR** 计算并**向上取档**（不放大显示，DPR 变化随窗口重算）；磁盘缓存按**字节预算**淘汰（普通 1 GiB / 整图预览 1.5 GiB），落盘 6 档（160 / 320 / 640 / 1024 / 1600 / 2560，160 只给 QuickLook 胶片条，后两档只给 Retina 宽图 / 4K 全景）；缩放用 `best` 重采样、JPEG 88，文件名带代际前缀 `t4-`，key 按内容指纹 `fileId`（重命名 / 移动不重建、重复照片共用一份）；旧代际在首屏后空闲清理时按名字删除 | `src/lib/cache/thumbCache.ts`、`src/components/grid/ThumbnailImage.tsx`、`electron/main/media-pipeline.cjs` |
| 详情预览 | 面板只取 1024 档缩略图，「看」与「放大」解耦；全尺寸解码只发生在 QuickLook | `src/components/detail/DetailsPreview.tsx`、`src/components/detail/QuickLook.tsx` |
| 整图预览 | HEIC / `.livp` 转码按显示上限编码（最长边 2560、q0.82），不再按原分辨率落盘；缓存文件名带**代际前缀**（`full-v3-…` / `livp-v3-…`），key 按内容指纹 `fileId`；旧代际在首屏后空闲清理与定时清理时按名字删除、后续按需重建 | `electron/main/media/full-preview.cjs`、`electron/main/media-pipeline.cjs` |
| 性能读数 | 主进程把阶段耗时（扫描 / 元数据 / 导入准备 / 缩略图生成 / 整图预览 / 清理）、缓存命中计数、读写字节与事件循环延迟只留在内存环形缓冲；渲染层用 `performance` 采样启动首屏 / 搜索 / 详情首帧 / QuickLook 首帧。只读展示在「数据与备份 · 健康检查」折叠区，诊断包只带汇总数字，不带路径 | `electron/main/perf.cjs`、`src/lib/perf/perfMetrics.ts`、`src/components/modal/DataAssetsModal.tsx` |
| 启动与恢复 | 首屏前不做全目录缩略图 stat：把强制清理延到窗口可见后空闲 30 秒；派生缓存异步懒加载（加载期间同步查询按未命中处理，退出仍同步落盘）；恢复图库多来源并发受控扫描（共享 `statLimiter`），导入准备先命中 `file-ids.json` + 元数据缓存再决定是否读盘 | `electron/main.cjs`、`electron/main/media/derived-cache.cjs`、`src/hooks/useLibraryImport.ts`、`electron/main/media/index-service.cjs` |
| 派生缓存写盘 | 增量日志 `<cache>.journal`（每行 `[key, value]`）：首次写入与累计 2000 条时压缩成主文件并清空日志，其余只追加；加载 = 主文件 + 回放日志（坏行跳过），损坏主文件按空缓存处理；写盘失败保留脏标记，退出 `flushSync` 同步落盘 | `electron/main/media/derived-cache.cjs` |
| QuickLook 取图 | 首帧只取 2560 档预览（`requestThumbnail`，复用缩略图队列 / 磁盘缓存 / HEIC 硬解），放大到 1.25x 以上才按需加载原图；相邻预加载改为 2560 档 low 优先级路径；翻页淡出层复用上一张已解码地址；缩放状态按 `photoId` 归属，翻页首帧直接回到 1x | `src/hooks/useQuickLookPreviewSrc.ts`、`src/hooks/useAdjacentPreload.ts`、`src/hooks/usePhotoZoom.ts`、`src/lib/media/quickLookPreview.ts` |
| 拼音搜索 | 内置系统音译生成的汉字拼音表（U+4E00–U+9FFF，411 个音节，约 55 KB base64），搜索索引 WeakMap 多存全拼与首字母串；`lvxing` / `lx` 等纯字母词命中中文文件名 / 标签 / 描述，原文命中仍排在拼音命中之前；条件条显示「按拼音匹配：旅行」 | `src/lib/filter/pinyin.ts`、`src/lib/filter/pinyinData.ts`、`src/lib/filter/filters.ts`、`src/hooks/useLibraryDerived.ts` |
| 长任务平台反馈 | 各长任务（导入 / 恢复 / 重复检测 / 人物识别 / 导出）把进度报进活动 store，顶栏统一指示器可展开取消；主进程用 `setProgressBar` 显示 Dock 进度，任务完成且窗口不在前台时发本地 `Notification`（点击恢复窗口）；只传任务名 / 0–1 进度 / 摘要，不传路径与文件名 | `src/lib/state/activity.ts`、`src/components/common/ActivityIndicator.tsx`、`electron/main/activity.cjs` |
| HEIC 解码 | 渲染层解析 HEIC 容器后交给 WebCodecs 硬解；缩略图优先解内嵌 `thmb` 小图（约 5–60ms）；失败回退主进程 worker 里的 libheif | `src/lib/heic/`、`electron/lib/heic-converter.cjs` |
| 虚拟化 | 网格与列表只渲染视口内元素（含 overscan），滚动事件 rAF 节流 | `src/components/grid/ImageGrid.tsx`、`src/hooks/useVirtualViewport.ts` |
| 内存治理 | 真 LRU（命中刷新 + 逐项淘汰）+ `volatile` / `sticky` 分级；主进程按 RSS 广播内存压力，渲染进程另有堆占用巡检 | `src/lib/cache/cacheManager.ts` |
| 行内材质 | 长列表行避免 `backdrop-filter`，惯性滚动会掉帧 | 各卡片 / 行组件 |
| 人脸索引 | 扫描在主进程逐张串行，渲染层只收进度与摘要；封面是 160×160 JPEG，不进内存大图 | `electron/main/face/service.cjs`、`src/components/people/PeopleView.tsx` |

---

## 5. 唯一入口

| 事项 | 唯一入口 | 守卫 | 边界（为什么只留一份） |
| --- | --- | --- | --- |
| 文件名校验 / 规范化 | `src/lib/fs/pathUtils.ts` | `tests/unit/pathUtils.test.ts` | 校验（`validateFilename`）与落盘规范化（`sanitizeFilename`）成对；不变式「校验通过 ⟹ 规范化后原样不变」。组件内不另写非法字符正则 |
| 照片时间语义 | `src/lib/media/photoTime.ts` | `tests/unit/photoTime.test.ts` + 静态扫描 | `photoTakenTime`（2 级链，面向展示）与 `photoOriginalTime`（3 级链，面向原图判定）分开命名；`calendarDayKey` 用本地日历日，不用 UTC 日界 |
| 内容指纹 | `electron/lib/fingerprint.cjs` | 主进程测试 | 渲染层只持有 `fileId`，不重算 |
| 感知哈希 | `electron/lib/dhash.cjs` | `tests/unit/dhash.test.ts` | 主进程与渲染层共用唯一实现；渲染层只在主进程解不了时降级使用 |
| 导出保留 EXIF | `src/lib/export/exifPreserve.ts` | `tests/unit/exportExif.test.ts` | 只做字节搬运（JPEG APP1 / PNG eXIf）；WebP 明确不保留，由界面文案说明，不静默丢弃 |
| 连拍分组 | `planBursts` / `buildBurstGroups` / `groupBursts`（`src/lib/culling/burst.ts`）；哈希管线 `resolveBurstHashes`（`src/lib/culling/burstHashes.ts`） | `tests/unit/burstCulling.test.ts` | 相邻对满足「间隔 ≤ 2 秒 + 同机 + 同尺寸 + dHash 汉明 ≤ 10」才成组；先同步筛候选、再并发取哈希、最后纯同步成组；只对候选取哈希，且优先复用 320px 缩略图 / 主进程缓存，不扫描全库解码原图 |
| 画质评分 | `scoreImageData`（`src/lib/culling/quality.ts`） | 同上 | 只在 320px 缩略图上算清晰度 / 曝光；分数仅用于组内相对排序，不展示成绝对评分 |
| 搜索匹配 | `matchesSearch` / `parseSearchQuery`（`src/lib/filter/filters.ts`） | `tests/unit/filters.test.ts` | 内部用 `WeakMap` 预小写索引；相机标识整体入索引，不拆成厂商 / 机型两段；支持 `camera:` 与 `YYYY-MM` 结构化 token，有搜索词时按相关度排序 |
| 搜索建议 | `analyzeSearchDraft` / `applySearchSuggestion`（`src/lib/filter/searchSuggest.ts`） | `tests/unit/searchSuggest.test.ts` | 只提示解析器**真认识**的 token；未实现的前缀不给入口，未知前缀返回 `unknownPrefix` 由界面说明，不静默降级成关键词；历史只在会话内，不写盘（每次写 `config.json` 都会轮转备份链） |
| 上次停留的位置 | `src/lib/session/lastLocation.ts` | `tests/unit/lastLocation.test.ts` | 快照只写 `preferences.lastLocation`，**不进 `PhotoFilters`**（ADR-018 / ADR-034）；30 天或来源不可用即不提示；只在真的有位置时覆盖，清除位置不抹掉记录（否则启动第一次写盘就把「继续上次」清空） |
| 刚导入的这批 | `ingestFiles` 的 `onIngested` + `useLibraryDerived` 的 `importBatchFileIds` | 代码审查 + 手工走查 | 按内容指纹收窄，不按会话 id 或路径；只在会话内，不落盘；「清除全部」必须一并清掉它，否则按钮会保留一个清不掉的收窄 |
| 挑片标记 | `src/lib/culling/culling.ts` | `tests/unit/culling.test.ts` | 标记只存会话内；增删返回新 Set，进度、节奏与「删除后下一张」都是纯函数；日期 / 连拍组只在派生层切分，落盘仍走文件操作唯一链路 |
| 重复保留规则 | `src/lib/duplicate/keepRule.ts` | `tests/unit/experienceBatch3.test.ts` | 规则只在 `compareByOriginalTime` 前换主键，次键不变以保证唯一推荐；默认 `earliest` 保持旧行为，规则只重排推荐与锚点、不改分组归属 |
| 去重预测与洞察 | `src/lib/duplicate/prediction.ts`、`insights.ts`、`markedList.ts` | 同上 | 预测只复用已缓存指纹并带时间预算（超时返回 `null`），绝不触发解码；来源洞察按文件夹 / 相机聚合不改分组；待删清单只读导出、不删除文件 |
| 进程内缓存 | `createLruCache`（`src/lib/cache/cacheManager.ts`） | `tests/unit/lruSingleEntry.test.ts` | 只覆盖渲染进程；主进程用不了它（分层禁止 `electron → src`），豁免清单在测试里。跨天失效（`dateKeyCache`）与容量淘汰是两回事，前者该 clear |
| IPC 返回 | `IpcResult<T>`（`src/types/global.d.ts`，类型面由 `electron/ipc-manifest.cjs` 生成） | `ipc-contract.test.cjs` | 注册走 `handle()`；「用户取消」是 `ok:true` + `data:null`，不是失败 |
| CSP | `electron/lib/csp.cjs` | `ipc-security.test.cjs`（静态）+ `tests/smoke/electron-smoke.cjs`（真启动，不在 `verify` 内） | 响应头与构建期 `<meta>` 共用同一份字符串 |
| 布局几何 | `src/lib/grid/justifiedLayout.ts` | `tests/unit/gridLayout.test.ts` + 静态断言 | 铺行宽度是滚动容器**扣除横向 padding 后**的内容区宽度，不是 `clientWidth`；`CARD_PADDING` 与 `ImageCard` 内边距必须成对修改 |
| 主题令牌 | `src/styles/styles.css` 的 `@theme` + `:root` / `.light-theme`（`.darkroom-surface` 与 `:root` 共用同一组语义映射） | `tests/unit/designTokens.test.ts` | 取值只在 `@theme` 定义一次，其余做语义映射；组件里不写十六进制色值 |
| 通用图标 | `src/components/icons/index.tsx` | 代码审查 | 只收「图形相同且被两处以上使用」的图标；尺寸 / 线宽由调用点传参，不在图标库里写死 |
| 日期胶囊文案 | `formatDayCapsule`（`src/components/grid/VirtualGrid.tsx`） | 代码审查 | 调用方与胶囊内部共用，避免「今天 / 昨天」出现两套判定 |
| `@/utils` | 纯再导出 barrel | `tests/unit/utilsBarrel.test.ts` | 不得加实现；新代码直接 import 具体模块 |
| 日志器 | `src/lib/logger.ts`（渲染）/ `electron/lib/logger.cjs`（主进程） | 代码审查 | 两端**同构两份**实现，不是重复代码：进程隔离无法共享。接口固定 `debug` / `info` / `warn` / `error`，`debug` 与 `info` 仅开发构建输出。禁止出现第三份 |
| 人脸检测 / 特征 / 聚类 | `electron/main/face/`（`scrfd.cjs` / `arcface.cjs` / `cluster.cjs`） | `tests/main-process/face-algorithms.test.cjs` | 前后处理只在主进程实现一份；渲染层不复制算法、不接收特征向量 |
| HEIC 显示方向 | `src/lib/heic/heicContainer.ts` + `heicDecode.ts` | `tests/unit/heicContainer.test.ts` | 方向来自容器的 `irot` / `imir`，不是 EXIF；网格图先按 `dimg` 拼分片；解析失败必须回退主进程，不得伪造空图 |
| 手动相簿成员 | `src/lib/album/manualAlbums.ts` | `tests/unit/manualAlbums.test.ts` | 成员是内容指纹，不是路径 / 会话 id；加入移出都按「变更前后完整成员表」撤销；查重与智能相簿共用名字空间 |
| 标签变换 | `src/lib/tags/tagAdmin.ts` | `tests/unit/tagAdmin.test.ts` | 重命名 / 合并 / 删除是同一个映射变换（删除 = 映射成空）；只返回真正变化的照片，影响面数字不虚高 |
| 标签变更落盘 | `src/lib/tags/applyTagChanges.ts` | 代码审查 | 批量标签与标签管理共用「改 state + 改 tagsRef + 一次写盘」；撤销按 `before` 反向提交，不各写一份 |
| 实况照片配对 | `buildLivePairs`（`src/lib/media/mediaTypes.ts`） | `tests/unit/livePairs.test.ts` | 配对键是「目录 + 主干名小写」；配对视频从展示集合里排除，但仍在原始 `photos` 中（就地播放要按 id 取回）；同名多视频只吸收第一个 |
| 提示停留时长 | `resolveToastDuration`（`src/lib/ui/toastPolicy.ts`） | `tests/unit/toastPolicy.test.ts` | 错误常驻、可撤回 5s、带重试 / 查看 8s、其余按类型；组件与调用点都不各自写死毫秒数（ADR-026） |
| 导入结果汇总 | `mergeIngestOutcome` / `summarizeIngest`（`src/lib/ui/ingestSummary.ts`） | `tests/unit/ingestSummary.test.ts` | 一次手势（拖放 / 对话框导入 / 点来源）只出一条提示：几条异步分支往同一累加器加数，`endDropWork` 归零时才发声；干净的成功返回 null（网格就是回执）；新增 / 重复 / 无身份由 `ingestFiles` 唯一上报，调用方不自己减（ADR-026） |
| 跨组件共享状态 | `src/lib/state/` 的领域 store（`layout` / `selection` / `view`） | `tests/unit/domainStore.test.ts` | 模块级快照 + `useSyncExternalStore`，不引第三方状态库、不新增 Context；快照只在字段真的变化时替换（否则无限重渲染）；一个域一个 store，不把照片集合等大体量数据塞进来 |
| 窄窗布局派生 | `resolveEffectiveLayout` / `sidebarTogglePatch`（`src/lib/state/effectiveLayout.ts`） | `tests/unit/effectiveLayout.test.ts` + `tests/e2e/main-flows.spec.mjs` | 偏好只存用户意图（`leftPaneOpen` 等），可见性按窗口宽派生：侧栏是全部视图的共用导航，整页视图不渲染详情面板，不会因 `detailsPaneOpen` 偏好自动收起侧栏；图库视图里装不下「侧栏 + 详情 + 最小网格」时侧栏让位，窗口拉宽自动恢复；窄窗点「显示侧栏」先收起详情让位，不把自动收起写回偏好 |
| 设置搜索结果键盘 | `resolveSearchResultIndex`（`src/lib/ui/searchResultNav.ts`） | `tests/unit/searchResultNav.test.ts` | 搜索态与非搜索态共用同一套上下键循环规则；结果为空不移动焦点 |
| 撤销后的列表同步 | `src/lib/fs/undoSync.ts`（纯映射）+ `src/hooks/useUndoRestore.ts` | `tests/unit/undoSync.test.ts`、`tests/e2e/main-flows.spec.mjs` 的 ⌘Z 用例 | 撤销改了磁盘，列表必须跟着改：条目还在就换回路径 / 文件名 / `pm://` 地址，被摘除的从会话登记里放回；只调 IPC 不写回列表会让「可逆」只兑现一半 |
| 导出预设与目录结构 | `src/lib/export/exportPresets.ts` + `electron/main/ipc/files.cjs` 的 `resolveExportDir` | `tests/unit/experienceBatch4.test.ts`、`export-copy.test.cjs` | 预设只是参数组合，不新增概念；保留结构按最深来源根还原相对子目录，逐段清洗并拒绝绝对路径与 `..`，落盘仍必须在已授权目标目录内 |
| 删除前相簿影响 | `src/lib/album/albumImpact.ts` | `tests/unit/experienceBatch4.test.ts` | 只统计手动相簿（成员表），智能相簿按条件派生不计；只提示、不阻断，也不改删除语义 |
| 地图时间范围 | `src/lib/geo/mapTimeRange.ts` | `tests/unit/experienceBatch4.test.ts` | 时间滑块默认全范围、只存会话内；没有可用时间的照片不参与范围，也不被筛选藏掉 |
| 设置页签 / 搜索 / 快捷键筛选 | `src/lib/settings/`（`tabs.ts` / `search.ts` / `shortcuts.ts` / `radioNav.ts`） | `tests/unit/settingsSearch.test.ts` | 页签集合、导航分组与 `useAppSetup` 落点校验共用 `tabs.ts`；设置搜索按空白分词 AND 匹配并复用图库拼音表（全拼 / 首字母）；快捷键清单与键位别名下沉到 `shortcuts.ts`，设置搜索与快捷键页共用同一份匹配；单选卡片的方向键走法共用 `radioNav.ts` |
| 音频播放列表 | `src/lib/media/audioPlaylist.ts` | `tests/unit/experienceBatch4.test.ts` | 只收当前曲目所在文件夹的音频，按文件名自然排序，不跨文件夹拼接；切曲仍走 QuickLook 当前照片 |
| 快照差异预览 / issue 草稿 | `electron/main/config-backup.cjs` 的 `preview`、`electron/main/diagnostics.cjs` 的 `buildIssueDraft` | `config-backup.test.cjs`、`diagnostics.test.cjs` | 预览只读、只比配置规模，不读照片；草稿只复用已脱敏报告，不含照片路径、家目录与密钥 |

---

## 6. 扩展手册

### 6.1 新增一个整页视图

1. 在 `src/components/<domain>/` 建视图组件，挂 `ErrorBoundary` + 共用 `ViewErrorFallback`。
2. 在 `src/App.tsx` 的 `MainView` 联合类型加值，并接路由 / Esc 返回。
3. 入口放 `Sidebar` 对应任务分组；按 `sidebarIA.test.ts` 的分组顺序。侧栏在整页视图里常驻，记得把当前视图的激活态传进侧栏（非图库视图下 Sidebar 会自动收起图库侧高亮）。
4. 顶栏用 `src/components/layout/ViewHeader.tsx`（44px、侧栏开关，**不放返回按钮** —— 回图库走侧栏或 Esc），不要各自手写 52px 顶栏；它内部按 `useEffectiveLayout(false)` 处理侧栏收起时的红绿灯安全区与更新胶囊。
5. 需要数据时写 `hooks/use<Domain>.ts`，纯逻辑放 `lib/<domain>/`。
6. 补空状态、加载态、失败态、窄窗口、深浅主题、键盘可达。
7. 更新 `README.md` 功能一览 + `CHANGELOG.md`。

### 6.2 新增一个 hook

1. 只做编排：状态、副作用、取消、进度；算法与规则放 `lib/`。
2. 不得 import `@/components`（守卫）。
3. 需要 IPC 时经 `window.electronAPI`（现有惯例）或 `services/` 的复用用例；文件路径参数必须来自授权入口（ADR-029）。
4. 依赖数组写全，不关 `react-hooks/exhaustive-deps`。
5. 返回给 memo 组件当 props 的函数一律 `useCallback` 包装 —— 这条由 `tests/unit/callbackStability.test.ts` 静态守（2026-12 审查 3.1）。

### 6.3 新增一个 IPC 通道

完整步骤、文件类通道的授权与返回要求见 [`ipc.md`](./ipc.md) §5。不要在这里维护第二份步骤清单。

### 6.4 新增持久化字段

1. 先确认能否挂在现有结构下；能不加迁移就不加。
2. 需要结构变更时改 `electron/main/migrations.cjs`，并补 `migration-version-guard.test.cjs`。
3. 写入走 `store.cjs`（原子写 + 备份轮转），不要自己 `writeFile`。
4. 键用 `fileId`，不用路径。
5. 更新 `README.md` 数据存储表 + `CHANGELOG.md`。

### 6.5 新增纯逻辑与测试

1. 放 `src/lib/<domain>/`，函数优先纯函数、可注入依赖。
2. 单测放 `tests/unit/<name>.test.ts`，Vitest 自动发现。
3. 需要源码静态断言时，参考 `photoTime` / `dhash` / `designTokens` 的写法。
4. 不在 `src/utils/index.ts` 加实现。

### 6.6 新增主进程测试

1. 放 `tests/main-process/<name>.test.cjs`，**自动被发现**（`run.cjs` 扫描 `*.test.cjs`）。
2. 用 `harness.cjs` 的 `loadMainProcess()`，不要真启动 Electron。
3. 独立文件 / 独立进程：harness 在同一进程不能二次 `require(main.cjs)`。
4. 失败信息给出「文件:行号」或具体行为，不只写 `assert failed`。

### 6.7 改文件操作

1. 校验 / 规范化走 `pathUtils.ts`。
2. 占位走 `reserveUniquePath()`（`open(..., 'wx')`），不要先 `existsSync` 再写。
3. 绝不覆盖同名文件；最终文件名回传 UI。
4. 删除走 `shell.trashItem`；撤销按「文件名 + 体积 + mtime」三重校验。
5. 所有失败路径都要有用户可见反馈。

### 6.8 改主题 / 视觉

1. 令牌只在 `styles.css` 的 `@theme` 定义取值；`:root` / `.light-theme` 做语义映射，`.darkroom-surface` 复用 `:root` 那一份（只给逐张查看用），同步修改。
2. 组件里不写十六进制色值，优先用语义变量。
3. 整页浏览视图跟随主题，不要用 `.darkroom-surface` 把整窗钉成深色；只有 QuickLook / 幻灯片固定深底。
4. Tailwind v4 基础规则放 `@layer base`。
5. 不要把 `--blur-*` 命名成 `--blur-sm`（与 Tailwind 命名空间冲突）。
6. 跑 `designTokens.test.ts`；改了整页视图外观还要 `npm run test:e2e:update` 重写截图基线。
7. 动效与过渡的编排规则（谁先动、谁后动、怎么降级）见 [`motion.md`](./motion.md)；新增前先复用手里的令牌与关键帧。

### 6.9 新增端到端用例

1. 放 `tests/e2e/<name>.spec.mjs`；公共夹具在 `tests/e2e/helpers/workspace.mjs`（临时 `appData`、生成样张、固定窗口尺寸）。
2. 断言以**用户看得见的结果**为准：卡片出现、遮罩消失、磁盘文件名改变；不要用固定 `sleep` 等启动。
3. 需要定位的元素优先用可访问名（`getByRole` / `getByTitle`）；照片卡片用 `data-testid="photo-card"` + `data-photo-name`。
4. 视觉基线只在开发机比对；改完样式确认无误后用 `npm run test:e2e:update` 重写 `tests/e2e/__screenshots__/`。

### 6.10 新增一个跨组件状态域

1. 只有「多处读取、写入点集中」的状态才进 `src/lib/state/`；只被一个 Hook 用的状态留在 Hook 内。
2. 用 `createDomainStore()`（`src/lib/state/createStore.ts`），不要在模块里手写 object + listeners：快照引用稳定与「无变化不通知」是 `useSyncExternalStore` 的硬要求。
3. 写入走同文件导出的 actions；组件用 `useDomainStore(store)` 或专属的薄 Hook（如 `useLayout`）订阅。
4. 不要把照片集合这类大体量数据放进去：任何一次写入都会让所有订阅者重渲染。
5. 补 `tests/unit/domainStore.test.ts` 同级的断言：无变化不通知、有变化只通知一次。

---

## 7. 结构性债务与重构顺序

> 这些不是「坏味道清单」，而是**已知的、有边界的债务**。每项都给出目标与验收，避免 agent 自由发挥。

| 优先级 | 债务 | 现状 | 目标 | 风险 | 验收 |
| --- | --- | --- | --- | --- | --- |
| ~~P1–P3~~ | ~~组合根 / `ImageGrid` / `App.tsx` 过大~~ | ✅ **已完成（2026-11-20）**：`main.cjs` 只剩装配与生命周期，业务进 `main/*.cjs` 与 `ipc/`；`ImageGrid` 拆为 `VirtualGrid` / `VirtualList` / `ImageCard`；`App.tsx` 抽出 `AppViews` / `AppOverlays` / `useAppMenuEvents` | — | 行为零变化，`verify` + 构建 + 真实冒烟验证 | **图库视图刻意未抽**：与 App 状态六十余处耦合，抽出去只是同规模 props 转发，真正减负要靠「状态下沉」 |
| ~~P4~~ | ~~`services/` 只有 AI 一个用例~~ | ✅ **已完成（2026-12-01）**：新增 `fileService` / `dataAssetsService` 并扩展 `aiService`，5 个组件 28 处直连 IPC 全部收拢到用例层 | — | 行为零变化，`verify` 通过 | `layering.test.cjs` 的 `BASELINE` 归零，组件新增直连即失败 |
| ~~P5~~ | ~~`strictNullChecks` 未开~~ | ✅ **已完成（2026-12-01）**：三个 TS project 全开 `strict`，实测 0 错误；守卫是 `npm run typecheck` |
| ~~P6~~ | ~~无 CI~~ | ✅ **已收口（2026-12-04）**：托管 CI 已落地 —— `.github/workflows/ci.yml` 在 `macos-latest` 上跑 `npm ci → verify → build`；`verify:ci` 把同一条链路固化为本地命令，换机可复现。CI 不做签名 / 公证 / 发版，见 [`quality.md`](./quality.md) §7 |
| ~~P7~~ | `App.tsx` 仍是状态装配中心 | 2026-12-12 起逐域下沉：窗口布局、选择集、筛选 / 搜索 / 位置已进 `src/lib/state/` 的领域 store，挑片会话已抽成 `useCullingSession`；2026-12-15 窗口宽度进布局 store，窄窗侧栏让位走派生；相簿弹窗、首启向导等剩余状态仍在 App 内 | 剩余状态按「一个域一次搬迁」收敛，App 只做组合与路由 | 每搬一个域都要行为零变化；选择 / 筛选的收敛规则不能跟着搬丢 | `npm run check` 全绿 + `npm run test:e2e` 主链路与视觉基线不回退；搬完更新本节 |
| ~~P8~~ | 窄窗布局 / 字号双轨 / 设置搜索键盘（2026-12-15 工艺复审 P1–P2） | ✅ **已完成（2026-12-15）**：窄窗侧栏派生让位（不改偏好）；`text-xs` / `text-sm` 收进 `text-caption` / `text-body-lg` 并删掉覆盖令牌的旧 `.text-caption` 规则；设置搜索支持上下键与 Enter | 新 UI 默认复用派生布局与 6 档字号令牌，不再引入 Tailwind 默认字号类 | 视觉基线（6 张截图）不变；单测 + 主链路 e2e 覆盖 | `npm run check` + `npm run test:e2e`；`designTokens.test.ts` 字号棘轮归零 |

**重构纪律**：

1. 一次只拆一个模块，行为零变化，单独提交。
2. 先补测试再搬代码；搬完跑 `npm run verify`。
3. 不顺手改命名 / 格式化 / 功能。
4. 拆完更新本文与 `AGENTS.md` 的代码地图。

---

## 8. 机器守卫清单

| 守卫 | 文件 | 锁住什么 |
| --- | --- | --- |
| 分层依赖 | `tests/main-process/layering.test.cjs` | components ↛ `window.electronAPI`、hooks ↛ components、lib ↛ 上层、services ↛ UI、types 无运行时依赖、主进程 ↛ src |
| IPC 契约 | `tests/main-process/ipc-contract.test.cjs` + `ipc-generated.test.cjs` | 生成产物 / 调用点 / 注册通道三处一致；产物与清单字节一致 |
| IPC 安全 | `tests/main-process/ipc-security.test.cjs` | 未授权路径被拒、`pm://` 403、五条授权链路、`check-paths` 不授权、体积闸门 |
| 路径型 handler 鉴权 | `tests/main-process/handler-authz.test.cjs` | 读路径的 handler 体里必须有 `isPathAuthorized()`；探测型不得写白名单；形参带路径语义的新通道必须先归类 |
| 唯一路径 | `tests/main-process/unique-path.test.cjs` | 并发占位不覆盖 |
| 存储恢复 | `tests/main-process/storage-recovery.test.cjs` | 损坏备份 + 不阻塞 + 告知用户 |
| 迁移版本 | `tests/main-process/migration-version-guard.test.cjs` | v2 不被重复迁移、不清空标注 |
| 重命名预演 | `tests/main-process/rename-probe.test.cjs` | 预览名 === 落盘名；只读 |
| 重命名计划 | `tests/unit/renamePlan.test.ts` | 同一份计划既渲染预览又驱动落盘；冲突三策略在同一处判定 |
| 整批撤销 | `tests/main-process/rename-batch-undo.test.cjs` | `batchId` 聚组、逆序回滚、链式改名与仅大小写都能回退 |
| AI 密钥边界 | `tests/main-process/ai-config-privacy.test.cjs` | 读取不回明文 |
| 密钥加密 | `tests/main-process/ai-key-migration.test.cjs` / `ai-key-unavailable.test.cjs` | 迁移后磁盘无明文；不可用时不降级写明文 |
| 配置备份 | `tests/main-process/config-backup.test.cjs` | 保留上限、恢复前快照、拒绝非法标识 |
| 诊断包 | `tests/main-process/diagnostics.test.cjs` | 不含密钥 / 家目录 / 照片路径，带下一步建议 |
| 更新检查 | `tests/main-process/updater.test.cjs` | 版本比较、资产白名单、下载校验、取消、安装守卫 |
| 自动安装 | `tests/main-process/update-helper.test.cjs` | shell 转义、备份回滚、错误落盘、延迟退出 |
| 数据资产 | `tests/main-process/data-assets.test.cjs` | 指纹与路径无关、导入导出、重连 |
| 崩溃 / 健康 | `crash-report.test.cjs` / `data-health.test.cjs` | 异常落盘、提示一次、健康汇总 |
| 品牌 | `tests/unit/branding.test.ts` | 显示名与 `productName` / `appId` / `payload.app` 边界 |
| 文档一致 | `tests/unit/docsConsistency.test.ts` | 版本号一致、文档链接存在、模块清单不遗漏、文档地图覆盖、README 必备章节 |
| 设计令牌 | `tests/unit/designTokens.test.ts` | 令牌单一来源、无硬编码色值 |
| 侧栏 IA | `tests/unit/sidebarIA.test.ts` | 分组名与顺序 |
| 关于与更新日志 | `tests/unit/aboutContent.test.ts` / `aboutUpdateFlow.test.ts` | 版本记录、更新交互与页签路由 |

---

## 9. 技术变更同步矩阵

> 本表只管**代码侧必须一起改的位置**。文档之间的职责边界与冲突裁决见 [`docs/README.md`](./README.md) §2 / §3，不在这里重复。

| 你改了 | 必须同步（代码 / 守卫） |
| --- | --- |
| IPC 通道 | 见 [`ipc.md`](./ipc.md) §5 的「清单 → 生成 → 注册」步骤 |
| 持久化结构 | `migrations.cjs` + 迁移守卫测试 |
| 主题令牌 | `styles.css` 的 `@theme` / 语义映射 + `designTokens.test.ts` |
| 品牌口径 | `branding.test.ts` 守住的三处标识 |
| dev server 监听面 / 端口 | `vite.config.mts` + `electron:dev` + `devServerConfig.test.ts` |
