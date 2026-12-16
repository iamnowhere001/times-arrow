'use strict';

const fs = require('fs');
const path = require('path');
const { promisify } = require('util');
// dHash 算法本体：与渲染层共用，避免同一算法两份实现互相漂移
const { dHashFromBGRA } = require('../../lib/dhash.cjs');
// EXIF / 图片尺寸解析：纯 Buffer 逻辑，单独维护（改字段解析不必翻整条管线）
const { parseExifBuffer, readImageSize, hasExifMarker, hasExifContent } = require('./exif.cjs');
// 媒体类型表与判定（主进程侧唯一来源）
const {
  IMAGE_EXTENSIONS,
  VIDEO_EXTENSIONS,
  isHeicFile,
  isVideoFile,
  isAudioFile,
} = require('./extensions.cjs');
// .livp 实况照片包：元数据在包内主图上，按条目偏移取字节
const livp = require('../livp.cjs');

const readFile = promisify(fs.readFile);
const readdir = promisify(fs.readdir);
const stat = promisify(fs.stat);

/**
 * 索引服务：目录扫描、尺寸 / EXIF 元数据读取、导入准备与感知哈希（dHash）。
 *
 * 只通过参数拿共享依赖：尺寸 / EXIF 缓存、哈希缓存、缩略图服务（复用整图预览
 * 转码与已落盘的缩略图）、限流器与路径授权函数。不直接读缩略图目录内部状态。
 */
function createIndexService({
  nativeImage,
  isPathAuthorized,
  sizeCache,
  exifCache,
  hashCache,
  fileIdCache,
  thumbnail,
  prepareLimiter,
  hashLimiter,
  statLimiter,
  metrics,
}) {
  const now = () => performance.now();
  /** 目录递归深度上限：超过即视为异常结构，跳过并计入 skippedDeepDirs */
  const MAX_SCAN_DEPTH = 12;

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

  async function scanDirectoryInner(rootPath, scanId) {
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

  async function scanDirectory(rootPath, scanId) {
    const startedAt = now();
    try {
      const result = await scanDirectoryInner(rootPath, scanId);
      if (result && !result.cancelled && Array.isArray(result.files)) {
        metrics?.count?.('scan.files', result.files.length);
      }
      return result;
    } finally {
      metrics?.timing?.('scan.directory', now() - startedAt);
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
  async function readMetadataInner(filePath, preloaded) {
    // 派生缓存异步懒加载：要拿到确定命中，先等磁盘缓存读完（加载完成后 O(1) 直接跳过）
    await Promise.all([sizeCache.ready?.(), exifCache.ready?.()]);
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
          const image = nativeImage.createFromBuffer(await thumbnail.readLivpAsJpeg(filePath));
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
          const { bytesRead } = await handle.read(chunk, 0, chunk.length, 0);
          metrics?.recordBytes?.('read', bytesRead);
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
          metrics?.recordBytes?.('read', full.length);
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

  async function readMetadata(filePath, preloaded) {
    const startedAt = now();
    try {
      return await readMetadataInner(filePath, preloaded);
    } finally {
      metrics?.timing?.('metadata.read', now() - startedAt);
    }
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
    /**
     * 先查内容指纹持久缓存（file-ids.json）：上次启动算过、体积与 mtime 没变的文件
     * 直接返回 fileId，不再读 128 KB 文件头；命中缓存时 identityCache 也不会给出 head。
     * 只有真正需要读盘的文件才在下一步读元数据（缓存齐全时 readMetadata 同样不打开文件）。
     */
    const resolved = await fileIdCache.resolve(filePath);
    if (!resolved) return null;

    const entry = { fileId: resolved.id, metadataComplete: true };
    if (isVideoFile(filePath) || isAudioFile(filePath)) return entry;

    const ext = path.extname(filePath).toLowerCase();
    const useHeader = SIMPLE_HEADER_EXTENSIONS.has(ext);
    // 头部解析不到尺寸，或 EXIF 段被 64 KB 头截断时，readMetadata 内部会自己补读
    // 512 KB / 全文件并给出最终结果 —— 这里不再二次调用（第二次只会命中刚写入的派生缓存）。
    const meta = await readMetadata(filePath, {
      stats: resolved.stats,
      head: useHeader && resolved.head ? resolved.head : undefined,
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
    const startedAt = now();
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
    metrics?.timing?.('ingest.prepare', now() - startedAt);
    metrics?.count?.('ingest.items', allowed.length);
    metrics?.count?.('ingest.prepared', Object.keys(result).length);
    return result;
  }

  // ---------------------------------------------------------------------------
  // 感知哈希（dHash）：在主进程计算，避免渲染进程用 canvas 解码阻塞 UI
  // 算法本体在 ./lib/dhash.cjs —— 与渲染层共用同一份实现，避免两处漂移（见该文件注释）
  // ---------------------------------------------------------------------------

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

  async function computeImageHashInner(filePath) {
    // 重复检测只针对图片：视频逐帧比对既慢又无意义，音频没有可比对的画面
    if (isVideoFile(filePath) || isAudioFile(filePath)) return null;
    await hashCache.ready?.();

    let stats;
    try {
      stats = await stat(filePath);
    } catch {
      return null;
    }

    const cached = hashCache.cacheGet(hashCache.keyOf(filePath, stats));
    if (cached !== undefined) return cached;
    // 缩略图生成时已经算过同一张图的哈希：直接复用，不再解码
    const memo = hashCache.lookup(filePath, stats);
    if (memo) return memo;

    return hashLimiter(async () => {
      const lateCached = hashCache.cacheGet(hashCache.keyOf(filePath, stats));
      if (lateCached !== undefined) return lateCached;
      const lateMemo = hashCache.lookup(filePath, stats);
      if (lateMemo) return lateMemo;

      try {
        // 优先用已落盘的缩略图（解码成本远低于整张原图，HEIC 尤其明显）
        let image = null;
        for (const thumbPath of await thumbnail.cachedThumbPaths(filePath, stats)) {
          const candidate = nativeImage.createFromPath(thumbPath);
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
            image = nativeImage.createFromBuffer(await thumbnail.readHeicAsJpeg(filePath));
          } else if (image.isEmpty() && livp.isLivpFile(filePath)) {
            image = nativeImage.createFromBuffer(await thumbnail.readLivpAsJpeg(filePath));
          }
        }
        if (image.isEmpty()) return null;

        // 9x8 → 每行 8 次相邻比较 → 64 bit
        const resized = image.resize({ width: 9, height: 8, quality: 'good' });
        const hash = dHashFromBitmap(resized.toBitmap(), 9, 8);
        if (hash) hashCache.remember(filePath, stats, hash);
        return hash;
      } catch {
        return null;
      }
    });
  }

  async function computeImageHash(filePath) {
    const startedAt = now();
    try {
      return await computeImageHashInner(filePath);
    } finally {
      metrics?.timing?.('hash.compute', now() - startedAt);
    }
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
    await hashCache.ready?.();
    // 缓存整体为空时不必逐张 stat：首轮检测在没浏览过的库上就是这样
    if (hashCache.isEmpty()) return list.map(() => null);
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
        return hashCache.lookup(filePath, stats);
      })
    );
    return hashes;
  }

  return {
    scanDirectory,
    cancelScan,
    readMetadata,
    prepareIngest,
    computeImageHash,
    lookupImageHashes,
    trimHashCache: hashCache.trim,
  };
}

module.exports = { createIndexService };
