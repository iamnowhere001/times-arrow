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

/**
 * 把 RGBA 转灰度（Rec. 601 亮度），同时累计曝光统计。
 *
 * 旧实现先建 256 桶直方图再遍历两遍求和；这里在转灰度的一趟循环里直接累计
 * 「死黑 / 死白像素数」与亮度总和 —— 曝光分只用得到这两个量，省掉一次直方图分配
 * 与两趟 256 次遍历，结果完全等价。
 */
function toLuma(
  data: Uint8ClampedArray,
  width: number,
  height: number
): { luma: Uint8Array; clipped: number; sum: number; total: number } {
  const pixelCount = width * height;
  const luma = new Uint8Array(pixelCount);
  let clipped = 0;
  let sum = 0;
  let index = 0;
  for (let pixel = 0; pixel < pixelCount; pixel += 1) {
    const r = data[index];
    const g = data[index + 1];
    const b = data[index + 2];
    // 0–255 的整数输入：四舍五入等价于 (加权和 + 500) / 1000 取整
    const gray = ((r * 299 + g * 587 + b * 114 + 500) / 1000) | 0;
    luma[pixel] = gray;
    sum += gray;
    if (gray <= 4 || gray >= 251) clipped += 1;
    index += 4;
  }
  return { luma, clipped, sum, total: pixelCount };
}

/** 4 邻域拉普拉斯方差：对焦清晰时边缘多、方差大；糊图 / 大面积纯色时接近 0 */
function laplacianVariance(luma: Uint8Array, width: number, height: number): number {
  if (width < 3 || height < 3) return 0;
  let sum = 0;
  let sumSquares = 0;
  let count = 0;
  const lastRow = height - 1;
  const lastColumn = width - 1;
  for (let y = 1; y < lastRow; y += 1) {
    const row = y * width;
    for (let x = 1; x < lastColumn; x += 1) {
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

  const { luma, clipped, sum, total } = toLuma(data, width, height);

  const variance = laplacianVariance(luma, width, height);
  const sharpness =
    variance <= SHARP_MIN ? 0 : clamp01(Math.log1p(variance) / Math.log1p(SHARP_BENCHMARK));

  const clipRatio = total > 0 ? clipped / total : 0;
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

/** 低于这两个阈值时给用户一句能看懂的提示，而不是只给一个综合分 */
const SOFT_SHARPNESS = 0.25;
const BAD_EXPOSURE = 0.5;

/**
 * 画质问题标签：卡片与并排对比共用同一套口径。
 * 返回给用户看的短标签（偏糊 / 曝光欠佳），没有问题时返回空数组。
 */
export function qualityIssues(score: QualityScore): string[] {
  const issues: string[] = [];
  if (score.sharpness < SOFT_SHARPNESS) issues.push('偏糊');
  if (score.exposure < BAD_EXPOSURE) issues.push('曝光欠佳');
  return issues;
}
