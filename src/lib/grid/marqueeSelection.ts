import { findRowAt, type GridRow } from '@/lib/grid/justifiedLayout';

/**
 * 框选矩形与网格行的相交判定（纯函数）。
 *
 * 输入坐标一律是**内容坐标系**（滚动容器内容层的坐标），框选起点在拖动开始时
 * 就钉在这个坐标系里，所以自动滚动时选框与卡片会一起移动。
 */
export interface MarqueeBox {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
}

/**
 * 与框相交的卡片 id（按行优先、行内列顺序返回，与列表顺序一致）。
 * 只返回相交的卡片，不在这里改动选择集 —— 选择模式（替换 / 追加）由调用方决定。
 */
export function collectMarqueeHits(rows: readonly GridRow[], box: MarqueeBox): string[] {
  if (rows.length === 0) return [];
  const left = Math.min(box.x1, box.x2);
  const right = Math.max(box.x1, box.x2);
  const top = Math.min(box.y1, box.y2);
  const bottom = Math.max(box.y1, box.y2);
  const first = Math.max(0, findRowAt(rows as GridRow[], top));
  const last = Math.min(rows.length - 1, findRowAt(rows as GridRow[], bottom));
  const ids: string[] = [];
  for (let r = first; r <= last; r += 1) {
    const row = rows[r];
    if (!row) continue;
    if (row.top + row.height <= top || row.top >= bottom) continue;
    for (const cell of row.cells) {
      if (cell.left + cell.width > left && cell.left < right) ids.push(cell.photo.id);
    }
  }
  return ids;
}
