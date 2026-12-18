# 显影 / Proof 性能与体验技术方案 · 收益 / 成本版

> **最后更新**：2026-12-16 · **适用版本**：0.7.9（含 `[Unreleased]` 时光画廊 v3 等改动）
> **事实源**：`electron/`、`src/`、`tests/e2e/perf.spec.mjs`、`ROADMAP.md` §6.1 与 §4.12、2026-12-16 本机数据目录快照
> **本文不回答**：功能清单与用法（→ [`README.md`](../../../README.md)）、排期与任务状态（→ [`ROADMAP.md`](../../../ROADMAP.md) §4 / §10）、历史审查结论（→ [`critical-review-2026-12-11.md`](../../../docs/critical-review-2026-12-11.md)、[`craft-review-2026-12-15.md`](../../../docs/craft-review-2026-12-15.md)）。
> **执行记录**：P0 见 [`perf-baseline-2026-12-16.md`](./perf-baseline-2026-12-16.md)；P1（方案 4 / 5 / 6 / 7）见 [`p1-experience-2026-12-16.md`](./p1-experience-2026-12-16.md)。

---

## 0. 一页结论

**产品已经不缺功能，缺的是三件事：可度量的性能闭环、按内容而不是按路径计费的缓存生命周期、以及把 macOS 已经免费给的系统能力用起来。**

| 判断 | 证据 |
| --- | --- |
| §6.1 的六项性能承诺仍未实测，唯一的自动性能门禁只覆盖 14 张 PNG 的两条路径 | `tests/e2e/perf.spec.mjs` 只有「启动 ≤ 5 s」「详情预览 ≤ 2.5 s」两条宽松预算；`ROADMAP.md` §6.1 的启动 / 搜索 / 首屏 / 详情 / 缓存字节仍写「未实测」 |
| 缩略图缓存按「路径 + 体积 + mtime」计费，而产品身份语义已经是 `fileId`（内容指纹） | `electron/main/media/thumbnail-service.cjs` 的 `thumbCacheKey()` 与 `readHeicAsJpeg()` 的 key 都拼了 `filePath` —— **重命名 / 移动一批照片，全部缩略图与整图预览失效重建**；完全重复的照片各占一份缓存 |
| 启动时仍在做一次全目录 stat；派生缓存仍是单个 JSON 文件、同步整读、2 秒防抖整写 | `electron/main.cjs` 在 `ready` 里 `pruneThumbCache({ force: true })`；本机 `thumbnails/` 17,982 个文件 / 2.4 GB；`derived-cache.cjs` 用 `readFileSync` 加载、`JSON.stringify` 整写 |
| QuickLook 与相邻预加载仍直接解码原图，内存随像素线性放大 | `src/hooks/usePhotoFullSrc.ts` 非 HEIC 返回 `photo.url`；`useAdjacentPreload.ts` 同时预解码前后各一张原图（4000×3000 约 46 MB 位图，4800 万像素约 190 MB） |
| 视频首帧、RAW、OCR、相似照片、挑片美观度都还没接系统能力，全靠渲染层 `<video>` 抓帧、dHash 或启发式 | `useVideoPoster.ts` 用 `<video>` seek + canvas（2 路并发、6 s 超时）；RAW 无预览；OCR / 语义仍挂在「下载模型」的赌注里（§4.12） |
| 重计算仍有在主进程 / 渲染主线程上跑的 | 人脸推理在主进程（`face/service.cjs`，`executionProviders: ['cpu']`，前后处理是 JS）；连拍画质评分在渲染主线程逐张解码 320 缩略图（`thumbnailQuality`） |

**建议分四步走（按「先能测 → 零新依赖优化 → 一个系统小助手 → 按指标决定要不要上智能能力」）：**

1. **P0 先量后改（约 1 周）**：本地性能仪表盘 + 大库基准夹具；启动清理移出关键路径；缩略图 / 预览缓存 key 改为 `fileId`。
2. **P1 纯 JS / Electron 内优化（约 1.5–2 周）**：QuickLook 两段式取图（先 2560 档、放大再换原图）+ 预加载降档；派生缓存增量写；拼音搜索；Dock 进度 + 本地通知 + 活动指示器（F45）。
3. **P2 系统能力（约 3–4 周，需一份 ADR）**：一个 100–300 KB 的 Swift 助手复用 macOS ImageIO / Vision —— 统一的下采样缩略图（含 RAW / 视频 / HEIC 兜底）、截图 OCR、相似照片特征值、挑片美学分；同时把重度任务从主进程挪到 `utilityProcess` / Worker；ONNX Runtime 的 CoreML EP 做一次基准试验。
4. **P3 按指标决定**：React Compiler 试点、Vision 分类 / Foundation Models 实验、F85 文本→图像语义（CLIP 系仍按原六条门槛，不因本方案自动开工）。

**投入产出最高的是 P0 与 P1 的前半段：不改数据模型、不新增运行时依赖、不新增网络出口，预计能把「打开 → 翻看 → 重命名」三条最高频路径的体感与可解释性一起抬起来。**

---

## 1. 现状盘点（2026-12-16）

### 1.1 规模与基线

| 项 | 数值 | 口径 |
| --- | --- | --- |
| 渲染层 / 主进程代码 | 约 63,000 行 / 15,000 行 | `src/`、`electron/` 当前快照 |
| 渲染层 bundle | 1.4 MB（最大 chunk 544 KB） | `dist/assets/`；视图已按需拆包 |
| 安装包 | DMG 90.2 MB · ZIP 115.5 MB | `docs/release-baseline.json` v0.7.9 |
| 本机数据目录 | 3.4 GB，其中 `thumbnails/` 2.4 GB / 17,982 个文件 | 本机 2026-12-16 快照，不代表所有用户 |
| 自动性能门禁 | 14 张 700–900 px PNG；启动 ≤ 5 s、详情首帧 ≤ 2.5 s | `tests/e2e/perf.spec.mjs` |

### 1.2 已经做对、不要重复提的优化

- 内容指纹 `fileId` 作为标注身份；启动索引缓存（`file-ids.json` / `metadata-exif.json` / `metadata-size-cache.json`）按「路径 + 体积 + mtime」命中跳过读盘。
- 缩略图双优先级队列（high / low、保留槽、可就地去重）、按字节预算淘汰、代际前缀 `t3-` 清理旧档位。
- 缩略图最长边档位（含 1600 / 2560）与 DPR 感知取图；竖图不再发糊。
- 整图预览 `full-v2` 最长边 2560 / q82；详情面板只取 1024 档（`DetailsPreview.tsx`）。
- 配置写盘合并、偏好拆出 `preferences.json`、`.bak` 硬链接冻结；选择集 id 索引把点击从 O(N) 降到 O(k)。
- HEIC 渲染层 WebCodecs 硬解（内嵌缩略图优先、失败回退主进程）；`searchHaystack` WeakMap 缓存 + 相关度排序；`useDeferredValue` 化解输入阻塞。
- 目录监听 `fs.watch` recursive（macOS 下即 FSEvents）+ 500 ms 防抖 / 3 s 截断。

### 1.3 仍然存在的成本与体验缺口

| # | 缺口 | 代码位置 | 用户感知 | 规模影响 |
| --- | --- | --- | --- | --- |
| B1 | **没有可观测性**：关键路径没有本地计时 / 计数，p95 无法验证，性能回归只有一条 14 张图的粗预算 | `tests/e2e/perf.spec.mjs`；无 perf 面板 | 说不上哪里慢，改完不知是否变快 | 所有优化都靠猜 |
| B2 | **启动与首次恢复的 I/O 竞争**：`ready` 即全目录 `readdir + stat` 1.8 万缩略图；恢复图库按来源串行 scan；三个派生缓存首次访问同步整读（14k 时约 1.9 MB，10 万张估算 ~13 MB/个） | `main.cjs` `ready`；`derived-cache.cjs` `readFileSync` | 冷启动 / 外置盘恢复慢，主进程首屏前卡顿 | 随库线性增长 |
| B3 | **缓存 key 绑路径不绑内容**：重命名 / 移动 / 复制后缩略图与 `full-*` 全部 miss；重复文件各存一份 | `thumbnail-service.cjs` `thumbCacheKey()` / `readHeicAsJpeg()` | 批量重命名、整理移动后网格重新转圈；重复照片占双份缓存 | 整理动作越频繁越明显 |
| B4 | **QuickLook 解码原图**：非 HEIC 直接用 `photo.url`，相邻预加载同时解码前后各一张原图 | `usePhotoFullSrc.ts`、`useAdjacentPreload.ts` | 大图翻页卡顿、内存峰值高，连续翻看触发 watchdog 裁剪 | 4000×3000 约 46 MB/张位图 |
| B5 | **视频首帧贵且脆**：渲染层 `<video>` seek 0.1 s + canvas 抓帧，只有进入视口才做，2 路并发、6 s 超时 | `useVideoPoster.ts` | 视频网格慢半拍，损坏容器让卡片转圈 6 s | 混合库、外置盘更明显 |
| B6 | **派生缓存整文件重写**：2 s 防抖后 `JSON.stringify` 全量条目再写临时文件 + rename；导入期间持续触发 | `derived-cache.cjs` | 大量导入时主进程周期性长任务（GC + 序列化 + 写盘），进度条发涩 | 条目数线性放大 |
| B7 | **重计算在主进程 / 渲染主线程**：人脸推理在 main（CPU EP，JS 前处理 + 后处理），连拍画质评分在渲染主线程逐张 canvas 解码；没有 Worker / `utilityProcess` | `face/service.cjs`、`useBurstGroups.ts`、`src/lib/culling/thumbnailQuality.ts` | 人物扫描时界面交互发涩；进入连拍页首屏评分慢，离开再回来要重算 | 人脸/连拍照片越多越明显 |
| B8 | **RAW 无预览、HEIC 兜底走纯软解**：`nativeImage` 解不了 HEIC/RAW；兜底 `heic-convert`（libheif-js）以秒计 | `thumbnail-service.cjs`、`heic-worker.cjs` | 无内嵌 JPEG 的 RAW 只能占位；HEIC 硬解失败时明显卡 | 目标用户里 iPhone 用户占比高 |
| B9 | **体验层的「最后一公里」**：搜索不支持拼音 / 首字母；长任务没有统一的 Dock 进度与完成通知；时间线长卷未用 `content-visibility`；详情/QuickLook 没有「正在解码」以外的性能解释 | `filters.ts`、`TimelineGallery.tsx`、`main.cjs` | 中文用户搜 `lvxing` 搜不到「旅行」；后台扫描时不知道还要多久；长卷滚动掉帧 | 中 |

---

## 2. 技术调研结论

> 约束前提：仅 macOS arm64、Electron 45（要求 **macOS 13 Ventura 及以上**）、纯本地、不新增第二条云通道、新增运行时组件或依赖必须先过 ADR。下面每条都给出「能不能用、值不值得、坑在哪」。

| 技术 / 设计 | 能力与现状 | 对本产品的判断 | 主要代价 / 坑 |
| --- | --- | --- | --- |
| **Electron `nativeImage.createThumbnailFromPath(path, size)`**（macOS / Windows） | Electron 官方 API，macOS 下走系统缩略图服务 | **立刻可用、零新依赖**：视频首帧、RAW 缩略图、HEIC 备选快速路径。优先用 POC 验证质量与朝向 | 返回尺寸是提示值；不支持的格式可能返回通用图标（必须校验宽高 / 像素）；大尺寸档位（2560）质量需实测 |
| **Swift 小助手 + ImageIO `CGImageSourceCreateThumbnailAtIndex`** | `kCGImageSourceThumbnailMaxPixelSize` 下采样解码、`kCGImageSourceCreateThumbnailWithTransform` 直接套 EXIF 朝向、优先内嵌缩略图；系统框架无需第三方库 | **最高性价比的系统能力入口**：把 JPEG / HEIC / RAW / TIFF 的缩略图与 2560 预览统一成「一次下采样解码」，不再先全量解码再缩放；RAW 显示按 ROADMAP §4.9「只显示不调色」成立 | 新增一个随包签名的小可执行文件：`afterPack` / 签名 / 公证要覆盖它；用 JSON Lines 批量协议 + 超时 / 取消；入参路径必须先 `isPathAuthorized()`；只链系统框架，体积约 100–300 KB |
| **Vision 框架 `VNRecognizeTextRequest`** | macOS 10.15+，26 种语言，含简体 / 繁体中文；完全离线 | **直接改写 F86 的成本结构**：把「下载 ≤ 20 MB OCR 模型」换成「0 下载、系统自带」；先对截屏与用户显式选择的照片跑，结果按 `fileId` 缓存并并入现有搜索 haystack 与筛选条件 | 小字需要较高分辨率（用原图或有授权的 2560 预览）；识别质量需真实样本验收；文本属于用户内容，只落本机 `userData`，不进诊断包 |
| **Vision `VNGenerateImageFeaturePrintRequest`** | macOS 10.15+；把图片变成特征向量，用 `computeDistance` 比较相似度（0 附近为同图，重新编码 / 连拍下一帧很近，无关图远） | **dHash 的强补充**：可做「找相似」、改进相似组、裁剪 / 调色后的近重复；不能做文本→图像语义搜索 | 向量按 `fileId` + 模型版本存本机；不能替代完全重复的 `fileId` 精确判定；跨版本失效要能重建 |
| **Vision 图像分类 / 美学分 / 人脸质量** | `VNClassifyImageRequest`（内置标签）、`VNCalculateImageAestheticsScoresRequest`（**macOS 15+**）、`VNDetectFaceCaptureQualityRequest` | 挑片从「拉普拉斯方差 + 直方图」升级为「模糊 + 曝光 + 美学 + 人脸状态」的可解释组合；分类标签可作为 F85 的廉价探针（常见名词 / 场景） | 分类标签是英文 taxonomy，需要中文映射且只覆盖常见类；美学分需 macOS 15 运行时探测，旧系统回退现有算法 |
| **Apple Foundation Models（设备端模型）** | macOS 26+、Apple Intelligence 设备；2026 起支持多模态提示与系统 `fm` CLI；Private Cloud Compute 属于云 | **只当可选实验**：可用时做本地中文描述 / 自动标签 / 自然语言查询解析；**不接 PCC**，保持「纯本地」口径 | 系统和硬件门槛高（最低 macOS 13 的用户用不上）；必须能力探测 + 隐藏入口；不改变核心路径 |
| **ONNX Runtime CoreML EP** | `onnxruntime-node` 预编译包在 macOS x64 / arm64 包含 CoreML 支持，可在创建 Session 时指定 EP | 人脸检测 / 特征提取改走 Neural Engine / GPU 的候选；改动只在 Session 配置与回退策略 | 需实测算子是否被 CoreML 全部接管（不支持的算子会回退 CPU，可能更慢）；同时保留 CPU 回退与耗时对比 |
| **Electron `utilityProcess`** | 官方 API：用 Chromium Services 启动带 Node 与 MessagePort 的子进程 | 把「人脸扫描的 JS 前后处理 + 会话」「OCR / 特征值批处理」「大 JSON 解析 / 大库搜索」从主进程挪走，主进程只做 IPC 与授权 | 进程生命周期 / 崩溃恢复 / 内存配额要设计；不要把路径授权逻辑搬出主进程 |
| **Web Worker（渲染层）** | Chromium 156 原生支持；OffscreenCanvas 可在 Worker 内解码与计算 | 连拍画质评分、10 万张级筛选 / 搜索、时间线派生数据可移入 Worker；把主线程让给输入与动画 | 需要 Transferable 与取消协议；别把整个照片数组复制过去（只传 id 与必要字段） |
| **React Compiler 1.0** | 2025-10 稳定；构建期自动 memo；官方建议配合 Rules of React 检查 | 项目已有大量手工 `memo` / `useCallback` / `useMemo`，可作为试点：先量再开，观察重渲染次数与视觉基线 | 代码里若存在渲染期可变引用 / 依赖 ref 的写法会被暴露；须与视觉基线、e2e 一起验收，收益不保证 |
| **Chromium 156 / WebCodecs** | `<img>` 与 `ImageDecoder` 均不支持 HEIC（平台层阻断）；现有自定义容器解析 + `VideoDecoder` 调 VideoToolbox 的路线是对的 | 保留现有 HEIC 硬解主路径；系统 ImageIO 只做兜底与 RAW / 预览统一 | 不要再为 HEIC 引入第二个软解库 |
| **CSS `content-visibility: auto` / `decoding="async"`** | 已在连拍 / 重复页使用；时间线长卷尚未用 | 时间线日章节加 `content-visibility` 与固有尺寸，降低长卷滚动绘制成本 | 需给 `contain-intrinsic-size`，避免滚动条跳动 |
| **FSEvents / 目录监听** | 现有 `fs.watch({ recursive: true })` 在 macOS 即 FSEvents | 保持；补充「外置盘唤醒后延迟重扫 + 批量校验」即可，不引入 chokidar | — |
| **SQLite（`node:sqlite` 等）** | Node 24 内置实验性接口 | **暂不建议**：派生缓存目前 10 万张约十几个 MB，增量日志 + 分片 JSON 已够；引入 DB 会碰「数据模型需先问」红线 | 仅当 10 万张基准显示 JSON 解析成为瓶颈再评估，单独 ADR |

---

## 3. 方案清单与收益 / 成本评分

评分口径：**收益 1–5**（用户可感知的频率 × 强度 × 可测性），**成本 1–5**（1 ≈ 2–3 人日，3 ≈ 1–2 周，5 ≈ 3 周以上含签名 / 验收风险），**置信度**（高 / 中 / 低）。优先级按 `收益 × 置信度 / 成本` 排序，并受「不新增概念、失败可回退、先能测」三条硬门槛约束。

### 3.1 总表

| # | 方案 | 类型 | 收益 | 成本 | 置信度 | 建议批次 | 关键验收指标 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | 本地性能仪表盘 + 大库基准夹具 | 性能基座 | 5 | 1.5 | 高 | **P0** | §6.1 六项全部有数；每次 PR 可比对 |
| 2 | 启动清理 / 恢复扫描去竞争 | 性能 | 4 | 1.5 | 高 | **P0** | 二次启动 1 万张 p95 ≤ 1.5 s；首屏前主进程读盘 / stat 数下降 |
| 3 | 缩略图 / 预览缓存 key 改 `fileId` | 性能 + 存储 | 4 | 2 | 高 | **P0** | 重命名 / 移动 100 张后重建数 = 0；重复库缓存占用减半 |
| 4 | QuickLook 两段式取图 + 预加载降档 | 性能 + 内存 | 4 | 2 | 高 | **P1** | QuickLook 首帧 p95 下降；翻页内存峰值减半 |
| 5 | 派生缓存增量写 + 异步加载 | 性能 | 3 | 2.5 | 高 | **P1** | 导入 1 万张期间主进程事件循环延迟 p95 < 50 ms |
| 6 | 拼音全拼 / 首字母搜索 + 搜索体验收口 | 体验 | 3.5 | 1.5 | 高 | **P1** | `lvxing` / `lx` 命中「旅行」；搜索 p95 ≤ 100 ms（1 万张） |
| 7 | 平台反馈：Dock 进度、本地通知、统一活动指示器（F45） | 体验 | 3.5 | 1.5 | 高 | **P1** | 长任务在后台时可见进度、可取消、完成有通知 |
| 8 | 系统缩略图：视频首帧 + RAW + 大图（先 `createThumbnailFromPath`，后 Swift ImageIO） | 性能 + 能力 | 4.5 | 3.5 | 高 | **P2** | 视频首帧成功率 ≥ 95%、p95 ≤ 1.5 s；RAW 可预览率按样张统计 |
| 9 | 截图 OCR（Vision）替代下载模型方案 | 能力 | 5 | 3 | 中高 | **P2** | 截屏样本召回人工验收；无模型下载；纯离线 |
| 10 | 重任务离主进程：人脸 → `utilityProcess`；画质分 → Worker + 持久化；搜索 → Worker（可选） | 性能 | 4 | 3 | 中高 | **P2** | 扫描时主进程 IPC 延迟 p95 < 30 ms；连拍页二次进入 0 重算 |
| 11 | ONNX CoreML EP 基准试验（人脸） | 性能 | 3 | 1 | 中 | **P2 试验** | 有 / 无 CoreML 的每张耗时与 CPU 占用对比；不可回退则不启用 |
| 12 | 相似照片与「找相似」（Vision Feature Print） | 能力 | 4 | 3.5 | 中 | **P3** | 样张集上相对 dHash 的召回提升；单张耗时 ≤ 150 ms |
| 13 | 挑片升级：美学分 / 人脸状态（macOS 15+，复用助手） | 体验 | 3.5 | 2.5 | 中 | **P3** | 200 组人工样本「推荐保留」命中率提升，且解释可读 |
| 14 | React Compiler 试点 | 工程 | 3 | 2 | 中 | **P3** | 网格选择 / 时间线滚动重渲染次数下降，视觉基线不变 |
| 15 | 时间线 `content-visibility` 等长列表细节 | 体验 | 2.5 | 1 | 高 | **P3** | 长卷滚动帧率与长任务数量改善 |
| 16 | F85 本地语义搜索（CLIP 系） | 赌注 | 4 | 5 | 低 | **保持赌注** | 仍按 §4.12 六条门槛；先用 9 / 12 / Vision 分类做试点数据 |
| 17 | Foundation Models 可选实验（macOS 26+） | 观察 | 3 | 3 | 低 | **观察** | 仅在能力探测通过的机器上出现；不接 PCC |

### 3.2 方案展开

#### 方案 1 · 本地性能仪表盘 + 大库基准夹具（P0，约 3–5 人日）

**做什么**

- 主进程加轻量计数器（仅内存环形缓冲，不写盘、不上报）：每阶段耗时（扫描 / stat / fingerprint / metadata / thumbnail 解码与编码 / prune）、`fs.read` 字节数、缓存命中率、队列等待。
- 渲染层用 `performance.mark/measure` 记录四条用户路径：进程启动 → 首屏可见、输入搜索 → 结果绘制、点击 → 详情预览出图、进入 QuickLook → 首帧。
- 在「设置 · 关于 / 数据资产」放一个只读「性能」折叠区（或仅开发构建可见），显示本机最近一次数字；诊断包只带汇总数字，不带路径（沿用现有脱敏口径）。
- 扩展 `tests/e2e/perf.spec.mjs`：增加一个可脚本生成的 2,000 张混合库夹具（含 1–2 张 4000 px 大图、1 个视频、1 个 HEIC），测二次启动、搜索 10 次取 p95、滚动 3 屏、QuickLook 翻 20 张。预算只拦「明显变坏」（例如相对基线 × 2），避免 CI 随机红。

**为什么先做**：`ROADMAP.md` §6.1 的启动、搜索 p95、首屏、详情首帧、缓存字节全部是「未实测」；没有这层，后面的每项优化都无法证伪，也会重演「目标值被当成事实引用」。

**验收**：一份本地记录的基线表（启动 p50 / p95、搜索 p95、详情首帧 p95、QuickLook 首帧 p95、缩略图命中率、生效读盘 MB、主进程事件循环延迟 p95），写进 `docs/` 的快照或 `reports/`，之后每个批次只对比这张表。

#### 方案 2 · 启动清理 / 恢复扫描去竞争（P0，约 2–3 人日）

**现状**：`app.on('ready')` 立即执行 `pruneThumbCache({ force: true })`，对 1.8 万个缩略图逐个 `stat`；恢复图库又按来源逐项 `scanDirectory`；三个派生缓存首次访问 `readFileSync` 整读解析。

**做法**

- 把强制清理挪到「首屏可见 + 空闲 30 s」之后，或改为持久化账本（记录每个缓存文件的 size 与最后访问时间，启动只核对账本与目录的偏差）——后者同时能省掉每次启动的 1.8 万次 stat；账本损坏或缺失时退回全扫。
- 恢复图库的来源扫描改为并发受控（同一 `statLimiter`），并在首屏出现前只做「读盘最小的那一步」：先用 `file-ids.json` + 派生缓存判定哪些文件没变，把必须读盘的文件延后到首屏之后。
- 派生缓存改为异步懒加载（首次用到时 `fs.promises.readFile`），不要在窗口创建前同步解析；加载期间查询返回 `null`，按未命中处理（只是慢，不是错）。

**验收**：10,000 张库二次启动到首屏 p95 ≤ 1.5 s；首屏前主进程 `stat` 数 < 文件数的 10%；冷启动阶段主线程最长阻塞 < 100 ms。

#### 方案 3 · 缩略图 / 预览缓存 key 改 `fileId`（P0，约 4–6 人日）

**现状**：`thumbCacheKey()` = `sha1(版本|filePath|size|mtime|maxSize)`；`readHeicAsJpeg()` 同样拼路径。与 `fileId` 的内容身份语义不一致。

**做法**

- 导入完成拿到 `fileId` 后，缩略图与 `full-*` / `livp-*` 预览的 key 改为 `sha1(渲染代际 | fileId | maxSize)`；`fileId` 尚未就绪的极少数路径（例如导入前预览）保留路径 key 并标记为「临时」。
- 代际前缀升级到 `t4-` / `full-v3-`，旧文件按现有代际清理规则一次性回收，不做复杂的原地迁移。
- 收益：重命名 / 移动不重建缩略图；完全重复的照片共用一份缩略图与整图预览；跨卷移动后仍命中。
- 注意：`fileId` 是「体积 + 头尾各 64 KB」的指纹，不是逐字节哈希；把它用于可重建缓存是可接受的（与标注同一身份口径），但要在注释与测试里写明「缓存可重建，冲突最坏是显示错图，清理时按代际重建」；对已知的「头尾相同中间不同」样本保留一条主进程测试，确保不会把两个不同内容的文件误判成同一个缩略图缓存（若担心，可在 key 里再加 `size`，碰撞概率可忽略）。

**验收**：一次批量重命名 / 移动 100 张后，缩略图重建数 = 0（用现有缓存命中计数验证）；导入两份相同照片后磁盘只多一份缩略图；`thumb-prune.test.cjs` 补「按 fileId 生成 key」与「代际清理」用例。

#### 方案 4 · QuickLook 两段式取图 + 预加载降档（P1，约 4–6 人日）

**现状**：`usePhotoFullSrc` 对非 HEIC 直接返回 `photo.url`（原图）；`useAdjacentPreload` 预加载前后各一张原图。翻一张 4000×3000 的图就是 46 MB 位图，三张同时在内存里。

**做法**

- 缩略图档位已经有 1600 / 2560，且 HEIC 的 `full-v2` 已是 2560。把 QuickLook 首帧改成：先显示 2560 档（通常磁盘已有，或由一个主进程下采样快速生成），**仅在用户把视图放大超过 100% / 需要 1:1 查看时**再切原图（保留现有 `usePhotoFullSrc` 的归属与防闪回逻辑）。网格里的「查看原图」仍走原图。
- `useAdjacentPreload` 改为预加载前后的 2560 档而不是原图；用户继续翻页时原图不进入内存，除非触发放大。
- 视频 / 音频策略不变（视频由播放器管理）。

**验收**：QuickLook 翻 20 张的峰值 RSS 下降 ≥ 40%，首帧 p95 下降；放大到 100% 仍能加载原图且不闪回上一张（现有 `usePhotoFullSrc` 归属断言扩展）。

#### 方案 5 · 派生缓存增量写 + 异步加载（P1，约 4–6 人日）

**现状**：`derived-cache.cjs` 每次 `set` 后 2 s 防抖整份 `JSON.stringify` 再写临时文件 + rename；导入 1 万张时反复序列化数 MB 的 Map，主线程周期性卡顿。

**做法**

- 在 `derived-cache` 里加一个追加日志（`<cache>.journal`，每行一条 `key value` 或紧凑 CSV）；写盘只追加新条目，定期（例如每 2,000 条或空闲时）压缩成主文件并清空日志；启动加载 = 读主文件 + 回放日志。
- 保留现有「写盘失败保留脏标记」「退出同步落盘」语义；缓存损坏仍按空缓存处理。
- 这是纯实现替换，不改任何持久化身份与数据模型（仍按 `路径 + 体积 + mtime` 派生、可丢弃）。

**验收**：10,000 张导入期间主进程 `writeFile` 字节数下降 ≥ 90%；事件循环延迟 p95 < 50 ms；旧缓存文件可被新版本读取或在首次启动重建。

#### 方案 6 · 拼音搜索与搜索体验收口（P1，约 3–4 人日）

**现状**：`searchHaystack` 只做小写 `includes`；中文文件名 / 标签输入拼音或首字母搜不到；相关度分已在 `searchScoreOf` 中做了排序，但界面不解释原因。

**做法**

- 在 `searchIndexCache` 里为每个照片额外生成一份「拼音全拼 + 首字母」串（对中文文本逐字转拼音；英文直接复用原串）。转换用一张内置的轻量汉字拼音表（常用 6,000–8,000 字，压缩后几十 KB）放在渲染层 `src/lib/filter/` 下，避免新增 npm 依赖；生僻字回退原字符。
- 解析查询时：英文 / 数字按现有 token；包含中文或全拼 token（`lvxing`、`lx`）同时命中拼音串，仍在原 haystack 命中时给更高分，拼音命中给较低分，保持现有排序结构。
- 在结果为空或命中多时，给一条可解释提示（例如「按拼音匹配：旅行」），不新增面板概念。

**验收**：单测覆盖 `旅行` / `lvxing` / `lx` / 中英混合；10,000 张搜索输入到结果绘制 p95 ≤ 100 ms（`useDeferredValue` 保留）；搜索记忆不写盘（沿用现有会话内规则）。

#### 方案 7 · 平台反馈：Dock 进度、本地通知、活动指示器（P1，约 3–4 人日）

**现状**：导入 / 扫描 / 人脸 / 重复检测各有局部进度条；窗口不在前台时看不到，长任务缺统一取消入口（ROADMAP 里还有未完成的 F45 活动指示器）。

**做法**

- 主进程对长任务发包统一「活动」状态：`BrowserWindow.setProgressBar(progress)` 让 Dock 图标显示进度；任务完成且窗口不在前台时用 `new Notification`（Electron 本地通知，无网络）提示「已导入 N 张」并提供点击回到窗口。
- 渲染层复用现有 toast 之外，在顶栏放一个不新增概念的活动指示器（图标 + 进度环 + 点击展开当前任务与取消按钮），覆盖扫描、导入、重复检测、人脸扫描、未来的 OCR 批处理。
- 遵循「一次手势一条提示」的既有降噪规则：完成提示仍合并为一条。

**验收**：任意长任务最小化窗口后 Dock 有进度、完成后有本地通知、点击通知恢复窗口；取消按钮与现有各任务取消链路一致；无障碍标签与键盘可达。

#### 方案 8 · 系统缩略图管线（P2，约 1–2 周，分两步）

**第一步（2–3 人日，零新依赖）**：对视频、RAW、以及 `nativeImage` 解码失败的文件，用 `nativeImage.createThumbnailFromPath(path, { width, height })` 生成 320 / 512 缩略图并写入现有缓存；校验返回图非空、尺寸合理、不是通用文件图标（可按平均色 / 极小尺寸判定）。视频首帧改由主进程生成（保留渲染层抓帧作回退），预期把「转圈 6 秒」和 2 路并发瓶颈拿掉。

**第二步（5–8 人日，需要 ADR）**：引入一个 Swift 小助手（`ProofImageTool`，只链 ImageIO / CoreGraphics / UniformTypeIdentifiers）：

- 协议：主进程通过 stdin 逐行发 `{ id, op, path, maxEdge, quality }`，stdout 回 `{ id, ok, bytesPath | error }`；固定并发（如 2–4），单任务超时，可取消；路径在入队前已经被授权，助手自身不接触未授权路径。
- 能力：`thumbnail`（`CGImageSourceCreateThumbnailAtIndex` + `kCGImageSourceCreateThumbnailWithTransform` + `kCGImageSourceThumbnailMaxPixelSize`，优先内嵌缩略图）、`preview`（2560 档 JPEG/HEIF 编码）、`metadata`（可选：像素尺寸、方向、DateOriginal 等由 `CGImageSourceCopyPropertiesAtIndex` 读出，作为现有 EXIF 解析的兜底）。所有 JPEG / HEIC / RAW / TIFF 走同一条下采样管线，不再先解全图再缩。
- 与现有 HEIC WebCodecs 的关系：渲染层硬解仍是首选（最快），助手只做**主进程兜底**与**统一缩略图**；不要保留第三套软解。
- 构建与签名：Swift 编译产物放进 `Resources/bin/`（或 `extraResources`），在 `afterPack` 中与 app 一起签名；Developer ID 到位后套用 hardened runtime 并纳入公证。CI 的 macOS runner 自带 Xcode 命令行工具即可构建；保留「助手缺失则走旧路径」的降级开关（失败可逆）。

**验收**：视频首帧成功率 ≥ 95%、p95 ≤ 1.5 s；含 RAW 样张（DNG / CR2 / NEF / ARW）可预览率按 §4.12 的 Q28 要求统计；大图缩略图生成的主进程峰值内存下降；`docs/external.md` 与 ADR 记录新运行时组件与签名义务；授权测试覆盖「未授权路径不会传给助手」。

#### 方案 9 · 截图 OCR（Vision，P2，约 1–2 周，依赖方案 8 的助手）

**做法**

- 助手新增 `ocr` op：`VNRecognizeTextRequest`，`recognitionLevel = .accurate`，`recognitionLanguages = ["zh-Hans", "zh-Hant", "en-US"]`，`usesLanguageCorrection = true`；对截屏 / 文档类照片使用 2560 预览或原图；每张限时与限字数（如 5,000 字）防止超长文本拖慢。
- 结果按 `fileId` + 识别版本存 `userData/ocr-index.json`（或复用派生缓存形态）；搜索索引把 OCR 文本并入 `searchHaystack`，并新增一个筛选条件「含文字」（复用现有筛选条，不新增视图概念）；详情面板显示识别文本摘要与「重新识别」。
- 默认范围：先只跑截屏（已有 `isScreenshotPhoto` 启发式）与用户显式选择范围；提供开关与后台低优先级队列，可暂停 / 取消，沿用人物扫描的「按需、可关闭、不阻断浏览」口径。
- 隐私：识别文本只在本机，不写诊断包、不进导出配置；清除缓存入口沿用现有数据资产清理。

**与 ROADMAP 的关系**：这会把 §4.12 的 F86 从「下载 ≤ 20 MB 模型」改为「系统框架 0 下载」，成本显著下降；但属于技术路线变化，应在实现前补一份 ADR 并同步 `docs/external.md`、`ROADMAP.md` §4.12。若后续需要跨平台再考虑 RapidOCR / PaddleOCR。

**验收**：200 张真实截屏样本，「截图里的表格 / 标题 / 金额」三类查询前 20 条 ≥ 12 条相关；单张 OCR p95 ≤ 1.5 s（M 系列，后台低优先级）；关闭开关后无任何后台进程残留。

#### 方案 10 · 重任务离主进程（P2，约 1–2 周）

- **连拍画质评分**：把 `qualityOfPhoto` 的 canvas 解码 + 拉普拉斯方差搬进 Web Worker（`OffscreenCanvas` + `createImageBitmap`），批处理、按时间片回传；分数按 `fileId + 缩略图代际` 写入派生缓存，二次进入连拍页直接命中，不再重算。
- **人脸扫描**：推理与 JS 前处理（640×640 张量构建、NMS、对齐）移到 `utilityProcess`，主进程只保留 IPC、授权、进度与写 `faces.json`；会话加载失败自动回退到主进程内执行（保持现有「原生模块缺失只影响人物功能」语义）。
- **搜索 / 筛选（可选，达到门槛再做）**：当 10 万张基准显示单次筛选 > 100 ms 时，把 `applyPhotoFilters` 的纯函数部分交给 Worker（只传 `id`、必要字段与筛选条件，照片对象只保留在渲染线程），或采用倒排索引增量更新；未达门槛不提前做。

**验收**：人脸扫描期间主进程 IPC 往返延迟 p95 < 30 ms；连拍页第二次进入评分耗时接近 0；Worker 可取消，离开页面即释放。

#### 方案 11 · ONNX Runtime CoreML EP 基准试验（P2，约 2–3 人日）

在 `face/service.cjs` 的 Session 创建处加一个可配置的 `executionProviders`（先只在开发开关后启用 `['coreml', 'cpu']`），对同一组 200 张照片比较：初始化时间、单张检测 + 对齐 + 特征提取耗时、CPU 占用、结果一致性（同一组脸是否被检出、向量余弦相似度误差）。如果发现算子回退导致更慢或结果漂移，保持 CPU。

**验收**：一张对比表；只有在「速度提升 ≥ 1.5× 且结果一致」时默认启用，并保留关闭开关。

#### 方案 12 · 相似照片与「找相似」（Vision Feature Print，P3）

- 在方案 8 的助手加 `featureprint` op（`VNGenerateImageFeaturePrintRequest`，输入 2560 预览或 512 缩略图，输出 Float16/量化后的向量）；按 `fileId + 版本` 存 `userData/featureprints/`，可清理、可重建。
- 用法一：重复检测页的「相似照片」从纯 dHash 升级为「dHash 初筛 + 特征距离复核」，减少「只改局部细节的连拍漏检」；用法二：照片详情 / 右键「找相似」，结果仍落在现有网格，不新增视图。
- 注意：这是**图像→图像**相似度，不是文本语义搜索；F85 的「海边 / 猫」仍需 CLIP 系文本编码器，不能拿它冒充。

**验收**：在 200 组真实连拍 / 改图样本上统计召回，对比 dHash 基线；单张特征提取 p95 ≤ 150 ms；向量删除后自动重建。

#### 方案 13 · 挑片升级：美学分 + 人脸状态（P3，约 5–7 人日，复用方案 8）

- 在 macOS 15+ 上增加 `VNCalculateImageAestheticsScoresRequest`（整体美学分）与 `VNDetectFaceCaptureQualityRequest`（合照里每张脸的状态），与现有清晰度 / 曝光分组成可解释的「推荐保留」排序；旧系统或调用失败时自动回退到现有拉普拉斯 + 直方图算法。
- 分组逻辑（时间间隔 + 场景相似）不变，只换组内打分与解释文案（「更清晰」「人脸状态更好」「曝光更稳」）。

**验收**：200 组人工标注样本上「系统推荐保留」与人工选择的命中率相对现方案提升，且每组解释能对应到实际指标；评分耗时不超过现有方案 2 倍。

#### 方案 14 · React Compiler 试点（P3，约 3–4 人日）

在 Vite 配置里加入 React Compiler（作为开发依赖，不增加运行时代码体积），先对 `src/components/grid`、`src/components/timeline` 两个目录启用（增量采用，避免全量风险），跑视觉基线 + e2e，并用 React DevTools Profiler 对比选择 / 滚动时的提交次数。若出现 Rules of React 违规（渲染期写 ref、可变 props），修代码而不是关规则；若收益不明显，保持手动 memo 现状即可。

#### 方案 15 · 长列表与渲染细节（P3，约 2–3 人日）

- 时间线日章节加 `content-visibility: auto` + `contain-intrinsic-size`（保留现有吸顶与滚动同步逻辑）。
- 卡片图片统一 `decoding="async"`（已有）、对首屏前 N 张加 `fetchpriority="high"`，避免与后台预取抢解码。
- 详情面板预览已有 1024 档，无需再动；补一条静态断言防回归「详情不得直接使用 `photo.url`」。

#### 方案 16 / 17 · 保持赌注与观察项

- **F85 本地语义**：仍按 ROADMAP §4.12 六条门槛（模型 ≤ 100 MB、冷启动 ≤ 2 s、完全离线、失败降级、可关闭、内存受控）。本方案只降低 F86 的成本（OCR 改系统能力），并为 F85 提供两个廉价探针：Vision 分类标签（常见类）与 Vision Feature Print（图→图相似）。若 Vision 分类覆盖不了「海边 / 夜景」这类场景，再评估 MobileCLIP / CLIP 量化模型；模型许可与体积必须先给出实测数据再开工。
- **Foundation Models**：只在 macOS 26+ 且 Apple Intelligence 可用的设备上做实验性入口（例如自然语言查询转结构化筛选、自动生成中文描述），必须能力探测 + 功能开关，默认关闭；不接 Private Cloud Compute，不改变三条联网通道口径。

---

## 4. 收益 / 成本矩阵与排期建议

| 阶段 | 内容 | 预估工期 | 依赖 / 风险 | 预期收益（可测） |
| --- | --- | --- | --- | --- |
| **P0 · 测得准、开得快** | 方案 1、2、3 | 约 1.5 周 | 无新依赖；只动启动时序与缓存 key，需补缓存代际与主进程测试 | §6.1 全部有实测数字；10k 二次启动 ≤ 1.5 s；重命名后零重建 |
| **P1 · 翻看顺手** | 方案 4、5、6、7 | 约 2 周 | 纯 JS / Electron API；视觉基线与 e2e 兜底 | QuickLook 内存峰值 −40%；导入主线程延迟 < 50 ms；中文拼音可搜；长任务有 Dock 进度与通知 |
| **P2 · 系统能力** | 方案 8 → 9、10、11 | 约 4 周（含验收） | 需 ADR：新增随包 Swift 助手（签名 / 公证 / 授权测试）；无新网络出口 | 视频 / RAW 预览可用；截图 OCR 零下载可用；人物扫描不再卡主进程；人脸推理速度试验有结论 |
| **P3 · 按指标决定** | 方案 12、13、14、15 | 约 3–4 周 | 依赖 P2 助手收益成立；每项都有回退开关 | 相似照片召回提升；挑片更准；重渲染下降；长卷更稳 |
| **继续观察** | 方案 16、17 | — | 不因本方案自动开工 | 按六条门槛与许可证数据决定 |

**为什么这样排**：P0 的成本几乎全是「改时序 + 改 key + 加计数」，却能让后面每一步都有可证伪的收益；P1 全部在现有技术栈内，不碰签名与数据模型；P2 只引入一个系统自带的薄封装（ImageIO / Vision），换来 RAW、视频首帧、OCR、相似照片、挑片美学五类能力，单位成本最低；P3 的每一项都依赖 P2 的助手或 P1 的基线，避免提前投入。

**不建议引入**（当前阶段）

- 为缓存引入 SQLite / 新的数据层：会碰「数据模型需先问」，而当前规模下增量日志 + 分片已够；等 10 万张基准再评估。
- 新增软解库（libvips / sharp / 新 HEIC 解码器）：会显著增大 DMG，现有硬解 + 系统 ImageIO 已覆盖。
- 云端 AI / Private Cloud Compute / 遥测：违背纯本地与「不新增第四条联网通道」。
- 第三方状态框架、重写搜索为服务端式索引：10 万张以内纯函数 + Worker 足够。
- 提前上 React Compiler 全量、提前上 F85 大模型：先有基线与试点数据。

---

## 5. 风险、守卫与落地约束

| 风险 | 缓解 |
| --- | --- |
| Swift 助手破坏签名 / 公证或被杀软拦截 | 放在 `Resources` 固定路径、`afterPack` 与 app 同身份签名；ad-hoc 阶段验证辅助进程可启动；Developer ID 到位后纳入 hardened runtime 与公证；助手缺失时自动回退旧路径 |
| 助手被传入未授权路径 | 主进程在调用前逐个 `isPathAuthorized()`，助手只接收已授权路径；授权边界测试新增登记点（与现有 5 个授权写入点同等对待）；助手自身不读目录 |
| OCR / 特征值属于用户内容 | 只存本机 `userData`，按 `fileId` 记录、可清理、不进入诊断包 / 导出配置 / 日志；不联网；UI 明示「本机识别」 |
| 缓存 key 改 `fileId` 产生碰撞或旧缓存残留 | key 加 `size` 与渲染代际；代际前缀升级后旧文件由既有清理规则删除；主进程测试覆盖「头尾相同中间不同」样本与 rekey 后命中 |
| 性能门禁在 CI 上抖动 | 预算只拦「明显变坏」（相对基线倍率 + 宽松绝对上限）；数字带机器与日期快照，不写死进文档当成事实 |
| `utilityProcess` / Worker 引入生命周期复杂度 | 统一封装「可取消任务 + 崩溃回退主进程」；先迁移一个（画质评分 / 人脸），验证后再迁移其他 |
| 性能优化改变行为或视觉 | 每个方案都带功能开关或回退分支；`npm run check` + 视觉基线 + e2e 主链路必跑；缓存类改动补主进程测试 |
| 文档与事实源漂移 | 新运行时组件写 `docs/external.md` 与 ADR；OCR 路线变化同步 `ROADMAP.md` §4.12；启动 / 搜索指标更新写进 `reports/` 快照而非复制进多份文档 |

**与现有不变式的对齐**：所有方案不新增网络出口（系统框架与子进程均为本地代码）；不改变 `fileId` 身份语义（缓存 key 只是让派生数据跟随身份）；不新增用户概念（OCR 结果只进搜索与筛选，相似照片落在现有网格与重复页）；路径授权仍在主进程入口完成；派生数据全部可删除重建。

---

## 6. 参考来源

- Electron `nativeImage.createThumbnailFromPath`：https://www.electronjs.org/docs/latest/api/native-image
- Electron `utilityProcess`：https://www.electronjs.org/docs/latest/api/utility-process
- Electron 破坏性变更（Electron 44+ 要求 macOS 13）：https://www.electronjs.org/docs/latest/breaking-changes
- Apple Vision `VNRecognizeTextRequest`：https://developer.apple.com/cn/documentation/vision/vnrecognizetextrequest
- Apple Vision `VNGenerateImageFeaturePrintRequest`：https://developer.apple.com/documentation/vision/vngenerateimagefeatureprintrequest.md
- Apple Vision 总览（文本 / 人脸 / 分类 / 美学 / 相似度）：https://developer.apple.com/documentation/Vision
- Apple ImageIO `CGImageSourceCreateThumbnailAtIndex`：https://developer.apple.com/documentation/imageio/cgimagesourcecreatethumbnailatindex(_:_:_:)
- ONNX Runtime CoreML Execution Provider：https://onnxruntime.ai/docs/execution-providers/CoreML-ExecutionProvider.html
- onnxruntime-node 支持矩阵（macOS arm64 含 CoreML）：https://www.npmjs.com/package/onnxruntime-node
- React Compiler 1.0：https://zh-hans.react.dev/blog/2025/10/07/react-compiler-1
- Apple Foundation Models：https://developer.apple.com/cn/documentation/foundationmodels/