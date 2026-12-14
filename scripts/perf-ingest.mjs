#!/usr/bin/env node
/**
 * 导入链路的可复现计时脚本（`prepare-ingest` 收口前后对比）。
 *
 * 量的是主进程里真实发生的两段工作：
 *   1. 旧链路：`compute-file-ids` 读头尾各 64 KB 算指纹，随后逐张 `get-metadata`
 *      再读 512 KB 解析尺寸 / EXIF —— 同一段字节读两遍，且每张一次 IPC；
 *   2. 新链路：`prepare-ingest` 一次读盘同时给出指纹与元数据。
 *
 * 这里直接 require 主进程模块、用桩 nativeImage 跑（不启动 Electron），
 * 因为两条链路的差异全在「读文件 + 解析头部」；原生解码只在头部解析失败时兜底，
 * 样张不会走到那一步。真实照片库里 `nativeImage` 解码占比更高，收益只会更小、
 * 不会更大 —— 脚本给的是**下限**。
 *
 * 用法：
 *   node scripts/perf-ingest.mjs --dir /tmp/pm-perf-big
 *   node scripts/perf-ingest.mjs --dir /tmp/pm-perf-big --limit 2000
 *
 * 造样张：node scripts/make-fixture.mjs --out /tmp/pm-fixture --count 3000
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { createMediaPipeline } = require('../electron/main/media-pipeline.cjs');
const { computeFileFingerprints } = require('../electron/lib/fingerprint.cjs');

const args = process.argv.slice(2);
const argOf = (name, fallback) => {
  const index = args.indexOf(name);
  return index >= 0 && args[index + 1] ? args[index + 1] : fallback;
};

const dir = path.resolve(argOf('--dir', ''));
const limit = Number(argOf('--limit', '0')) || 0;

if (!dir || !fs.existsSync(dir)) {
  console.error('用法：node scripts/perf-ingest.mjs --dir <图库目录> [--limit N]');
  process.exit(1);
}

/** 与渲染层一致：并发 8 的简单池 */
async function pool(items, size, fn) {
  let cursor = 0;
  const workers = Array.from({ length: Math.min(size, items.length) }, async () => {
    while (cursor < items.length) {
      const index = cursor++;
      // 并发来自上面的 N 个 worker，单个 worker 内部必须串行
      // eslint-disable-next-line no-await-in-loop -- 每个 worker 同时只跑一个任务
      await fn(items[index]);
    }
  });
  await Promise.all(workers);
}

const stubImage = {
  createFromPath: () => ({ isEmpty: () => true }),
  createFromBuffer: () => ({ isEmpty: () => true }),
};

function createPipeline() {
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pm-perf-ud-'));
  const media = createMediaPipeline({
    userDataDir,
    nativeImage: stubImage,
    logger: { info() {}, warn() {}, error() {} },
    authorizeRoot() {},
    isPathAuthorized: () => true,
    UNAUTHORIZED_ERROR: 'perf',
  });
  const dispose = () => {
    media.flushSizeCache();
    media.flushMetadataCache();
    media.flushHashMemo();
    fs.rmSync(userDataDir, { recursive: true, force: true });
  };
  return { media, dispose };
}

const report = (label, ms, files) =>
  console.log(
    `${label.padEnd(28)} ${String(ms).padStart(7)} ms   ${(ms / Math.max(files, 1)).toFixed(2)} ms/张`
  );

(async () => {
  const { media: scanner, dispose: disposeScanner } = createPipeline();
  const scanStart = Date.now();
  const scan = await scanner.scanDirectory(dir, 'perf');
  const scanMs = Date.now() - scanStart;
  disposeScanner();

  let files = scan.files.map((file) => file.path);
  if (limit > 0) files = files.slice(0, limit);
  console.log(`图库：${files.length} 个文件（扫描 ${scanMs} ms）\n`);

  // ---- 旧链路：指纹与元数据分两次读同一批文件 ----
  const oldRun = createPipeline();
  let start = Date.now();
  await computeFileFingerprints(files);
  const fingerprintMs = Date.now() - start;

  start = Date.now();
  await pool(files, 8, (filePath) => oldRun.media.readMetadata(filePath));
  const metadataMs = Date.now() - start;
  oldRun.dispose();

  report('旧链路 · 内容指纹', fingerprintMs, files.length);
  report('旧链路 · 逐张元数据', metadataMs, files.length);
  report('旧链路 · 合计', fingerprintMs + metadataMs, files.length);

  // ---- 新链路：一次读盘 ----
  const newRun = createPipeline();
  const BATCH = 1000; // 与渲染层 prepare-ingest 的分批一致，避免一次 IPC 扛整库
  start = Date.now();
  let prepared = 0;
  for (let offset = 0; offset < files.length; offset += BATCH) {
    const slice = files.slice(offset, offset + BATCH);
    // 分批是为了复现渲染层的 IPC 分批，串行才是被测量的行为
    // eslint-disable-next-line no-await-in-loop -- 测的就是分批串行耗时
    const result = await newRun.media.prepareIngest(slice);
    prepared += Object.keys(result).length;
  }
  const prepareMs = Date.now() - start;
  newRun.dispose();

  console.log('');
  report('新链路 · prepare-ingest', prepareMs, files.length);
  const before = fingerprintMs + metadataMs;
  const saved = before - prepareMs;
  console.log(
    `\n节省：${saved} ms（${((saved / Math.max(before, 1)) * 100).toFixed(1)}%），` +
      `准备成功 ${prepared} / ${files.length}`
  );

  const cold = createPipeline();
  start = Date.now();
  await pool(files, 8, (filePath) => cold.media.readMetadata(filePath));
  const warmMetadataMs = Date.now() - start;
  cold.dispose();
  report('缓存已热 · 逐张元数据', warmMetadataMs, files.length);
})().catch((error) => {
  console.error(error);
  process.exit(1);
});
