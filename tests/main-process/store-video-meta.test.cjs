/**
 * 视频元数据独立落盘 + 遗留临时文件清理（2026-12 审查 2.5）。
 *
 * 两条都是「写放大」问题：
 *
 * 1. `videoMeta`（本机实测 140 KB / 1586 条）曾躺在 config.json 里，于是每次收藏、
 *    标签、视图偏好写入都要序列化整份 270 KB 并复制一份 `.bak`。它和
 *    `metadata-size-cache.json`（图片尺寸）是同一类可再生派生数据，理应单独成文件。
 *    **对渲染层的契约不变**：`load-config` 拼回去、`save-config` 摘出来。
 * 2. `writeStore` 的 catch 会 unlink 自己的临时文件，但进程在 write 与 rename 之间
 *    被杀就留下垃圾，启动时从不清理（本机积了 13 个，11-20 至 12-10）。
 *
 * 运行：npm run test:main -- store-video-meta
 */
const fs = require('fs');
const path = require('path');
const { createChecker, tempDir } = require('./harness.cjs');
const { createStore } = require('../../electron/main/store.cjs');

const check = createChecker();
const silentLogger = { debug() {}, info() {}, warn() {}, error() {} };

const readJson = (dir, name) => JSON.parse(fs.readFileSync(path.join(dir, name), 'utf8'));
const exists = (dir, name) => fs.existsSync(path.join(dir, name));

(async () => {
  check.section('1. save-config 把 videoMeta 写到独立文件');

  const dir = tempDir('pm-video-meta-');
  const store = createStore({ userDataDir: dir, logger: silentLogger });
  const ipc = {};
  store.registerStoreIpc({
    handle: (channel, fn) => {
      ipc[channel] = fn;
    },
    ok: (data) => ({ ok: true, data }),
    fail: (error) => ({ ok: false, error }),
  });

  const videoMeta = {
    'fileid-a': { duration: 12.5, width: 1920, height: 1080 },
    'fileid-b': { duration: 3, width: 640, height: 480 },
  };
  await ipc['save-config'](null, { videoMeta, version: 2 });

  check.check('video-meta.json 已生成', exists(dir, 'video-meta.json'));
  check.check('条目完整', Object.keys(readJson(dir, 'video-meta.json').entries ?? {}).length === 2);
  // 只带 videoMeta + version 时不该为了「版本号」重写整份配置
  check.check('config.json 没有被无意义地重写', !exists(dir, 'config.json'));

  check.section('2. 收藏写入不再携带视频元数据');

  await ipc['save-config'](null, { favorites: ['fileid-a'], version: 2 });
  const config = readJson(dir, 'config.json');
  check.check('收藏已落盘', Array.isArray(config.favorites) && config.favorites.length === 1);
  check.check('config.json 里没有 videoMeta', config.videoMeta === undefined);
  check.check('视频元数据仍在独立文件里', exists(dir, 'video-meta.json'));

  check.section('3. load-config 把两处拼回一个对象（渲染层契约不变）');

  const loaded = await ipc['load-config'](null);
  check.check('返回成功', loaded.ok === true, JSON.stringify(loaded).slice(0, 160));
  check.check('收藏还在', loaded.data.favorites?.[0] === 'fileid-a');
  check.check(
    'videoMeta 被拼回来',
    Object.keys(loaded.data.videoMeta ?? {}).length === 2,
    JSON.stringify(loaded.data.videoMeta)
  );
  check.check(
    '时长 / 分辨率原样返回',
    loaded.data.videoMeta['fileid-a'].duration === 12.5 &&
      loaded.data.videoMeta['fileid-a'].width === 1920
  );

  check.section('4. 旧布局迁移：config.json 里的 videoMeta 搬到新文件');

  const legacyDir = tempDir('pm-video-meta-legacy-');
  fs.writeFileSync(
    path.join(legacyDir, 'config.json'),
    JSON.stringify(
      {
        version: 2,
        favorites: ['x'],
        videoMeta: { legacy: { duration: 9, width: 800, height: 600 } },
      },
      null,
      2
    )
  );
  const legacyStore = createStore({ userDataDir: legacyDir, logger: silentLogger });
  const moved = await legacyStore.splitVideoMetaOut();
  check.check('迁移执行了', moved === true);
  check.check(
    '新文件里有旧条目',
    readJson(legacyDir, 'video-meta.json').entries.legacy.duration === 9
  );
  const legacyConfig = readJson(legacyDir, 'config.json');
  check.check('config.json 里的 videoMeta 已抹掉', legacyConfig.videoMeta === undefined);
  check.check('其它字段不受影响', legacyConfig.favorites?.[0] === 'x');
  check.check(
    '再跑一次是幂等的',
    (await legacyStore.splitVideoMetaOut()) === false,
    '第二次仍然报告迁移'
  );

  check.section('5. 清理遗留临时文件');

  const tmpDir = tempDir('pm-store-tmp-');
  const stale = path.join(tmpDir, 'config.json.123.4.tmp');
  const fresh = path.join(tmpDir, 'config.json.123.5.tmp');
  const foreign = path.join(tmpDir, 'something-else.tmp');
  fs.writeFileSync(stale, '{}');
  fs.writeFileSync(fresh, '{}');
  fs.writeFileSync(foreign, 'keep me');
  // 把 stale 的 mtime 推到两天前
  const twoDaysAgo = new Date(Date.now() - 2 * 24 * 60 * 60 * 1000);
  fs.utimesSync(stale, twoDaysAgo, twoDaysAgo);

  const tmpStore = createStore({ userDataDir: tmpDir, logger: silentLogger });
  const removed = await tmpStore.cleanupStaleTemps();
  check.check('只清掉一天前的自家临时文件', removed === 1, `removed=${removed}`);
  check.check('旧临时文件已删除', !fs.existsSync(stale));
  check.check('一天内的临时文件保留（可能是别的实例正在写）', fs.existsSync(fresh));
  check.check('不是自家命名的文件不动', fs.existsSync(foreign));

  process.exit(check.summary() > 0 ? 1 : 0);
})();
