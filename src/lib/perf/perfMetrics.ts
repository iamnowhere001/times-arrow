/**
 * 渲染层本地性能采样（只留最近若干条毫秒数，不写盘、不上报）。
 *
 * 四条用户路径：
 * - startup：页面导航开始 → 首屏照片卡片完成绘制；
 * - search：搜索词变化 → 结果绘制完成；
 * - details：选中照片 → 详情面板预览图 onLoad；
 * - quicklook：进入 / 翻到一张图 → QuickLook 首帧 ready。
 *
 * 数据只在「数据与备份 · 健康检查」的只读性能折叠区里展示，供本机优化前后对比。
 */

export type PerfPath = 'startup' | 'search' | 'details' | 'quicklook';

export interface PerfStats {
  count: number;
  p50: number;
  p95: number;
  max: number;
}

const MAX_SAMPLES = 120;
const samples: Record<PerfPath, number[]> = {
  startup: [],
  search: [],
  details: [],
  quicklook: [],
};

const round1 = (value: number): number => Math.round(value * 10) / 10;

export function recordPerfSample(path: PerfPath, ms: number): void {
  if (!Number.isFinite(ms) || ms < 0) return;
  const list = samples[path];
  list.push(round1(ms));
  if (list.length > MAX_SAMPLES) list.shift();
}

function summarize(list: number[]): PerfStats {
  if (list.length === 0) return { count: 0, p50: 0, p95: 0, max: 0 };
  const sorted = [...list].sort((a, b) => a - b);
  const at = (ratio: number) =>
    sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * ratio))];
  return {
    count: sorted.length,
    p50: at(0.5),
    p95: at(0.95),
    max: sorted[sorted.length - 1],
  };
}

export interface RendererPerfReport {
  paths: Record<PerfPath, PerfStats>;
}

export function getRendererPerfReport(): RendererPerfReport {
  return {
    paths: {
      startup: summarize(samples.startup),
      search: summarize(samples.search),
      details: summarize(samples.details),
      quicklook: summarize(samples.quicklook),
    },
  };
}

/** 首屏照片进入渲染后调用：performance.now() 是相对页面导航开始的毫秒数 */
export function recordStartupFirstScreen(): void {
  recordPerfSample('startup', performance.now());
}

export function resetRendererPerf(): void {
  for (const key of Object.keys(samples) as PerfPath[]) samples[key] = [];
}
