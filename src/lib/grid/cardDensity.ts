/**
 * 网格卡片的信息层级（按卡片渲染宽度分三档）。
 *
 * 缩到最小档时，一屏几十张卡片如果都挂着文件名条与角标，文字会盖过照片本身。
 * 这里只回答「这张卡片该露出多少信息」，不决定卡片几何：
 * 几何仍由 justified 行布局给出，信息全部叠在图片区内部，切档不会让布局跳动。
 */

export type CardInfoDensity = 'large' | 'medium' | 'small';

/** 大档起算宽度（CSS px）：显示文件名与标签点 */
export const CARD_LARGE_MIN_WIDTH = 220;
/** 中档起算宽度（CSS px）：只显示收藏态；更窄进入小档，只留图 */
export const CARD_MEDIUM_MIN_WIDTH = 140;

export function cardInfoDensity(cardWidth: number): CardInfoDensity {
  if (!Number.isFinite(cardWidth) || cardWidth < CARD_MEDIUM_MIN_WIDTH) return 'small';
  if (cardWidth < CARD_LARGE_MIN_WIDTH) return 'medium';
  return 'large';
}
