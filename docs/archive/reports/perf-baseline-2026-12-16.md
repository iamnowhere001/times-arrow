# 显影 / Proof 性能基线快照 · 2026-12-16（P0）

> **用途**：后续每个批次只对比这张表，不把目标值当成已达成的事实。
> **采集环境**：macOS arm64（本机开发机）· Electron 45.7.0 · Node 26.15.0 · `npm run build` 后跑 `tests/e2e/perf.spec.mjs`
> **夹具**：2,000 张混合库（`tests/e2e/helpers/perfFixture.mjs`，10 个子目录、2 张 4000×3000 大图、1 个视频占位、1 个 HEIC 占位）；另有一组 14 张 700–900 px PNG 的冷启动用例
> **口径**：单次真实 Electron 窗口运行，数字受本机负载影响，只作同机前后对比；不是 CI 固定值。

## 读数

| 指标 | 本次实测 | 口径 / 说明 |
| --- | --- | --- |
| 冷启动 → 首屏可见（14 张 PNG） | **509 ms** | e2e 计时；预算 5,000 ms |
| 选中 → 详情预览出图（14 张 PNG 库） | **294 ms** | e2e 计时；预算 2,500 ms |
| 2,000 张库二次启动 → 首屏 | **461 ms** | e2e 计时；预算 12,000 ms（10,000 张 ≤ 1.5 s 目标仍待更大库实测） |
| 2,000 张库搜索 10 次（输入 → 结果绘制） | **p50 26 ms · p95 42 ms** | 含 Playwright 输入往返 + 两帧等待；预算 p95 1,500 ms |
| 2,000 张库滚动 3 屏 | **26 / 31 / 33 ms** | 每屏从改 `scrollTop` 到两帧绘制完成 |
| 2,000 张库 QuickLook 翻 20 张 | **p95 8 ms** | 按 `ArrowRight` 到下一张图片 onLoad；预算 p95 3,000 ms |
| 缩略图缓存命中 | **42 命中 / 104 生成**（命中率 28.8%） | 第二次启动窗口内；首次只生成了视口内缩略图 |
| 主进程生效读盘 / 写盘 | **0.24 MB 读 / 0.50 MB 写** | 第二次启动 → 快照窗口；`fileIds.get.hit` 2,150、`sizeCache.get.hit` 2,002、`exifCache.get.hit` 2,107 |
| 主进程事件循环延迟 | **p50 12.1 ms · p95 12.4 ms · max 59.1 ms** | `monitorEventLoopDelay` resolution 10 ms；p95 接近分辨率下限 |
| 启动阶段耗时 | `startup.appReady` 61.7 ms · `startup.windowCreate` 128.5 ms | 主进程内部计时（`process.uptime()`） |
| 扫描 / 导入准备 | `scan.directory` 12.2 ms；`ingest.prepare` p95 13.9 ms（3 批） | 2,004 个文件 |
| 缩略图生成 | `thumb.ensure` p95 19.2 ms；`thumb.generate` p95 10.0 ms（104 次） | 小 PNG 夹具；真照片会更高，需真实库复测 |

## 已由自动测试守住的验收点

- **重命名 / 移动 100 张后缩略图重建数 = 0**：`tests/main-process/thumb-key.test.cjs`（按 `fileId` 命中、返回同一 `pm://` 地址、未触发重新解码）。
- **完全重复的两份照片只落一份缓存**：同上第 3 节。
- **旧代际按名字清理**：`t3-` / 纯 hash 旧缩略图与 `full-v2` 旧预览在 `pruneThumbCache({ force: true })` 后删除，`t4-` / `full-v3-` 与临时 `tmp-` key 保留。
- **派生缓存懒加载不丢写入**：`tests/main-process/derived-cache.test.cjs`（加载期间同步 `get` 返回 null；加载期间 `set` 与磁盘条目合并；退出 `flushSync` 仍同步落盘）。
- **启动清理延后 / 恢复并发受控 / 计量只含数字**：`tests/main-process/perf-metrics.test.cjs`。

## 未覆盖 / 仍待实测

- **10,000 张真实照片库**的二次启动 p95、搜索 p95、缓存字节与缩略图均值（ROADMAP §6.1 / F89）需要真实大库或更大夹具，本快照只用 2,000 张合成夹具。
- CI 机器上的预算抖动未标定；当前预算按「明显变坏才失败」宽松设置。
- 合成 PNG 夹具的缩略图解码成本低于真实 HEIC / 大图，`thumb.generate` p95 只代表本夹具。

## 复现

```sh
node scripts/make-perf-fixture.mjs --out /tmp/pm-perf-lib   # 可选：手工造 2,000 张夹具查看
npm run build
PHOTOMINDER_DISABLE_SANDBOX=1 npx playwright test tests/e2e/perf.spec.mjs --reporter=line
```

应用内查看本机读数：菜单「数据与备份 → 健康检查 → 性能读数（本机，只读）」；诊断包只带同一份汇总数字，不含路径。
