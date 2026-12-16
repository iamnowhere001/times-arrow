/**
 * 本地性能计量与启动 / 恢复去竞争的结构守卫（P0）。
 *
 * 守三件事：
 * 1. 计量器只留汇总数字：分位数 / 计数 / 读写字节，快照里没有任何路径；
 * 2. 启动阶段不再同步强制清理缩略图缓存（延到首屏后空闲），而是先排期；
 * 3. 恢复图库的来源扫描是受控并发，且登记了 trackScan 以便一次取消全部扫描。
 *
 * 运行：npm run test:main -- perf-metrics
 */
const fs = require('fs');
const path = require('path');
const { createChecker, APP_ROOT } = require('./harness.cjs');
const { createPerfMetrics } = require('../../electron/main/perf.cjs');

const { check, section, summary } = createChecker();
const read = (rel) => fs.readFileSync(path.join(APP_ROOT, rel), 'utf8');

(async () => {
  section('1. 计量器：耗时 / 计数 / 字节 / 事件循环延迟');
  {
    const perf = createPerfMetrics({ monitorEventLoop: false });
    perf.timing('scan', 10);
    perf.timing('scan', 30);
    perf.timing('scan', 20);
    perf.count('thumb.hit', 3);
    perf.recordBytes('read', 1024 * 1024);
    perf.recordBytes('written', 512 * 1024);
    await perf.measure('prepare', async () => {
      await new Promise((resolve) => setTimeout(resolve, 5));
    });
    const snapshot = perf.snapshot();
    const scan = snapshot.phases.scan;
    check(
      '耗时样本计数与分位数',
      scan.count === 3 && scan.p50 === 20 && scan.p95 === 30 && scan.max === 30,
      JSON.stringify(scan)
    );
    check('计数累计', snapshot.counters['thumb.hit'] === 3);
    check(
      '读写字节（含 MB 换算）',
      snapshot.bytes.read === 1024 * 1024 &&
        snapshot.bytes.readMB === 1 &&
        snapshot.bytes.writtenMB === 0.5,
      JSON.stringify(snapshot.bytes)
    );
    check(
      '异步 measure 也记入阶段',
      snapshot.phases.prepare?.count === 1 && snapshot.phases.prepare.max >= 4,
      JSON.stringify(snapshot.phases.prepare)
    );
    check(
      '快照只含数字，不带路径',
      !JSON.stringify(snapshot).includes('/'),
      JSON.stringify(snapshot).slice(0, 120)
    );
    perf.reset();
    const cleared = perf.snapshot();
    check(
      'reset 清空计量',
      Object.keys(cleared.phases).length === 0 &&
        Object.keys(cleared.counters).length === 0 &&
        cleared.bytes.read === 0
    );
    perf.dispose();
  }

  section('2. 启动清理延后：ready 里不再同步清缩略图');
  {
    const main = read('electron/main.cjs');
    const readyIndex = main.indexOf("app.on('ready'");
    check('存在 STARTUP_PRUNE_IDLE_MS 空闲等待', /STARTUP_PRUNE_IDLE_MS\s*=\s*30_000/.test(main));
    check(
      'ready 阶段不再直接 pruneThumbCache',
      !/pruneThumbCache\(\s*\{\s*force:\s*true\s*\}\s*\)\s*\.then/.test(
        main.slice(readyIndex, readyIndex + 2500)
      )
    );
    check(
      '窗口创建后排期空闲清理',
      /win\.create\(\);[\s\S]{0,120}scheduleStartupMaintenance\(\)/.test(main)
    );
    check('性能快照 IPC 已注册', /handle\('perf-snapshot'/.test(main));
  }

  section('3. 恢复图库：受控并发扫描 + 多个 scanId 可一起取消');
  {
    const importHook = read('src/hooks/useLibraryImport.ts');
    const pipeline = read('src/hooks/useIngestPipeline.ts');
    check('恢复扫描有并发上限常量', /SCAN_CONCURRENCY\s*=\s*\d+/.test(importHook));
    check('并发释放时登记 trackScan', /trackScan\(scanId\)/.test(importHook));
    check(
      '取消时逐个 cancelScan',
      /activeScanIdsRef\.current/.test(pipeline) && /cancelScan\(id\)/.test(pipeline)
    );
  }

  section('4. 派生缓存异步懒加载（不再在首次查询同步整读）');
  {
    const derived = read('electron/main/media/derived-cache.cjs');
    check(
      '存在 fs.promises.readFile 的懒加载',
      /fs\.promises\.readFile\(filePath, 'utf8'\)/.test(derived)
    );
    check('提供 ready() 给异步调用方', /\bready\b/.test(derived));
    check(
      '退出同步落盘仍保留（flushSync + loadSync）',
      /function flushSync\(\)/.test(derived) && /const loadSync = /.test(derived)
    );
    const pipeline = read('electron/main/media-pipeline.cjs');
    check(
      '导入准备共用同一份内容指纹缓存',
      /computeFileIds: \(paths\) => fileIdCache\.computeIds\(paths\)/.test(pipeline)
    );
  }

  process.exit(summary() > 0 ? 1 : 0);
})();
