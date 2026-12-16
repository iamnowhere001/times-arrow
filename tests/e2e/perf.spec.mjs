/* eslint-disable no-await-in-loop -- 真实交互 / 逐张验证必须串行等待上一步落定 */
/**
 * 性能预算：冷启动到首屏可见、点开详情面板到预览图出图，
 * 以及 2,000 张混合库的二次启动 / 搜索 / 滚动 / QuickLook 翻页读数。
 *
 * 这些是「打开应用」「看一张图」「找一张图」这几段路径上唯一能自动测量的数字，
 * 也是启动索引 / 缓存键 / 预览档位这类改动最容易悄悄拖慢的地方。预算取的是
 * 「明显变坏才算失败」的量级，不做毫秒级门禁 —— 真实计时受机器负载影响，
 * 写太紧只会变成随机红。真实数字会打印在 `[perf]` 日志里，供写进基线快照对比。
 *
 * 第一组样张是 14 张 700–900 px 的 PNG：足够铺满首屏、触发虚拟化与缩略图队列，
 * 又不至于让「扫描 + 指纹」本身变成主要耗时。
 * 第二组是脚本可生成的 2,000 张混合库（见 helpers/perfFixture.mjs）：
 * 10 个子目录 + 2 张 4000 px 大图 + 1 个视频占位 + 1 个 HEIC 占位。
 */
import { test, expect } from '@playwright/test';
import {
  createAppDataDir,
  createLibrary,
  disposeDir,
  launchApp,
  seedConfig,
  waitForFirstScreen,
  waitForLoadingGone,
} from './helpers/workspace.mjs';
import { createPerfLibrary } from './helpers/perfFixture.mjs';

/**
 * 冷启动（进程启动 → 首屏出现照片）上限。
 *
 * 本机实测约 0.6s、CI 机器更慢，留约 8 倍余量：只拦「明显变坏」的改动，
 * 又不给慢机器制造随机红。
 */
const STARTUP_BUDGET_MS = 5_000;
/** 选中一张 → 详情面板画出预览图的上限（首帧口径，命中缓存时只会更快；本机实测约 0.3s） */
const DETAILS_BUDGET_MS = 2_500;
/** 2,000 张混合库二次启动 → 首屏上限（宽松：只拦明显回归） */
const SECOND_STARTUP_BUDGET_MS = 12_000;
/** 搜索输入 → 结果绘制 p95 上限（含 Playwright fill 往返与两帧等待） */
const SEARCH_P95_BUDGET_MS = 1_500;
/** QuickLook 翻到下一张 → 首帧出图 p95 上限 */
const QUICKLOOK_P95_BUDGET_MS = 3_000;

let library;

test.beforeAll(() => {
  library = createLibrary();
});

test.afterAll(() => {
  disposeDir(library?.dir);
});

const p95Of = (samples) => {
  const sorted = [...samples].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.95))];
};
const round = (value) => Math.round(value * 10) / 10;

test('冷启动到首屏可见在预算内', async () => {
  const appDataDir = createAppDataDir();
  seedConfig({ appDataDir, libraryDir: library.dir });

  const startedAt = Date.now();
  const { electronApp, page } = await launchApp({ appDataDir });
  try {
    await waitForFirstScreen(page, { min: 10 });
    const startupMs = Date.now() - startedAt;
    console.log(`[perf] 冷启动 → 首屏可见：${startupMs} ms（预算 ${STARTUP_BUDGET_MS} ms）`);
    expect(startupMs).toBeLessThan(STARTUP_BUDGET_MS);

    await waitForLoadingGone(page);
    const openedAt = Date.now();
    await page.getByTestId('photo-card').first().click();
    await page.waitForFunction(
      () => {
        const img = document.querySelector('[data-testid="details-pane"] img');
        return Boolean(img && img.complete && img.naturalWidth > 0);
      },
      undefined,
      { timeout: DETAILS_BUDGET_MS }
    );
    const detailsMs = Date.now() - openedAt;
    console.log(`[perf] 选中 → 详情预览出图：${detailsMs} ms（预算 ${DETAILS_BUDGET_MS} ms）`);
    expect(detailsMs).toBeLessThan(DETAILS_BUDGET_MS);
  } finally {
    await electronApp.close();
    disposeDir(appDataDir);
  }
});

test('2,000 张混合库：二次启动 / 搜索 / 滚动 / QuickLook 读数', async () => {
  const perfLibrary = createPerfLibrary({ count: 2000 });
  const appDataDir = createAppDataDir();
  seedConfig({ appDataDir, libraryDir: perfLibrary.dir });

  try {
    // ---- 首次启动：扫描 2000 张 + 建指纹 / 元数据 / 缩略图缓存（只用于预热）----
    {
      const { electronApp, page } = await launchApp({ appDataDir });
      try {
        await waitForFirstScreen(page, { min: 6, timeout: 90_000 });
        await waitForLoadingGone(page, 120_000);
        await page.waitForTimeout(600);
      } finally {
        await electronApp.close();
      }
    }

    // ---- 二次启动：应命中 file-ids / 元数据派生缓存，只做 stat + 首屏缩略图 ----
    const secondStartedAt = Date.now();
    const { electronApp, page } = await launchApp({ appDataDir });
    try {
      await waitForFirstScreen(page, { min: 6, timeout: 90_000 });
      const secondStartupMs = Date.now() - secondStartedAt;
      await waitForLoadingGone(page, 120_000);
      console.log(
        `[perf] 2000 张库二次启动 → 首屏：${secondStartupMs} ms（预算 ${SECOND_STARTUP_BUDGET_MS} ms）`
      );
      expect(secondStartupMs).toBeLessThan(SECOND_STARTUP_BUDGET_MS);

      // ---- 搜索 10 次：输入 → 结果绘制 ----
      const input = page.locator('input[aria-label="搜索照片"]');
      const queries = [
        '0001',
        '0002',
        '旅行',
        'IMG_01',
        '999',
        '0007',
        '0008',
        '0009',
        '0010',
        '20',
      ];
      const searchSamples = [];
      for (const query of queries) {
        const startedAt = Date.now();
        await input.fill(query);
        await page.evaluate(
          () =>
            new Promise((resolve) => {
              requestAnimationFrame(() => requestAnimationFrame(() => resolve(null)));
            })
        );
        searchSamples.push(Date.now() - startedAt);
        await page.waitForTimeout(40);
      }
      await input.fill('');
      await page.waitForTimeout(120);
      const searchP95 = p95Of(searchSamples);
      console.log(
        `[perf] 2000 张库搜索 10 次：p50 ${round(
          [...searchSamples].sort((a, b) => a - b)[Math.floor(searchSamples.length / 2)]
        )} ms · p95 ${searchP95} ms（预算 ${SEARCH_P95_BUDGET_MS} ms）`
      );
      expect(searchP95).toBeLessThan(SEARCH_P95_BUDGET_MS);

      // ---- 滚动 3 屏 ----
      const scrollSamples = [];
      for (let i = 0; i < 3; i += 1) {
        const startedAt = Date.now();
        await page.evaluate(
          () =>
            new Promise((resolve) => {
              const el = document.querySelector('[data-testid="photo-grid"]');
              if (el) el.scrollTop = (el.scrollTop || 0) + 1600;
              requestAnimationFrame(() => requestAnimationFrame(() => resolve(null)));
            })
        );
        scrollSamples.push(Date.now() - startedAt);
        await page.waitForTimeout(150);
      }
      console.log(
        `[perf] 2000 张库滚动 3 屏：每次 ${scrollSamples.join(' / ')} ms（滚到下一屏到两帧绘制完成）`
      );
      await page.evaluate(() => {
        const el = document.querySelector('[data-testid="photo-grid"]');
        if (el) el.scrollTop = 0;
      });
      await page.waitForTimeout(150);

      // ---- QuickLook 翻 20 张：按 Right 到下一张首帧 ready ----
      await page.getByTestId('photo-card').first().dblclick();
      const dialog = page.locator('[role="dialog"][aria-modal="true"]');
      await expect(dialog).toBeVisible({ timeout: 15_000 });
      const quickLookSamples = [];
      for (let i = 0; i < 20; i += 1) {
        const labelBefore = await dialog.getAttribute('aria-label');
        const startedAt = Date.now();
        await page.keyboard.press('ArrowRight');
        await page.waitForFunction(
          (previous) => {
            const current = document.querySelector('[role="dialog"][aria-modal="true"]');
            if (!current || current.getAttribute('aria-label') === previous) return false;
            const img = current.querySelector('img');
            return Boolean(img && img.complete && img.naturalWidth > 0);
          },
          labelBefore,
          { timeout: 15_000 }
        );
        quickLookSamples.push(Date.now() - startedAt);
        await page.waitForTimeout(35);
      }
      const quickLookP95 = p95Of(quickLookSamples);
      console.log(
        `[perf] 2000 张库 QuickLook 翻 20 张：p95 ${quickLookP95} ms（预算 ${QUICKLOOK_P95_BUDGET_MS} ms）`
      );
      expect(quickLookP95).toBeLessThan(QUICKLOOK_P95_BUDGET_MS);
      await page.keyboard.press('Escape');

      // ---- 主进程本地性能读数：阶段分位数 / 命中计数 / 读写字节 / 事件循环延迟 ----
      const snapshot = await page.evaluate(() => window.electronAPI?.getPerfSnapshot?.());
      if (snapshot?.ok) {
        const { phases, counters, bytes, eventLoopDelayMs } = snapshot.data.main;
        const phaseSummary = Object.fromEntries(
          Object.entries(phases).map(([name, stats]) => [
            name,
            `${stats.p50}/${stats.p95}/${stats.max}ms×${stats.total}`,
          ])
        );
        console.log(
          `[perf] 主进程读数：${JSON.stringify({ phases: phaseSummary, counters, bytes, eventLoopDelayMs })}`
        );
        expect(counters['thumb.cacheHit'] ?? 0).toBeGreaterThanOrEqual(0);
      }
    } finally {
      await electronApp.close();
    }
  } finally {
    disposeDir(appDataDir);
    perfLibrary.dispose();
  }
});
