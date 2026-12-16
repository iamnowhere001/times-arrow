/**
 * 派生缓存写盘失败的恢复语义（2026-12-15）。
 *
 * 派生缓存（尺寸 / EXIF / 内容指纹共享的 `derived-cache.cjs`）是可再生数据：
 * 写不进去不该抛错，但**也不能悄悄把「脏」标记清掉** —— 那表示这一轮页面加载
 * 刚算出来的结果只能等下一次 `set()` 才落盘，退出时也补不回去，下次启动整库重算。
 *
 * 守两件事：
 * 1. 写盘失败后 `dirty` 保留，目录恢复可写后再次 `flush` / `flushSync` 能把数据补写出去；
 * 2. 写盘期间又有新写入时，`flush` 不会把这次修改丢在半路。
 *
 * 运行：npm run test:main -- derived-cache
 */
const fs = require('fs');
const path = require('path');
const { createChecker, tempDir } = require('./harness.cjs');
const { createDerivedCache } = require('../../electron/main/media/derived-cache.cjs');

const { check, section, summary } = createChecker();

async function withReadonlyDir(run) {
  const dir = tempDir('pm-derived-');
  fs.chmodSync(dir, 0o500);
  try {
    return await run(dir);
  } finally {
    try {
      fs.chmodSync(dir, 0o700);
    } catch {
      /* 目录已删除 */
    }
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

(async () => {
  section('1. 异步 flush 失败后保留 dirty，下一次 flush 补写');
  await withReadonlyDir(async (dir) => {
    const filePath = path.join(dir, 'cache.json');
    const warnings = [];
    const cache = createDerivedCache({
      filePath,
      logger: { warn: (...args) => warnings.push(args.join(' ')) },
    });
    const stats = { size: 10, mtimeMs: 1_700_000_000_000 };
    cache.set(cache.keyOf('/photos/a.jpg', stats), 'value-a');

    await cache.flush();
    check('只读目录下写盘失败只告警、不抛错', warnings.length === 1, warnings.join(' | '));
    check('失败时没有留下缓存文件', !fs.existsSync(filePath));

    fs.chmodSync(dir, 0o700);
    await cache.flush();
    check('目录恢复可写后 flush 补写成功', fs.existsSync(filePath));

    const reopened = createDerivedCache({ filePath, logger: { warn: () => {} } });
    const key = reopened.keyOf('/photos/a.jpg', stats);
    // 懒加载：get 同步返回未命中并发起异步读盘，await ready() 后才可见到内容
    check('首次同步 get 按未命中处理', reopened.get(key) === null, String(reopened.get(key)));
    await reopened.ready();
    check(
      '补写的内容能被重新读回（脏标记没有丢）',
      reopened.get(key) === 'value-a',
      String(reopened.get(key))
    );
  });

  section('2. 退出路径 flushSync 失败后同样保留 dirty');
  await withReadonlyDir(async (dir) => {
    const filePath = path.join(dir, 'cache.json');
    const cache = createDerivedCache({
      filePath,
      logger: { warn: () => {} },
    });
    const key = cache.keyOf('/photos/b.jpg', { size: 20, mtimeMs: 1_700_000_100_000 });
    cache.set(key, 'value-b');

    cache.flushSync();
    check('只读目录下同步落盘失败不抛错', !fs.existsSync(filePath));

    fs.chmodSync(dir, 0o700);
    cache.flushSync();
    check('恢复可写后 flushSync 补写成功', fs.existsSync(filePath));
  });

  section('3. 写盘进行中又有新写入：不会丢掉后到的那条');
  {
    const dir = tempDir('pm-derived-busy-');
    const filePath = path.join(dir, 'cache.json');
    const cache = createDerivedCache({ filePath, logger: { warn: () => {} } });
    const k1 = cache.keyOf('/photos/c.jpg', { size: 30, mtimeMs: 1 });
    const k2 = cache.keyOf('/photos/d.jpg', { size: 40, mtimeMs: 2 });

    cache.set(k1, 'first');
    const inFlight = cache.flush();
    // 第一轮写盘还没结束时到达的新写入
    cache.set(k2, 'second');
    await inFlight;
    // 排空等待中的那一次 flush 定时器（最多等 2.5s，不依赖具体去抖时长）
    await new Promise((resolve) => setTimeout(resolve, 2500));
    await cache.flush();

    const reopened = createDerivedCache({ filePath, logger: { warn: () => {} } });
    await reopened.ready();
    check('先写入的条目已落盘', reopened.get(k1) === 'first', String(reopened.get(k1)));
    check('写盘期间到达的条目也落盘', reopened.get(k2) === 'second', String(reopened.get(k2)));
    fs.rmSync(dir, { recursive: true, force: true });
  }

  section('4. 懒加载：加载期间 sync get 返回 null，先到的写入不丢，加载完成后可命中');
  {
    const dir = tempDir('pm-derived-lazy-');
    const filePath = path.join(dir, 'cache.json');
    const seed = createDerivedCache({ filePath, logger: { warn: () => {} } });
    const kOld = seed.keyOf('/photos/e.jpg', { size: 50, mtimeMs: 1 });
    seed.set(kOld, 'old');
    seed.flushSync();

    const lazy = createDerivedCache({ filePath, logger: { warn: () => {} } });
    const kNew = lazy.keyOf('/photos/f.jpg', { size: 60, mtimeMs: 2 });
    check('加载前同步 get 返回 null（按未命中处理）', lazy.get(kOld) === null);
    // 读取还在路上时先写一条：加载完成后必须与磁盘旧条目合并，而不是被覆盖丢掉
    lazy.set(kNew, 'new-during-load');
    await lazy.ready();
    check('加载完成后读到磁盘旧条目', lazy.get(kOld) === 'old', String(lazy.get(kOld)));
    check('加载期间写入的条目也保留', lazy.get(kNew) === 'new-during-load', String(lazy.get(kNew)));
    await lazy.flush();
    const reopened = createDerivedCache({ filePath, logger: { warn: () => {} } });
    await reopened.ready();
    check(
      '合并且落盘后两条都能读回',
      reopened.get(kOld) === 'old' && reopened.get(kNew) === 'new-during-load',
      `${reopened.get(kOld)} / ${reopened.get(kNew)}`
    );
    fs.rmSync(dir, { recursive: true, force: true });
  }

  summary();
})().catch((error) => {
  console.error(error);
  process.exit(1);
});
