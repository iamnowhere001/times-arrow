/**
 * 扫描深度上限必须可解释（R7-17）。
 *
 * 旧实现超过 MAX_SCAN_DEPTH 就 continue，既不计数也不告知 ——
 * 用户看到「扫描完成、N 张」，却不知道深层目录里的照片根本没进库。
 * 现在 skippedDeepDirs 随结果返回，界面能把这件事说清楚。
 */
const fs = require('fs');
const path = require('path');
const { createChecker, tempDir } = require('./harness.cjs');
const { createMediaPipeline } = require('../../electron/main/media-pipeline.cjs');

const check = createChecker();
const media = createMediaPipeline({
  userDataDir: tempDir('pm-depth-data-'),
  nativeImage: {},
  logger: { warn() {}, info() {}, debug() {}, error() {} },
  authorizeRoot() {},
  isPathAuthorized: () => true,
  UNAUTHORIZED_ERROR: 'unauthorized',
});

(async () => {
  const root = tempDir('pm-depth-root-');
  fs.writeFileSync(path.join(root, 'shallow.jpg'), 'SHALLOW');

  let deep = root;
  for (let level = 0; level < 14; level += 1) {
    deep = path.join(deep, `level-${level}`);
    fs.mkdirSync(deep);
  }
  fs.writeFileSync(path.join(deep, 'deep.jpg'), 'DEEP');

  const result = await media.scanDirectory(root, 'depth-probe');

  check.section('1. 浅层照片正常入库');
  check.check(
    '浅层文件在结果里',
    result.files.some((file) => file.name === 'shallow.jpg')
  );
  check.check('深层文件不在结果里', !result.files.some((file) => file.name === 'deep.jpg'));

  check.section('2. 跳过的深层目录被计数');
  check.check(
    '返回 skippedDeepDirs',
    typeof result.skippedDeepDirs === 'number',
    JSON.stringify(result)
  );
  check.check('计数大于 0', result.skippedDeepDirs > 0, `skipped=${result.skippedDeepDirs}`);

  check.section('3. 浅目录扫描不产生噪音');
  const shallowRoot = tempDir('pm-depth-shallow-');
  fs.writeFileSync(path.join(shallowRoot, 'only.jpg'), 'ONLY');
  const shallow = await media.scanDirectory(shallowRoot, 'shallow-probe');
  check.check('没有 skippedDeepDirs 字段', shallow.skippedDeepDirs === undefined);

  process.exit(check.summary() > 0 ? 1 : 0);
})();
