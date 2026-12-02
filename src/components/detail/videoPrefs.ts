/**
 * 视频播放器的用户偏好（音量 / 静音 / 倍速 / 循环 / 画质）。
 *
 * 为什么单独放一个模块：这份偏好的读写、取值校验与默认值必须只有一处实现，
 * 否则「控制条改的值」与「下次打开时读到的值」很容易悄悄错开。
 * 存储失败（隐私模式 / 存储不可用）一律静默回退，不影响播放。
 */

/** 倍速档位 */
export const SPEED_OPTIONS = [0.5, 0.75, 1, 1.25, 1.5, 2];

/** 画质：适应窗口（等比缩放）/ 原始尺寸（1:1 像素，可拖动查看细节） */
export type QualityMode = 'fit' | 'actual';

export interface VideoPrefs {
  volume: number;
  muted: boolean;
  rate: number;
  loop: boolean;
  quality: QualityMode;
}

const PREFS_KEY = 'pm.videoPlayer.prefs';

const DEFAULT_PREFS: VideoPrefs = {
  volume: 1,
  muted: false,
  rate: 1,
  loop: false,
  quality: 'fit',
};

/** 读取上次的播放偏好（音量 / 倍速 / 循环 / 画质），失败时静默回退默认值 */
export function loadPrefs(): VideoPrefs {
  try {
    const raw = window.localStorage.getItem(PREFS_KEY);
    if (!raw) return DEFAULT_PREFS;
    const parsed = JSON.parse(raw) as Partial<VideoPrefs>;
    const rate = SPEED_OPTIONS.includes(parsed.rate as number) ? (parsed.rate as number) : 1;
    const volume = typeof parsed.volume === 'number' ? Math.min(1, Math.max(0, parsed.volume)) : 1;
    return {
      volume,
      muted: parsed.muted === true,
      rate,
      loop: parsed.loop === true,
      quality: parsed.quality === 'actual' ? 'actual' : 'fit',
    };
  } catch {
    return DEFAULT_PREFS;
  }
}

/** 写入播放偏好；存储不可用时忽略（隐私模式不影响播放） */
export function savePrefs(prefs: VideoPrefs): void {
  try {
    window.localStorage.setItem(PREFS_KEY, JSON.stringify(prefs));
  } catch {
    /* 忽略：隐私模式 / 存储不可用不影响播放 */
  }
}
