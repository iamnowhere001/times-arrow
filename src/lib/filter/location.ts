/**
 * 图库「位置」语义（v0.7.2 · F11 / F19）。
 *
 * 本模块只回答一件事：**这条照片是不是在当前选中的来源 / 文件夹里**。
 * 它是文件夹树（侧栏）与条件条（顶栏）共用的唯一判定入口 ——
 * 两处若各写一份前缀匹配，就一定会出现「树里高亮但这个目录的照片没出现」
 * 这类和前几轮 K20 同源的错误。
 *
 * 三个刻意的设计：
 * 1. 位置不并进 `PhotoFilters`（理由见 `LibraryLocation` 的注释）；
 * 2. 路径包含关系复用 `@/lib/persistence/sources` 的 `isSameOrInsideDir`，
 *    它按路径段边界判断，`/photos-2023` 不会被当成 `/photos` 的子目录；
 * 3. `sourcePath` 是显式值，不从 `folderPath` 反推 —— 允许来源套来源。
 */

import type { LibraryLocation, Photo } from '@/types';
import { basenameOfPath, isSameOrInsideDir, normalizeDirPath } from '@/lib/persistence/sources';

/** 未按位置收窄（= 整个图库） */
export const EMPTY_LOCATION: LibraryLocation = { sourcePath: null, folderPath: null };

/** 是否处于某个来源 / 文件夹之内 */
export const hasLocation = (location: LibraryLocation): boolean => location.sourcePath !== null;

/**
 * 位置真正生效的目录：优先当前文件夹，其次是来源根。
 * `folderPath` 若因配置残留比来源更短，按来源兜底（见 `normalizeLocation`）。
 */
export const locationScopePath = (location: LibraryLocation): string | null =>
  location.folderPath ?? location.sourcePath;

/** 把任意来源的值补全成合法位置：缺来源时位置整体作废，文件夹不得越出来源 */
export function normalizeLocation(input?: Partial<LibraryLocation> | null): LibraryLocation {
  if (!input || typeof input.sourcePath !== 'string' || input.sourcePath.length === 0) {
    return EMPTY_LOCATION;
  }
  const sourcePath = normalizeDirPath(input.sourcePath);
  const rawFolder = typeof input.folderPath === 'string' ? input.folderPath : '';
  if (!rawFolder) return { sourcePath, folderPath: null };
  const folderPath = normalizeDirPath(rawFolder);
  // 文件夹必须落在来源之内，否则视为「整个来源」—— 不让一个坏值把视图指向空集合
  if (folderPath === sourcePath) return { sourcePath, folderPath: null };
  if (!isSameOrInsideDir(folderPath, sourcePath)) return { sourcePath, folderPath: null };
  return { sourcePath, folderPath };
}

/** 两处位置是否等价（用于避免重复 setState） */
export const locationEquals = (a: LibraryLocation, b: LibraryLocation): boolean =>
  a.sourcePath === b.sourcePath && a.folderPath === b.folderPath;

/** 取文件所在目录；根目录返回 `/` */
export function dirOfFile(filePath: string): string {
  const normalized = normalizeDirPath(filePath);
  const index = normalized.lastIndexOf('/');
  if (index <= 0) return '/';
  return normalized.slice(0, index);
}

/**
 * 单张照片是否落在当前位置。
 *
 * 没有磁盘路径的条目（拖放降级、内存预览）一律**不进**位置视图：
 * 位置是磁盘结构，凭空猜一个目录只会让「这里到底有什么」变得不可解释。
 */
export function isPhotoInLocation(photo: Photo, location: LibraryLocation): boolean {
  const scope = locationScopePath(location);
  if (!scope) return true;
  const filePath = photo.path;
  if (!filePath) return false;
  return isSameOrInsideDir(dirOfFile(filePath), scope);
}

/** 按位置收窄列表，保持原有顺序（调用方通常已经排好序） */
export function applyLocationScope(photos: Photo[], location: LibraryLocation): Photo[] {
  if (!hasLocation(location)) return photos;
  return photos.filter((photo) => isPhotoInLocation(photo, location));
}

export interface LocationBreadcrumb {
  /** 来源根的名称（路径末级） */
  sourceName: string;
  /** 相对来源根的各级目录名；空数组表示就在来源根 */
  segments: string[];
  /** 拼好的路径标题，如 `Photos › 2024 › 旅行` */
  label: string;
  /** 还能不能返回上级（来源根之上没有「上级」） */
  canGoUp: boolean;
}

/**
 * 面包屑：来源名 + 相对来源的每一段目录。
 *
 * 只靠 `location` 自己就能算出来：`sourcePath` 是显式值，
 * 末级名称与相对段落都能从字符串推出，不必回头查来源列表 ——
 * 这意味着「来源刚被移除、位置还没跟着清掉」的瞬间也能画出正确的路径。
 */
export function deriveLocationBreadcrumb(location: LibraryLocation): LocationBreadcrumb | null {
  if (!location.sourcePath) return null;

  const sourcePath = normalizeDirPath(location.sourcePath);
  const sourceName = basenameOfPath(sourcePath);

  const folder = location.folderPath;
  const segments: string[] = [];
  if (folder && folder !== sourcePath) {
    const base = sourcePath === '/' ? 1 : sourcePath.length + 1;
    const relative = normalizeDirPath(folder).slice(base);
    if (relative) segments.push(...relative.split('/').filter(Boolean));
  }

  const label = [sourceName, ...segments].join(' › ');
  return { sourceName, segments, label, canGoUp: segments.length > 0 };
}

/**
 * 返回上一级：从子目录回到父目录，从来源根回到「整个图库」。
 * 返回 `null` 表示应该清空位置（调用方写 `EMPTY_LOCATION`）。
 */
export function parentLocation(location: LibraryLocation): LibraryLocation | null {
  if (!location.sourcePath) return null;
  if (!location.folderPath) return null;

  const parent = dirOfFile(location.folderPath);
  const sourcePath = normalizeDirPath(location.sourcePath);
  if (parent === sourcePath || !isSameOrInsideDir(parent, sourcePath)) {
    return { sourcePath, folderPath: null };
  }
  return { sourcePath, folderPath: parent };
}

/**
 * 位置选择器：把「点了哪个节点」翻译成新位置。
 * `folderPath` 传 `null` 表示点的是来源根；点已选中的同一节点则回到全部来源。
 */
export function selectLocation(
  current: LibraryLocation,
  sourcePath: string,
  folderPath: string | null
): LibraryLocation {
  const next = normalizeLocation({ sourcePath, folderPath });
  const alreadyHere = locationEquals(current, next);
  if (!alreadyHere) return next;
  // 再点一次当前节点 = 退回整个来源（来源根则退回整个图库）
  if (next.folderPath) return { sourcePath: next.sourcePath, folderPath: null };
  return EMPTY_LOCATION;
}
