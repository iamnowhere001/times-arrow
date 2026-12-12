/**
 * 端到端回归基座（Playwright + Electron）。
 *
 * ## 为什么不在 `npm run check` 里
 *
 * check 是「每次提交都能跑完」的闸门：它不启动 GUI，也不需要构建产物。
 * e2e 要真的开 Electron 窗口、要 `npm run build`、还会被屏幕与窗口管理器影响，
 * 因此独立成 `npm run test:e2e`，在发布前与改动 UI 时跑。
 *
 * ## 为什么 workers 固定为 1
 *
 * 每条用例都启动一个真实应用窗口；并行会让窗口互相遮挡、抢焦点，
 * 截图基线随之抖动。e2e 的瓶颈是启动而不是 CPU，串行反而是稳定的前提。
 *
 * ## 截图基线
 *
 * 基线落在 `tests/e2e/__screenshots__/`，与当前机器（macOS arm64）的字体渲染绑定。
 * 换了机器 / 系统大版本后基线需要重新生成：`npm run test:e2e:update`。
 * 这是刻意的取舍 —— 截图基线拦的是「样式被改坏了」，不是跨平台像素级像素一致。
 */
import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: './tests/e2e',
  testMatch: '**/*.spec.mjs',
  // 启动真实 Electron、扫描样张、等缩略图解码：单条用例的合理上限
  timeout: 180_000,
  expect: {
    timeout: 20_000,
    toHaveScreenshot: {
      // 关掉所有动画：入场淡入、面板滑出、按钮过渡都必须先停住再截图
      animations: 'disabled',
      // 每像素颜色容差 + 整体差异比例：允许亚像素抗锯齿差异，但不允许布局或配色被改
      threshold: 0.2,
      maxDiffPixelRatio: 0.01,
    },
  },
  fullyParallel: false,
  workers: 1,
  retries: 0,
  // 测试的临时产物（trace / 失败截图）不进仓库
  outputDir: './.logs/playwright',
  reporter: [['list']],
  snapshotPathTemplate: '{testDir}/__screenshots__/{testFileName}/{arg}{ext}',
});
