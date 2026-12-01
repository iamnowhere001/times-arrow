/**
 * 退出前排空写队列（R7-20）。
 *
 * 场景：用户改完偏好 / 收藏后立刻 Cmd+Q。`save-config` 是异步链，
 * 不等它就会把正在 rename 的写盘截断，表现为「刚改的又变回去了」。
 * 这里验证 flush 的两个契约：
 *   1. 有在途写入时，flush 返回 true 且文件确实落地；
 *   2. 没有在途写入时立即返回 true（不白等 2 秒）。
 */
const fs = require('fs');
const path = require('path');
const { createChecker, tempDir } = require('./harness.cjs');
const { createStore } = require('../../electron/main/store.cjs');

const check = createChecker();
const silentLogger = { debug() {}, info() {}, warn() {}, error() {} };

(async () => {
  const dir = tempDir('pm-store-flush-');
  const store = createStore({ userDataDir: dir, logger: silentLogger });

  check.section('1. 空队列立即返回');

  const startedAt = Date.now();
  const emptyFlush = await store.flush(2000);
  const emptyCost = Date.now() - startedAt;
  check.check('返回 true', emptyFlush === true);
  check.check('没有白等（< 100ms）', emptyCost < 100, `${emptyCost}ms`);

  check.section('2. 在途写入会被等待');

  // 不 await：模拟「写盘还没完成就退出」
  const pending = store.mergeStore('config.json', { favorites: ['a', 'b'] });
  const drained = await store.flush(2000);
  await pending;

  check.check('flush 返回 true（已排空）', drained === true);

  const configPath = path.join(dir, 'config.json');
  check.check('config.json 已落地', fs.existsSync(configPath));
  const parsed = JSON.parse(fs.readFileSync(configPath, 'utf8'));
  check.check(
    '内容完整（不是半个文件）',
    Array.isArray(parsed.favorites) && parsed.favorites.length === 2
  );

  check.section('3. 多次并发写入都被等到');

  await Promise.all([
    store.mergeStore('config.json', { tags: { x: ['1'] } }),
    store.mergeStore('config.json', { albums: [] }),
    store.mergeStore('config.json', { version: 2 }),
  ]);
  const afterConcurrent = JSON.parse(fs.readFileSync(configPath, 'utf8'));
  check.check(
    '三次合并的结果都在',
    afterConcurrent.tags?.x?.[0] === '1' && afterConcurrent.version === 2
  );

  check.section('4. 写失败不会让队列卡死');

  // 指向一个不存在的目录：写入必然失败
  const broken = createStore({ userDataDir: path.join(dir, 'no-such-dir'), logger: silentLogger });
  let threw = false;
  try {
    await broken.mergeStore('config.json', { a: 1 });
  } catch {
    threw = true;
  }
  check.check('写失败会抛错（调用方能感知）', threw);
  const afterFailure = await broken.flush(500);
  check.check('失败后 flush 仍能返回（队列未被卡死）', afterFailure === true);

  process.exit(check.summary() > 0 ? 1 : 0);
})();
