# 显影 / Proof · P1 体验与性能优化执行记录（2026-12-16）

> **来源**：[`tech-optimization-plan-2026-12-16.md`](./tech-optimization-plan-2026-12-16.md) 方案 4 / 5 / 6 / 7（P1 全部）。
> **范围**：纯 JS / Electron 内优化，不新增运行时依赖、不新增网络出口、不改数据模型与持久化身份。
> **验证**：`npm run check` 全绿；e2e `main-flows` 9 条、`culling` 1 条、`perf` 2 条通过（本机 2026-12-16）。

## 1. 方案 4 · QuickLook 两段式取图 + 预加载降档

- **首帧只取 2560 档预览**：新增 `src/hooks/useQuickLookPreviewSrc.ts`，复用 `thumbCache.requestThumbnail`（磁盘缓存 / 双优先级队列 / HEIC 硬解）请求 2560 档；已有任意档位先铺底，没有则由占位与转圈兜住。返回值按 `photo.id` 归属，翻页首帧不会闪上一张。
- **放大才切原图**：`src/lib/media/quickLookPreview.ts` 定义阈值 `FULL_ORIGINAL_MIN_SCALE = 1.25`；`usePhotoFullSrc` 新增 `enabled` 开关，仅 `scale ≥ 1.25` 才加载原图（HEIC 仍走 WebCodecs 硬解）；原图未就绪继续显示预览，退回 1x 立刻回预览。
- **缩放状态按 `photoId` 归属**：`usePhotoZoom` 改为按 `photoId` 归属的视图快照，翻页首帧直接回到 1x，上一张的 2x 不会触发新照片的原图解码。
- **相邻预加载降档**：`useAdjacentPreload` 改接收相邻照片磁盘路径，经 `requestThumbnail(path, 2560, { priority: 'low' })` 预热 2560 预览；`useQuickLook` 不再返回原图 URL，HEIC 仍排除（避免为相邻两张各付一次 WebCodecs 整图解码）。
- **淡出快照复用已解码地址**：`usePhotoCrossfade` 快照记录上一张当时的画面地址，不再为即将淡出的上一张再解码原图。
- **e2e**：`tests/e2e/main-flows.spec.mjs` 新增用例确认首帧 `pm://local/thumb/`、2x 放大后 `pm://local/file/`、翻页后回到预览档。

## 2. 方案 5 · 派生缓存增量日志写

- `electron/main/media/derived-cache.cjs`：主文件 + `<cache>.journal`（每行 `[key, value]`）；首次写入或累计 2000 条（`JOURNAL_COMPACT_ENTRIES`）时压缩回主文件并清空日志，其余只追加。
- 加载 = 读主文件 + 逐行回放日志；坏行 / 半行只跳过该条，主文件损坏仍按空缓存处理；日志只在主文件可读时回放。
- 失败语义保持：写盘失败保留 `dirtyMap`，下一次 flush / `flushSync` 补写；压缩时只清理「已写出的值」，写盘期间的新写入保留并排下一轮；退出仍同步落盘。
- 主进程测试 `tests/main-process/derived-cache.test.cjs` 新增第 5 节：追加不重写主文件、增量字节数小于整份压缩、日志回放 + 坏行跳过、达到阈值压缩并清空日志。

## 3. 方案 6 · 拼音搜索与可解释提示

- 内置系统音译生成的拼音表 `src/lib/filter/pinyinData.ts`：覆盖 U+4E00–U+9FFF（20,924 个读音 / 411 个音节），音节表 + 每码位 2 字节索引（base64，约 55 KB），无第三方依赖、不联网；多音字取系统默认读音，生僻字回退。
- `src/lib/filter/pinyin.ts`：全拼 / 首字母串与连续中文片段；查询归一化 `v → u`（`lvxing` / `luxing` 均命中「旅行」）；纯字母词 ≥ 2 字符才走拼音，单字母不走避免过宽。
- `filters.ts`：搜索索引 `WeakMap` 多存 `pinyin`；匹配时原文命中优先，拼音命中仅作补充；打分原文命中（10–100）始终高于拼音命中（全拼 8 / 首字母 4）。
- 可解释提示：`describePinyinMatch` 在前 200 条结果内找「靠拼音命中的中文词」，条件条在搜索 chip 旁显示「按拼音匹配：旅行」/「按拼音首字母匹配：旅行」；直接命中原文时不显示。
- 单测：`tests/unit/filters.test.ts` 新增拼音用例（`旅行` / `lvxing` / `lx` / 中英混合 / 排序 / 解释 / 缓存失效）。

## 4. 方案 7 · 平台反馈（F45 活动指示器）

- **渲染层统一活动状态**：`src/lib/state/activity.ts` 只保留进行中的任务（id / label / detail / 0–1 进度）；快照引用稳定、无变化不通知；`finishActivity` 结束时移除并通知主进程。
- **顶栏统一指示器**：`ActivityIndicator` 显示主任务进度环 / 不确定态；点击展开全部任务、各自进度条与取消按钮（复用任务自己的取消入口）；Esc / 点击外部收起；接入图库 `Toolbar` 与整页视图 `ViewHeader`。没有任务时不渲染。
- **主进程平台反馈**：`electron/main/activity.cjs` + `activity-report` IPC（清单生成 preload 与类型）：`setProgressBar` 同步 Dock 进度（未知进度用 >1 不确定态，结束 / 取消 / 失败移除）；`done` 且窗口不在前台时发本地 `Notification`（标题「显影」，正文为摘要），点击恢复 / 显示 / 聚焦窗口；只接收任务名、0–1 进度、状态、摘要，不接收 detail（文件名 / 路径）。
- **覆盖链路**：导入 / 恢复（`useIngestPipeline`）、重复检测（`useDuplicateDetection`）、人物识别（`useFaceRecognition`）、导出（`ExportModal`）；后续 OCR 批处理可直接沿用同一 `reportActivity` 入口。
- **测试**：`tests/main-process/activity.test.cjs`（归一化 / Dock / 前台不打扰 / 后台通知 + 点击回窗 / 多任务）；`tests/unit/activity.test.ts`（快照稳定、不向主进程发 detail、取消回调、接线守卫）。

## 5. 复测读数

### 5.1 `tests/e2e/perf.spec.mjs`（本机 2,000 张混合夹具，单次）

| 指标 | P0 基线（12-16 早先） | P1 复测（12-16） | 预算 |
| --- | --- | --- | --- |
| 14 张 PNG 冷启动 → 首屏 | 509 ms | 560 ms | 5,000 ms |
| 选中 → 详情预览出图 | 294 ms | 272 ms | 2,500 ms |
| 2,000 张库二次启动 → 首屏 | 461 ms | 523 ms | 12,000 ms |
| 搜索 10 次 | p50 26 / p95 42 ms | p50 27 / p95 47 ms | p95 1,500 ms |
| QuickLook 翻 20 张 | p95 8 ms | p95 12 ms | p95 3,000 ms |
| 主进程读 / 写字节 | 0.24 / 0.50 MB | 0.24 / 0.61 MB | — |
| 主进程事件循环延迟 p95 | 12.4 ms | 12.7 ms | — |

> 夹具为 320×240 合成小图，QuickLook 档位变化对这批小图没有收益（原图本身很小），毫秒级差异属本机单次噪声；这份夹具只用于「不回归」门禁，不代表真实大图库。写盘 0.61 MB 含首次压缩主文件 + 追加日志；`sizeCache.journal.compact` / `hashMemo.journal.append` 已在计数中出现。

### 5.2 QuickLook 大图峰值内存 A/B（临时测量，未入库）

夹具：14 张 4000×3000 PNG（每张约 2.4 万像素 × 14）；流程：冷启动首屏 → 打开 QuickLook → 连翻 12 张（每张等图完整加载 + 350 ms）；采样 `app.getAppMetrics()` 渲染进程 `workingSetSize` 合计峰值。

| 版本 | 首屏后基线 | 翻页峰值 | 峰值增量 |
| --- | --- | --- | --- |
| P0 基线（HEAD `7a27eae` 构建） | 233 MB | **346 MB** | +113 MB |
| P1（本次构建） | 215 MB | **252 MB** | +37 MB |

绝对峰值下降约 **27%**（346 → 252 MB），相对首屏后的增量下降约 **67%**（113 → 37 MB）。单次本机测量，未写成自动门禁；「≥ 40%」的绝对峰值目标未完全达到，按增量口径已超过。

## 6. 未覆盖 / 已知边界

- 10,000 张真实照片库的启动 / 搜索 p95 / 缓存字节仍待 F89 实测（合成夹具不外推）。
- 真机 Dock 进度条与 macOS 通知中心的可视走查（通知点击回窗已由主进程单测覆盖）尚未人工确认，F45 记 `[~]`。
- 拼音多音字取系统默认读音（如「银行」按默认音）；生僻字回退原字符，不影响原文搜索。
- QuickLook 首帧在磁盘缓存未命中时会多付一次 2560 档缩略图生成（HEIC 首次为一次 2560 档硬解）；原图仅放大 ≥ 1.25x 时加载。
