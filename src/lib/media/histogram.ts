/**
 * 直方图（纯逻辑）：从 RGBA 像素算红 / 绿 / 蓝 / 亮度四通道的分箱计数。
 *
 * 只做计算，不碰 DOM：调用方把当前预览缩到小画布再取出 ImageData 传进来。
 * 小画布取样（例如 96×96）既快又稳，翻页时不会因为逐像素遍历大图卡住主线程。
 */

export interface HistogramBins {
  red: number[];
  green: number[];
  blue: number[];
  luma: number[];
  /** 四通道里的最大计数，画柱状图时用来归一化 */
  max: number;
  /** 实际参与统计的像素数 */
  samples: number;
}

/** 统一用 64 档：足够看出高光溢出与暗部聚集，画在 220px 宽的面板里也不糊 */
export const HISTOGRAM_BINS = 64;

/**
 * 计算直方图。
 * `pixelStride` 表示每隔多少个 RGBA 像素取一个（默认 1，即全部统计）；
 * 小画布取样后通常保持 1，处理整张大图时调大可以线性降本。
 */
export function computeHistogram(
  rgba: Uint8ClampedArray | Uint8Array,
  pixelStride = 1
): HistogramBins {
  const red = new Array<number>(HISTOGRAM_BINS).fill(0);
  const green = new Array<number>(HISTOGRAM_BINS).fill(0);
  const blue = new Array<number>(HISTOGRAM_BINS).fill(0);
  const luma = new Array<number>(HISTOGRAM_BINS).fill(0);
  const stride = Math.max(1, Math.floor(pixelStride));
  const step = stride * 4;
  let samples = 0;

  for (let i = 0; i + 3 < rgba.length; i += step) {
    const r = rgba[i];
    const g = rgba[i + 1];
    const b = rgba[i + 2];
    const y = Math.round(0.2126 * r + 0.7152 * g + 0.0722 * b);
    red[Math.min(HISTOGRAM_BINS - 1, (r * HISTOGRAM_BINS) >> 8)] += 1;
    green[Math.min(HISTOGRAM_BINS - 1, (g * HISTOGRAM_BINS) >> 8)] += 1;
    blue[Math.min(HISTOGRAM_BINS - 1, (b * HISTOGRAM_BINS) >> 8)] += 1;
    luma[Math.min(HISTOGRAM_BINS - 1, (y * HISTOGRAM_BINS) >> 8)] += 1;
    samples += 1;
  }

  let max = 0;
  for (let i = 0; i < HISTOGRAM_BINS; i += 1) {
    if (red[i] > max) max = red[i];
    if (green[i] > max) max = green[i];
    if (blue[i] > max) max = blue[i];
    if (luma[i] > max) max = luma[i];
  }

  return { red, green, blue, luma, max, samples };
}

/** 把某个通道换算成 0..1 的柱高（max 为 0 时返回全 0） */
export function normalizeHistogramChannel(channel: readonly number[], max: number): number[] {
  if (max <= 0) return channel.map(() => 0);
  return channel.map((value) => Math.min(1, value / max));
}
