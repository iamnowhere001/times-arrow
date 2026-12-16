'use strict';

const crypto = require('crypto');
const { FULL_PREVIEW_PREFIXES } = require('./full-preview.cjs');

/**
 * 缩略图磁盘缓存的纯函数与预算常量。
 *
 * 缓存目录的 IO、访问索引（thumbAccess）与清理流程仍留在媒体管线的工厂闭包内；
 * 这里只放不依赖管线状态、可被主进程测试直接喂数据的那部分。
 */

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

/**
 * 缩略图渲染管线版本。
 * 改变像素处理方式（缩放算法、JPEG 质量）或尺寸口径时必须自增：
 * 文件名前缀会跟着换代号，旧文件在启动清理时按名字删除，后续按需重建。
 *
 * 第 4 代起缓存 key 从「路径 + 体积 + mtime」改为**内容指纹 `fileId`**：
 * 重命名 / 移动不重建，完全重复的照片共用一份；key 里仍带 `size`（与身份口径一致，
 * 缓存是可重建的派生数据，最坏情况是显示错图，清理时按代际重建）。
 */
const THUMB_RENDER_VERSION = 4;
/** 当前代际的缓存文件名前缀：`t4-<sha1>.jpg` */
const thumbGenerationPrefix = () => `t${THUMB_RENDER_VERSION}`;

/**
 * 按内容指纹生成缓存 key（正式路径）。
 * digest 输入包含渲染代际、fileId、体积与档位：`fileId` 本身已由体积 + 头尾各 64KB 得出，
 * 这里再带一次 `size` 是防御性口径，不影响重命名 / 移动（两者跨重命名保持不变）。
 */
function thumbCacheKeyForFile(fileId, size, maxSize) {
  const digest = crypto
    .createHash('sha1')
    .update(`${THUMB_RENDER_VERSION}|f:${fileId}|${size}|${maxSize}`)
    .digest('hex');
  return `${thumbGenerationPrefix()}-${digest}`;
}

/**
 * 路径 key：只给「指纹尚未就绪 / 读不到文件」的极少数路径兜底。
 * 用 `t4tmp-` 标记为临时命名，代际清理规则把它们与旧代际一样按名字处理。
 */
function thumbCacheKeyForPath(filePath, stats, maxSize) {
  const digest = crypto
    .createHash('sha1')
    .update(
      `${THUMB_RENDER_VERSION}|path:${filePath}|${stats.size}|${Math.floor(stats.mtimeMs)}|${maxSize}`
    )
    .digest('hex');
  return `${thumbGenerationPrefix()}tmp-${digest}`;
}

/** 该缓存文件名属于哪一类（整图预览 / 普通缩略图） */
function thumbEntryKind(name) {
  return FULL_PREVIEW_PREFIXES.some((prefix) => name.startsWith(prefix)) ? 'full' : 'thumb';
}

/**
 * 是否是上一代（或更早）的普通缩略图缓存文件。
 *
 * 与整图预览同一口径：代际写进文件名前缀，旧文件既不会被命中、也能被认出并删掉。
 * 认三种形态：
 *   1. 早期纯 40 位 sha1 文件名；
 *   2. 带代际的 `t<N>-<digest>` / `t<N>tmp-<digest>`，只要版本不是当前代际；
 * 非这两种形态的文件（健康检查样本、手工放进去的图片等）一律不算旧缓存。
 */
const LEGACY_THUMB_NAME_RE = /^[0-9a-f]{40}$/;
const GENERATION_THUMB_NAME_RE = /^t(\d+)(?:tmp)?-[0-9a-f]{40}$/;

function isLegacyThumbName(name) {
  const base = name.endsWith('.jpg') ? name.slice(0, -4) : name;
  if (FULL_PREVIEW_PREFIXES.some((prefix) => base.startsWith(prefix))) return false;
  if (LEGACY_THUMB_NAME_RE.test(base)) return true;
  const generation = GENERATION_THUMB_NAME_RE.exec(base);
  if (!generation) return false;
  return Number(generation[1]) !== THUMB_RENDER_VERSION;
}

/**
 * 纯函数：按最后访问时间挑出要淘汰的文件名，直到剩余体积不超过预算。
 *
 * 放在工厂外面，才能被主进程测试直接喂数据。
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

// 注意：必须使用 pm://<host>/... 形式。
// pm:///thumb/x 这类「空 host」写法会被 Chromium 折叠成 host=thumb，导致路径解析错位。
const thumbUrlForKey = (key) => `pm://local/thumb/${key}.jpg`;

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

module.exports = {
  thumbEntryKind,
  chooseThumbPruneTargets,
  thumbUrlForKey,
  thumbCacheKeyForFile,
  thumbCacheKeyForPath,
  THUMB_RENDER_VERSION,
  thumbGenerationPrefix,
  isLegacyThumbName,
  THUMB_BUDGET_BYTES,
  FULL_PREVIEW_BUDGET_BYTES,
  PRUNE_TARGET_RATIO,
  PRUNE_MIN_ENTRIES,
};
