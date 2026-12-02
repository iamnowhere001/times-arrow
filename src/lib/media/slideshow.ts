/**
 * 幻灯片自动播放间隔（QuickLook）。
 *
 * 选项、记忆键、读写集中在这一处：间隔菜单、顶栏秒数、播放计时器都要用同一份，
 * 免得「菜单里能选的值」与「读回来的值」各写一遍后慢慢走偏。
 */

/** 幻灯片自动播放间隔选项（秒） */
export const SLIDESHOW_INTERVAL_OPTIONS = [2, 3, 5, 8, 12] as const;
export const SLIDESHOW_INTERVAL_STORAGE_KEY = 'pm:slideshow-interval';
export const DEFAULT_SLIDESHOW_INTERVAL = 3;

export type SlideshowInterval = (typeof SLIDESHOW_INTERVAL_OPTIONS)[number];

/** 读取上次选择的间隔：与时光画廊的密度偏好同样落在 localStorage，失败静默回退默认值 */
export function readSlideshowInterval(): number {
  try {
    const raw = window.localStorage.getItem(SLIDESHOW_INTERVAL_STORAGE_KEY);
    const parsed = raw ? Number(raw) : NaN;
    if ((SLIDESHOW_INTERVAL_OPTIONS as readonly number[]).includes(parsed)) return parsed;
  } catch {
    /* 隐私模式 / 存储被禁用时忽略 */
  }
  return DEFAULT_SLIDESHOW_INTERVAL;
}

/** 记住本次选择，下次打开预览沿用；存储不可用时静默忽略 */
export function persistSlideshowInterval(seconds: number): void {
  try {
    window.localStorage.setItem(SLIDESHOW_INTERVAL_STORAGE_KEY, String(seconds));
  } catch {
    /* 忽略 */
  }
}
