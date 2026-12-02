/**
 * 「已缓冲到哪」的取值。
 *
 * 单独成纯函数是因为 `TimeRanges` 的遍历最容易写错，而它只依赖元素当前状态：
 * 取**包含当前播放位置**的那一段缓冲的末端，找不到时退回最后一段的末端。
 * 直接取 `buffered.end(length - 1)` 在拖动过之后会显示成整条缓冲，
 * 用户会误以为已经可以无缝播放。
 */

/**
 * 取包含当前播放位置的缓冲段末端（秒）。
 * 没有任何缓冲区间时返回 `null`，调用方据此保留旧值。
 */
export function bufferedEndAt(video: HTMLVideoElement): number | null {
  if (video.buffered.length === 0) return null;
  const t = video.currentTime;
  let end = video.buffered.end(video.buffered.length - 1);
  for (let i = 0; i < video.buffered.length; i += 1) {
    if (t >= video.buffered.start(i) - 0.5 && t <= video.buffered.end(i) + 0.5) {
      end = video.buffered.end(i);
      break;
    }
  }
  return end;
}
