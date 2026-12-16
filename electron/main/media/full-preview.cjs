'use strict';

const crypto = require('crypto');

/**
 * 整图预览（HEIC / .livp 转出的 `full-*` / `livp-*`）的编码口径。
 *
 * 为什么要有上限：一张 4000×3000 的 HEIC 为了在详情面板里显示 600px 宽的预览，
 * 被转成 2.4 MB 的 4000×3000 JPEG，再在渲染进程里解码成约 46 MB 的位图。
 * 整图预览是磁盘上最大的一类派生数据，这个上限同时压磁盘与内存。
 *
 * 只缩小、不放大；已经在上限内的图不重新编码（避免二次压缩损失与白烧 CPU）。
 */

/** 最长边上限：足够 QuickLook 在 5K 屏上看清，又不会留下 4800 万像素的位图 */
const FULL_PREVIEW_MAX_EDGE = 2560;
/** 预览用质量：与缩略图的 80 接近，肉眼与 0.92 的差别远小于体积差别 */
const FULL_PREVIEW_QUALITY = 82;
/**
 * 编码口径版本：改变上限 / 质量时必须自增，缓存 key 会跟着变，
 * 旧的超大 `full-*` 会自然失效并被按需重新生成。
 *
 * 第 3 代起 key 从「路径 + 体积 + mtime」改为**内容指纹 `fileId`**：
 * 重命名 / 移动后整图预览不重建，重复照片共用一份。版本仍写进文件名前缀。
 */
const FULL_PREVIEW_VERSION = 3;

/**
 * 整图预览的两类来源：HEIC 转码与 `.livp` 包内主图。
 *
 * 它们共用一套预算与代际规则，所以前缀放在这里，而不是各自实现。
 */
const FULL_PREVIEW_PREFIXES = ['full-', 'livp-'];
const FULL_PREVIEW_KINDS = ['full', 'livp'];

/**
 * 当前代际的缓存文件名前缀（不含连字符）：`full-v3` / `livp-v3`。
 *
 * 版本必须出现在**文件名**里，而不能只混进哈希：只有混进哈希时，旧档位文件
 * 既不会被命中（键变了），也无法被认出（名字还是 `full-<hash>.jpg`），
 * 结果就是永久占着磁盘。写进前缀之后，清理可以按名字判断，不必逐个解码。
 */
const fullPreviewCachePrefix = (kind) => `${kind}-v${FULL_PREVIEW_VERSION}`;

/** 按内容指纹生成整图预览缓存 key（正式路径） */
function fullPreviewCacheKey(kind, fileId, size) {
  const digest = crypto
    .createHash('sha1')
    .update(`${kind}|v${FULL_PREVIEW_VERSION}|f:${fileId}|${size}`)
    .digest('hex');
  return `${fullPreviewCachePrefix(kind)}-${digest}`;
}

/** 指纹不可用时的路径兜底 key（`tmp-` 标记，随旧代际一起清理） */
function fullPreviewPathKey(kind, filePath, stats) {
  const digest = crypto
    .createHash('sha1')
    .update(
      `${kind}|v${FULL_PREVIEW_VERSION}|path:${filePath}|${stats.size}|${Math.floor(stats.mtimeMs)}`
    )
    .digest('hex');
  return `${fullPreviewCachePrefix(kind)}tmp-${digest}`;
}

/**
 * 是否是上一代（或更早）的整图预览缓存文件。
 *
 * 只按名字判断，不 stat、不读盘：启动清理要能在上万个缓存文件里一眼挑出它们。
 * 普通缩略图（`t*` 文件名）一律返回 false —— 它们的预算与淘汰规则另算。
 */
function isLegacyFullPreviewName(name) {
  const base = name.endsWith('.jpg') ? name.slice(0, -4) : name;
  const kind = FULL_PREVIEW_KINDS.find((candidate) => base.startsWith(`${candidate}-`));
  if (!kind) return false;
  const rest = base.slice(kind.length + 1);
  const versionMatch = /^v(\d+)(?:tmp)?-/.exec(rest);
  if (!versionMatch) return true;
  return Number(versionMatch[1]) !== FULL_PREVIEW_VERSION;
}

/**
 * 把一张已解码的图编码成整图预览。
 *
 * @param {{ getSize: () => { width: number, height: number }, resize: Function, toJPEG: Function }} image
 * @param {{ maxEdge?: number, quality?: number }} [options]
 * @returns {Buffer}
 */
function encodeFullPreview(image, options = {}) {
  const maxEdge = options.maxEdge ?? FULL_PREVIEW_MAX_EDGE;
  const quality = options.quality ?? FULL_PREVIEW_QUALITY;
  const { width, height } = image.getSize();
  const longest = Math.max(width || 0, height || 0);
  if (!longest || longest <= maxEdge) return image.toJPEG(quality);

  const ratio = maxEdge / longest;
  const resized = image.resize({
    width: Math.max(1, Math.round(width * ratio)),
    height: Math.max(1, Math.round(height * ratio)),
    quality: 'good',
  });
  return resized.toJPEG(quality);
}

module.exports = {
  encodeFullPreview,
  fullPreviewCachePrefix,
  fullPreviewCacheKey,
  fullPreviewPathKey,
  isLegacyFullPreviewName,
  FULL_PREVIEW_MAX_EDGE,
  FULL_PREVIEW_PREFIXES,
  FULL_PREVIEW_QUALITY,
  FULL_PREVIEW_VERSION,
};
