'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { promisify } = require('util');
// dHash 算法本体的唯一定义处：与渲染层共用，避免同一算法两份实现互相漂移
const { dHashFromBGRA, HASH_WIDTH, HASH_HEIGHT } = require('../lib/dhash.cjs');
// 内容指纹：与 data-assets 的 compute-file-ids 共用同一份实现
const { computeFileFingerprintWithSample } = require('../lib/fingerprint.cjs');
// EXIF / 图片尺寸解析：纯 Buffer 逻辑，单独维护（改字段解析不必翻整条管线）
const {
  parseExifBuffer,
  readImageSize,
  hasExifMarker,
  hasExifContent,
} = require('./media/exif.cjs');
// HEIC 转码在 worker 线程里执行：libheif 是同步 WASM，留在主线程会卡住整个应用
const { createHeicConverter } = require('../lib/heic-converter.cjs');
// 图片尺寸缓存：同一文件只解一次，重启不必重新解码（详见 media/size-cache.cjs）
const { createSizeCache } = require('./media/size-cache.cjs');
// EXIF / 拍摄时间的派生缓存：与尺寸缓存同一套键与失效规则（见 media/derived-cache.cjs）
const { createDerivedCache } = require('./media/derived-cache.cjs');
// 整图预览的编码口径（最长边上限 + 质量）与缓存代际规则，见 media/full-preview.cjs
const {
  encodeFullPreview,
  fullPreviewCachePrefix,
  isLegacyFullPreviewName,
  FULL_PREVIEW_MAX_EDGE,
  FULL_PREVIEW_PREFIXES,
} = require('./media/full-preview.cjs');
// .livp 实况照片包：主图与实况视频按条目偏移从原包里读，不解压落盘
const livp = require('./livp.cjs');
// 音频标签与封面：手写零依赖解析，只取曲名 / 艺术家 / 专辑 / 封面 / 时长
const { readAudioTags } = require('./media/audio-tags.cjs');

const readFile = promisify(fs.readFile);
const writeFile = promisify(fs.writeFile);
const unlink = promisify(fs.unlink);
const readdir = promisify(fs.readdir);
const stat = promisify(fs.stat);

/**
 * 缩略图缓存的两类内容，淘汰预算分开算。
 *
 * - `thumb`：卡片用的小图（几十 KB），可随时重建，是缓存的主力；
 * - `full`：HEIC / .livp 转出来的**整图预览**（平均 2.6 MB，实测最大一类），
 *   生成最贵（libheif 软解以秒计），但同样可重建。
 *
 * 分开预算的理由：一个 6 MB 的整图预览和一个 45 KB 的缩略图在「文件数」口径下
 * 权重完全相同 —— 实测 15,905 个文件没超任何数量上限，却占了 7.8 GB，
 * 其中 7.2 GB 是整图预览。数量不是资源，字节才是。
 *
 * 前缀表与「旧代际判定」放在 `media/full-preview.cjs`：代际版本在那里，
 * 这里只消费，避免两处各写一份 `v2`。
 */

/** 该缓存文件名属于哪一类（整图预览 / 普通缩略图） */
function thumbEntryKind(name) {
  return FULL_PREVIEW_PREFIXES.some((prefix) => name.startsWith(prefix)) ? 'full' : 'thumb';
}

/**
 * 纯函数：按最后访问时间挑出要淘汰的文件名，直到剩余体积不超过预算。
 *
 * 放在 createMediaPipeline 外面，才能被主进程测试直接喂数据。
 * `keepBytes` 为 0 时全删；空列表返回空。输入数组不被修改。
 */
function chooseThumbPruneTargets(items, keepBytes) {
  const sorted = [...items].sort((a, b) => a.accessedAt - b.accessedAt);
  let total = sorted.reduce((sum, item) => sum + (item.size || 0), 0);
  const removed = [];
  for (const item of sorted) {
    if (total <= keepBytes) break;
    removed.push(item.name);
    total -= item.size || 0;
  }
  return removed;
}

function createMediaPipeline({
  userDataDir,
  nativeImage,
  logger,
  authorizeRoot,
  isPathAuthorized,
  UNAUTHORIZED_ERROR,
}) {
  // ---------------------------------------------------------------------------
  // 并发控制：所有磁盘/解码密集型任务都必须限流，避免 EMFILE 与内存尖峰
  // ---------------------------------------------------------------------------
  function createLimiter(concurrency) {
    let active = 0;
    const queue = [];

    const pump = () => {
      while (active < concurrency && queue.length > 0) {
        const job = queue.shift();
        active += 1;
        Promise.resolve()
          .then(job.task)
          .then(job.resolve, job.reject)
          .finally(() => {
            active -= 1;
            pump();
          });
      }
    };

    return (task) =>
      new Promise((resolve, reject) => {
        queue.push({ task, resolve, reject });
        pump();
      });
  }

  const thumbLimiter = createLimiter(8);
  const metaLimiter = createLimiter(8);
  // 导入准备同时读指纹（64 KB）与元数据；与缩略图错开，避免争抢磁盘队列
  const prepareLimiter = createLimiter(8);
  // HEIC 解码非常吃 CPU 与内存，必须严格限制并发
  const heicLimiter = createLimiter(2);
  const hashLimiter = createLimiter(4);
  const statLimiter = createLimiter(16);

  // 兜底转码器：正常显示走渲染层 WebCodecs 硬解，只有它不可用时才会落到这里
  const heicConverter = createHeicConverter({ logger });

  const AUDIO_EXTENSIONS = new Set([
    '.mp3',
    '.m4a',
    '.m4b',
    '.aac',
    '.wav',
    '.flac',
    '.aiff',
    '.aif',
    '.ogg',
    '.oga',
    '.opus',
    '.wma',
    '.ape',
    '.amr',
    '.mka',
  ]);

  const IMAGE_EXTENSIONS = new Set([
    '.jpg',
    '.jpeg',
    '.png',
    '.gif',
    '.webp',
    '.svg',
    '.heic',
    '.heif',
    '.avif',
    '.bmp',
    '.tif',
    '.tiff',
    // 实况照片包（内部是 HEIC/JPEG + MOV），按图片入口导入，显示与播放见 livp.cjs
    '.livp',
  ]);

  // 常见视频容器。Chromium 原生可解码的主要是 mp4/m4v/mov(H.264)/webm/ogv，
  // 其余格式仍可导入与整理（重命名 / 删除 / 在访达中显示），能否播放取决于内置编解码器。
  const VIDEO_EXTENSIONS = new Set([
    '.mp4',
    '.m4v',
    '.mov',
    '.webm',
    '.ogv',
    '.ogg',
    '.mkv',
    '.avi',
    '.wmv',
    '.flv',
    '.3gp',
    '.3g2',
    '.mpeg',
    '.mpg',
    '.m2ts',
    '.mts',
    '.ts',
    '.asf',
    '.rm',
    '.rmvb',
    '.vob',
    '.f4v',
    '.divx',
    '.dv',
    '.mxf',
  ]);

  const MAX_SCAN_DEPTH = 12;
  /**
   * 磁盘缓存的**字节**预算（不再是文件数）。
   *
   * 口径：普通缩略图 1 GiB、整图预览 1.5 GiB，合计上限 2.5 GiB。
   * 旧口径是 20000 个文件 —— 15,905 个文件就能占 7.8 GB，而清理从未触发。
   * 超出预算时砍到 80%（留出滞回，避免每次写入都清一遍）。
   */
  const THUMB_BUDGET_BYTES = 1024 * 1024 * 1024;
  const FULL_PREVIEW_BUDGET_BYTES = 1536 * 1024 * 1024;
  const PRUNE_TARGET_RATIO = 0.8;
  /** 缓存条目太少时不做全目录 stat：几十个文件的清理没有意义，只会白读盘 */
  const PRUNE_MIN_ENTRIES = 200;

  /**
   * 图片尺寸缓存落在 userData 根下，由一个独立的 JSON 文件承载 ——
   * 不并进 config.json：那是「用户配置 + 标注资产」，写它会轮转 .bak、影响恢复链路，
   * 而尺寸是可以随时重建的派生数据，不该混进去。
   */
  const sizeCache = createSizeCache({
    filePath: path.join(userDataDir, 'metadata-size-cache.json'),
    logger,
  });

  /**
   * EXIF 派生缓存（拍摄时间 / 机型 / GPS / 方向）。
   *
   * 尺寸缓存只省掉「解码取宽高」，不省那 512KB 文件头读取；
   * 而 1.4 万张照片每次启动都重读一遍 EXIF 就是约 7 GB 的读盘。
   * 键与失效规则同尺寸缓存（路径 + 体积 + mtime），文件一改就失效。
   *
   * 它只存**展示需要的摘要**，不是原始 EXIF 字节；也不参与身份判定。
   */
  const exifCache = createDerivedCache({
    filePath: path.join(userDataDir, 'metadata-exif.json'),
    logger,
    version: 1,
    isValidValue: (value) => Boolean(value) && typeof value === 'object' && !Array.isArray(value),
  });

  /**
   * 感知指纹（dHash）的派生缓存。
   *
   * 生成缩略图时图片已经被解码过一次，顺手缩到 9x8 再算一次哈希几乎免费；
   * 而重复检测若拿不到它，就要把同一张图重新解码一遍。键同尺寸缓存
   * （路径 + 体积 + mtime），所以换文件自然失效；它只是缓存，不参与身份判定。
   */
  const hashMemo = createDerivedCache({
    filePath: path.join(userDataDir, 'metadata-hash.json'),
    logger,
    version: 1,
    isValidValue: (value) => typeof value === 'string' && /^[0-9a-f]{16}$/i.test(value),
  });

  /**
   * 两套键，各管一层缓存：
   * - `hashKeyOf` 与渲染层 `hashKeyOf` 完全一致（路径 + 体积 + 修改时间），用于进程内 LRU；
   * - `hashMemoKeyOf` 走派生缓存的 sha1 前缀，用于可跨会话复用的磁盘载体。
   * 磁盘上不放原始路径，因此两者不能混用。
   */
  const hashKeyOf = (filePath, stats) => `${filePath}|${stats.size}|${Math.floor(stats.mtimeMs)}`;
  const hashMemoKeyOf = (filePath, stats) => hashMemo.keyOf(filePath, stats);

  /**
   * 缩略图渲染管线版本。
   * 改变像素处理方式（例如 EXIF 方向校正、缩放算法）时必须自增：
   * 旧版本的落盘缓存 key 不再匹配，会被自然淘汰并按需重新生成。
   */
  const THUMB_RENDER_VERSION = 2;

  const isHeicFile = (filePath) => {
    const ext = path.extname(filePath).toLowerCase();
    return ext === '.heic' || ext === '.heif';
  };

  const isVideoFile = (filePath) => VIDEO_EXTENSIONS.has(path.extname(filePath).toLowerCase());
  const isAudioFile = (filePath) => AUDIO_EXTENSIONS.has(path.extname(filePath).toLowerCase());
  const isMediaFile = (filePath) => {
    const ext = path.extname(filePath).toLowerCase();
    return IMAGE_EXTENSIONS.has(ext) || VIDEO_EXTENSIONS.has(ext) || AUDIO_EXTENSIONS.has(ext);
  };

  const VIDEO_MIME_TYPES = {
    '.mp4': 'video/mp4',
    '.m4v': 'video/x-m4v',
    '.mov': 'video/quicktime',
    '.webm': 'video/webm',
    '.ogv': 'video/ogg',
    '.ogg': 'video/ogg',
    '.mkv': 'video/x-matroska',
    '.avi': 'video/x-msvideo',
    '.wmv': 'video/x-ms-wmv',
    '.flv': 'video/x-flv',
    '.3gp': 'video/3gpp',
    '.3g2': 'video/3gpp2',
    '.mpeg': 'video/mpeg',
    '.mpg': 'video/mpeg',
    '.m2ts': 'video/mp2t',
    '.mts': 'video/mp2t',
    '.ts': 'video/mp2t',
    '.asf': 'video/x-ms-asf',
    '.vob': 'video/dvd',
    '.f4v': 'video/x-f4v',
    '.mxf': 'application/mxf',
  };

  const AUDIO_MIME_TYPES = {
    '.mp3': 'audio/mpeg',
    '.m4a': 'audio/mp4',
    '.m4b': 'audio/mp4',
    '.aac': 'audio/aac',
    '.wav': 'audio/wav',
    '.flac': 'audio/flac',
    '.aiff': 'audio/aiff',
    '.aif': 'audio/aiff',
    '.ogg': 'audio/ogg',
    '.oga': 'audio/ogg',
    '.opus': 'audio/ogg',
    '.wma': 'audio/x-ms-wma',
    '.ape': 'audio/x-ape',
    '.amr': 'audio/amr',
    '.mka': 'audio/x-matroska',
  };

  const mimeTypeFor = (filePath) => {
    const ext = path.extname(filePath).toLowerCase();
    if (VIDEO_MIME_TYPES[ext]) return VIDEO_MIME_TYPES[ext];
    if (AUDIO_MIME_TYPES[ext]) return AUDIO_MIME_TYPES[ext];
    switch (ext) {
      case '.jpg':
      case '.jpeg':
        return 'image/jpeg';
      case '.png':
        return 'image/png';
      case '.gif':
        return 'image/gif';
      case '.webp':
        return 'image/webp';
      case '.svg':
        return 'image/svg+xml';
      case '.avif':
        return 'image/avif';
      case '.bmp':
        return 'image/bmp';
      case '.tif':
      case '.tiff':
        return 'image/tiff';
      case '.heic':
      case '.heif':
        return 'image/heic';
      // pm://file 对 .livp 会先取出包内主图并转成 JPEG，因此对外按 JPEG 提供
      case '.livp':
        return 'image/jpeg';
      default:
        return 'application/octet-stream';
    }
  };

  // ---------------------------------------------------------------------------
  // 缩略图：生成一次后落到 userData/thumbnails，之后命中即返回，重启后仍可复用
  // ---------------------------------------------------------------------------
  let thumbDir = null;

  function getThumbDir() {
    if (!thumbDir) {
      thumbDir = path.join(userDataDir, 'thumbnails');
      fs.mkdirSync(thumbDir, { recursive: true });
    }
    return thumbDir;
  }

  // 注意：必须使用 pm://<host>/... 形式。
  // pm:///thumb/x 这类「空 host」写法会被 Chromium 折叠成 host=thumb，导致路径解析错位。
  const thumbUrlForKey = (key) => `pm://local/thumb/${key}.jpg`;

  /**
   * 缩略图的显式访问索引。
   *
   * 旧实现按 atime 淘汰，但 macOS 默认以 noatime 挂载，atime 基本不随读取更新 ——
   * 所谓 LRU 实际退化成「按生成时间 FIFO」，会删掉最常看的那批。
   * 现在 pm:// 每次吐出缩略图时记一次访问，淘汰排序以它为准；
   * 索引里没有的旧文件用 mtime 兜底（最坏仍是 FIFO，但至少不再误称 LRU）。
   */
  const thumbAccess = new Map();

  function noteThumbAccess(key) {
    if (typeof key === 'string' && key) thumbAccess.set(key, Date.now());
  }

  /**
   * 缓存体积的估算值。
   *
   * 每次写入按 buffer 长度累加，淘汰后按实际剩余重算；启动时是 0，由启动那次
   * 清理（`app.on('ready')` 里调用）扫出真实值。它只用来决定「要不要做全目录 stat」，
   * 不是权威数字 —— 权威数字永远来自 stat。
   */
  let thumbBytesTotal = 0;

  /** 是否值得做一次全目录 stat 清理（避免每 500 次写入就 stat 上万个文件） */
  function thumbCacheOverBudget() {
    return thumbBytesTotal > THUMB_BUDGET_BYTES + FULL_PREVIEW_BUDGET_BYTES;
  }

  /**
   * 按字节预算清理磁盘缓存。
   *
   * 两个结构性修正（2026-12 审查 2.2）：
   * 1. 淘汰口径从「文件数」改成「字节」—— 数量永远不超限、字节早已爆炸是旧实现的死穴；
   * 2. 整图预览（`full-*` / `livp-*`）单独预算 —— 它平均 2.6 MB，混在缩略图里
   *    会把几十 KB 的小图按同一权重挤出去，而它自己才是占用大头。
   */
  async function pruneThumbCache({ force = false } = {}) {
    try {
      const dir = getThumbDir();
      const entries = await readdir(dir);

      /**
       * 先清旧代际的整图预览。
       *
       * 档位升级后这些文件的键已经不再被查找，等于永远不会命中的死数据；
       * 但它们和当前代际的文件混在同一个目录里，旧的淘汰逻辑只会按预算砍，
       * 砍不到时（例如总量刚好在预算内）就永久留着。这里按文件名判定，
       * 不需要 stat，因此可以放在预算短路之前 —— 每次启动与每次定时清理都顺手做掉。
       */
      const legacyNames = entries.filter(isLegacyFullPreviewName);
      if (legacyNames.length > 0) {
        await Promise.all(legacyNames.map((name) => unlink(path.join(dir, name)).catch(() => {})));
        logger.info?.(`[thumb] 清理 ${legacyNames.length} 个旧档位预览缓存，后续按需重建`);
      }

      if (!force && !thumbCacheOverBudget()) return;
      const legacySet = new Set(legacyNames);
      const current =
        legacyNames.length > 0 ? entries.filter((name) => !legacySet.has(name)) : entries;
      if (current.length < PRUNE_MIN_ENTRIES) return;
      const withStat = await Promise.all(
        current.map((name) =>
          statLimiter(async () => {
            try {
              const key = name.endsWith('.jpg') ? name.slice(0, -4) : name;
              const s = await stat(path.join(dir, name));
              return {
                name,
                key,
                size: s.size,
                accessedAt: thumbAccess.get(key) ?? s.mtimeMs,
                kind: thumbEntryKind(name),
              };
            } catch {
              return null;
            }
          })
        )
      );
      const existing = withStat.filter(Boolean);

      const buckets = [
        { kind: 'full', budget: FULL_PREVIEW_BUDGET_BYTES },
        { kind: 'thumb', budget: THUMB_BUDGET_BYTES },
      ];
      const toDelete = [];
      for (const { kind, budget } of buckets) {
        const items = existing.filter((item) => item.kind === kind);
        const total = items.reduce((sum, item) => sum + item.size, 0);
        if (total <= budget) continue;
        // 砍到预算的 80%：留出滞回，避免刚清完又被下一次写入顶到预算线上
        toDelete.push(...chooseThumbPruneTargets(items, Math.floor(budget * PRUNE_TARGET_RATIO)));
      }

      // 体积估算以「扫出来的真实值」为准：这也是启动时把旧实现留下的 7.8 GB 拉回来的地方
      thumbBytesTotal = existing.reduce((sum, item) => sum + item.size, 0);
      if (toDelete.length === 0) return;

      const deleting = new Set(toDelete);
      let freedBytes = 0;
      for (const item of existing) {
        if (!deleting.has(item.name)) continue;
        freedBytes += item.size;
        thumbAccess.delete(item.key);
      }
      await Promise.all(toDelete.map((name) => unlink(path.join(dir, name)).catch(() => {})));
      thumbBytesTotal = Math.max(0, thumbBytesTotal - freedBytes);
      logger.info?.(
        `[thumb] 按字节预算清理 ${toDelete.length} 个缓存文件，释放 ${Math.round(freedBytes / (1024 * 1024))} MB`
      );
    } catch (error) {
      logger.warn('Failed to prune thumbnail cache:', error.message);
    }
  }

  /**
   * 把全尺寸转码结果压到预览上限（只缩小，不放大）。
   * 解码失败的图原样返回：宁可留着大文件，也不要让预览变成空白。
   */
  function shrinkFullPreview(buffer) {
    try {
      const image = nativeImage.createFromBuffer(buffer);
      if (!image || image.isEmpty()) return buffer;
      const { width, height } = image.getSize();
      if (Math.max(width || 0, height || 0) <= FULL_PREVIEW_MAX_EDGE) return buffer;
      return encodeFullPreview(image);
    } catch {
      return buffer;
    }
  }

  /**
   * 读取 HEIC/HEIF 并转成 JPEG，转换结果落盘缓存。
   * HEIC 解码成本极高，没有缓存时每次打开大图都要重新转一次。
   */
  async function readHeicAsJpeg(filePath) {
    const stats = await stat(filePath);
    const key = `${fullPreviewCachePrefix('full')}-${crypto
      .createHash('sha1')
      .update(`${filePath}|${stats.size}|${Math.floor(stats.mtimeMs)}`)
      .digest('hex')}`;
    const cachePath = path.join(getThumbDir(), `${key}.jpg`);

    const readCache = async () => {
      try {
        return await readFile(cachePath);
      } catch {
        return null;
      }
    };

    const cached = await readCache();
    if (cached) {
      // 整图预览走 pm://file，不经过 pm://thumb 的访问记账；不在这里补一笔，
      // 淘汰时只能拿 mtime 兜底 —— 常看的大图会被当成「最久未访问」删掉。
      noteThumbAccess(key);
      return cached;
    }

    return heicLimiter(async () => {
      // 排队期间可能已被其它任务转换完成
      const hit = await readCache();
      if (hit) {
        noteThumbAccess(key);
        return hit;
      }

      const raw = await readFile(filePath);
      // 走 worker 线程：同步 WASM 留在主线程会把 IPC 与窗口消息一起卡住
      const converted = await heicConverter.convert(raw);
      // 预览只按显示上限转码：原分辨率会让磁盘与渲染进程内存同时失控
      const buffer = shrinkFullPreview(converted);
      await writeFile(cachePath, buffer);
      thumbBytesTotal += buffer.length;
      noteThumbAccess(key);
      return buffer;
    });
  }

  /**
   * 读取 `.livp` 包内主图并转成 JPEG，转换结果落盘缓存。
   *
   * 与 `readHeicAsJpeg` 分开是因为数据来源不同：HEIC 直接是文件本身，
   * 而 .livp 要先按中央目录找到主图条目、再按偏移取字节。缓存 key 同样带上
   * 体积与 mtime，包被替换后旧缓存自然失效。
   */
  async function readLivpAsJpeg(filePath) {
    const stats = await stat(filePath);
    const key = `${fullPreviewCachePrefix('livp')}-${crypto
      .createHash('sha1')
      .update(`${filePath}|${stats.size}|${Math.floor(stats.mtimeMs)}`)
      .digest('hex')}`;
    const cachePath = path.join(getThumbDir(), `${key}.jpg`);

    const readCache = async () => {
      try {
        return await readFile(cachePath);
      } catch {
        return null;
      }
    };

    const cached = await readCache();
    if (cached) {
      noteThumbAccess(key);
      return cached;
    }

    return heicLimiter(async () => {
      const hit = await readCache();
      if (hit) {
        noteThumbAccess(key);
        return hit;
      }

      const extracted = await livp.readImageBuffer(filePath);
      if (!extracted) throw new Error(`未能读取 .livp 主图: ${filePath}`);

      const entryExt = path.extname(extracted.entry.name).toLowerCase();
      let buffer;
      if (entryExt === '.heic' || entryExt === '.heif') {
        // 包内是 HEIC：复用同一条 worker 线程软解链路
        buffer = shrinkFullPreview(await heicConverter.convert(extracted.buffer));
      } else {
        // 少数包内是 JPEG / PNG：交给 nativeImage 归一成 JPEG
        const image = nativeImage.createFromBuffer(extracted.buffer);
        if (image.isEmpty()) throw new Error(`.livp 主图无法解码: ${filePath}`);
        buffer = encodeFullPreview(image);
      }
      await writeFile(cachePath, buffer);
      thumbBytesTotal += buffer.length;
      noteThumbAccess(key);
      return buffer;
    });
  }

  /**
   * 读取 EXIF 原始方向值（1~8）。
   *
   * 只读文件头部（EXIF 集中在开头），解析失败 / 无标记时返回 1（正常）。
   * HEIC 直接返回 1：libheif 解码时已经应用了 irot/imir 旋转，再按 EXIF 转一次会转错。
   *
   * 先查 EXIF 派生缓存：元数据补齐通常已经解析过同一个文件头，
   * 再次读 128 KB 只为拿一个 1~8 的整数是纯浪费。缓存未命中时按
   * `路径 + 体积 + mtime` 记在内存里，同一文件的不同缩略图档位（320/640/1024）
   * 不会各自重读一遍。
   */
  async function readExifOrientation(filePath, stats, cacheKey) {
    if (isHeicFile(filePath)) return 1;

    if (cacheKey) {
      const cachedMeta = exifCache.get(cacheKey);
      if (cachedMeta) {
        const value = Number(cachedMeta.orientationValue);
        return value >= 1 && value <= 8 ? value : 1;
      }
      const memo = orientationMemo.get(cacheKey);
      if (memo !== undefined) return memo;
    }

    let value = 1;
    try {
      const handle = await fs.promises.open(filePath, 'r');
      try {
        const fileStats = stats ?? (await handle.stat());
        const chunk = Buffer.alloc(Math.min(128 * 1024, fileStats.size));
        await handle.read(chunk, 0, chunk.length, 0);
        // 惰性加载：exifreader 体积不小，只在真的解析 EXIF 时才拉起来
        const ExifReader = require('exifreader');
        const tags = ExifReader.load(chunk) || {};
        const parsed = Number(tags.Orientation?.value);
        if (parsed >= 1 && parsed <= 8) value = parsed;
      } finally {
        await handle.close();
      }
    } catch {
      value = 1;
    }

    if (cacheKey) rememberOrientation(cacheKey, value);
    return value;
  }

  /**
   * 方向的内存备忘录（有上限，按写入顺序淘汰最旧的）。
   *
   * 它只存 1~8 的整数，一条不到 100 字节；不落盘是因为 EXIF 派生缓存已经覆盖
   * 跨会话复用，这里解决的是「同一会话内三个档位各读一次」。
   */
  const orientationMemo = new Map();
  const ORIENTATION_MEMO_LIMIT = 20000;

  function rememberOrientation(cacheKey, value) {
    orientationMemo.set(cacheKey, value);
    if (orientationMemo.size <= ORIENTATION_MEMO_LIMIT) return;
    const drop = orientationMemo.size - Math.floor(ORIENTATION_MEMO_LIMIT * 0.7);
    let removed = 0;
    for (const key of orientationMemo.keys()) {
      if (removed >= drop) break;
      orientationMemo.delete(key);
      removed += 1;
    }
  }

  /**
   * 把 EXIF 方向「烙」进像素。
   *
   * nativeImage 不提供旋转 API，且 toJPEG() 会丢弃 EXIF —— 若不在这里纠正，
   * 竖拍人像在网格里就会横过来（右侧大图走原文件、由 Chromium 套用 EXIF，所以是正的，
   * 两者会明显不一致）。这里按 EXIF 标准把 BGRA 位图重排到正确朝向。
   *
   * 方向语义（sx/sy 为源坐标，width/height 为旋转前的尺寸）：
   *   1 正常  2 水平镜像  3 旋转 180°  4 垂直镜像
   *   5 转置   6 顺时针 90°  7 反转置  8 逆时针 90°
   * 5~8 需要交换输出宽高。
   */
  function applyExifOrientation(image, orientation) {
    if (!orientation || orientation < 2 || orientation > 8) return image;

    const { width, height } = image.getSize();
    if (!width || !height) return image;

    let bitmap;
    try {
      bitmap = image.toBitmap();
    } catch {
      return image;
    }
    if (!bitmap || bitmap.length < width * height * 4) return image;

    const swapped = orientation >= 5;
    const outWidth = swapped ? height : width;
    const outHeight = swapped ? width : height;
    const out = Buffer.allocUnsafe(width * height * 4);

    for (let y = 0; y < outHeight; y += 1) {
      const outRow = y * outWidth;
      for (let x = 0; x < outWidth; x += 1) {
        let sx;
        let sy;
        switch (orientation) {
          case 2:
            sx = width - 1 - x;
            sy = y;
            break;
          case 3:
            sx = width - 1 - x;
            sy = height - 1 - y;
            break;
          case 4:
            sx = x;
            sy = height - 1 - y;
            break;
          case 5:
            sx = y;
            sy = x;
            break;
          case 6:
            sx = y;
            sy = height - 1 - x;
            break;
          case 7:
            sx = width - 1 - y;
            sy = height - 1 - x;
            break;
          case 8:
            sx = width - 1 - y;
            sy = x;
            break;
          default:
            sx = x;
            sy = y;
            break;
        }
        const src = (sy * width + sx) * 4;
        const dst = (outRow + x) * 4;
        out[dst] = bitmap[src];
        out[dst + 1] = bitmap[src + 1];
        out[dst + 2] = bitmap[src + 2];
        out[dst + 3] = bitmap[src + 3];
      }
    }

    try {
      const rotated = nativeImage.createFromBitmap(out, { width: outWidth, height: outHeight });
      return rotated.isEmpty() ? image : rotated;
    } catch {
      // 平台位图格式不兼容时退回原图：宁可方向不对，也不要整张缩略图丢失
      return image;
    }
  }

  /** 已解码的图缩到 9x8 算 dHash；失败只返回 null（不影响缩略图本身） */
  function hashDecodedImage(image) {
    try {
      const small = image.resize({ width: HASH_WIDTH, height: HASH_HEIGHT, quality: 'good' });
      return dHashFromBitmap(small.toBitmap(), HASH_WIDTH, HASH_HEIGHT);
    } catch {
      return null;
    }
  }

  /**
   * 生成缩略图，并顺手算出感知哈希。
   *
   * 返回 `{ buffer, hash }`：图片已经解码过一次，再缩到 9x8 是零成本；
   * 重复检测随后就能直接命中，不必把同一张图重新解码。
   * 哈希基于**方向校正后**的像素，与渲染层解码缩略图得到的哈希同一口径。
   */
  /**
   * 音频内嵌封面 → 缩略图 JPEG。
   *
   * 标签里的封面常见是 1000px 以上的 PNG / JPEG，原样落盘会迅速吃掉缩略图预算
   * （实测一张 1400×1400 的 PNG 封面就有 2 MB，比图片缩略图大两个数量级）。
   * 因此与图片缩略图同一口径：先缩到目标档位，再统一编码成 JPEG。
   */
  async function buildAudioCoverBuffer(filePath, maxSize) {
    const tags = await readAudioTags(filePath);
    const data = tags.cover && tags.cover.data;
    if (!data || data.length === 0) return null;
    const image = nativeImage.createFromBuffer(data);
    if (image.isEmpty()) return null;
    const { width, height } = image.getSize();
    if (!width || !height) return null;
    const scale = Math.min(1, maxSize / Math.max(width, height));
    const resized =
      scale < 1
        ? image.resize({
            width: Math.max(1, Math.round(width * scale)),
            height: Math.max(1, Math.round(height * scale)),
            quality: 'good',
          })
        : image;
    return resized.toJPEG(82);
  }

  async function buildThumbBuffer(filePath, maxSize, stats) {
    let image = nativeImage.createFromPath(filePath);
    // 记录是否由 nativeImage 原生解码：只有这条路径才需要自行套用 EXIF 方向
    const nativelyDecoded = !image.isEmpty();

    // HEIC/HEIF 等 nativeImage 无法直接解码的格式，先转成 JPEG（带缓存）；
    // .livp 是压缩包，同样先从包内取出主图再转
    if (!nativelyDecoded && isHeicFile(filePath)) {
      image = nativeImage.createFromBuffer(await readHeicAsJpeg(filePath));
    } else if (!nativelyDecoded && livp.isLivpFile(filePath)) {
      image = nativeImage.createFromBuffer(await readLivpAsJpeg(filePath));
    }

    if (image.isEmpty()) {
      throw new Error(`Unsupported image: ${filePath}`);
    }

    const { width, height } = image.getSize();
    if (!width || !height) {
      throw new Error(`Invalid image size: ${filePath}`);
    }

    const ratio = Math.min(1, maxSize / Math.max(width, height));
    let resized =
      ratio < 1
        ? image.resize({
            width: Math.max(1, Math.round(width * ratio)),
            height: Math.max(1, Math.round(height * ratio)),
            quality: 'good',
          })
        : image;

    // 先缩放再旋转：位图小、代价低，且最长边与方向无关，缩放比例不受影响
    if (nativelyDecoded) {
      const cacheKey = stats ? exifCache.keyOf(filePath, stats) : null;
      resized = applyExifOrientation(resized, await readExifOrientation(filePath, stats, cacheKey));
    }

    return { buffer: resized.toJPEG(80), hash: hashDecodedImage(resized) };
  }

  /** 缩略图缓存的 key（与 ensureThumbnail / 感知哈希复用同一套命名） */
  function thumbCacheKey(filePath, stats, maxSize) {
    return crypto
      .createHash('sha1')
      .update(
        `${THUMB_RENDER_VERSION}|${filePath}|${stats.size}|${Math.floor(stats.mtimeMs)}|${maxSize}`
      )
      .digest('hex');
  }

  /**
   * 已落盘的缩略图 key 集合。
   * 感知哈希优先复用这些小图，避免为检测重复项再解码一次整张原图；
   * 也用于 HEIC 这类解码成本极高的格式。
   */
  const thumbKeySet = new Set();
  /** key 集合是否已完整加载：就绪后「不在集合里」等同于「磁盘上没有」，不必再逐档 access */
  let thumbKeysReady = false;
  const THUMB_SIZE_STEPS = [320, 640, 1024];
  /**
   * key 集合的上限。它只是「某个 key 是否已落盘」的索引，
   * 每个 key 约 40 字节，但长会话里反复切换缩略图尺寸会让它单调增长，必须封顶。
   */
  const THUMB_KEY_LIMIT = 150000;

  async function loadThumbKeys() {
    thumbKeysReady = false;
    try {
      const entries = await readdir(getThumbDir());
      // 按磁盘实际内容重建：清理缓存后旧 key 必须消失，否则会返回已被删除的缩略图地址
      thumbKeySet.clear();
      for (const name of entries) {
        if (name.endsWith('.jpg')) thumbKeySet.add(name.slice(0, -4));
      }
    } catch {
      /* 目录不可读时退化为不使用缩略图 */
    } finally {
      thumbKeysReady = true;
    }
  }

  /** 记录一个已落盘的 key；超过上限时按磁盘实际内容重建（而不是无上限增长） */
  function rememberThumbKey(key) {
    thumbKeySet.add(key);
    if (thumbKeySet.size <= THUMB_KEY_LIMIT) return;
    thumbKeySet.clear();
    loadThumbKeys().catch(() => {});
  }

  async function ensureThumbnail(filePath, maxSize = 320) {
    const stats = await stat(filePath);
    const key = thumbCacheKey(filePath, stats, maxSize);
    const outPath = path.join(getThumbDir(), `${key}.jpg`);

    const exists = async () => {
      try {
        await fs.promises.access(outPath, fs.constants.R_OK);
        return true;
      } catch {
        return false;
      }
    };

    if (await exists()) {
      rememberThumbKey(key);
      return thumbUrlForKey(key);
    }

    // 视频无法用 nativeImage 解码：由渲染进程用 <video> 抓首帧后调用 cache-thumbnail 回写。
    // 这里返回 null 表示「尚未缓存，请渲染进程生成」。
    if (isVideoFile(filePath)) return null;

    // 音频没有画面可抓：封面来自标签里的嵌图。取不到就返回 null，
    // 由卡片回退成音频图标 —— 不要为没有封面的歌生成一张空白 JPEG 占缓存。
    if (isAudioFile(filePath)) {
      return thumbLimiter(async () => {
        if (await exists()) {
          rememberThumbKey(key);
          return thumbUrlForKey(key);
        }
        const cover = await buildAudioCoverBuffer(filePath, maxSize);
        if (!cover) return null;
        await writeFile(outPath, cover);
        thumbBytesTotal += cover.length;
        rememberThumbKey(key);
        noteThumbWrite();
        return thumbUrlForKey(key);
      });
    }

    return thumbLimiter(async () => {
      // 排队期间可能已被其它任务生成
      if (await exists()) {
        rememberThumbKey(key);
        return thumbUrlForKey(key);
      }
      const built = await buildThumbBuffer(filePath, maxSize, stats);
      await writeFile(outPath, built.buffer);
      thumbBytesTotal += built.buffer.length;
      if (built.hash) {
        // 缩略图刚解过这张图：把哈希留在内存与派生缓存里，重复检测直接命中
        hashCacheSet(hashKeyOf(filePath, stats), built.hash);
        hashMemo.set(hashMemoKeyOf(filePath, stats), built.hash);
      }
      rememberThumbKey(key);
      noteThumbWrite();
      return thumbUrlForKey(key);
    });
  }

  /**
   * 磁盘缩略图目录的运行期清理。
   * 原先只在 app.on('ready') 时清理一次，长会话里连续导入多个大目录会让磁盘缓存只增不减；
   * 改为每写入一批就检查一次，且清理后重建 key 索引。
   */
  let thumbPruneTimer = null;
  let thumbWritesSincePrune = 0;
  const THUMB_WRITES_PER_PRUNE = 500;

  function scheduleThumbPrune() {
    if (thumbPruneTimer) return;
    thumbPruneTimer = setTimeout(async () => {
      thumbPruneTimer = null;
      await pruneThumbCache();
      await loadThumbKeys();
    }, 1500);
    thumbPruneTimer.unref?.();
  }

  function noteThumbWrite() {
    thumbWritesSincePrune += 1;
    if (thumbWritesSincePrune >= THUMB_WRITES_PER_PRUNE) {
      thumbWritesSincePrune = 0;
      scheduleThumbPrune();
    }
  }

  /**
   * 只查询缩略图是否已落盘，**不触发生成**。
   *
   * 渲染层用它区分「磁盘缓存命中」与「需要解码」：命中零成本；
   * 未命中时 HEIC 由渲染层 WebCodecs 硬解后回写，避免为了探测缓存
   * 反倒在主进程跑一次 libheif 软解。
   */
  async function peekThumbnail(filePath, maxSize = 320) {
    try {
      const stats = await stat(filePath);
      const key = thumbCacheKey(filePath, stats, maxSize);
      const outPath = path.join(getThumbDir(), `${key}.jpg`);
      await fs.promises.access(outPath, fs.constants.R_OK);
      rememberThumbKey(key);
      return thumbUrlForKey(key);
    } catch {
      return null;
    }
  }

  /**
   * 探测某张图「任意档位」是否已有缩略图，返回可直接 fetch 的 pm:// 地址。
   *
   * 与 `peekThumbnail` 的区别：只看不说（不生成），并把 stat 收敛为一次 —— 逐档探测
   * 若每档都 stat 一遍，万级库会白白多出几万次系统调用。档位从小到大取第一个命中的，
   * 读盘量最小。
   */
  async function peekAnyThumbnail(filePath) {
    try {
      const stats = await stat(filePath);

      // 集合已就绪：按档位从小到大算 key，命中即返回。
      // 这一步把每张图的「7 次 sha1 + 7 次 access」降到「1 次 sha1」——
      // 万级库上能省掉几万次系统调用，而它们只是为回答「缩略图在不在」。
      if (thumbKeysReady) {
        for (const size of THUMB_SIZE_STEPS) {
          const key = thumbCacheKey(filePath, stats, size);
          if (!thumbKeySet.has(key)) continue;
          rememberThumbKey(key);
          return thumbUrlForKey(key);
        }
        return null;
      }

      // 集合尚未就绪（刚启动 / 正在重建）：退回逐档探测，宁可慢也不误报
      const keys = THUMB_SIZE_STEPS.map((size) => thumbCacheKey(filePath, stats, size));
      const hits = await Promise.all(
        keys.map(async (key) => {
          try {
            await fs.promises.access(path.join(getThumbDir(), `${key}.jpg`), fs.constants.R_OK);
            return key;
          } catch {
            return null;
          }
        })
      );
      const key = hits.find(Boolean);
      if (!key) return null;
      rememberThumbKey(key);
      return thumbUrlForKey(key);
    } catch {
      return null;
    }
  }

  /**
   * 回写渲染进程抓取的视频首帧。
   * key 与 ensureThumbnail 完全一致，因此下一次打开图库会直接命中磁盘缓存。
   */
  async function cacheThumbnail(filePath, maxSize, base64) {
    const stats = await stat(filePath);
    const key = thumbCacheKey(filePath, stats, maxSize);
    const outPath = path.join(getThumbDir(), `${key}.jpg`);
    const data = Buffer.from(base64, 'base64');
    await writeFile(outPath, data);
    thumbBytesTotal += data.length;
    rememberThumbKey(key);
    noteThumbWrite();
    return thumbUrlForKey(key);
  }

  // ---------------------------------------------------------------------------
  // 目录扫描：主进程一次性完成递归，避免渲染进程多趟遍历；带真实路径去重防符号链接环
  // 支持按 scanId 取消：大型目录扫描到一半用户可以中断，避免白等
  // ---------------------------------------------------------------------------
  const activeScans = new Set();

  /**
   * 取消一次扫描。
   *
   * 语义是「把 scanId 从活跃集合里摘掉」：遍历循环、批次边界与每个 stat 任务
   * 都以它为准，因此取消在**任何阶段**都生效（不只是目录遍历阶段）。
   */
  function cancelScan(scanId) {
    if (typeof scanId === 'string' && scanId.length > 0) activeScans.delete(scanId);
  }

  /**
   * 每积累多少个 stat 任务就落地一批。
   *
   * 为什么必须分批：旧实现把整棵树的 stat 任务全部推进 `pending`，最后一次性
   * `Promise.all`。取消只在遍历循环里检查，**进入 Promise.all 之后发出的取消被完全忽略** ——
   * 3 万张的库上用户点取消要等全部 stat 跑完（16 并发，数秒到数十秒），
   * 期间界面只有「正在取消」。分批之后每个批次边界都是取消点。
   *
   * 取 256 而不是更小：批次太小会让 statLimiter 频繁空转（每批都要等队尾），
   * 太大会拉长「点了取消还要等多久」。256 个 stat 在 SSD 上是几十毫秒量级。
   */
  const SCAN_STAT_BATCH = 256;

  async function scanDirectory(rootPath, scanId) {
    const tracked = typeof scanId === 'string' && scanId.length > 0;
    if (tracked) activeScans.add(scanId);
    const isCancelled = () => tracked && !activeScans.has(scanId);

    const pending = [];
    const files = [];
    const visited = new Set();
    const stack = [{ dir: rootPath, depth: 0 }];
    // 无法读取的目录 / 文件不再静默吞掉，计数后随结果返回，
    // 渲染层据此区分「目录为空」与「部分内容无法读取」
    let failedDirs = 0;
    let failedFiles = 0;
    // 超过深度上限的目录过去直接 continue，照片「少了」但扫描报成功。
    // 现在计数并随结果返回，由界面明确说明「这些目录未扫描」。
    let skippedDeepDirs = 0;
    // 2026-12 审查 4.5：符号链接目录过去 `continue` 之后什么也不说。
    // `~/Pictures/Photos -> /Volumes/外置盘/Photos` 是常见用法，照片「消失」却零提示。
    // 仍然不跟随（防环），但必须计数，让界面能说清「N 个符号链接目录未跟随」。
    let skippedSymlinkDirs = 0;

    /** 把当前积压的 stat 任务落地；返回 false 表示期间被取消 */
    const flushPending = async () => {
      if (pending.length === 0) return !isCancelled();
      const batch = pending.splice(0, pending.length);
      const settled = await Promise.all(batch);
      for (const info of settled) {
        if (info) files.push(info);
      }
      return !isCancelled();
    };

    try {
      // 目录遍历本身是串行的：每层都要先 realpath 去重、再 readdir 才知道下一层。
      // 目录内的条目 stat 按批并发（见下方 pending），这里不必再并行。
      /* eslint-disable no-await-in-loop */
      while (stack.length > 0 && !isCancelled()) {
        const { dir, depth } = stack.pop();
        if (depth > MAX_SCAN_DEPTH) {
          skippedDeepDirs += 1;
          continue;
        }

        let realDir;
        try {
          realDir = await fs.promises.realpath(dir);
        } catch {
          failedDirs += 1;
          continue;
        }
        if (visited.has(realDir)) continue;
        visited.add(realDir);

        let entries;
        try {
          entries = await readdir(dir, { withFileTypes: true });
        } catch {
          failedDirs += 1;
          continue;
        }

        for (const entry of entries) {
          if (isCancelled()) break;
          if (entry.name.startsWith('.')) continue;
          const full = path.join(dir, entry.name);
          if (entry.isSymbolicLink()) {
            // 不跟随（防环 / 防把手滑的链接变成整盘扫描），但要分类计数：
            // 只有「目录链接」会让用户觉得照片少了，文件链接本来就不会被导入。
            // 这里多一次 stat 换一条可解释的提示 —— 符号链接在照片库里本就罕见。
            const linkedDir = await fs.promises
              .stat(full)
              .then((s) => s.isDirectory())
              .catch(() => false);
            if (linkedDir) skippedSymlinkDirs += 1;
            continue;
          }

          if (entry.isDirectory()) {
            stack.push({ dir: full, depth: depth + 1 });
            continue;
          }
          if (!entry.isFile()) continue;
          const entryExt = path.extname(entry.name).toLowerCase();
          if (!IMAGE_EXTENSIONS.has(entryExt) && !VIDEO_EXTENSIONS.has(entryExt)) continue;

          // stat 并发受控，避免一次性打开上万个文件句柄
          pending.push(
            statLimiter(async () => {
              // 排队期间可能已经取消：不再白跑一次 stat
              if (isCancelled()) return null;
              try {
                const s = await stat(full);
                return {
                  name: entry.name,
                  path: full,
                  size: s.size,
                  mtime: s.mtimeMs,
                  created: s.birthtimeMs || s.ctimeMs || 0,
                };
              } catch {
                failedFiles += 1;
                return null;
              }
            })
          );

          // 批次边界：落地并检查取消，而不是等整棵树遍历完
          if (pending.length >= SCAN_STAT_BATCH) {
            if (!(await flushPending())) break;
          }
        }
      }
      /* eslint-enable no-await-in-loop */

      // 最后不足一批的尾巴
      if (!(await flushPending())) return { files: [], cancelled: true };
      if (isCancelled()) return { files: [], cancelled: true };

      return {
        files,
        ...(failedDirs > 0 ? { failedDirs } : null),
        ...(failedFiles > 0 ? { failedFiles } : null),
        ...(skippedDeepDirs > 0 ? { skippedDeepDirs } : null),
        ...(skippedSymlinkDirs > 0 ? { skippedSymlinkDirs } : null),
      };
    } finally {
      if (tracked) activeScans.delete(scanId);
    }
  }

  // EXIF / 图片尺寸解析见 ./media/exif.cjs（纯 Buffer 逻辑，单独维护）

  /**
   * 读取尺寸 / EXIF / 拍摄时间。
   *
   * `preloaded` 用于导入准备链路：内容指纹已经读过文件头，这里直接复用，
   * 不再为同一个文件 stat + 读一遍 64 KB。省略时行为与原来完全一致。
   *
   * @param {{ stats?: import('fs').Stats, head?: Buffer }} [preloaded]
   */
  async function readMetadata(filePath, preloaded) {
    // .livp 是压缩包：元数据在包内主图上，按条目偏移取出后复用同一套解析
    if (livp.isLivpFile(filePath)) {
      let statistics = preloaded?.stats;
      if (!statistics) {
        try {
          statistics = await stat(filePath);
        } catch {
          return { dimensions: undefined, dateTaken: undefined, exif: undefined };
        }
      }

      const cacheKey = sizeCache.keyOf(filePath, statistics);
      let dimensions = sizeCache.get(cacheKey) || undefined;
      // EXIF 与尺寸分开缓存：缓存命中时连文件头都不用再读
      let meta = exifCache.get(cacheKey);

      if (!dimensions || !meta) {
        try {
          const extracted = await livp.readImageBuffer(filePath);
          if (extracted) {
            if (!dimensions) dimensions = readImageSize(extracted.buffer) || undefined;
            if (!meta) meta = parseExifBuffer(extracted.buffer);
          }
        } catch {
          /* 包损坏时退回下面的解码兜底 */
        }
      }

      if (!dimensions) {
        try {
          const image = nativeImage.createFromBuffer(await readLivpAsJpeg(filePath));
          dimensions = image.isEmpty() ? undefined : image.getSize();
        } catch {
          /* 忽略 */
        }
      }

      if (dimensions) sizeCache.set(cacheKey, dimensions);
      if (meta) exifCache.set(cacheKey, meta);
      return {
        dimensions,
        dateTaken: meta?.dateTaken,
        exif: meta?.exif,
      };
    }

    // 视频 / 音频都不做图片式元数据解析：nativeImage 解不了，还要白读一大块文件头。
    // 音频的时长由标签解析（audio-tags）与播放器分别提供，不走这条链路。
    if (isVideoFile(filePath) || isAudioFile(filePath)) {
      return { dimensions: undefined, dateTaken: undefined, exif: undefined };
    }

    let dimensions;
    /** 命中缓存时标记：缓存里已经是「显示尺寸」，不能按 EXIF 方向再换一次 */
    let dimensionsFromCache = false;
    // 缓存 key 要等 stat 拿到体积与修改时间才能拼，先占位
    let cacheKey = null;
    // EXIF 通常位于文件头部，先只读前 512KB；EXIF 段被读取窗口截断时再退回完整读取
    let meta = null;
    /** 命中 EXIF 缓存：即使摘要为空也不再退回完整读取（那是缓存的答案，不是解析失败） */
    let metaFromCache = false;
    /** 从预读头部解析出的摘要不完整：头部里有 EXIF 标记，但还没读出拍摄时间 */
    let metaIncompleteFromHead = false;

    /**
     * 先只 stat，再查缓存：尺寸与 EXIF 都命中时，这次调用连文件都不必打开。
     * 旧实现先 open 再查缓存，缓存只能省掉解析，省不掉那一次 open 与读盘 ——
     * 启动恢复一万多张照片时，缺的正是这一步。
     */
    let fileStats = preloaded?.stats ?? null;
    if (!fileStats) {
      try {
        fileStats = await stat(filePath);
      } catch {
        /* 读不到就按「无元数据」继续，下面的解码兜底同样会失败并返回空 */
      }
    }

    if (fileStats) {
      cacheKey = sizeCache.keyOf(filePath, fileStats);
      const cachedDimensions = sizeCache.get(cacheKey);
      if (cachedDimensions) {
        dimensions = cachedDimensions;
        dimensionsFromCache = true;
      }
      meta = exifCache.get(cacheKey);
      metaFromCache = Boolean(meta);
    }

    // 指纹链路已经读过的头部：先拿它解析。尺寸与摘要都解析出来时，
    // 下面的 512 KB 读取自然被跳过 —— 同一段文件头不会读第二遍。
    if (preloaded?.head && (!dimensions || !meta)) {
      if (!dimensions) dimensions = readImageSize(preloaded.head) || undefined;
      if (!meta) {
        meta = parseExifBuffer(preloaded.head);
        /**
         * 头部只有 64 KB：EXIF 段标记在、却还没读出拍摄时间，说明段落被截断了。
         * 这份「半份答案」既不能当成最终结果返回，也不能写进派生缓存 ——
         * 否则紧接着的 512 KB / 全文件回退会先命中自己刚缓存的不完整值，
         * 拍摄时间永远找不回来。
         */
        metaIncompleteFromHead = hasExifMarker(preloaded.head) && !meta.dateTaken;
      }
    }

    if (!dimensions || !meta || metaIncompleteFromHead) {
      try {
        const handle = await fs.promises.open(filePath, 'r');
        let chunk = null;
        try {
          const stats = fileStats ?? (await handle.stat());
          if (!cacheKey) cacheKey = sizeCache.keyOf(filePath, stats);
          chunk = Buffer.alloc(Math.min(512 * 1024, stats.size));
          await handle.read(chunk, 0, chunk.length, 0);
          if (!dimensions) dimensions = readImageSize(chunk) || undefined;
          if (!meta || metaIncompleteFromHead) {
            meta = parseExifBuffer(chunk);
            metaIncompleteFromHead = false;
          }
        } finally {
          await handle.close();
        }
        // 512KB 窗口里带 EXIF 标记却仍解析不出任何内容（EXIF 段比窗口更长）时退回完整读取；
        // 只看「标记存在」，没有 EXIF 的图（截图 / 导出图）不该为此读一遍全文件。
        // 缓存已给出答案就不再重读。
        if (!metaFromCache && chunk && hasExifMarker(chunk) && !hasExifContent(meta)) {
          const full = await readFile(filePath);
          if (!dimensions) dimensions = readImageSize(full) || undefined;
          meta = parseExifBuffer(full);
        }
      } catch {
        /* 忽略 */
      }
    }

    // 头部无法解析尺寸（HEIC / TIFF 等）时，才退回完整解码一次
    if (!dimensions) {
      try {
        const image = nativeImage.createFromPath(filePath);
        dimensions = image.isEmpty() ? undefined : image.getSize();
      } catch {
        /* 忽略 */
      }
    }

    // 竖拍照片的「文件存储宽高」与「用户实际看到的宽高」相差 90°。
    // 这里统一换算成显示尺寸：网格 / 时间线的卡片比例才能与已校正方向的缩略图对齐。
    // HEIC 不走这条：它的旋转由 irot 盒子给出，`readHeifSize` 里已经换算过。
    const orientation = Number(meta?.orientationValue);
    if (
      dimensions &&
      !dimensionsFromCache &&
      !isHeicFile(filePath) &&
      orientation >= 5 &&
      orientation <= 8
    ) {
      dimensions = { width: dimensions.height, height: dimensions.width };
    }

    // 只缓存换算成「显示尺寸」之后的值：网格与详情面板读到的必须是同一个数，
    // 否则同一条记录在缓存命中前后会给出两个不同的比例。
    if (dimensions && cacheKey) sizeCache.set(cacheKey, dimensions);
    if (cacheKey && meta && !metaFromCache) exifCache.set(cacheKey, meta);

    return { dimensions, dateTaken: meta?.dateTaken, exif: meta?.exif };
  }

  /** 这些扩展名的尺寸 / EXIF 都在头部 64 KB 内，能直接复用指纹读到的文件头 */
  const SIMPLE_HEADER_EXTENSIONS = new Set(['.jpg', '.jpeg', '.png', '.gif', '.webp', '.bmp']);

  /**
   * 导入准备：一次读盘同时得到内容指纹与元数据。
   *
   * 旧链路是「compute-file-ids 读 128 KB 算指纹」+「逐张 get-metadata 再读 512 KB」，
   * 同一张照片的文件头被读两遍，还要为每张照片往返一次 IPC。
   * 这里让指纹把已读到的头部直接交给元数据解析：绝大多数 JPEG / PNG 只读 64 KB 就够，
   * 不需要再打开文件；HEIC / TIFF / .livp 仍走完整元数据链路（格式复杂，不能省）。
   *
   * 返回 `{ fileId, dimensions?, dateTaken?, exif?, metadataComplete: true }`；
   * 读不到指纹的文件不出现在结果里（与 compute-file-ids 的降级口径一致）。
   */
  async function prepareIngestEntry(filePath) {
    const sample = await computeFileFingerprintWithSample(filePath);
    if (!sample) return null;

    const entry = { fileId: sample.id, metadataComplete: true };
    if (isVideoFile(filePath) || isAudioFile(filePath)) return entry;

    const ext = path.extname(filePath).toLowerCase();
    const useHeader = SIMPLE_HEADER_EXTENSIONS.has(ext);
    // 头部解析不到尺寸，或 EXIF 段被 64 KB 头截断时，readMetadata 内部会自己补读
    // 512 KB / 全文件并给出最终结果 —— 这里不再二次调用（第二次只会命中刚写入的派生缓存）。
    const meta = await readMetadata(filePath, {
      stats: sample.stats,
      head: useHeader ? sample.head : undefined,
    });

    if (meta.dimensions) entry.dimensions = meta.dimensions;
    if (meta.dateTaken) entry.dateTaken = meta.dateTaken;
    if (meta.exif) entry.exif = meta.exif;
    return entry;
  }

  /** 批量准备导入：只处理已授权路径，单项失败不影响其它文件 */
  async function prepareIngest(filePaths) {
    const list = Array.isArray(filePaths) ? filePaths : [];
    const allowed = list.filter((p) => typeof p === 'string' && p && isPathAuthorized(p));
    const result = {};
    await Promise.all(
      allowed.map((filePath) =>
        prepareLimiter(async () => {
          try {
            const entry = await prepareIngestEntry(filePath);
            if (entry) result[filePath] = entry;
          } catch {
            /* 单张失败：渲染层会退回 compute-file-ids + 后台补元数据 */
          }
        })
      )
    );
    return result;
  }

  // ---------------------------------------------------------------------------
  // 感知哈希（dHash）：在主进程计算，避免渲染进程用 canvas 解码阻塞 UI
  // 算法本体在 ./lib/dhash.cjs —— 与渲染层共用同一份实现，避免两处漂移（见该文件注释）
  // ---------------------------------------------------------------------------
  const imageHashCache = new Map();
  const HASH_CACHE_LIMIT = 50000;
  /** 触发清理后保留的比例：逐项淘汰最久未用的，而不是整表清空（整表清空会造成一次明显的卡顿尖峰） */
  const HASH_CACHE_KEEP_RATIO = 0.7;

  /** 读取并刷新为最近使用（Map 迭代顺序 = 插入顺序） */
  function hashCacheGet(key) {
    if (!imageHashCache.has(key)) return undefined;
    const value = imageHashCache.get(key);
    imageHashCache.delete(key);
    imageHashCache.set(key, value);
    return value;
  }

  function hashCacheSet(key, value) {
    imageHashCache.set(key, value);
    if (imageHashCache.size <= HASH_CACHE_LIMIT) return;
    const keep = Math.floor(HASH_CACHE_LIMIT * HASH_CACHE_KEEP_RATIO);
    const it = imageHashCache.keys();
    while (imageHashCache.size > keep) {
      const next = it.next();
      if (next.done) break;
      imageHashCache.delete(next.value);
    }
  }

  /** 内存吃紧时由看门狗调用：大幅裁剪指纹缓存 */
  function trimHashCache(keepRatio = 0.25) {
    const keep = Math.floor(imageHashCache.size * keepRatio);
    const it = imageHashCache.keys();
    while (imageHashCache.size > keep) {
      const next = it.next();
      if (next.done) break;
      imageHashCache.delete(next.value);
    }
  }

  /**
   * 由 bitmap 计算 dHash。
   *
   * 算法本身已收敛到 ./lib/dhash.cjs，这里只是把 Electron 的 BGRA 排布转交过去。
   * 保留这个薄封装而不是让调用点直接用 dHashFromBGRA，是为了让「主进程用哪种排布」
   * 这个知识只出现在一处。
   */
  function dHashFromBitmap(bitmap, width, height) {
    return dHashFromBGRA(bitmap, width, height);
  }

  async function computeImageHash(filePath) {
    // 重复检测只针对图片：视频逐帧比对既慢又无意义，音频没有可比对的画面
    if (isVideoFile(filePath) || isAudioFile(filePath)) return null;

    let stats;
    try {
      stats = await stat(filePath);
    } catch {
      return null;
    }

    const cacheKey = hashKeyOf(filePath, stats);
    const memoKey = hashMemoKeyOf(filePath, stats);
    if (imageHashCache.has(cacheKey)) return hashCacheGet(cacheKey);
    // 缩略图生成时已经算过同一张图的哈希：直接复用，不再解码
    const memo = hashMemo.get(memoKey);
    if (memo) {
      hashCacheSet(cacheKey, memo);
      return memo;
    }

    return hashLimiter(async () => {
      if (imageHashCache.has(cacheKey)) return hashCacheGet(cacheKey);
      const lateMemo = hashMemo.get(memoKey);
      if (lateMemo) {
        hashCacheSet(cacheKey, lateMemo);
        return lateMemo;
      }

      try {
        // 优先用已落盘的缩略图（解码成本远低于整张原图，HEIC 尤其明显）
        let image = null;
        for (const size of THUMB_SIZE_STEPS) {
          const thumbKey = thumbCacheKey(filePath, stats, size);
          if (!thumbKeySet.has(thumbKey)) continue;
          const candidate = nativeImage.createFromPath(path.join(getThumbDir(), `${thumbKey}.jpg`));
          if (!candidate.isEmpty()) {
            image = candidate;
            break;
          }
        }

        if (!image) {
          // nativeImage 解码是同步 C++，会占住整个主进程事件循环。
          // 让出一次宏任务，把排在后面的 pm:// 请求 / IPC 先放行 ——
          // 整批 64 张连续同步解码时，否则窗口消息会被卡住几秒。
          await new Promise((resolve) => setImmediate(resolve));
          image = nativeImage.createFromPath(filePath);
          if (image.isEmpty() && isHeicFile(filePath)) {
            image = nativeImage.createFromBuffer(await readHeicAsJpeg(filePath));
          } else if (image.isEmpty() && livp.isLivpFile(filePath)) {
            image = nativeImage.createFromBuffer(await readLivpAsJpeg(filePath));
          }
        }
        if (image.isEmpty()) return null;

        // 9x8 → 每行 8 次相邻比较 → 64 bit
        const resized = image.resize({ width: 9, height: 8, quality: 'good' });
        const hash = dHashFromBitmap(resized.toBitmap(), 9, 8);
        if (hash) {
          hashCacheSet(cacheKey, hash);
          hashMemo.set(memoKey, hash);
        }
        return hash;
      } catch {
        return null;
      }
    });
  }

  /**
   * 只查指纹缓存，**不解码**。
   *
   * 重复检测在渲染层解码前先问一遍：命中就省掉一次完整解码，
   * 未命中返回 null、由渲染层按原链路降级。与 `get-image-hashes` 的分工是
   * 「问有没有」与「算出来」—— 后者会解码，不能用来做预检。
   */
  async function lookupImageHashes(filePaths) {
    const list = Array.isArray(filePaths) ? filePaths : [];
    // 缓存整体为空时不必逐张 stat：首轮检测在没浏览过的库上就是这样
    if (hashMemo.size === 0 && imageHashCache.size === 0) return list.map(() => null);
    const hashes = await Promise.all(
      list.map(async (filePath) => {
        if (typeof filePath !== 'string' || !filePath) return null;
        if (!isPathAuthorized(filePath) || isVideoFile(filePath)) return null;
        let stats;
        try {
          stats = await statLimiter(() => stat(filePath));
        } catch {
          return null;
        }
        const cacheKey = hashKeyOf(filePath, stats);
        const memoKey = hashMemoKeyOf(filePath, stats);
        if (imageHashCache.has(cacheKey)) return hashCacheGet(cacheKey);
        const memo = hashMemo.get(memoKey);
        if (!memo) return null;
        hashCacheSet(cacheKey, memo);
        return memo;
      })
    );
    return hashes;
  }

  function registerMediaPipelineIpc({ handle, ok, fail }) {
    // 扫描目录（递归，返回图片文件清单）
    // 根目录不可访问时明确报错，部分子项失败以 failedDirs / failedFiles 计数返回，
    // 不再吞错伪装成「空目录」，渲染层可区分「为空 / 无权限 / 部分失败」
    handle('scan-directory', async (event, dirPath, scanId) => {
      const rootStat = await stat(dirPath);
      if (!rootStat.isDirectory()) {
        return fail('路径不是文件夹', 'ENOTDIR');
      }
      // 扫描即授权：目录内容随后会经由 pm://file 与各文件类 IPC 访问
      authorizeRoot(dirPath);
      return ok(await scanDirectory(dirPath, scanId));
    });

    // 取消进行中的目录扫描（用户中途放弃添加时调用）
    handle('cancel-scan', async (event, scanId) => {
      cancelScan(scanId);
      return ok(true);
    });

    // 生成/命中磁盘缩略图，返回 pm:// 地址
    handle('get-thumbnail', async (event, filePath, maxSize) => {
      if (!isPathAuthorized(filePath)) {
        return fail(UNAUTHORIZED_ERROR);
      }
      const url = await ensureThumbnail(filePath, maxSize || 320);
      // 视频首帧需由渲染进程抓取：pending 表示「暂无缓存，请生成后回写」
      if (!url) return ok({ url: null, pending: true });
      return ok({ url });
    });

    // 只查磁盘缓存，不触发生成（HEIC 缩略图由渲染层硬解后回写）
    handle('peek-thumbnail', async (event, filePath, maxSize) => {
      if (!isPathAuthorized(filePath)) {
        return fail(UNAUTHORIZED_ERROR);
      }
      return ok({ url: await peekThumbnail(filePath, maxSize || 320) });
    });

    // 批量探测已有缩略图（不生成）：重复检测据此决定「用缩略图还是原图」算哈希。
    // 未授权 / 无缓存都返回 null，与「没有缩略图」同一条降级路径，不额外暴露路径是否存在。
    handle('peek-thumbnails', async (event, filePaths) => {
      const list = Array.isArray(filePaths) ? filePaths : [];
      const urls = await Promise.all(
        list.map((filePath) =>
          isPathAuthorized(filePath) && !isVideoFile(filePath)
            ? statLimiter(() => peekAnyThumbnail(filePath))
            : Promise.resolve(null)
        )
      );
      return ok(urls);
    });

    // 回写渲染进程抓取的视频首帧（key 与 get-thumbnail 一致，命中即永久复用）
    handle('cache-thumbnail', async (event, filePath, maxSize, base64) => {
      if (!filePath || typeof base64 !== 'string' || !base64) {
        return fail('无效的参数');
      }
      if (!isPathAuthorized(filePath)) {
        return fail(UNAUTHORIZED_ERROR);
      }
      const url = await cacheThumbnail(filePath, maxSize || 320, base64);
      return ok({ url });
    });

    /**
     * 音频标签：曲名 / 艺术家 / 专辑 / 时长。
     *
     * 封面**不在这里回传**：一张 1400×1400 的封面 base64 有近 1 MB，
     * 走 IPC 只为显示 100px 的卡片不划算。封面统一走 get-thumbnail → 落盘缓存，
     * 与图片缩略图共用同一条预算与淘汰链路。
     */
    handle('audio-tags', async (event, filePath) => {
      if (typeof filePath !== 'string' || !filePath) return fail('无效的参数');
      if (!isPathAuthorized(filePath)) return fail(UNAUTHORIZED_ERROR);
      if (!isAudioFile(filePath)) return fail('不是音频文件');
      const tags = await metaLimiter(() => readAudioTags(filePath));
      return ok({
        duration: Number.isFinite(tags.duration) ? tags.duration : null,
        title: tags.title || null,
        artist: tags.artist || null,
        album: tags.album || null,
      });
    });

    // 一次读取同时返回尺寸 + EXIF + 拍摄时间
    handle('get-metadata', async (event, filePath) => {
      if (!isPathAuthorized(filePath)) {
        return fail(UNAUTHORIZED_ERROR);
      }
      return ok(await metaLimiter(() => readMetadata(filePath)));
    });

    // 批量计算感知哈希（主进程并发受控 + 内存缓存，不阻塞渲染进程）
    // 未授权的路径按「算不出」返回 null，与解码失败同一条降级路径（不额外暴露路径是否存在）
    handle('get-image-hashes', async (event, filePaths) => {
      const list = Array.isArray(filePaths) ? filePaths : [];
      const hashes = await Promise.all(
        list.map((filePath) =>
          isPathAuthorized(filePath) ? computeImageHash(filePath) : Promise.resolve(null)
        )
      );
      // 单项解码失败降级为 null，整体不失败 —— 哈希算不出来不该让整批重复检测停摆
      return ok(hashes);
    });

    // 只查缓存、不解码：重复检测据此跳过已经浏览过 / 检测过的照片
    handle('lookup-image-hashes', async (event, filePaths) => {
      const list = Array.isArray(filePaths) ? filePaths : [];
      // 未授权的项保留占位（返回 null）：调用方按索引对齐读结果，不能因为一项被拒就错位
      const checked = list.map((p) => (isPathAuthorized(p) ? p : null));
      return ok(await lookupImageHashes(checked));
    });

    // 导入准备：一次读盘同时返回内容指纹与元数据（尺寸 / EXIF / 拍摄时间）
    handle('prepare-ingest', async (event, paths) => {
      if (!Array.isArray(paths)) return fail('无效的路径列表');
      // 注册点先过一遍白名单：内部实现同样会逐个鉴权，这里多一层是给「注册即可见」的守卫
      const allowed = paths.filter((p) => typeof p === 'string' && p && isPathAuthorized(p));
      return ok(await prepareIngest(allowed));
    });
  }

  return {
    IMAGE_EXTENSIONS,
    VIDEO_EXTENSIONS,
    AUDIO_EXTENSIONS,
    /** 磁盘缓存的字节预算（普通缩略图 / 整图预览 / 合计），供健康检查展示与告警 */
    THUMB_CACHE_BUDGET: {
      thumb: THUMB_BUDGET_BYTES,
      full: FULL_PREVIEW_BUDGET_BYTES,
      total: THUMB_BUDGET_BYTES + FULL_PREVIEW_BUDGET_BYTES,
    },
    isHeicFile,
    isVideoFile,
    isAudioFile,
    isMediaFile,
    mimeTypeFor,
    readHeicAsJpeg,
    /** .livp 包内主图 → JPEG（带缓存）；read-file / copy-image / pm://file 共用 */
    readLivpAsJpeg,
    /** .livp 扩展名判定（扫描 / 对话框 / 文件类 IPC 共用） */
    isLivpFile: livp.isLivpFile,
    /** .livp 包解析（协议层按条目偏移提供原图与实况视频） */
    livp,
    getThumbDir,
    pruneThumbCache,
    noteThumbAccess,
    loadThumbKeys,
    trimHashCache,
    scheduleThumbPrune,
    scanDirectory,
    cancelScan,
    ensureThumbnail,
    peekThumbnail,
    cacheThumbnail,
    readMetadata,
    prepareIngest,
    lookupImageHashes,
    /** 退出前同步落盘图片尺寸缓存（异步 flush 可能来不及跑完） */
    flushSizeCache: () => sizeCache.flushSync(),
    /** 退出前同步落盘 EXIF 派生缓存：丢了下次启动要重读一整库的文件头 */
    flushMetadataCache: () => exifCache.flushSync(),
    /** dHash 派生缓存：丢了只意味着重复检测重新解码 */
    flushHashMemo: () => hashMemo.flushSync(),
    computeImageHash,
    registerMediaPipelineIpc,
  };
}

module.exports = { createMediaPipeline, chooseThumbPruneTargets };
