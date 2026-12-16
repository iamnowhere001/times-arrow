/**
 * 缩略图淘汰口径：**按字节**，不是按文件数（2026-12 审查 2.2）。
 *
 * 旧实现只在「文件数 > 20000」时清理，而实测 15,905 个文件已经占了 7.8 GB
 * （其中 7.2 GB 是 HEIC / .livp 转出来的整图预览）—— 数量永远不超限，字节早已爆炸。
 *
 * 现在两条口径都变了：
 *   1. 淘汰按字节预算，砍到预算的 80%（留滞回，避免每次写入都清一遍）；
 *   2. 整图预览（`full-*` / `livp-*`）单独预算，不与几十 KB 的小图共用权重。
 *
 * 另加一条：整图预览走 `pm://file`，不经过 pm://thumb 的访问记账 ——
 * 不显式补记，淘汰时会退化成按 mtime 的 FIFO，常看的大图反而先被删。
 *
 * 再一条（F88）：整图预览的文件名必须带**代际**。只把版本混进哈希时，档位升级后
 * 旧文件既不会被命中、也无法被认出，于是永久占着磁盘（本机曾积下 388 个 / 824 MB）。
 * 现在按名字就能筛出旧代际，启动清理直接删掉，后续按需重建。
 */
const fs = require('fs');
const path = require('path');
const {
  createMediaPipeline,
  chooseThumbPruneTargets,
} = require('../../electron/main/media-pipeline.cjs');
const {
  fullPreviewCachePrefix,
  isLegacyFullPreviewName,
  FULL_PREVIEW_VERSION,
} = require('../../electron/main/media/full-preview.cjs');
const {
  thumbGenerationPrefix,
  isLegacyThumbName,
  THUMB_RENDER_VERSION,
} = require('../../electron/main/media/thumb-cache.cjs');
const { createChecker, tempDir } = require('./harness.cjs');

const check = createChecker();

check.section('1. 按字节淘汰最久未访问的');

const items = [
  { name: 'new.jpg', size: 300, accessedAt: 500 },
  { name: 'old.jpg', size: 400, accessedAt: 100 },
  { name: 'mid.jpg', size: 100, accessedAt: 300 },
  { name: 'oldest.jpg', size: 200, accessedAt: 50 },
  { name: 'newest.jpg', size: 500, accessedAt: 600 },
];
// 合计 1500，预算 900 → 从最旧的开始删，直到剩余 ≤ 900
const removed = chooseThumbPruneTargets(items, 900);
check.check('删掉足够多的最旧项', removed.length === 2, JSON.stringify(removed));
check.check(
  '顺序正确（最久未访问在前）',
  removed[0] === 'oldest.jpg' && removed[1] === 'old.jpg',
  JSON.stringify(removed)
);
check.check('最近访问的都保留', !removed.includes('newest.jpg') && !removed.includes('new.jpg'));

check.section('2. 一个巨大的文件会被优先淘汰（数量口径看不见这件事）');
// 三张图合计 5.08 MB，但只有 3 个「文件数」—— 旧的数量口径永远不会清理它
const skewed = [
  { name: 'full-huge.jpg', size: 5 * 1024 * 1024, accessedAt: 50 },
  { name: 'small-a.jpg', size: 40 * 1024, accessedAt: 100 },
  { name: 'small-b.jpg', size: 40 * 1024, accessedAt: 200 },
];
const skewedRemoved = chooseThumbPruneTargets(skewed, 1024 * 1024);
check.check(
  '按字节删：删掉那个 5 MB 的整图预览就够了',
  skewedRemoved.length === 1 && skewedRemoved[0] === 'full-huge.jpg',
  JSON.stringify(skewedRemoved)
);
check.check(
  '剩下两张小图仍在预算内',
  skewed.length - skewedRemoved.length === 2,
  JSON.stringify(skewedRemoved)
);

check.section('3. 边界');

check.check('未超预算时不删', chooseThumbPruneTargets(items.slice(0, 3), 5000).length === 0);
check.check('预算为 0 时全删', chooseThumbPruneTargets(items, 0).length === items.length);
check.check('空列表返回空', chooseThumbPruneTargets([], 1024).length === 0);

check.section('4. 输入不被改动');

const before = items.map((item) => item.name).join(',');
chooseThumbPruneTargets(items, 300);
check.check('原数组顺序保持', items.map((item) => item.name).join(',') === before);

check.section('5. 管线暴露访问记账入口（整图预览也要记账）');

const media = createMediaPipeline({
  userDataDir: tempDir('pm-thumb-access-'),
  nativeImage: {},
  logger: { warn() {}, info() {}, debug() {}, error() {} },
  authorizeRoot() {},
  isPathAuthorized: () => true,
  UNAUTHORIZED_ERROR: 'unauthorized',
});
check.check('noteThumbAccess 已导出', typeof media.noteThumbAccess === 'function');
check.check(
  '字节预算已导出（健康检查按它告警）',
  typeof media.THUMB_CACHE_BUDGET?.total === 'number' && media.THUMB_CACHE_BUDGET.total > 0,
  JSON.stringify(media.THUMB_CACHE_BUDGET)
);
check.check(
  '整图预览有独立预算',
  media.THUMB_CACHE_BUDGET.full > 0 && media.THUMB_CACHE_BUDGET.thumb > 0
);
let threw = null;
try {
  media.noteThumbAccess('abc');
  media.noteThumbAccess('');
  media.noteThumbAccess(null);
} catch (error) {
  threw = error;
}
check.check('非法 key 不抛错（协议层可安全直呼）', threw === null, threw?.message);

check.section('6. 旧代际判定只看文件名（不 stat、不解码）');

const currentFull = `${fullPreviewCachePrefix('full')}-0123456789abcdef.jpg`;
const currentLivp = `${fullPreviewCachePrefix('livp')}-0123456789abcdef.jpg`;
check.check(
  '代际写在前缀里（版本自增即可换名）',
  fullPreviewCachePrefix('full') === `full-v${FULL_PREVIEW_VERSION}` &&
    fullPreviewCachePrefix('livp') === `livp-v${FULL_PREVIEW_VERSION}`,
  `${fullPreviewCachePrefix('full')} / ${fullPreviewCachePrefix('livp')}`
);
check.check('上一代的 full-<hash> 判为旧', isLegacyFullPreviewName('full-0123456789abcdef.jpg'));
check.check('上一代的 livp-<hash> 判为旧', isLegacyFullPreviewName('livp-0123456789abcdef.jpg'));
check.check('无扩展名同样按名字判定', isLegacyFullPreviewName('full-0123456789abcdef'));
check.check(
  '当前代际不算旧',
  !isLegacyFullPreviewName(currentFull) && !isLegacyFullPreviewName(currentLivp)
);
check.check('普通缩略图（纯哈希名）不算旧', !isLegacyFullPreviewName(`${'c'.repeat(40)}.jpg`));
check.check(
  '缩略图代际也写在前缀里',
  thumbGenerationPrefix() === `t${THUMB_RENDER_VERSION}`,
  thumbGenerationPrefix()
);
check.check('上一代的纯哈希缩略图判为旧', isLegacyThumbName(`${'c'.repeat(40)}.jpg`));
check.check(
  '当前代际缩略图不算旧',
  !isLegacyThumbName(`${thumbGenerationPrefix()}-${'c'.repeat(40)}.jpg`)
);
check.check(
  '非哈希命名的文件不算旧（不误删目录里其它文件）',
  !isLegacyThumbName('a.jpg') && !isLegacyThumbName('sample-01.jpg')
);
check.check(
  '整图预览不按缩略图代际判定',
  !isLegacyThumbName(currentFull) && !isLegacyThumbName(currentLivp)
);

(async () => {
  check.section('7. 清理真的会删掉旧档位文件');

  const media = createMediaPipeline({
    userDataDir: tempDir('pm-thumb-generation-'),
    nativeImage: {},
    logger: { warn() {}, info() {}, debug() {}, error() {} },
    authorizeRoot() {},
    isPathAuthorized: () => true,
    UNAUTHORIZED_ERROR: 'unauthorized',
  });
  const dir = media.getThumbDir();
  const write = (name, bytes) => fs.writeFileSync(path.join(dir, name), Buffer.alloc(bytes));

  const currentThumb = `${thumbGenerationPrefix()}-${'e'.repeat(40)}.jpg`;
  write('full-0123456789abcdef.jpg', 4096);
  write('livp-0123456789abcdef.jpg', 2048);
  write(currentFull, 1024);
  write(`${'d'.repeat(40)}.jpg`, 512);
  write(currentThumb, 256);

  await media.pruneThumbCache({ force: true });

  check.check(
    '旧档位的整图预览被删除',
    !fs.existsSync(path.join(dir, 'full-0123456789abcdef.jpg')) &&
      !fs.existsSync(path.join(dir, 'livp-0123456789abcdef.jpg'))
  );
  check.check(
    '旧代际的普通缩略图也被删除',
    !fs.existsSync(path.join(dir, `${'d'.repeat(40)}.jpg`))
  );
  check.check('当前代际整图预览保留（下一步仍可命中）', fs.existsSync(path.join(dir, currentFull)));
  check.check('当前代际普通缩略图不受影响', fs.existsSync(path.join(dir, currentThumb)));

  let retryThrew = null;
  try {
    await media.pruneThumbCache({ force: true });
  } catch (error) {
    retryThrew = error;
  }
  check.check('没有旧文件时重复清理不报错', retryThrew === null, retryThrew?.message);

  check.check(
    '当前代际文件没有在预算清理里被误删（条目数低于阈值）',
    fs.existsSync(path.join(dir, currentFull))
  );

  process.exit(check.summary() > 0 ? 1 : 0);
})();
