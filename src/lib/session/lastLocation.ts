/**
 * 「上次在哪」—— 一个跨重启的会话锚点。
 *
 * 为什么不是把位置直接持久化：ADR-018 把位置定为**导航状态**而不是筛选条件，
 * 位置进 `PhotoFilters` 会让智能相簿按路径存下文件夹、改名即失效。这里守住同一条线 ——
 * 快照是**独立字段**，只回答「上次你停在这」，不参与任何相簿、不参与 `filtersEqual`。
 *
 * 为什么是显式恢复而不是自动跳转：启动就落到某个文件夹，等于替用户决定他这次要做什么，
 * 而且来源被拔掉时会看到一个空库却不知道为什么。所以这里只产出「可以续做」的判断与一句文案，
 * 要不要跳由用户点。
 *
 * 过期与失效：超过 `LAST_LOCATION_MAX_AGE_MS` 或来源已不在常驻来源列表里，
 * 一律当作不可续做 —— 一个指向半年前某个移动硬盘的提示，比没有提示更糟。
 */

import type { LastLocationSnapshot, LibraryLocation } from '@/types';
import { basenameOfPath, normalizeDirPath } from '@/lib/persistence/sources';
import { hasLocation, normalizeLocation } from '@/lib/filter/location';

export type { LastLocationSnapshot };

/** 30 天没回来，就不再提示「继续上次」 */
export const LAST_LOCATION_MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000;

/** 当前位置 → 快照；不在任何位置时返回 null（调用方据此决定是否保留旧值） */
export function toLastLocationSnapshot(
  location: LibraryLocation,
  now: number = Date.now()
): LastLocationSnapshot | null {
  if (!hasLocation(location) || !location.sourcePath) return null;
  return { sourcePath: location.sourcePath, folderPath: location.folderPath, savedAt: now };
}

/**
 * 读配置时的校验：只接受结构完整的快照，并用 `normalizeLocation` 把
 * 「文件夹跑到来源外面」这类残留值收回来（来源整体还在，只是文件夹那一层作废）。
 */
export function normalizeLastLocationSnapshot(raw: unknown): LastLocationSnapshot | null {
  if (!raw || typeof raw !== 'object') return null;
  const value = raw as Partial<LastLocationSnapshot>;
  if (typeof value.sourcePath !== 'string' || value.sourcePath.length === 0) return null;
  if (typeof value.savedAt !== 'number' || !Number.isFinite(value.savedAt)) return null;

  const location = normalizeLocation({
    sourcePath: value.sourcePath,
    folderPath: typeof value.folderPath === 'string' ? value.folderPath : null,
  });
  if (!location.sourcePath) return null;

  return {
    sourcePath: location.sourcePath,
    folderPath: location.folderPath,
    savedAt: value.savedAt,
  };
}

/**
 * 能不能续做：来源仍在、且没有过期。
 *
 * `availableSourcePaths` 由调用方传入「当前可用的常驻来源」——
 * 卷没插时来源仍在配置里，但不该被推荐，所以判断权交给掌握可用性的那一层。
 */
export function isLastLocationResumable(
  snapshot: LastLocationSnapshot | null | undefined,
  availableSourcePaths: string[],
  now: number = Date.now()
): snapshot is LastLocationSnapshot {
  if (!snapshot) return false;
  if (now - snapshot.savedAt > LAST_LOCATION_MAX_AGE_MS) return false;
  if (now < snapshot.savedAt) return false;
  const source = normalizeDirPath(snapshot.sourcePath);
  return availableSourcePaths.some((path) => normalizeDirPath(path) === source);
}

/** 快照 → 可直接交给 `setLocation` 的位置 */
export function lastLocationToLocation(snapshot: LastLocationSnapshot): LibraryLocation {
  return normalizeLocation({ sourcePath: snapshot.sourcePath, folderPath: snapshot.folderPath });
}

/**
 * 一句文案：「旅行 / 2024-06」。
 * 只取相对来源的最后两段：再长的路径在 36px 的情境条里也读不完。
 */
export function describeLastLocation(snapshot: LastLocationSnapshot): string {
  const sourcePath = normalizeDirPath(snapshot.sourcePath);
  const sourceName = basenameOfPath(sourcePath) || sourcePath;
  if (!snapshot.folderPath) return sourceName;

  const folder = normalizeDirPath(snapshot.folderPath);
  if (folder === sourcePath) return sourceName;
  const relative = folder.startsWith(`${sourcePath}/`)
    ? folder.slice(sourcePath.length + 1)
    : folder;
  const parts = relative.split('/').filter(Boolean).slice(-2);
  return parts.length > 0 ? `${sourceName} / ${parts.join('/')}` : sourceName;
}
