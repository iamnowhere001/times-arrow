/**
 * 网格间距的两档偏好（P2-4 · 2026-12-02）。
 *
 * 审查结论是「净 4px 太密」：卡片间距 2px + 两侧各 1px 内边距，照片之间只剩
 * 一条缝。但把默认值直接改成 8px 会推翻 v0.7.x 里「网格更紧凑」的刻意决策，
 * 所以做成两档：舒适（净 8px）默认，紧凑（净 4px）保留给习惯看更多照片的人。
 *
 * 这里只定义「卡片之间的 gap」，卡片自己的内边距仍由 justifiedLayout 的
 * CARD_PADDING 唯一决定 —— 两处必须一起变，见 tests/unit/gridLayout.test.ts。
 */

export type GridDensity = 'compact' | 'comfortable';

/** 偏好落在 localStorage：与时光画廊密度、幻灯片间隔同一套轻量做法，失败静默回退默认值 */
const STORAGE_KEY = 'photominder.gridDensity';

/**
 * 行内 gap（CSS px）。净留白 = gap + CARD_PADDING * 2：
 * 紧凑 2 + 2 = 4px；舒适 6 + 2 = 8px。
 */
export const GRID_GAP_BY_DENSITY: Record<GridDensity, number> = {
  compact: 2,
  comfortable: 6,
};

export const DEFAULT_GRID_DENSITY: GridDensity = 'comfortable';

export function loadGridDensity(): GridDensity {
  try {
    const saved = window.localStorage.getItem(STORAGE_KEY);
    return saved === 'compact' ? 'compact' : DEFAULT_GRID_DENSITY;
  } catch {
    return DEFAULT_GRID_DENSITY;
  }
}

export function saveGridDensity(density: GridDensity): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, density);
  } catch {
    // 隐私模式 / 存储被禁用：只影响下次启动的偏好，不值得打断用户
  }
}
