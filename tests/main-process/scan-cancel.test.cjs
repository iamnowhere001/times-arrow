/**
 * 扫描必须真的可取消（2026-12 审查 2.4）。
 *
 * 旧实现把整棵树的 stat 任务全部推进 `pending`，最后一次性 `Promise.all`；
 * 取消只在遍历循环里检查 —— **进入 Promise.all 之后发出的取消被完全忽略**。
 * 3 万张的库上用户点取消要等全部 stat 跑完（16 并发，数秒到数十秒），
 * 期间界面只有「正在取消」。
 *
 * 现在：stat 按 256 一批落地，每个批次边界与每个 stat 任务体内都检查取消。
 * 这里同时用行为断言与静态断言守住它 —— 行为断言证明「取消生效」，
 * 静态断言证明「批次边界确实存在」（否则一次重构就可能把分批改回一次性）。
 */
const fs = require('fs');
const path = require('path');
const { createChecker, tempDir, APP_ROOT } = require('./harness.cjs');
const { createMediaPipeline } = require('../../electron/main/media-pipeline.cjs');

const check = createChecker();
const media = createMediaPipeline({
  userDataDir: tempDir('pm-scan-cancel-data-'),
  nativeImage: {},
  logger: { warn() {}, info() {}, debug() {}, error() {} },
  authorizeRoot() {},
  isPathAuthorized: () => true,
  UNAUTHORIZED_ERROR: 'unauthorized',
});

const source = fs.readFileSync(
  path.join(APP_ROOT, 'electron/main/media/index-service.cjs'),
  'utf8'
);

(async () => {
  check.section('1. 静态：stat 是分批落地的');

  check.check('存在批次大小常量', /SCAN_STAT_BATCH\s*=\s*\d+/.test(source));
  check.check(
    '遍历循环里按批次落地并检查取消',
    /pending\.length\s*>=\s*SCAN_STAT_BATCH[\s\S]{0,160}?flushPending\(\)/.test(source),
    '未找到「攒满一批 → flushPending()」的分支'
  );
  check.check(
    'stat 任务体内也检查取消',
    /statLimiter\(async\s*\(\)\s*=>\s*\{[\s\S]{0,200}?isCancelled\(\)[\s\S]{0,80}?return null/.test(
      source
    ),
    'stat 任务没有在排队后检查取消，取消后仍会白跑'
  );
  check.check(
    '不再有「一次性 Promise.all(pending)」的收尾',
    !/await Promise\.all\(pending\)/.test(source),
    '整棵树仍然一次性 await'
  );

  check.section('2. 行为：大目录分批扫完，结果完整');

  const root = tempDir('pm-scan-batch-');
  // 超过 2 个批次（256 × 2），确保真的走了多批
  const count = 600;
  for (let i = 0; i < count; i += 1) {
    fs.writeFileSync(path.join(root, `img-${String(i).padStart(4, '0')}.jpg`), `PIXELS-${i}`);
  }
  const full = await media.scanDirectory(root, 'batch-full');
  check.check('全部文件都被收集', full.files.length === count, `实际 ${full.files.length}`);
  check.check('没有被标记为取消', full.cancelled === undefined);
  check.check(
    '每个条目都带 size（说明 stat 真的跑过）',
    full.files.every((file) => typeof file.size === 'number' && file.size > 0)
  );

  check.section('3. 行为：扫描中途取消');

  const bigRoot = tempDir('pm-scan-cancel-');
  for (let i = 0; i < 1500; i += 1) {
    fs.writeFileSync(path.join(bigRoot, `shot-${String(i).padStart(4, '0')}.jpg`), `PIXELS-${i}`);
  }
  const scanId = 'cancel-probe';
  const running = media.scanDirectory(bigRoot, scanId);
  // 让遍历先跑起来（readdir 是异步的），再取消：此时很可能正处在 stat 阶段
  await new Promise((resolve) => setTimeout(resolve, 5));
  media.cancelScan(scanId);
  const cancelled = await running;
  check.check('返回 cancelled: true', cancelled.cancelled === true, JSON.stringify(cancelled));
  check.check('取消后不返回半截结果', cancelled.files.length === 0, `${cancelled.files.length} 个`);

  check.section('4. 取消一个不存在的 scanId 不抛错');
  let threw = null;
  try {
    media.cancelScan('nope');
    media.cancelScan(null);
    media.cancelScan('');
  } catch (error) {
    threw = error;
  }
  check.check('非法 scanId 不抛错', threw === null, threw?.message);

  process.exit(check.summary() > 0 ? 1 : 0);
})();
