/**
 * 存储写盘优化（批 1）：组提交 + 硬链接备份轮转。
 *
 * 1. 组提交：同一 tick 内到达的多次 mergeStore 合并成一次写盘，
 *    每个调用方仍只在「包含自己补丁的落盘」完成后才拿到 true；
 * 2. 写失败语义不变：整批 reject，补丁留在内存，下一次成功的写盘会一并带上；
 * 3. 备份轮转用硬链接：.bak / .bak.1 内容与旧版一致，且不再整份复制数据；
 *    硬链接不可用时退回 copyFile。
 *
 * 必须在 require store.cjs 之前替换 fs.rename / fs.link（store 在模块加载时捕获）。
 */
const fs = require('fs');
const path = require('path');
const { createChecker, tempDir } = require('./harness.cjs');

const realRename = fs.rename;
const realLink = fs.link;

let failLink = false;
let configRenames = 0;
let configPathForCount = null;

fs.rename = (from, to, callback) => {
  realRename(from, to, (error) => {
    if (!error && to === configPathForCount) configRenames += 1;
    callback(error);
  });
};
fs.link = (target, linkPath, callback) => {
  if (failLink) {
    const error = new Error('EXDEV: cross-device link not permitted');
    error.code = 'EXDEV';
    callback(error);
    return;
  }
  realLink(target, linkPath, callback);
};

const { createStore } = require('../../electron/main/store.cjs');

const check = createChecker();
const silentLogger = { debug() {}, info() {}, warn() {}, error() {} };

(async () => {
  const dir = tempDir('pm-store-coalesce-');
  const store = createStore({ userDataDir: dir, logger: silentLogger });
  const configPath = path.join(dir, 'config.json');
  configPathForCount = configPath;
  const readConfig = () => JSON.parse(fs.readFileSync(configPath, 'utf8'));

  check.section('1. 同一 tick 的多次保存合并成一次写盘');

  await store.mergeStore('config.json', { base: 0 });
  configRenames = 0;

  const batch = [1, 2, 3, 4, 5, 6, 7, 8].map((i) =>
    store.mergeStore('config.json', { [`k${i}`]: i })
  );
  const results = await Promise.all(batch);

  check.check(
    '全部返回 true',
    results.every((value) => value === true)
  );
  check.check('8 次保存只写盘 1 次', configRenames === 1, `${configRenames} 次`);

  const merged = readConfig();
  check.check('基础值仍在', merged.base === 0);
  check.check(
    '8 个补丁全部落盘',
    [1, 2, 3, 4, 5, 6, 7, 8].every((i) => merged[`k${i}`] === i),
    JSON.stringify(merged)
  );

  check.section('2. flush 能等到排队中的组提交');
  configRenames = 0;
  const pending = Promise.all([
    store.mergeStore('config.json', { flushA: 1 }),
    store.mergeStore('config.json', { flushB: 2 }),
  ]);
  const drained = await store.flush(2000);
  await pending;
  check.check('flush 返回 true', drained === true);
  check.check('两笔补丁合并成一次写盘', configRenames === 1, `${configRenames} 次`);
  const afterFlush = readConfig();
  check.check('flush 后数据在磁盘上', afterFlush.flushA === 1 && afterFlush.flushB === 2);

  check.section('3. 写失败：整批 reject，补丁留内存，下次写入补上');

  const beforeFailure = readConfig();
  fs.chmodSync(dir, 0o500);
  const failed = await Promise.allSettled([
    store.mergeStore('config.json', { lostA: 1 }),
    store.mergeStore('config.json', { lostB: 2 }),
  ]);
  fs.chmodSync(dir, 0o700);
  check.check(
    '两次都 reject',
    failed.every((r) => r.status === 'rejected'),
    JSON.stringify(failed.map((r) => r.status))
  );
  check.check(
    '磁盘内容未被改动',
    fs.readFileSync(configPath, 'utf8') === JSON.stringify(beforeFailure, null, 2)
  );

  await store.mergeStore('config.json', { recovered: 3 });
  const afterRecover = readConfig();
  check.check(
    '失败那批补丁随下一次写盘一起落盘',
    afterRecover.lostA === 1 && afterRecover.lostB === 2 && afterRecover.recovered === 3,
    JSON.stringify(afterRecover)
  );

  check.section('4. 备份轮转走硬链接，内容与旧版一致');

  const snapDir = tempDir('pm-store-backup-');
  const backupStore = createStore({ userDataDir: snapDir, logger: silentLogger });
  const snapPath = path.join(snapDir, 'config.json');
  const bakPath = `${snapPath}.bak`;
  const olderPath = `${snapPath}.bak.1`;

  await backupStore.mergeStore('config.json', { v: 1 });
  const ino1 = fs.statSync(snapPath).ino;
  check.check('首次写入没有 .bak', !fs.existsSync(bakPath));

  await backupStore.mergeStore('config.json', { v: 2 });
  const ino2 = fs.statSync(snapPath).ino;
  check.check('.bak 已生成', fs.existsSync(bakPath));
  check.check('.bak 内容是上一版', JSON.parse(fs.readFileSync(bakPath, 'utf8')).v === 1);
  check.check('.bak 与旧文件是同一个 inode（硬链接，没有复制）', fs.statSync(bakPath).ino === ino1);
  check.check('新文件换了 inode', ino2 !== ino1);

  await backupStore.mergeStore('config.json', { v: 3 });
  const ino3 = fs.statSync(snapPath).ino;
  check.check('.bak 是第二版', JSON.parse(fs.readFileSync(bakPath, 'utf8')).v === 2);
  check.check('.bak.1 是第一版', JSON.parse(fs.readFileSync(olderPath, 'utf8')).v === 1);
  check.check('.bak 链接的是第二版的 inode', fs.statSync(bakPath).ino === ino2);
  check.check('当前文件换了新 inode', ino3 !== ino2);

  check.section('5. 硬链接失败时退回 copyFile');

  failLink = true;
  await backupStore.mergeStore('config.json', { v: 4 });
  failLink = false;
  check.check('.bak 仍是上一版（第三版）', JSON.parse(fs.readFileSync(bakPath, 'utf8')).v === 3);
  check.check('.bak.1 是第二版', JSON.parse(fs.readFileSync(olderPath, 'utf8')).v === 2);
  check.check('.bak 与第三版不是同一 inode（退回复制）', fs.statSync(bakPath).ino !== ino3);
  check.check('当前配置是第四版', JSON.parse(fs.readFileSync(snapPath, 'utf8')).v === 4);

  check.section('6. 没有残留临时文件');

  const leftovers = fs.readdirSync(snapDir).filter((name) => name.endsWith('.tmp'));
  check.check('目录里无 .tmp 残留', leftovers.length === 0, leftovers.join(','));

  process.exit(check.summary() > 0 ? 1 : 0);
})();
