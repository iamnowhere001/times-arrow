/**
 * 网格间距的两档偏好。
 *
 * 2026-12-09 收紧：原先「舒适 8px / 紧凑 4px」在任何主流照片应用里都找不到对应值，
 * 照片之间被一条明显的走廊隔开，浏览时视线落在缝上而不是画面上。
 * Apple Photos 的照片缝 1~2px，Google Photos 2~4px；间距的作用是「分开」而不是「留白」，
 * 呼吸感应该由行高（缩放滑块）给，不该由缝给。
 *
 * 这里只定义「卡片之间的 gap」，卡片自己的内边距仍由 justifiedLayout 的
 * CARD_PADDING 唯一决定 —— 两处必须一起变，见 tests/unit/gridLayout.test.ts。
 */

export type GridDensity = 'compact' | 'comfortable';

/** 偏好落在 localStorage：与时光画廊密度、幻灯片间隔同一套轻量做法，失败静默回退默认值 */
const STORAGE_KEY = 'photominder.gridDensity';

/**
 * 行内 gap（CSS px）。净留白 = gap + CARD_PADDING * 2：
 * 紧凑 0 + 2 = 2px（几乎贴齐）；舒适 2 + 2 = 4px（一条细缝）。
 */
export const GRID_GAP_BY_DENSITY: Record<GridDensity, number> = {
  compact: 0,
  comfortable: 2,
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
