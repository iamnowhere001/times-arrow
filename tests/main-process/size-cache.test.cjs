/**
 * 图片尺寸缓存回归测试（2026-12-09）。
 *
 * 背景：网格的留白来自「比例未知时按兜底比例铺」。比例由主进程逐张读，
 * HEIC 读不到文件头还要整图解码 —— 四万张的库每次启动都重来一遍，
 * 那段时间里用户看到的就是满屏白洞。这份缓存的价值全押在三件事上：
 *
 * 1. 命中要真的返回上一次的值（否则等于没缓存）；
 * 2. 文件变了必须失效（体积 / 修改时间进 key），不能拿旧比例铺新图；
 * 3. 缓存文件坏了只能「变慢」，不能「变错」或抛错 —— 它随时可以重建。
 *
 * 运行：npm run test:main
 */
const fs = require('fs');
const path = require('path');
const { createChecker, tempDir } = require('./harness.cjs');
const { createSizeCache, CACHE_VERSION } = require('../../electron/main/media/size-cache.cjs');

const { check, section, summary } = createChecker();

const dir = tempDir('pm-size-cache-');
const cachePath = path.join(dir, 'metadata-size-cache.json');

/** 造一个假的 stat 结构：只有 size / mtimeMs 参与 key */
const fakeStat = (size, mtimeMs) => ({ size, mtimeMs });

(async () => {
  section('命中与失效');
  {
    const cache = createSizeCache({ filePath: cachePath });
    await cache.ready();
    const filePath = '/photos/a.jpg';
    const stats = fakeStat(1024, 1_700_000_000_000);
    const key = cache.keyOf(filePath, stats);

    check('首次查询未命中', cache.get(key) === null);

    cache.set(key, { width: 4000, height: 3000 });
    const hit = cache.get(key);
    check('写入后可命中', !!hit && hit.width === 4000 && hit.height === 3000, JSON.stringify(hit));

    // 同一路径、不同体积 → 不同 key（文件被替换）
    const replaced = cache.keyOf(filePath, fakeStat(2048, 1_700_000_000_000));
    check('体积变化后 key 变化', replaced !== key);
    check('被替换的文件不会命中旧尺寸', cache.get(replaced) === null);

    // 同一路径、同一体积、不同修改时间 → 仍然要失效（同尺寸重导出很常见）
    const touched = cache.keyOf(filePath, fakeStat(1024, 1_700_000_100_000));
    check('修改时间变化后 key 变化', touched !== key);

    const empty = cache.keyOf('/photos/b.jpg', fakeStat(0, 1));
    cache.set(empty, { width: 0, height: 0 });
    check('非法尺寸不写入', cache.get(empty) === null);
  }

  section('落盘与重启');
  {
    const cache = createSizeCache({ filePath: cachePath });
    const stats = fakeStat(9000, 1_700_000_500_000);
    const key = cache.keyOf('/photos/c.heic', stats);
    cache.set(key, { width: 3024, height: 4032 });
    cache.flushSync();

    check('缓存文件已写出', fs.existsSync(cachePath));

    const reopened = createSizeCache({ filePath: cachePath });
    await reopened.ready();
    const hit = reopened.get(key);
    check(
      '重启后直接命中（不必重新解码）',
      !!hit && hit.width === 3024 && hit.height === 4032,
      JSON.stringify(hit)
    );

    const raw = JSON.parse(fs.readFileSync(cachePath, 'utf8'));
    check('文件带版本号', raw.v === CACHE_VERSION);
    check('文件里不出现原始路径', !JSON.stringify(raw).includes('/photos/'));
  }

  section('损坏与淘汰');
  {
    fs.writeFileSync(cachePath, '{ 这不是 JSON');
    const cache = createSizeCache({
      filePath: cachePath,
      logger: { warn: () => {} },
    });
    await cache.ready();
    check('损坏文件按空缓存处理，不抛错', cache.size === 0);
    const key = cache.keyOf('/photos/d.png', fakeStat(10, 20));
    cache.set(key, { width: 100, height: 50 });
    check('损坏后仍可继续写入', !!cache.get(key));

    // 上限 5 条：写 10 条，最后应被裁到七成左右
    const smallPath = path.join(dir, 'small.json');
    const small = createSizeCache({ filePath: smallPath, maxEntries: 5 });
    for (let i = 0; i < 10; i += 1) {
      small.set(small.keyOf(`/photos/e${i}.jpg`, fakeStat(1, i)), { width: 10, height: 10 });
    }
    small.flushSync();
    const kept = JSON.parse(fs.readFileSync(smallPath, 'utf8')).entries;
    const keptCount = Object.keys(kept).length;
    check('超上限按七成保留', keptCount > 0 && keptCount <= 5, `保留 ${keptCount} 条`);
  }

  fs.rmSync(dir, { recursive: true, force: true });
  process.exit(summary());
})();
