/**
 * 列表视图的列宽模型。
 *
 * 名称列不存宽度：它永远吃掉「容器宽度 - 其余列」。这样窗口变宽时文件名能直接用上
 * 多出来的空间，而不是像旧实现那样被 280px 的硬上限卡住；用户拖拽名称列右侧的分隔线时，
 * 实际变化的是右侧那一列的宽度（与访达一致：相邻两列一增一减，总宽不变）。
 *
 * 其余列存的是「用户偏好宽度」，并落在 localStorage —— 与网格间距同一套轻量做法，
 * 不写进 config.json，避免为一个纯界面偏好动数据模型。
 */

export type ListColumnKey = 'name' | 'dateTaken' | 'dateModified' | 'dateCreated' | 'size';

export interface ListColumnWidths {
  dateTaken: number;
  dateModified: number;
  dateCreated: number;
  size: number;
}

export interface ListColumnVisibility {
  dateTaken: boolean;
  dateCreated: boolean;
}

/** 相邻两列的分隔线：拖动时左列增、右列减 */
export interface ListColumnBoundary {
  left: 'name' | 'dateTaken' | 'dateModified' | 'dateCreated';
  right: 'dateTaken' | 'dateModified' | 'dateCreated' | 'size';
}

/** 选择框 / 收藏两列固定宽度：只放一个复选框或图标，没有拖拽的意义 */
export const LIST_SELECT_COLUMN_WIDTH = 64;
export const LIST_FAVORITE_COLUMN_WIDTH = 56;

export const LIST_NAME_MIN_WIDTH = 160;
export const LIST_DATE_MIN_WIDTH = 128;
export const LIST_SIZE_MIN_WIDTH = 80;

/** 日期列在收窄时按「内容创建时间 → 创建时间」的顺序先隐藏，与旧容器查询断点一致 */
export const LIST_DATE_TAKEN_MIN_CONTAINER = 820;
export const LIST_DATE_CREATED_MIN_CONTAINER = 980;

export const DEFAULT_LIST_COLUMN_WIDTHS: ListColumnWidths = {
  dateTaken: 160,
  dateModified: 160,
  dateCreated: 160,
  size: 100,
};

const STORAGE_KEY = 'photominder.listColumnWidths';

const clamp = (value: number, min: number, max: number): number =>
  Math.min(max, Math.max(min, value));

const minWidthOf = (key: ListColumnKey): number => {
  if (key === 'name') return LIST_NAME_MIN_WIDTH;
  if (key === 'size') return LIST_SIZE_MIN_WIDTH;
  return LIST_DATE_MIN_WIDTH;
};

/** 当前容器宽度下哪些日期列可见；宽度未测量（0）时先只保留必定能放下的列 */
export function listColumnVisibility(containerWidth: number): ListColumnVisibility {
  return {
    dateTaken: containerWidth >= LIST_DATE_TAKEN_MIN_CONTAINER,
    dateCreated: containerWidth >= LIST_DATE_CREATED_MIN_CONTAINER,
  };
}

/** 名称列能拿到的宽度：容器减去固定列与所有可见日期 / 大小列 */
export function listNameWidth(
  containerWidth: number,
  widths: ListColumnWidths,
  visibility: ListColumnVisibility
): number {
  const fixed =
    LIST_SELECT_COLUMN_WIDTH +
    LIST_FAVORITE_COLUMN_WIDTH +
    widths.dateModified +
    widths.size +
    (visibility.dateTaken ? widths.dateTaken : 0) +
    (visibility.dateCreated ? widths.dateCreated : 0);
  return Math.max(LIST_NAME_MIN_WIDTH, containerWidth - fixed);
}

/**
 * 表头可拖拽的分隔线。名称列右侧接「第一个可见的日期列」，
 * 其余相邻列直接成对；大小列右侧不设把手（拖它只会让表格超出容器）。
 */
export function listColumnBoundaries(visibility: ListColumnVisibility): ListColumnBoundary[] {
  const boundaries: ListColumnBoundary[] = [
    { left: 'name', right: visibility.dateTaken ? 'dateTaken' : 'dateModified' },
  ];
  if (visibility.dateTaken) boundaries.push({ left: 'dateTaken', right: 'dateModified' });
  if (visibility.dateCreated) {
    boundaries.push(
      { left: 'dateModified', right: 'dateCreated' },
      { left: 'dateCreated', right: 'size' }
    );
  } else {
    boundaries.push({ left: 'dateModified', right: 'size' });
  }
  return boundaries;
}

/**
 * 按拖拽位移算出新宽度。位移为正 = 分隔线向右拖。
 *
 * 名称列是派生宽度，因此拖它时只改右列：右列变窄 → 名称列自然变宽；
 * 右列变宽最多到「名称列只剩最小宽度」为止，避免宽窗口里把文件名挤没。
 */
export function resizeListColumns(
  widths: ListColumnWidths,
  containerWidth: number,
  visibility: ListColumnVisibility,
  boundary: ListColumnBoundary,
  delta: number
): ListColumnWidths {
  if (boundary.left === 'name') {
    const right = boundary.right as 'dateTaken' | 'dateModified';
    const current = widths[right];
    const nameWidth = listNameWidth(containerWidth, widths, visibility);
    const max = current + Math.max(0, nameWidth - LIST_NAME_MIN_WIDTH);
    const next = clamp(current - delta, minWidthOf(right), max);
    return { ...widths, [right]: Math.round(next) };
  }

  const left = boundary.left;
  const right = boundary.right;
  const leftWidth = widths[left];
  const rightWidth = widths[right];
  const minDelta = -(leftWidth - minWidthOf(left));
  const maxDelta = rightWidth - minWidthOf(right);
  const applied = clamp(delta, minDelta, maxDelta);
  return {
    ...widths,
    [left]: Math.round(leftWidth + applied),
    [right]: Math.round(rightWidth - applied),
  };
}

const readWidth = (value: unknown, fallback: number, min: number, max: number): number =>
  typeof value === 'number' && Number.isFinite(value)
    ? clamp(Math.round(value), min, max)
    : fallback;

/** 读取偏好；损坏 / 缺失 / 越界一律回默认值，不打断启动 */
export function loadListColumnWidths(): ListColumnWidths {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return { ...DEFAULT_LIST_COLUMN_WIDTHS };
    const parsed = JSON.parse(raw) as Partial<ListColumnWidths>;
    return {
      dateTaken: readWidth(parsed.dateTaken, DEFAULT_LIST_COLUMN_WIDTHS.dateTaken, 128, 480),
      dateModified: readWidth(
        parsed.dateModified,
        DEFAULT_LIST_COLUMN_WIDTHS.dateModified,
        128,
        480
      ),
      dateCreated: readWidth(parsed.dateCreated, DEFAULT_LIST_COLUMN_WIDTHS.dateCreated, 128, 480),
      size: readWidth(parsed.size, DEFAULT_LIST_COLUMN_WIDTHS.size, 80, 240),
    };
  } catch {
    return { ...DEFAULT_LIST_COLUMN_WIDTHS };
  }
}

export function saveListColumnWidths(widths: ListColumnWidths): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(widths));
  } catch {
    // 隐私模式 / 存储被禁用：只影响下次启动的列宽，不值得打断用户
  }
}
