/**
 * 视觉基线：网格 / 详情 / 时光画廊，深浅两套主题，共六张。
 *
 * 这些截图拦截的是「样式被改坏了」：色板令牌写错、间距塌了、面板层级反了、
 * 主题切换只亮了一半。它们不追求跨机器像素一致 —— 基线绑定当前 macOS arm64
 * 的字体渲染，换机器或系统大版本后需要 `npm run test:e2e:update` 重新生成。
 *
 * 每条用例独立启动一次应用：主题来自配置，而配置只在启动时读取一次，
 * 比起在界面里点设置再等重渲染，重新启动更接近用户真实看到的首屏。
 */
import { test, expect } from '@playwright/test';
import {
  createAppDataDir,
  createLibrary,
  disposeDir,
  launchApp,
  seedConfig,
  setWindowContentSize,
  waitForFirstScreen,
  waitForLoadingGone,
  waitForThumbnails,
} from './helpers/workspace.mjs';

const VIEWPORT = { width: 1440, height: 900 };

let library;

test.beforeAll(() => {
  library = createLibrary();
});

test.afterAll(() => {
  disposeDir(library?.dir);
});

/** 判断当前主题是否已经落到 <html> 上：配置是异步读回的，不能只看默认值 */
async function waitForTheme(page, theme) {
  await page.waitForFunction(
    (expected) =>
      expected === 'light'
        ? document.documentElement.classList.contains('light-theme')
        : !document.documentElement.classList.contains('light-theme'),
    theme
  );
}

/**
 * 让解码与过渡先落定。
 *
 * 详情面板的原图、时光画廊的缩略图都是异步换地址（先小图后原图），
 * 截图基线要的是「稳定之后的样子」，所以这里等的是内容不再变化，而不是某个具体事件。
 */
async function settle(page, ms = 1200) {
  await page.waitForTimeout(ms);
}

/**
 * 等排序落定。
 *
 * 首屏会先把扫描到的文件铺出来，拍摄时间 / 元数据回填后再重排；
 * 如果截图卡在这两步之间，基线就会锁在「尚未排序」的顺序上。
 * 样张里 dup-a / dup-b 的拍摄时间最晚且像素完全相同，所以只要首张是它们之一，
 * 就说明默认的「拍摄时间 → 降序」已经生效，网格也不会因为两者并列而抖动。
 */
async function waitForSortedGrid(page) {
  await page.waitForFunction(
    () => {
      const first = document.querySelector('[data-testid="photo-card"]');
      const name = first?.getAttribute('data-photo-name');
      return name === 'dup-a.png' || name === 'dup-b.png';
    },
    undefined,
    { timeout: 10_000 }
  );
  await page.waitForTimeout(300);
}

for (const theme of ['dark', 'light']) {
  test(`三个视图的截图基线（${theme}）`, async () => {
    const appDataDir = createAppDataDir();
    seedConfig({ appDataDir, libraryDir: library.dir, theme });

    const { electronApp, page } = await launchApp({ appDataDir });
    try {
      await waitForLoadingGone(page);
      await waitForFirstScreen(page, { min: 10 });
      await waitForThumbnails(page);
      await setWindowContentSize(electronApp, VIEWPORT.width, VIEWPORT.height);
      await waitForTheme(page, theme);
      await waitForSortedGrid(page);
      // 鼠标停在标题栏区域：卡片 hover 会放大，位置必须确定
      await page.mouse.move(2, 2);
      await settle(page);

      await expect(page).toHaveScreenshot(`grid-${theme}.png`);

      // 详情：选中固定的一张，避免首张在 dup-a / dup-b 并列时随机；等预览图解码完成
      await page.locator('[data-testid="photo-card"][data-photo-name="city-001.png"]').click();
      await expect(page.getByTestId('details-pane')).toHaveAttribute('data-details-state', 'photo');
      await settle(page);
      await page.mouse.move(2, 2);
      await expect(page).toHaveScreenshot(`details-${theme}.png`);

      // 时光画廊：整页视图，入口在侧栏「视图」分组
      await page.getByRole('button', { name: '时光画廊' }).click();
      await expect(page.getByRole('heading', { name: '时光画廊' })).toBeVisible();
      await settle(page);
      await page.mouse.move(2, 2);
      await expect(page).toHaveScreenshot(`timeline-${theme}.png`);
    } finally {
      await electronApp.close();
      disposeDir(appDataDir);
    }
  });
}
