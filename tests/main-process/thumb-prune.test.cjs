/**
 * 缩略图淘汰的 LRU 口径（R7-16）。
 *
 * 旧实现按 atime 排序，但 macOS 默认 noatime —— atime 基本不随读取更新，
 * 于是「LRU」实际退化成按生成时间 FIFO，会删掉最常看的那批缩略图。
 * 现在由 pm:// 命中时显式记账，排序规则抽成纯函数，在这里钉住。
 */
const {
  createMediaPipeline,
  chooseThumbPruneTargets,
} = require('../../electron/main/media-pipeline.cjs');
const { createChecker, tempDir } = require('./harness.cjs');

const check = createChecker();

check.section('1. 淘汰最久未访问的');

const items = [
  { name: 'new.jpg', accessedAt: 500 },
  { name: 'old.jpg', accessedAt: 100 },
  { name: 'mid.jpg', accessedAt: 300 },
  { name: 'oldest.jpg', accessedAt: 50 },
  { name: 'newest.jpg', accessedAt: 600 },
];
const removed = chooseThumbPruneTargets(items, 3);
check.check('删掉两个最旧的', removed.length === 2, JSON.stringify(removed));
check.check(
  '顺序正确',
  removed[0] === 'oldest.jpg' && removed[1] === 'old.jpg',
  JSON.stringify(removed)
);
check.check('最近访问的都保留', !removed.includes('newest.jpg') && !removed.includes('new.jpg'));

check.section('2. 边界');

check.check('未超上限时不删', chooseThumbPruneTargets(items.slice(0, 3), 3).length === 0);
check.check('keepCount 为 0 时全删', chooseThumbPruneTargets(items, 0).length === items.length);
check.check('空列表返回空', chooseThumbPruneTargets([], 3).length === 0);

check.section('3. 输入不被改动');

const before = items.map((item) => item.name).join(',');
chooseThumbPruneTargets(items, 2);
check.check('原数组顺序保持', items.map((item) => item.name).join(',') === before);

check.section('4. 管线暴露访问记账入口');

const media = createMediaPipeline({
  userDataDir: tempDir('pm-thumb-access-'),
  nativeImage: {},
  logger: { warn() {}, info() {}, debug() {}, error() {} },
  authorizeRoot() {},
  isPathAuthorized: () => true,
  UNAUTHORIZED_ERROR: 'unauthorized',
});
check.check('noteThumbAccess 已导出', typeof media.noteThumbAccess === 'function');
let threw = null;
try {
  media.noteThumbAccess('abc');
  media.noteThumbAccess('');
  media.noteThumbAccess(null);
} catch (error) {
  threw = error;
}
check.check('非法 key 不抛错（协议层可安全直呼）', threw === null, threw?.message);

process.exit(check.summary() > 0 ? 1 : 0);
