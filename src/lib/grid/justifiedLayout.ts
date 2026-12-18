import type { Photo } from '@/types';

/**
 * 网格的「唯一几何入口」：justified 行布局 + 行定位。
 *
 * 从 ImageGrid.tsx 抽出来的原因不止是文件太大 —— 行宽一旦超过内容区就会撑出
 * 横向滚动条，而这类几何错误只能靠纯函数用例钉住（渲染层测不到 clientWidth
 * 与 padding 的差值）。布局常量与 ImageCard 的 className 必须成对修改，见
 * tests/unit/gridLayout.test.ts 的静态断言。
 */

/** 卡片内边距（单边）：对应 ImageCard 的 `p-px` = 1px */
export const CARD_PADDING = 1;
/** 卡片中图片区之外占用的固定高度：只剩上下内边距 */
export const CARD_CHROME_HEIGHT = CARD_PADDING * 2;
/**
 * 缺省间距（= 紧凑档）。真实调用方总会显式传 `GRID_GAP_BY_DENSITY[density]`，
 * 这个默认值只服务于纯函数单测与「忘了传」的兜底，必须与紧凑档保持一致。
 * 两张相邻卡片各带 1px 内边距，所以 gap=0 时照片之间仍有 2px 的缝。
 */
export const GRID_GAP = 0;

/**
 * 尺寸未知时的兜底比例（宽 / 高）。
 *
 * 曾经用 4:3：一张 3:4 的竖拍照片被塞进 4:3 的卡片，`object-contain` 只占 56% 宽，
 * 两侧各空 22% —— 图库里看到的就是一片片白洞。兜底比例的意义是「最不坏」，
 * 而 1:1 对竖拍、横拍、截屏都只差一半，不会把任何一类撑得离谱。
 */
const FALLBACK_IMAGE_ASPECT = 1;
/** 极端长图 / 全景的比例钳制，避免单张卡片把整行撑得不可用 */
const MIN_IMAGE_ASPECT = 0.2;
const MAX_IMAGE_ASPECT = 5;
/** 行高下限：太矮的缩略图没有辨识度 */
const MIN_ROW_HEIGHT = 48;

/**
 * 卡片在布局里的宽高比上限（宽 / 高）。
 *
 * 真实比例比它更扁的图（网页长截图、全景条）不按真实比例参与铺行：放大档位下
 * 一张 8:1 的图算出来的行高只有一百多像素，单张就占满一整行 —— 一整行浪费在
 * 一条小图上。这里按 2.5:1 的卡片与相邻照片共行，内容在卡片内 object-contain
 * 居中（不裁切，见 ADR-025）。
 * 2.5 高于横屏手机截屏（19.5:9 ≈ 2.17），常见宽图不受影响。
 */
export const MAX_CARD_ASPECT = 2.5;

/**
 * 长图隔离阈值（宽 / 高）：比它更窄的长图（网页长截图）不参与普通行，独占一行。
 * 与普通照片共行时它只分到 0.2 份行高，卡片宽只剩几十像素；独占一行后高度
 * 按缩放档位放大，宽度按真实比例跟着回来（见 ADR-044）。
 * 0.4 低于手机竖屏截屏（9:19.5 ≈ 0.46），常见竖图不受影响。
 */
export const TALL_ISOLATION_ASPECT = 0.4;

/**
 * 独占一行的长图高度上限 = 目标行高的倍数（同时不超过容器宽度）。
 * 跟着缩放滑块走：50% 档普通图只有 100px 高，长图不该仍固定占 1000px。
 */
const TALL_MAX_HEIGHT_FACTOR = 4;

export interface GridCell {
  photo: Photo;
  left: number;
  width: number;
}

export interface GridRow {
  top: number;
  /** 图片区高度（不含内边距 / 名称行） */
  height: number;
  cells: GridCell[];
}

export interface GridLayout {
  rows: GridRow[];
  /** 下标与 items 对齐：每一项所在的行号 */
  rowOfItem: number[];
  totalHeight: number;
}

export interface GridLayoutOptions {
  /**
   * 末行也尝试铺满容器宽度。默认 false：图库末行保持目标行高，几张照片不被放大。
   * 时间线的按日章节打开它——一天只有一两张时，小图缩在左边会像布局坏掉。
   */
  stretchLastRow?: boolean;
  /** 末行拉伸的最大行高（像素）：超过后停在封顶高度，由调用方把未满行居中 */
  lastRowMaxHeight?: number;
}

/**
 * 取照片的展示宽高比（真实比例，含极端值钳制）。
 * 手机截屏（约 9:19.5）、竖幅人像、全景都会被如实保留 —— 长图因此得到更高的卡片，
 * 配合图片区的 object-contain，画面内容（含截屏里的文字）不会被裁掉。
 * 布局怎么用它（宽图卡片化、长图独占一行）由 `buildGridLayout` 决定，这里只回答
 * 「这张照片到底是什么形状」。
 *
 * 取值优先级（三级，全项目只走这一个入口）：
 * 1. `gridAspect`：缩略图加载后实测的宽高比。缩略图已按 EXIF 方向校正、且保持原比例，
 *    所以它比元数据更贴近「眼睛看到的形状」，且不依赖 IPC 回填是否跑完；
 * 2. `dimensions`：磁盘元数据里的真实像素尺寸；
 * 3. 1:1 兜底。
 */
export function photoAspect(photo: Photo): number {
  const measured = photo.gridAspect;
  if (measured && Number.isFinite(measured) && measured > 0) {
    return Math.min(MAX_IMAGE_ASPECT, Math.max(MIN_IMAGE_ASPECT, measured));
  }
  const dim = photo.dimensions;
  if (!dim || !dim.width || !dim.height) return FALLBACK_IMAGE_ASPECT;
  const aspect = dim.width / dim.height;
  if (!Number.isFinite(aspect) || aspect <= 0) return FALLBACK_IMAGE_ASPECT;
  return Math.min(MAX_IMAGE_ASPECT, Math.max(MIN_IMAGE_ASPECT, aspect));
}

/**
 * 居中行布局（justified rows，类似 Google Photos / Flickr）：
 * 按原始顺序把照片逐行铺满容器宽度，同一行共用行高、宽度按各自比例分配。
 * 好处：排序顺序不变、行内不留空隙、普通照片的卡片比例与照片一致（不裁切内容）。
 * 两个例外（见 ADR-044）：比 MAX_CARD_ASPECT 更扁的宽图按 2.5:1 卡片参与铺行，
 * 比 TALL_ISOLATION_ASPECT 更窄的长图独占一行；两者的内容都由 object-contain 完整显示。
 *
 * `containerWidth` 必须是**内容区可用宽度**（已扣掉滚动容器的横向 padding），
 * 不是 `clientWidth`。后者含 padding，直接拿来铺行会让最右一张越出内容区。
 *
 * 不变式：任意输入下，每行右边界 <= containerWidth（浮点误差除外）。
 * 行高的一切钳制都不得越过 `fitHeight`，否则行宽必然反超容器宽度。
 */
export function buildGridLayout(
  items: Photo[],
  containerWidth: number,
  targetRowHeight: number,
  gap: number = GRID_GAP,
  options: GridLayoutOptions = {}
): GridLayout {
  const rows: GridRow[] = [];
  const rowOfItem: number[] = new Array(items.length);
  if (containerWidth <= 0 || items.length === 0) {
    return { rows, rowOfItem, totalHeight: 0 };
  }

  let buffer: Array<{ photo: Photo; aspect: number; index: number }> = [];
  let ratioSum = 0;
  let top = 0;

  const flush = (completeRow: boolean) => {
    if (buffer.length === 0) return;
    // 解 sum(aspect) * h + 内边距 + 间距 = 容器宽度，得到「恰好铺满」的图片区高度
    const chrome = CARD_PADDING * 2 * buffer.length + gap * (buffer.length - 1);
    const fitHeight = Math.max(1, (containerWidth - chrome) / ratioSum);
    // 末行默认不拉伸，避免寥寥几张被放大得离谱；
    // 打开 stretchLastRow 时按 lastRowMaxHeight 封顶，仍保证行宽不越过容器。
    const maxStretchHeight = completeRow ? Infinity : (options.lastRowMaxHeight ?? Infinity);
    const canStretch = completeRow || options.stretchLastRow === true;
    let height = canStretch
      ? Math.min(fitHeight, maxStretchHeight)
      : Math.min(fitHeight, targetRowHeight);
    // 单张极端竖图不该把行撑得比容器还高；独占一行的长图同时受缩放档位封顶
    height = Math.min(height, containerWidth, targetRowHeight * TALL_MAX_HEIGHT_FACTOR);
    // 下限不能反过来突破 fitHeight：窄窗口 + 超宽全景图时会让整行超宽
    height = Math.max(height, Math.min(MIN_ROW_HEIGHT, fitHeight));

    let left = 0;
    const cells: GridCell[] = buffer.map((entry) => {
      const width = entry.aspect * height + CARD_PADDING * 2;
      const cell: GridCell = { photo: entry.photo, left, width };
      left += width + gap;
      rowOfItem[entry.index] = rows.length;
      return cell;
    });

    rows.push({ top, height, cells });
    top += height + CARD_CHROME_HEIGHT + gap;
    buffer = [];
    ratioSum = 0;
  };

  for (let i = 0; i < items.length; i += 1) {
    const aspect = photoAspect(items[i]);
    if (aspect < TALL_ISOLATION_ASPECT) {
      // 极端长图独占一行：先把前面累积的行按末行收掉（不拉伸），再让长图自己成行。
      // 与普通照片共行时它只分到 aspect 份行高，宽会被压成一条细线。
      flush(false);
      buffer.push({ photo: items[i], aspect, index: i });
      ratioSum += aspect;
      flush(true);
      continue;
    }
    // 极端宽图按卡片比例上限参与铺行：不再单张占满整行
    const cardAspect = Math.min(aspect, MAX_CARD_ASPECT);
    buffer.push({ photo: items[i], aspect: cardAspect, index: i });
    ratioSum += cardAspect;
    const chrome = CARD_PADDING * 2 * buffer.length + gap * (buffer.length - 1);
    // 本行已「矮」到目标行高以下 → 收行
    if ((containerWidth - chrome) / ratioSum <= targetRowHeight) flush(true);
  }
  flush(false);

  return { rows, rowOfItem, totalHeight: rows.length > 0 ? top - gap : 0 };
}

/** 一行的实际内容宽度（最后一张卡片的右边缘）：用于判断未铺满的行是否需要居中 */
export function gridRowWidth(row: GridRow): number {
  const last = row.cells[row.cells.length - 1];
  return last ? last.left + last.width : 0;
}

/** 二分查找：返回 top <= y 的最后一行下标 */
export function findRowAt(rows: GridRow[], y: number): number {
  let lo = 0;
  let hi = rows.length - 1;
  let ans = 0;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (rows[mid].top <= y) {
      ans = mid;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  return ans;
}
