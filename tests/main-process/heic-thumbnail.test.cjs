/**
 * HEIC 缩略图的「只查缓存」契约（peek-thumbnail 的底层实现）。
 *
 * 渲染层要先知道磁盘上有没有缩略图：命中就零成本直出，未命中才走 WebCodecs。
 * 如果这个查询顺手触发了生成，等于每次探测都跑一遍 libheif —— 正是要避免的开销。
 * 这里钉住三件事：查询不写盘、key 与回写口径一致、文件变了不拿旧图冒充。
 */
const fs = require('fs');
const path = require('path');
const { createMediaPipeline } = require('../../electron/main/media-pipeline.cjs');
const { createChecker, tempDir } = require('./harness.cjs');

const check = createChecker();

const userDataDir = tempDir('pm-heic-thumb-');
const media = createMediaPipeline({
  userDataDir,
  nativeImage: {},
  logger: { warn() {}, info() {}, debug() {}, error() {} },
  authorizeRoot() {},
  isPathAuthorized: () => true,
  UNAUTHORIZED_ERROR: 'unauthorized',
});

const thumbDir = path.join(userDataDir, 'thumbnails');
const listThumbs = () => (fs.existsSync(thumbDir) ? fs.readdirSync(thumbDir) : []);

// 1×1 的 JPEG（内容不参与校验，只验证 key 与落盘路径）
const TINY_JPEG =
  '/9j/4AAQSkZJRgABAQEAYABgAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRofHh0a' +
  'HBwgJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPC4zNDL/wAALCAABAAEBAREA/8QAFAABAAAAAAAA' +
  'AAAAAAAAAAAACf/EABQQAQAAAAAAAAAAAAAAAAAAAAD/2gAIAQEAAD8AKp//2Q==';

const sourceDir = tempDir('pm-heic-src-');
const heicPath = path.join(sourceDir, 'IMG_0001.HEIC');
fs.writeFileSync(heicPath, Buffer.from([0x00, 0x00, 0x00, 0x18, 0x66, 0x74, 0x79, 0x70]));

(async () => {
  check.section('1. 未命中：只回答没有，不生成');

  const before = listThumbs().length;
  const missing = await media.peekThumbnail(heicPath, 320);
  check.check('未命中返回 null', missing === null, String(missing));
  check.check('查询没有写盘', listThumbs().length === before, `${before} → ${listThumbs().length}`);

  check.section('2. 回写后命中，且与 get-thumbnail 同一套 key');

  const written = await media.cacheThumbnail(heicPath, 320, TINY_JPEG);
  check.check(
    '回写返回 pm:// 地址',
    typeof written === 'string' && written.startsWith('pm://'),
    written
  );

  const hit = await media.peekThumbnail(heicPath, 320);
  check.check('同尺寸命中同一地址', hit === written, `${hit} vs ${written}`);

  const otherSize = await media.peekThumbnail(heicPath, 640);
  check.check('不同尺寸不串 key', otherSize === null, String(otherSize));

  check.section('3. 异常输入与文件变化');

  const absent = await media.peekThumbnail(path.join(sourceDir, 'not-there.heic'), 320);
  check.check('文件不存在返回 null', absent === null, String(absent));

  // 文件内容变了（size 变化会换 key）：旧缩略图不能被当成新的
  fs.appendFileSync(heicPath, Buffer.from([0xff]));
  const afterAppend = await media.peekThumbnail(heicPath, 320);
  check.check('文件变化后不返回旧缩略图', afterAppend === null, String(afterAppend));

  process.exit(check.summary() > 0 ? 1 : 0);
})();
