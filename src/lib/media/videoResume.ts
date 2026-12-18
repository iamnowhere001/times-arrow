/**
 * 视频续播位置（仅会话内记忆）。
 *
 * 为什么只放内存、不落 localStorage：
 * - 播放进度按内容指纹（`assetKeyOf`，优先 `fileId`）记录，重命名 / 移动后仍能续上；
 * - 但 `docs/data-model.md` 明确「localStorage 只装开关与视图偏好」，播放进度属于
 *   新的持久化字段，需要走数据模型评审；在评审之前先做会话内续播：
 *   切换条目再回来不会从头开始，关闭应用后自然清空。
 *
 * 用统一 LRU（`createLruCache`）而不是手写 Map：容量有上限、命中刷新最近使用，
 * 长时间浏览大量视频也不会只增不减。
 */

import { createLruCache } from '@/lib/cache/cacheManager';

const MAX_REMEMBERED = 200;

/** 小于这个位置不值得续播：刚开头几秒从头更符合直觉 */
export const RESUME_MIN_SECONDS = 5;
/** 离结尾不足这么多秒视为已看完，不再续播（避免一打开就跳结尾） */
export const RESUME_END_MARGIN = 3;

interface RememberedPosition {
  time: number;
  duration: number;
}

const positions = createLruCache<string, RememberedPosition>(
  'videoResume',
  MAX_REMEMBERED,
  'volatile'
);

/** 位置是否值得记住 / 恢复 */
export function isResumablePosition(time: number, duration: number): boolean {
  if (!Number.isFinite(time) || !Number.isFinite(duration)) return false;
  if (duration <= 0) return false;
  return time >= RESUME_MIN_SECONDS && time <= duration - RESUME_END_MARGIN;
}

/**
 * 记住某个视频的当前位置；位置回到开头 / 接近结尾时删除旧记录。
 * 这样「从头重看」不会被上一次的进度立刻拽回去，播完后也不会停在结尾。
 */
export function rememberPosition(key: string, time: number, duration: number): void {
  if (!key) return;
  if (!isResumablePosition(time, duration)) {
    positions.delete(key);
    return;
  }
  positions.set(key, { time, duration });
}

/** 读取可恢复位置；当前片长下已不值得续播时返回 null */
export function recallPosition(key: string, duration: number): number | null {
  if (!key) return null;
  const saved = positions.get(key);
  if (!saved) return null;
  if (!isResumablePosition(saved.time, duration)) return null;
  return saved.time;
}

/** 主动忘掉某个视频的进度（例如播放结束） */
export function forgetPosition(key: string): void {
  positions.delete(key);
}

/** 清空全部记忆（测试隔离用） */
export function clearRememberedPositions(): void {
  positions.clear();
}
