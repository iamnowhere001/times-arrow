'use strict';

const { monitorEventLoopDelay } = require('perf_hooks');

/**
 * 本地性能计量（本机内存环形缓冲，不写盘、不上报、不新增网络出口）。
 *
 * 为什么要有它：ROADMAP §6.1 的启动 / 搜索 / 首屏 / 详情 / 缓存字节长期写「未实测」，
 * 没有可重复对比的数字，「优化」只能靠猜。这里只记**汇总读数**：
 * 每阶段 p50 / p95 / max、计数器（命中 / 生成）、读写字节数、事件循环延迟；
 * 不保存任何照片路径或文件名 —— 诊断包可以安全带上这份汇总。
 *
 * 运行只占常数内存：每个阶段最多保留 512 个样本，超出丢弃最旧样本。
 */

const MAX_SAMPLES = 512;

const round1 = (value) => Math.round(value * 10) / 10;
const roundMb = (bytes) => Math.round((bytes / (1024 * 1024)) * 100) / 100;

function summarizeSamples(samples) {
  if (!samples || samples.length === 0) {
    return { count: 0, p50: 0, p95: 0, max: 0 };
  }
  const sorted = [...samples].sort((a, b) => a - b);
  const at = (ratio) => sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * ratio))];
  return {
    count: sorted.length,
    p50: round1(at(0.5)),
    p95: round1(at(0.95)),
    max: round1(sorted[sorted.length - 1]),
  };
}

/**
 * @param {{ monitorEventLoop?: boolean, clock?: () => number }} [options]
 */
function createPerfMetrics({ monitorEventLoop = true, clock = () => Date.now() } = {}) {
  const startedAt = clock();
  /** @type {Map<string, { samples: number[], count: number }>} */
  const timings = new Map();
  /** @type {Map<string, number>} */
  const counters = new Map();
  const bytes = { read: 0, written: 0 };

  let loopDelay = null;
  if (monitorEventLoop) {
    try {
      loopDelay = monitorEventLoopDelay({ resolution: 10 });
      loopDelay.enable();
    } catch {
      loopDelay = null;
    }
  }

  const now = () => {
    const [sec, nano] = process.hrtime();
    return sec * 1000 + nano / 1e6;
  };

  return {
    /** 记一次阶段耗时（毫秒） */
    timing(name, ms) {
      if (typeof name !== 'string' || !Number.isFinite(ms) || ms < 0) return;
      let entry = timings.get(name);
      if (!entry) {
        entry = { samples: [], count: 0 };
        timings.set(name, entry);
      }
      entry.count += 1;
      entry.samples.push(round1(ms));
      if (entry.samples.length > MAX_SAMPLES) entry.samples.shift();
    },

    /** 包裹异步操作并按耗时计时；异常也计时后原样抛出 */
    async measure(name, task) {
      const started = now();
      try {
        return await task();
      } finally {
        this.timing(name, now() - started);
      }
    },

    count(name, delta = 1) {
      if (typeof name !== 'string' || !Number.isFinite(delta)) return;
      counters.set(name, (counters.get(name) ?? 0) + delta);
    },

    recordBytes(kind, amount) {
      if (!Number.isFinite(amount) || amount <= 0) return;
      if (kind === 'read') bytes.read += amount;
      else if (kind === 'written') bytes.written += amount;
    },

    /** 同步汇总快照：只有数字，没有任何路径 */
    snapshot() {
      const phases = {};
      for (const [name, entry] of timings) {
        phases[name] = { ...summarizeSamples(entry.samples), total: entry.count };
      }
      let eventLoopDelayMs = { count: 0, p50: 0, p95: 0, max: 0 };
      if (loopDelay && loopDelay.count > 0) {
        eventLoopDelayMs = {
          count: loopDelay.count,
          p50: round1(loopDelay.percentile(50) / 1e6),
          p95: round1(loopDelay.percentile(95) / 1e6),
          max: round1(loopDelay.max / 1e6),
        };
      }
      return {
        collectedAt: clock(),
        uptimeMs: Math.max(0, clock() - startedAt),
        phases,
        counters: Object.fromEntries(counters),
        bytes: {
          read: bytes.read,
          written: bytes.written,
          readMB: roundMb(bytes.read),
          writtenMB: roundMb(bytes.written),
        },
        eventLoopDelayMs,
      };
    },

    reset() {
      timings.clear();
      counters.clear();
      bytes.read = 0;
      bytes.written = 0;
      loopDelay?.reset?.();
    },

    dispose() {
      try {
        loopDelay?.disable?.();
      } catch {
        /* 进程退出路径忽略 */
      }
    },
  };
}

module.exports = { createPerfMetrics };
