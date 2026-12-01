/**
 * 缩略图耗时采样（v0.7.2 · F20）。
 *
 * 刻意做成「默认关闭、只在带 `?perf=1` 启动时开启」：
 * 性能读数不该变成常驻开销，也不该变成需要上报的指标 ——
 * 这个产品不接遥测，所以「测量」只能是本地的一次性动作。
 *
 * 用法（开发态）：`npm run dev` 后打开 `http://127.0.0.1:3000/?perf=1`，
 * 在控制台执行 `__pmPerf.thumbs()` 看 p50 / p95 / max。
 */

const MAX_SAMPLES = 600;

let enabled = false;
const samples: number[] = [];

export function enableThumbPerf(): void {
  enabled = true;
}

export const isThumbPerfEnabled = (): boolean => enabled;

/** 记录一次「请求 → 拿到地址」的耗时（含主进程生成，不含图片解码） */
export function recordThumbDuration(ms: number): void {
  if (!enabled) return;
  samples.push(ms);
  if (samples.length > MAX_SAMPLES) samples.shift();
}

export interface ThumbPerfReport {
  count: number;
  p50: number;
  p95: number;
  max: number;
}

const percentile = (sorted: number[], ratio: number): number => {
  if (sorted.length === 0) return 0;
  const index = Math.min(sorted.length - 1, Math.floor(sorted.length * ratio));
  return Math.round(sorted[index] * 10) / 10;
};

export function thumbPerfReport(): ThumbPerfReport {
  const sorted = [...samples].sort((a, b) => a - b);
  return {
    count: sorted.length,
    p50: percentile(sorted, 0.5),
    p95: percentile(sorted, 0.95),
    max: percentile(sorted, 1),
  };
}

export function resetThumbPerf(): void {
  samples.length = 0;
}
