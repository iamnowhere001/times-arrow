'use strict';

const fs = require('fs');
const path = require('path');
const { promisify } = require('util');
// dHash 算法本体：与渲染层共用，避免同一算法两份实现互相漂移
const { dHashFromBGRA, HASH_WIDTH, HASH_HEIGHT } = require('../../lib/dhash.cjs');
// 整图预览的编码口径（最长边上限 + 质量）与缓存代际规则，见 full-preview.cjs
const {
  encodeFullPreview,
  fullPreviewCacheKey,
  fullPreviewPathKey,
  isLegacyFullPreviewName,
  FULL_PREVIEW_MAX_EDGE,
} = require('./full-preview.cjs');
// 音频标签与封面：手写零依赖解析，只取曲名 / 艺术家 / 专辑 / 封面 / 时长
const { readAudioTags } = require('./audio-tags.cjs');
// .livp 实况照片包：主图与实况视频按条目偏移从原包里读，不解压落盘
const livp = require('../livp.cjs');
// 媒体类型判定：主进程侧唯一来源（与渲染层 mediaTypes.ts 对齐）
const { isHeicFile, isVideoFile, isAudioFile } = require('./extensions.cjs');
// 缩略图缓存的字节预算、淘汰纯函数、代际前缀与缓存 URL
const {
  thumbEntryKind,
  chooseThumbPruneTargets,
  thumbUrlForKey,
  thumbCacheKeyForFile,
  thumbCacheKeyForPath,
  isLegacyThumbName,
  THUMB_BUDGET_BYTES,
  FULL_PREVIEW_BUDGET_BYTES,
  PRUNE_TARGET_RATIO,
  PRUNE_MIN_ENTRIES,
} = require('./thumb-cache.cjs');

const readFile = promisify(fs.readFile);
const writeFile = promisify(fs.writeFile);
const unlink = promisify(fs.unlink);
const readdir = promisify(fs.readdir);
const stat = promisify(fs.stat);

/**
 * 缩略图服务：磁盘缓存读写、HEIC / .livp 整图预览转码、EXIF 方向校正、
 * 音频封面缩略图与按字节预算的淘汰。
 *
 * 只通过参数拿共享依赖（缓存、限流器、转码器、哈希缓存），不直接触碰
 * sizeCache / 扫描 / 元数据逻辑；感知哈希由 `hashCache.remember` 写回共享缓存。
 */
function createThumbnailService({
  userDataDir,
  logger,
  nativeImage,
  exifCache,
  hashCache,
  heicConverter,
  thumbLimiter,
  heicLimiter,
  statLimiter,
  resolveFileId,
  metrics,
}) {
  const now = () => performance.now();
  /**
   * 缩略图渲染管线版本由 `thumb-cache.cjs` 统一管理（文件名代际前缀与缓存 key
   * 都依赖它）：改变像素处理方式时必须自增，旧代际文件会在清理时按名字删除。
   */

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
    const pruneStartedAt = now();
    try {
      const dir = getThumbDir();
      const entries = await readdir(dir);

      /**
       * 先清旧代际的整图预览与普通缩略图。
       *
       * 档位升级后这些文件的键已经不再被查找，等于永远不会命中的死数据；
       * 但它们和当前代际的文件混在同一个目录里，旧的淘汰逻辑只会按预算砍，
       * 砍不到时（例如总量刚好在预算内）就永久留着。这里按文件名判定，
       * 不需要 stat，因此可以放在预算短路之前 —— 每次启动与每次定时清理都顺手做掉。
       */
      const legacyFullNames = entries.filter(isLegacyFullPreviewName);
      const legacyThumbNames = entries.filter(isLegacyThumbName);
      const legacyNames = [...legacyFullNames, ...legacyThumbNames];
      if (legacyNames.length > 0) {
        await Promise.all(legacyNames.map((name) => unlink(path.join(dir, name)).catch(() => {})));
        logger.info?.(
          `[thumb] 清理 ${legacyNames.length} 个旧代际缓存（整图预览 ${legacyFullNames.length} / 缩略图 ${legacyThumbNames.length}），后续按需重建`
        );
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
      metrics?.count?.('thumb.pruned', toDelete.length);
      metrics?.count?.('thumb.pruned.legacy', legacyNames.length);
      logger.info?.(
        `[thumb] 按字节预算清理 ${toDelete.length} 个缓存文件，释放 ${Math.round(freedBytes / (1024 * 1024))} MB`
      );
    } catch (error) {
      logger.warn('Failed to prune thumbnail cache:', error.message);
    } finally {
      metrics?.timing?.('thumb.prune', now() - pruneStartedAt);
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
   * 解析内容指纹作为缓存键的输入。
   *
   * 缓存身份跟着 `fileId`（内容）走，而不是路径：重命名 / 移动后只要文件内容没变，
   * 同一张图继续命中同一份缩略图与整图预览；两份完全相同的文件也只占一份缓存。
   * 指纹算不出来（读失败 / 尚未就绪）时返回 null，由调用方退回路径 key 兜底。
   */
  async function resolveIdentity(filePath, stats) {
    if (typeof resolveFileId !== 'function') return null;
    try {
      const resolved = await resolveFileId(filePath, stats);
      return resolved?.id || null;
    } catch {
      return null;
    }
  }

  /** 按内容指纹拼缩略图 key；指纹缺失时退回路径 key（`tmp-` 标记） */
  function thumbKeyWithIdentity(fileId, filePath, stats, maxSize) {
    return fileId
      ? thumbCacheKeyForFile(fileId, stats.size, maxSize)
      : thumbCacheKeyForPath(filePath, stats, maxSize);
  }

  /** 缩略图缓存的 key（与 ensureThumbnail / 感知哈希复用同一套命名） */
  async function thumbCacheKey(filePath, stats, maxSize) {
    const fileId = await resolveIdentity(filePath, stats);
    return thumbKeyWithIdentity(fileId, filePath, stats, maxSize);
  }

  /** 整图预览的 key：同样按内容指纹，指纹缺失时退回路径 key */
  function fullPreviewKey(kind, fileId, filePath, stats) {
    return fileId
      ? fullPreviewCacheKey(kind, fileId, stats.size)
      : fullPreviewPathKey(kind, filePath, stats);
  }

  /**
   * 读取 HEIC/HEIF 并转成 JPEG，转换结果落盘缓存。
   * HEIC 解码成本极高，没有缓存时每次打开大图都要重新转一次。
   */
  async function readHeicAsJpeg(filePath) {
    const stats = await stat(filePath);
    const key = fullPreviewKey('full', await resolveIdentity(filePath, stats), filePath, stats);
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
      metrics?.count?.('full.heic.cacheHit');
      // 整图预览走 pm://file，不经过 pm://thumb 的访问记账；不在这里补一笔，
      // 淘汰时只能拿 mtime 兜底 —— 常看的大图会被当成「最久未访问」删掉。
      noteThumbAccess(key);
      return cached;
    }

    return heicLimiter(async () => {
      // 排队期间可能已被其它任务转换完成
      const hit = await readCache();
      if (hit) {
        metrics?.count?.('full.heic.cacheHit');
        noteThumbAccess(key);
        return hit;
      }

      const generateStartedAt = now();
      const raw = await readFile(filePath);
      metrics?.recordBytes?.('read', raw.length);
      // 走 worker 线程：同步 WASM 留在主线程会把 IPC 与窗口消息一起卡住
      const converted = await heicConverter.convert(raw);
      // 预览只按显示上限转码：原分辨率会让磁盘与渲染进程内存同时失控
      const buffer = shrinkFullPreview(converted);
      await writeFile(cachePath, buffer);
      metrics?.timing?.('full.heic.generate', now() - generateStartedAt);
      metrics?.count?.('full.heic.generated');
      metrics?.recordBytes?.('written', buffer.length);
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
    const key = fullPreviewKey('livp', await resolveIdentity(filePath, stats), filePath, stats);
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
        metrics?.count?.('full.livp.cacheHit');
        noteThumbAccess(key);
        return hit;
      }

      const generateStartedAt = now();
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
      metrics?.timing?.('full.livp.generate', now() - generateStartedAt);
      metrics?.count?.('full.livp.generated');
      metrics?.recordBytes?.('written', buffer.length);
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
      return dHashFromBGRA(small.toBitmap(), HASH_WIDTH, HASH_HEIGHT);
    } catch {
      return null;
    }
  }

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

  /**
   * 生成缩略图，并顺手算出感知哈希。
   *
   * 返回 `{ buffer, hash }`：图片已经解码过一次，再缩到 9x8 是零成本；
   * 重复检测随后就能直接命中，不必把同一张图重新解码。
   * 哈希基于**方向校正后**的像素，与渲染层解码缩略图得到的哈希同一口径。
   */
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
            // 'best' 用高质量重采样（大倍率缩小时比 bilinear 少锯齿、文字边缘更利）
            quality: 'best',
          })
        : image;

    // 先缩放再旋转：位图小、代价低，且最长边与方向无关，缩放比例不受影响
    if (nativelyDecoded) {
      const cacheKey = stats ? exifCache.keyOf(filePath, stats) : null;
      resized = applyExifOrientation(resized, await readExifOrientation(filePath, stats, cacheKey));
    }

    // 质量 88：截屏 / 文字类照片在 80 下有明显振铃，88 的体积只多两成左右
    return { buffer: resized.toJPEG(88), hash: hashDecodedImage(resized) };
  }

  /**
   * 已落盘的缩略图 key 集合。
   * 感知哈希优先复用这些小图，避免为检测重复项再解码一次整张原图；
   * 也用于 HEIC 这类解码成本极高的格式。
   */
  const thumbKeySet = new Set();
  /** key 集合是否已完整加载：就绪后「不在集合里」等同于「磁盘上没有」，不必再逐档 access */
  let thumbKeysReady = false;
  // 160 只给 QuickLook 胶片条这类 72px 小格；其余卡片与哈希仍用 320 及以上的档位
  const THUMB_SIZE_STEPS = [160, 320, 640, 1024, 1600, 2560];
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
    const requestedAt = now();
    const stats = await stat(filePath);
    const key = await thumbCacheKey(filePath, stats, maxSize);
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
      metrics?.count?.('thumb.cacheHit');
      metrics?.timing?.('thumb.ensure', now() - requestedAt);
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
        metrics?.count?.('thumb.generated');
        metrics?.recordBytes?.('written', cover.length);
        thumbBytesTotal += cover.length;
        rememberThumbKey(key);
        noteThumbWrite();
        return thumbUrlForKey(key);
      });
    }

    return thumbLimiter(async () => {
      // 排队期间可能已被其它任务生成
      if (await exists()) {
        metrics?.count?.('thumb.cacheHit');
        rememberThumbKey(key);
        return thumbUrlForKey(key);
      }
      const generateStartedAt = now();
      const built = await buildThumbBuffer(filePath, maxSize, stats);
      await writeFile(outPath, built.buffer);
      metrics?.timing?.('thumb.generate', now() - generateStartedAt);
      metrics?.timing?.('thumb.ensure', now() - requestedAt);
      metrics?.count?.('thumb.generated');
      metrics?.recordBytes?.('written', built.buffer.length);
      thumbBytesTotal += built.buffer.length;
      if (built.hash) {
        // 缩略图刚解过这张图：把哈希留在内存与派生缓存里，重复检测直接命中
        hashCache.remember(filePath, stats, built.hash);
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
      const key = await thumbCacheKey(filePath, stats, maxSize);
      const outPath = path.join(getThumbDir(), `${key}.jpg`);
      await fs.promises.access(outPath, fs.constants.R_OK);
      metrics?.count?.('thumb.peek.hit');
      rememberThumbKey(key);
      return thumbUrlForKey(key);
    } catch {
      metrics?.count?.('thumb.peek.miss');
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
      const fileId = await resolveIdentity(filePath, stats);
      const keyFor = (size) => thumbKeyWithIdentity(fileId, filePath, stats, size);

      // 集合已就绪：按档位从小到大算 key，命中即返回。
      // 这一步把每张图的「7 次 sha1 + 7 次 access」降到「1 次 sha1」——
      // 万级库上能省掉几万次系统调用，而它们只是为回答「缩略图在不在」。
      if (thumbKeysReady) {
        for (const size of THUMB_SIZE_STEPS) {
          const key = keyFor(size);
          if (!thumbKeySet.has(key)) continue;
          rememberThumbKey(key);
          return thumbUrlForKey(key);
        }
        return null;
      }

      // 集合尚未就绪（刚启动 / 正在重建）：退回逐档探测，宁可慢也不误报
      const keys = THUMB_SIZE_STEPS.map(keyFor);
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
    const key = await thumbCacheKey(filePath, stats, maxSize);
    const outPath = path.join(getThumbDir(), `${key}.jpg`);
    const data = Buffer.from(base64, 'base64');
    await writeFile(outPath, data);
    metrics?.count?.('thumb.cacheWrite');
    metrics?.recordBytes?.('written', data.length);
    thumbBytesTotal += data.length;
    rememberThumbKey(key);
    noteThumbWrite();
    return thumbUrlForKey(key);
  }
  /**
   * 某张图已落盘的缩略图路径（按档位从小到大）。
   * 感知哈希优先解码这些小图而不是原图；只查 key 集合，不碰磁盘。
   */
  async function cachedThumbPaths(filePath, stats) {
    const fileId = await resolveIdentity(filePath, stats);
    const paths = [];
    for (const size of THUMB_SIZE_STEPS) {
      const key = thumbKeyWithIdentity(fileId, filePath, stats, size);
      if (!thumbKeySet.has(key)) continue;
      paths.push(path.join(getThumbDir(), `${key}.jpg`));
    }
    return paths;
  }

  return {
    getThumbDir,
    pruneThumbCache,
    noteThumbAccess,
    loadThumbKeys,
    scheduleThumbPrune,
    ensureThumbnail,
    peekThumbnail,
    peekAnyThumbnail,
    cacheThumbnail,
    readHeicAsJpeg,
    readLivpAsJpeg,
    cachedThumbPaths,
  };
}

module.exports = { createThumbnailService };
