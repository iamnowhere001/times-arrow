'use strict';

const { FULL_PREVIEW_PREFIXES } = require('./full-preview.cjs');

/**
 * 缩略图磁盘缓存的纯函数与预算常量。
 *
 * 缓存目录的 IO、访问索引（thumbAccess）与清理流程仍留在 media-pipeline.cjs 的工厂闭包内；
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
 */
const THUMB_RENDER_VERSION = 3;
/** 当前代际的缓存文件名前缀：`t3-<sha1>.jpg` */
const thumbGenerationPrefix = () => `t${THUMB_RENDER_VERSION}`;

/** 该缓存文件名属于哪一类（整图预览 / 普通缩略图） */
function thumbEntryKind(name) {
  return FULL_PREVIEW_PREFIXES.some((prefix) => name.startsWith(prefix)) ? 'full' : 'thumb';
}

/**
 * 是否是上一代（或更早）的普通缩略图缓存文件。
 *
 * 与整图预览同一口径：代际写进文件名前缀，旧文件既不会被命中、也能被认出并删掉。
 * 旧实现是**纯 40 位 sha1** 文件名；只认这种形态，避免把目录里其它来源的文件
 * （健康检查样本、手工放进去的图片等）误当旧缓存删掉。
 * 整图预览（`full-*` / `livp-*`）交给 `isLegacyFullPreviewName`，这里一律跳过。
 */
const LEGACY_THUMB_NAME_RE = /^[0-9a-f]{40}$/;

function isLegacyThumbName(name) {
  const base = name.endsWith('.jpg') ? name.slice(0, -4) : name;
  if (FULL_PREVIEW_PREFIXES.some((prefix) => base.startsWith(prefix))) return false;
  return LEGACY_THUMB_NAME_RE.test(base);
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
  THUMB_RENDER_VERSION,
  thumbGenerationPrefix,
  isLegacyThumbName,
  THUMB_BUDGET_BYTES,
  FULL_PREVIEW_BUDGET_BYTES,
  PRUNE_TARGET_RATIO,
  PRUNE_MIN_ENTRIES,
};
