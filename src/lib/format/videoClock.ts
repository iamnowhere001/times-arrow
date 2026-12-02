/**
 * 视频时间码格式化。
 *
 * 与 `format.ts` 里的 `formatVideoDuration` 语义不同：那个面向「时长的粗展示」，
 * 无效值返回空串；这里面向控制条的时间码，0 必须显示成 `0:00`，
 * 且不做四舍五入（播放进度按秒向下取整更符合「已经播到第几秒」的直觉）。
 */

/** 秒 → 「3:07」/「1:02:03」；用于控制条时间码（0 也要显示成 0:00） */
export const formatClock = (seconds: number): string => {
  if (!Number.isFinite(seconds) || seconds < 0) return '0:00';
  const total = Math.floor(seconds);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const pad = (n: number) => String(n).padStart(2, '0');
  return h > 0 ? `${h}:${pad(m)}:${pad(s)}` : `${m}:${pad(s)}`;
};
