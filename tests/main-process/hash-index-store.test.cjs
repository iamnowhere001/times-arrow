/**
 * dHash 跨会话索引落 userData（2026-12 审查 §3.3 持久化分裂）。
 *
 * 这份索引原先在渲染层 `localStorage`：约 2 MB、接近配额、同步序列化会卡渲染线程，
 * 且不参与备份 / 迁移 / 诊断。挪到 `userData/hash-index.json` 之后，它与
 * `metadata-size-cache.json`（图片尺寸）一样，是一份「可再生的派生数据」。
 *
 * 这里守四件事：
 *   1. 走 `store.cjs` 的原子写，落的是独立文件，不碰 `config.json`；
 *   2. 身份只能是内容指纹：`path:` 开头的键在写盘前丢弃（红线不许悄悄退回按路径记）；
 *   3. 非法哈希不进文件（它会参与距离计算，坏一条就是一例假重复）；
 *   4. 超上限保留最新的条目；读不出来就是空表，不阻断任何操作。
 *
 * 运行：npm run test:main -- hash-index-store
 */
const fs = require('fs');
const path = require('path');
const { createChecker, tempDir } = require('./harness.cjs');
const { createStore } = require('../../electron/main/store.cjs');
const { sanitizeHashIndex } = require('../../electron/main/media/hash-index.cjs');

const check = createChecker();
const silentLogger = { debug() {}, info() {}, warn() {}, error() {} };

const hash = (seed) => seed.toString(16).padStart(16, '0').slice(-16);
const readJson = (dir, name) => JSON.parse(fs.readFileSync(path.join(dir, name), 'utf8'));
const exists = (dir, name) => fs.existsSync(path.join(dir, name));

function makeIpc(store) {
  const ipc = {};
  store.registerStoreIpc({
    handle: (channel, fn) => {
      ipc[channel] = fn;
    },
    ok: (data) => ({ ok: true, data }),
    fail: (error, code) => ({ ok: false, error, code }),
  });
  return ipc;
}

(async () => {
  check.section('1. save-hash-index 落到独立文件');

  const dir = tempDir('pm-hash-index-');
  const ipc = makeIpc(createStore({ userDataDir: dir, logger: silentLogger }));

  const saved = await ipc['save-hash-index'](null, {
    'fileid-a': hash(0x11),
    'fileid-b': hash(0x22),
  });
  check.check('返回成功', saved.ok === true, JSON.stringify(saved).slice(0, 160));
  check.check('hash-index.json 已生成', exists(dir, 'hash-index.json'));
  check.check(
    '条目完整',
    Object.keys(readJson(dir, 'hash-index.json').entries ?? {}).length === 2,
    JSON.stringify(readJson(dir, 'hash-index.json'))
  );
  check.check('config.json 未被创建（派生缓存不进配置）', !exists(dir, 'config.json'));

  check.section('2. 写盘前拒绝路径键与非法哈希');

  await ipc['save-hash-index'](null, {
    'fileid-c': hash(0x33),
    'path:/Users/someone/Photos/a.jpg': hash(0x44),
    'fileid-d': 'not-a-hash',
  });
  const stored = readJson(dir, 'hash-index.json').entries;
  check.check('合法的那条还在', stored['fileid-c'] === hash(0x33));
  check.check('path: 开头的键被丢弃', stored['path:/Users/someone/Photos/a.jpg'] === undefined);
  check.check('非法哈希被丢弃', stored['fileid-d'] === undefined);

  check.section('3. load-hash-index 读回并过滤');

  const loaded = await ipc['load-hash-index'](null);
  check.check('返回成功', loaded.ok === true);
  check.check('最近一次提交的条目回来了', loaded.data['fileid-c'] === hash(0x33));
  check.check(
    '整体替换：上一次提交里被丢弃的条目没有再出现',
    loaded.data['fileid-d'] === undefined && loaded.data['fileid-a'] === undefined
  );
  check.check(
    '路径键没有回来',
    Object.keys(loaded.data).every((key) => !key.startsWith('path:'))
  );

  check.section('4. 文件损坏 / 缺失都当空表');

  const brokenDir = tempDir('pm-hash-index-broken-');
  fs.writeFileSync(path.join(brokenDir, 'hash-index.json'), '{oops');
  const brokenIpc = makeIpc(createStore({ userDataDir: brokenDir, logger: silentLogger }));
  const broken = await brokenIpc['load-hash-index'](null);
  check.check('损坏文件不阻断读取', broken.ok === true, JSON.stringify(broken).slice(0, 160));
  check.check('按空表处理', Object.keys(broken.data).length === 0);

  const emptyDir = tempDir('pm-hash-index-empty-');
  const emptyIpc = makeIpc(createStore({ userDataDir: emptyDir, logger: silentLogger }));
  const empty = await emptyIpc['load-hash-index'](null);
  check.check(
    '首次运行（无文件）返回空表',
    empty.ok === true && Object.keys(empty.data).length === 0
  );

  check.section('5. 超上限保留最新的条目');

  const many = {};
  for (let i = 0; i < 10; i += 1) many[`id${i}`] = hash(i);
  const capped = sanitizeHashIndex(many, 3);
  check.check(
    '按写入顺序丢最旧',
    Object.keys(capped).join(',') === 'id7,id8,id9',
    Object.keys(capped).join(',')
  );
  check.check(
    '不是普通对象时拒绝写入',
    sanitizeHashIndex([1, 2]) === null && sanitizeHashIndex('x') === null
  );

  process.exit(check.summary() > 0 ? 1 : 0);
})();
