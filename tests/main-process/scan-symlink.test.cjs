/**
 * 符号链接目录必须计数并回报（2026-12 审查 4.5）。
 *
 * `~/Pictures/Photos -> /Volumes/外置盘/Photos` 是很常见的用法。扫描不跟随符号链接
 * （防环、防止一个链接把整盘拖进来）是对的，但**静默**跳过是错的 ——
 * 用户看到「已加载 N 个项目」，而那个链接目录里的照片一张都没进来，也没有任何提示。
 *
 * 现在 `skippedSymlinkDirs` 随结果返回，界面据此说明「如需扫描请直接添加目标目录」。
 * 两点必须同时成立：
 *   1. 目录链接被计数；指向文件的链接不计数（它们本来就不进库，说了只会造成噪音）；
 *   2. 链接目录里的照片确实没有被扫进来（计数不是「假装处理」）。
 *
 * 运行：npm run test:main -- scan-symlink
 */
const fs = require('fs');
const path = require('path');
const { createChecker, tempDir } = require('./harness.cjs');
const { createMediaPipeline } = require('../../electron/main/media-pipeline.cjs');

const { check, section, summary } = createChecker();

const media = createMediaPipeline({
  userDataDir: tempDir('pm-symlink-data-'),
  nativeImage: {},
  logger: { warn() {}, info() {}, debug() {}, error() {} },
  authorizeRoot() {},
  isPathAuthorized: () => true,
  UNAUTHORIZED_ERROR: 'unauthorized',
});

(async () => {
  section('1. 指向目录的符号链接被计数，且其中的照片没有进库');
  const root = tempDir('pm-symlink-root-');
  const target = tempDir('pm-symlink-target-');
  fs.writeFileSync(path.join(target, 'linked.jpg'), 'LINKED');
  fs.writeFileSync(path.join(root, 'plain.jpg'), 'PLAIN');
  fs.symlinkSync(target, path.join(root, '外置盘照片'), 'dir');

  const result = await media.scanDirectory(root, 'symlink-probe');
  check(
    '普通文件正常入库',
    result.files.some((f) => f.name === 'plain.jpg')
  );
  check('链接目录里的照片不在结果中', !result.files.some((f) => f.name === 'linked.jpg'));
  check(
    '返回 skippedSymlinkDirs',
    typeof result.skippedSymlinkDirs === 'number',
    JSON.stringify(result)
  );
  check('计数为 1', result.skippedSymlinkDirs === 1, `skipped=${result.skippedSymlinkDirs}`);

  section('2. 指向文件的符号链接不计数（不制造噪音）');
  const fileLinkRoot = tempDir('pm-symlink-file-');
  const realFile = path.join(target, 'real.jpg');
  fs.symlinkSync(realFile, path.join(fileLinkRoot, 'alias.jpg'));
  const fileLinkScan = await media.scanDirectory(fileLinkRoot, 'symlink-file-probe');
  check(
    '没有 skippedSymlinkDirs 字段',
    fileLinkScan.skippedSymlinkDirs === undefined,
    JSON.stringify(fileLinkScan)
  );

  section('3. 断链（目标不存在）不计数、不报错');
  const brokenRoot = tempDir('pm-symlink-broken-');
  fs.symlinkSync(path.join(target, 'no-such-dir'), path.join(brokenRoot, 'broken'), 'dir');
  const brokenScan = await media.scanDirectory(brokenRoot, 'symlink-broken-probe');
  check('断链不抛出', Array.isArray(brokenScan.files), JSON.stringify(brokenScan));
  check(
    '断链也不算「目录链接」',
    brokenScan.skippedSymlinkDirs === undefined,
    JSON.stringify(brokenScan)
  );

  section('4. 干净目录不产生该字段');
  const cleanRoot = tempDir('pm-symlink-clean-');
  fs.writeFileSync(path.join(cleanRoot, 'only.jpg'), 'ONLY');
  const clean = await media.scanDirectory(cleanRoot, 'symlink-clean-probe');
  check('干净目录没有 skippedSymlinkDirs', clean.skippedSymlinkDirs === undefined);
  check('干净目录也没有 failedDirs', clean.failedDirs === undefined);

  process.exit(summary() > 0 ? 1 : 0);
})();
