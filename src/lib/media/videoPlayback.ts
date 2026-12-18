/**
 * 视频播放的纯计算：倍速步进、双击分区、逐帧步进与时间钳制。
 *
 * 与 `videoErrors` / `videoBuffered` 放在同一层：组件只负责把结果接到事件上，
 * 规则本身可以单测锁住，避免「键盘调倍速」与「菜单选倍速」各写一套换算。
 */

/** 倍速档位：从 0.25× 慢放到 3×，步进与菜单共用同一份列表 */
export const SPEED_OPTIONS = [0.25, 0.5, 0.75, 1, 1.25, 1.5, 1.75, 2, 3] as const;

/** 逐帧步进的默认帧长：浏览器不暴露帧率，按常见 30fps 取约值 */
export const FRAME_STEP_SECONDS = 1 / 30;

/** 双击左右两侧的可快进 / 快退区域比例（各占画面宽度的 28%） */
export const DOUBLE_CLICK_EDGE_RATIO = 0.28;

/** 双击画面后的语义 */
export type SurfaceDoubleClickAction = 'seek-back' | 'seek-forward' | 'fullscreen';

/** 读取偏好时校验倍速是否属于标准档位 */
export const isPlaybackRate = (value: unknown): value is number =>
  typeof value === 'number' && SPEED_OPTIONS.some((option) => option === value);

/**
 * 按方向步进到相邻的倍速档位。
 *
 * 当前值不在标准档位内（旧偏好或外部写入）时，按方向找最近的标准档位，
 * 而不是跳回 1× —— 那样用户按一次 `>` 会突然从 1.1× 变成 1.25× 或 1×，
 * 方向感是对的，但跳变幅度取决于 current 落在哪一段。
 */
export function stepSpeed(current: number, direction: 1 | -1): number {
  const exactIndex = SPEED_OPTIONS.findIndex((option) => Math.abs(option - current) < 1e-6);
  if (exactIndex !== -1) {
    const nextIndex = Math.min(SPEED_OPTIONS.length - 1, Math.max(0, exactIndex + direction));
    return SPEED_OPTIONS[nextIndex];
  }
  if (direction > 0) {
    return (
      SPEED_OPTIONS.find((option) => option > current) ?? SPEED_OPTIONS[SPEED_OPTIONS.length - 1]
    );
  }
  return [...SPEED_OPTIONS].reverse().find((option) => option < current) ?? SPEED_OPTIONS[0];
}

/** 把时间钳制到 [0, duration]；时长未知时只保证非负 */
export function clampPlaybackTime(time: number, duration: number): number {
  if (!Number.isFinite(time)) return 0;
  const max = Number.isFinite(duration) && duration > 0 ? duration : Number.POSITIVE_INFINITY;
  return Math.min(max, Math.max(0, time));
}

/** 以 30fps 为步长前后移动一帧，并钳制在片长范围内 */
export function stepFrameTime(current: number, direction: 1 | -1, duration: number): number {
  return clampPlaybackTime(current + direction * FRAME_STEP_SECONDS, duration);
}

/**
 * 双击画面落在哪个区域：
 * - 左右各 28% 是快退 / 快进 10 秒；
 * - 中间 44% 仍是原来的全屏 / 退出全屏。
 *
 * 用相对画面左侧的偏移量而不是 `clientX`，这样全屏 / 面板内 / 画中画恢复后
 * 区域划分始终按实际显示宽度算。
 */
export function surfaceDoubleClickAction(offsetX: number, width: number): SurfaceDoubleClickAction {
  if (!(width > 0) || !Number.isFinite(offsetX)) return 'fullscreen';
  const ratio = offsetX / width;
  if (ratio <= DOUBLE_CLICK_EDGE_RATIO) return 'seek-back';
  if (ratio >= 1 - DOUBLE_CLICK_EDGE_RATIO) return 'seek-forward';
  return 'fullscreen';
}
