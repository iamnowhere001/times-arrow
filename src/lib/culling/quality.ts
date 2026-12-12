/**
 * 画质评分（纯逻辑，输入是已解码的 RGBA 像素）。
 *
 * 用在 320px 的缩略图上，不读原图：连拍的废片通常是「抖了 / 糊了 / 曝光砸了」，
 * 这些在 320px 上已经足够明显，而读原图会把「先看 30% 废片」这一步变得和打开原图一样贵。
 *
 * 两个指标：
 * - **清晰度**：灰度图上的拉普拉斯方差（经典的对焦 / 运动模糊指标）；
 * - **曝光**：直方图两端的死黑死白比例 + 平均亮度偏移，避免把欠曝 / 过曝的图推成最佳。
 *
 * 分数只是**组内相对排序**，不是绝对画质评测；不要拿它跨组比较或展示成「画质 87 分」。
 */

export interface QualityScore {
  /** 拉普拉斯方差归一化后的清晰度（0–1） */
  sharpness: number;
  /** 曝光健康度（0–1） */
  exposure: number;
  /** 综合分（0–1）：清晰度权重更高 */
  score: number;
}

/** 拉普拉斯方差达到这个量级视为「很清晰」；低于 `SHARP_MIN` 视为糊 */
const SHARP_BENCHMARK = 1500;
const SHARP_MIN = 15;
/** 照片的平均亮度通常略低于中灰；偏离太多才扣分 */
const EXPOSURE_CENTER = 118;
/** 死黑 / 死白像素的惩罚系数：两端各占 10% 就基本判为废片 */
const CLIP_PENALTY = 1.5;
/** 平均亮度偏移的惩罚系数 */
const MEAN_SHIFT_PENALTY = 0.8;
const SHARP_WEIGHT = 0.72;
const EXPOSURE_WEIGHT = 0.28;

const clamp01 = (value: number): number => Math.min(1, Math.max(0, value));

/** 把 RGBA 转灰度（Rec. 601 亮度），并做直方图统计 */
function toLuma(
  data: Uint8ClampedArray,
  width: number,
  height: number
): { luma: Uint8Array; histogram: Uint32Array; total: number } {
  const luma = new Uint8Array(width * height);
  const histogram = new Uint32Array(256);
  let index = 0;
  for (let pixel = 0; pixel < luma.length; pixel += 1) {
    const r = data[index];
    const g = data[index + 1];
    const b = data[index + 2];
    const value = (r * 299 + g * 587 + b * 114) / 1000;
    const gray = value < 0 ? 0 : value > 255 ? 255 : Math.round(value);
    luma[pixel] = gray;
    histogram[gray] += 1;
    index += 4;
  }
  return { luma, histogram, total: luma.length };
}

/** 4 邻域拉普拉斯方差：对焦清晰时边缘多、方差大；糊图 / 大面积纯色时接近 0 */
function laplacianVariance(luma: Uint8Array, width: number, height: number): number {
  if (width < 3 || height < 3) return 0;
  let sum = 0;
  let sumSquares = 0;
  let count = 0;
  for (let y = 1; y < height - 1; y += 1) {
    const row = y * width;
    for (let x = 1; x < width - 1; x += 1) {
      const index = row + x;
      const value =
        4 * luma[index] -
        luma[index - 1] -
        luma[index + 1] -
        luma[index - width] -
        luma[index + width];
      sum += value;
      sumSquares += value * value;
      count += 1;
    }
  }
  if (count === 0) return 0;
  const mean = sum / count;
  return Math.max(0, sumSquares / count - mean * mean);
}

/**
 * 给一张（缩略图级别的）RGBA 图片打分。
 * 尺寸过小或数据长度不匹配时返回 0 分，由调用方退回「文件更大 / 更早」的兜底规则。
 */
export function scoreImageData(
  data: Uint8ClampedArray,
  width: number,
  height: number
): QualityScore {
  if (width < 3 || height < 3 || data.length < width * height * 4) {
    return { sharpness: 0, exposure: 0, score: 0 };
  }

  const { luma, histogram, total } = toLuma(data, width, height);

  const variance = laplacianVariance(luma, width, height);
  const sharpness =
    variance <= SHARP_MIN ? 0 : clamp01(Math.log1p(variance) / Math.log1p(SHARP_BENCHMARK));

  let clipped = 0;
  for (let value = 0; value <= 4; value += 1) clipped += histogram[value];
  for (let value = 251; value <= 255; value += 1) clipped += histogram[value];
  const clipRatio = total > 0 ? clipped / total : 0;

  let sum = 0;
  for (let value = 0; value < 256; value += 1) sum += value * histogram[value];
  const mean = total > 0 ? sum / total : 0;

  const exposure = clamp01(
    1 - clipRatio * CLIP_PENALTY - (Math.abs(mean - EXPOSURE_CENTER) / 255) * MEAN_SHIFT_PENALTY
  );

  return {
    sharpness,
    exposure,
    score: sharpness * SHARP_WEIGHT + exposure * EXPOSURE_WEIGHT,
  };
}
