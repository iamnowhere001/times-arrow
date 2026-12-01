/**
 * 操作日志追加的成本与并发安全（R7-10）。
 *
 * 旧实现每写一行就整文件读回来数行数：500 张批量重命名 = 500 次越来越大的读盘，
 * 平方级 IO 直接压在每条 rename 的落盘链上。
 * 另外它不串行化：move-files 结尾的 Promise.all 埋点可能让「读回 → 重写」
 * 覆盖掉队列里刚追加的行 —— 撤销依据就这样无声少了几条。
 */
const fs = require('fs');
const path = require('path');
const { createChecker, tempDir } = require('./harness.cjs');
const { createDataAssets } = require('../../electron/main/data-assets.cjs');

const check = createChecker();
const logger = { debug() {}, info() {}, warn() {}, error() {} };

function makeAssets(userDataDir) {
  const handlers = {};
  const assets = createDataAssets({
    handle: (name, fn) => {
      handlers[name] = fn;
    },
    ok: (data) => ({ ok: true, data }),
    fail: (error, code) => ({ ok: false, error, code }),
    isPathAuthorized: () => true,
    logger,
    dialog: {},
    store: { readStore: async () => ({}), mergeStore: async () => true },
    userDataDir,
    send: () => {},
  });
  return { assets, handlers };
}

const list = (handlers, limit) =>
  handlers['get-operation-log']({ sender: { send() {} } }, { offset: 0, limit, type: 'all' });

(async () => {
  /* ------------------------------------------------------------------ 1 */
  check.section('1. 追加不再反复整文件读回');

  const dir1 = tempDir('pm-oplog-cost-');
  const { assets: first, handlers: h1 } = makeAssets(dir1);

  const originalReadFile = fs.promises.readFile;
  let reads = 0;
  fs.promises.readFile = async (...args) => {
    reads += 1;
    return originalReadFile(...args);
  };

  // 这里刻意串行：要证明的不是吞吐，而是「每条都读到同一个内存行数」
  /* eslint-disable no-await-in-loop */
  const results = [];
  for (let i = 0; i < 60; i += 1) {
    results.push(await first.recordOperation({ type: 'export', to: `/tmp/${i}` }));
  }
  /* eslint-enable no-await-in-loop */
  fs.promises.readFile = originalReadFile;

  check.check('60 次追加全部成功', results.every(Boolean));
  check.check('只在首次初始化时读了一次磁盘', reads === 1, `reads=${reads}`);

  const log1 = await list(h1, 100);
  check.check('日志条数正确', log1.data.total === 60, `total=${log1.data.total}`);

  /* ------------------------------------------------------------------ 2 */
  check.section('2. 并发追加不丢条目');

  const dir2 = tempDir('pm-oplog-concurrent-');
  const { assets: second, handlers: h2 } = makeAssets(dir2);
  const concurrent = await Promise.all(
    Array.from({ length: 120 }, (_, i) => second.recordOperation({ type: 'move', from: `/a/${i}` }))
  );
  check.check('并发写入全部成功', concurrent.every(Boolean));
  const log2 = await list(h2, 200);
  check.check('并发后条数不丢', log2.data.total === 120, `total=${log2.data.total}`);

  /* ------------------------------------------------------------------ 3 */
  check.section('3. 超过上限后滚动，保留最新 2000 条');

  const dir3 = tempDir('pm-oplog-roll-');
  const { assets: third, handlers: h3 } = makeAssets(dir3);
  const many = await Promise.all(
    Array.from({ length: 2100 }, (_, i) =>
      third.recordOperation({ type: 'export', to: `/roll/${i}` })
    )
  );
  check.check('2100 次追加全部成功', many.every(Boolean));

  const rolled = await list(h3, 5000);
  check.check('滚动后保留 2000 条', rolled.data.total === 2000, `total=${rolled.data.total}`);
  check.check(
    '最新一条仍在',
    rolled.data.entries[0]?.to === '/roll/2099',
    rolled.data.entries[0]?.to
  );
  check.check(
    '最老一条已被裁掉',
    rolled.data.entries.at(-1)?.to === '/roll/100',
    rolled.data.entries.at(-1)?.to
  );

  const leftovers = fs.readdirSync(dir3).filter((name) => name.endsWith('.tmp'));
  check.check('没有残留临时文件', leftovers.length === 0, leftovers.join(','));
  check.check(
    '磁盘行数与内存计数一致',
    fs.readFileSync(path.join(dir3, 'operation-log.jsonl'), 'utf8').trim().split('\n').length ===
      2000
  );

  process.exit(check.summary() > 0 ? 1 : 0);
})();
