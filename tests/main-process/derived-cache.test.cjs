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

  section('5. 增量日志：追加不改主文件，日志可回放，压缩前坏行不拖垮整份缓存');
  {
    const dir = tempDir('pm-derived-journal-');
    const filePath = path.join(dir, 'cache.json');
    const journalPath = `${filePath}.journal`;
    const written = [];
    const metrics = {
      recordBytes: (kind, bytes) => {
        if (kind === 'written') written.push(bytes);
      },
      count: () => {},
      timing: () => {},
    };
    const cache = createDerivedCache({ filePath, logger: { warn: () => {} }, metrics });
    const k1 = cache.keyOf('/photos/j1.jpg', { size: 1, mtimeMs: 10 });
    const k2 = cache.keyOf('/photos/j2.jpg', { size: 2, mtimeMs: 20 });
    const k3 = cache.keyOf('/photos/j3.jpg', { size: 3, mtimeMs: 30 });

    cache.set(k1, 'one');
    await cache.flush();
    check('首次落盘生成主文件（压缩写）', fs.existsSync(filePath), filePath);
    const mainAfterFirst = fs.readFileSync(filePath, 'utf8');
    const firstBytes = written.reduce((sum, n) => sum + n, 0);
    check('日志此时为空（已随压缩清空）', fs.readFileSync(journalPath, 'utf8') === '');

    written.length = 0;
    cache.set(k2, 'two');
    await cache.flush();
    const appendBytes = written.reduce((sum, n) => sum + n, 0);
    check('追加写不再重写主文件', fs.readFileSync(filePath, 'utf8') === mainAfterFirst);
    check(
      '增量只追加一条日志，字节数远小于整份压缩',
      appendBytes > 0 && appendBytes < firstBytes,
      `${appendBytes} < ${firstBytes}`
    );
    check('日志里有新条目', fs.readFileSync(journalPath, 'utf8').includes('two'));

    // 半行 / 坏行只跳过那一条，不影响其它日志与主文件
    fs.appendFileSync(journalPath, '{"broken":\nnot-json\n');
    const reopened = createDerivedCache({ filePath, logger: { warn: () => {} } });
    await reopened.ready();
    check(
      '重开后主文件 + 日志合并命中',
      reopened.get(k1) === 'one' && reopened.get(k2) === 'two',
      `${reopened.get(k1)} / ${reopened.get(k2)}`
    );

    // 退出路径 flushSync 同样走增量追加；到阈值后压缩回主文件并清空日志
    const small = createDerivedCache({
      filePath: path.join(dir, 'small.json'),
      logger: { warn: () => {} },
      compactEntries: 3,
    });
    small.set(k1, 'one');
    small.flushSync(); // 首次压缩
    small.set(k2, 'two');
    small.flushSync(); // 追加 1 条
    small.set(k3, 'three');
    small.flushSync(); // 追加 2 条（日志累计 2）
    const smallJournal = `${path.join(dir, 'small.json')}.journal`;
    const beforeCompact = fs.readFileSync(smallJournal, 'utf8').trim().split('\n').length;
    check('未到阈值前只追加日志（2 条）', beforeCompact === 2, String(beforeCompact));

    const k4 = small.keyOf('/photos/j4.jpg', { size: 4, mtimeMs: 40 });
    small.set(k4, 'four');
    small.flushSync(); // 2 + 1 >= 3 → 压缩
    const main = JSON.parse(fs.readFileSync(path.join(dir, 'small.json'), 'utf8'));
    check(
      '达到阈值后压缩：主文件含全部条目、日志清空',
      Object.keys(main.entries).length === 4 && fs.readFileSync(smallJournal, 'utf8') === '',
      `${Object.keys(main.entries).length} 条`
    );
    fs.rmSync(dir, { recursive: true, force: true });
  }

  summary();
})().catch((error) => {
  console.error(error);
  process.exit(1);
});
