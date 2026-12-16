/**
 * 性能预算：冷启动到首屏可见、点开详情面板到预览图出图。
 *
 * 这两条是「打开应用」「看一张图」这两段路径上唯一能自动测量的数字，也是
 * 启动索引 / 预览档位这类改动最容易悄悄拖慢的地方。预算取的是
 * 「明显变坏才算失败」的量级，不做毫秒级门禁 —— 真实计时受机器负载影响，
 * 写太紧只会变成随机红。
 *
 * 样张是 14 张 700–900 px 的 PNG：足够铺满首屏、触发虚拟化与缩略图队列，
 * 又不至于让「扫描 + 指纹」本身变成主要耗时。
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

/**
 * 冷启动（进程启动 → 首屏出现照片）上限。
 *
 * 本机实测约 0.6s、CI 机器更慢，留约 8 倍余量：只拦「明显变坏」的改动，
 * 又不给慢机器制造随机红。
 */
const STARTUP_BUDGET_MS = 5_000;
/** 选中一张 → 详情面板画出预览图的上限（首帧口径，命中缓存时只会更快；本机实测约 0.3s） */
const DETAILS_BUDGET_MS = 2_500;

let library;

test.beforeAll(() => {
  library = createLibrary();
});

test.afterAll(() => {
  disposeDir(library?.dir);
});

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
