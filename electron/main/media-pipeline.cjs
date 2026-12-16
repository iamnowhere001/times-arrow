'use strict';

const fs = require('fs');
const path = require('path');
const { promisify } = require('util');
// 图片尺寸缓存：同一文件只解一次，重启不必重新解码（详见 media/size-cache.cjs）
const { createSizeCache } = require('./media/size-cache.cjs');
// EXIF / 拍摄时间的派生缓存：与尺寸缓存同一套键与失效规则（见 media/derived-cache.cjs）
const { createDerivedCache } = require('./media/derived-cache.cjs');
// .livp 实况照片包：协议层与 IPC 共用（解析本体在 livp.cjs）
const livp = require('./livp.cjs');
// 音频标签：audio-tags IPC 直接消费（封面走缩略图链路由缩略图服务读）
const { readAudioTags } = require('./media/audio-tags.cjs');
// HEIC 转码在 worker 线程里执行：libheif 是同步 WASM，留在主线程会卡住整个应用
const { createHeicConverter } = require('../lib/heic-converter.cjs');
// 并发限流器：与管线状态无关的纯工具（见 media/limiter.cjs）
const { createLimiter } = require('./media/limiter.cjs');
// 媒体扩展名表与 MIME 映射：主进程侧唯一来源，与渲染层 mediaTypes.ts 的
// 一致性由 tests/unit/mediaExtensionsParity.test.ts 守着
const {
  AUDIO_EXTENSIONS,
  IMAGE_EXTENSIONS,
  VIDEO_EXTENSIONS,
  isHeicFile,
  isVideoFile,
  isAudioFile,
  isMediaFile,
  mimeTypeFor,
} = require('./media/extensions.cjs');
// 缩略图缓存的预算常量与淘汰纯函数（见 media/thumb-cache.cjs）
const {
  chooseThumbPruneTargets,
  THUMB_BUDGET_BYTES,
  FULL_PREVIEW_BUDGET_BYTES,
} = require('./media/thumb-cache.cjs');
// 感知哈希共享缓存：缩略图链路写、索引链路读写（见 media/hash-cache.cjs）
const { createHashCache } = require('./media/hash-cache.cjs');
// 缩略图服务：磁盘缓存 / 整图预览转码 / 方向校正 / 淘汰（见 media/thumbnail-service.cjs）
const { createThumbnailService } = require('./media/thumbnail-service.cjs');
// 索引服务：目录扫描 / 元数据 / 导入准备 / 感知哈希（见 media/index-service.cjs）
const { createIndexService } = require('./media/index-service.cjs');
// 内容指纹持久缓存（路径 + 体积 + mtime → fileId）：缩略图 / 预览缓存键与导入准备共用
const { createFileIdCache } = require('./media/identity-cache.cjs');
// 本地性能计量：阶段耗时 / 命中计数 / 读写字节 / 事件循环延迟（只留内存，不落盘）
const { createPerfMetrics } = require('./perf.cjs');

const stat = promisify(fs.stat);

/**
 * 媒体管线组合根。
 *
 * 负责实例化缓存、限流器与两个服务（缩略图 / 索引），把它们接在一起并注册 IPC。
 * 具体实现分别在 `media/thumbnail-service.cjs` 与 `media/index-service.cjs`：
 * 两个服务只通过参数共享缓存、限流器与哈希缓存，不互相 require。
 */
function createMediaPipeline({
  userDataDir,
  nativeImage,
  logger,
  authorizeRoot,
  isPathAuthorized,
  UNAUTHORIZED_ERROR,
  perf,
}) {
  // 主进程传入同一份实例；单测直接构造管线时用轻量实例（不装事件循环监视器）
  const metrics = perf ?? createPerfMetrics({ monitorEventLoop: false });

  // ---------------------------------------------------------------------------
  // 并发控制：所有磁盘/解码密集型任务都必须限流，避免 EMFILE 与内存尖峰
  // ---------------------------------------------------------------------------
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

  /**
   * 图片尺寸缓存落在 userData 根下，由一个独立的 JSON 文件承载 ——
   * 不并进 config.json：那是「用户配置 + 标注资产」，写它会轮转 .bak、影响恢复链路，
   * 而尺寸是可以随时重建的派生数据，不该混进去。
   */
  const sizeCache = createSizeCache({
    filePath: path.join(userDataDir, 'metadata-size-cache.json'),
    logger,
    metrics,
    label: 'sizeCache',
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
    metrics,
    label: 'exifCache',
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
    metrics,
    label: 'hashMemo',
    isValidValue: (value) => typeof value === 'string' && /^[0-9a-f]{16}$/i.test(value),
  });

  // 两层感知哈希缓存：进程内 LRU（缩略图 / 索引共用）+ 跨会话派生缓存
  const hashCache = createHashCache({ hashMemo });

  /**
   * 内容指纹持久缓存：整个主进程只此一份。
   *
   * 三处共用它：compute-file-ids（数据资产 IPC）、prepare-ingest（导入准备）、
   * 缩略图 / 预览缓存 key（按内容而非路径计费）。分成两份实例会各自持有内存快照、
   * 互相覆盖 file-ids.json。
   */
  const fileIdCache = createFileIdCache({
    filePath: path.join(userDataDir, 'file-ids.json'),
    logger,
    metrics,
    label: 'fileIds',
  });

  const thumbnailService = createThumbnailService({
    userDataDir,
    logger,
    nativeImage,
    exifCache,
    hashCache,
    heicConverter,
    thumbLimiter,
    heicLimiter,
    statLimiter,
    resolveFileId: (filePath, stats) => fileIdCache.resolve(filePath, stats),
    metrics,
  });

  const indexService = createIndexService({
    nativeImage,
    isPathAuthorized,
    sizeCache,
    exifCache,
    hashCache,
    fileIdCache,
    thumbnail: thumbnailService,
    prepareLimiter,
    hashLimiter,
    statLimiter,
    metrics,
  });

  const {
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
  } = thumbnailService;

  const {
    scanDirectory,
    cancelScan,
    readMetadata,
    prepareIngest,
    computeImageHash,
    lookupImageHashes,
    trimHashCache,
  } = indexService;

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
    perf: metrics,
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
    /** 内容指纹持久缓存（与 data-assets 的 compute-file-ids 共用同一份实例） */
    computeFileIds: (paths) => fileIdCache.computeIds(paths),
    resolveFileId: (filePath, stats) => fileIdCache.resolve(filePath, stats),
    /** 退出前同步落盘内容指纹缓存（与 data-assets 共用） */
    flushFileIds: () => fileIdCache.flushSync(),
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
