/**
 * 挑片主链路：进入 → 标记待删 → 退出看总结 → 继续挑片。
 *
 * 挑片是「整理」里唯一一条会级联删除的流程：标记错一张，用户按 ⌘⌫ 就真的进回收站。
 * 这组用例覆盖会话状态（标记 / 已看 / 总结）与 QuickLook 的接线，
 * 防止把挑片状态从 App 搬进 Hook 时丢掉了某一步。
 */
import fs from 'node:fs';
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

let workspace;
let library;
let electronApp;
let page;

test.beforeAll(async () => {
  workspace = createAppDataDir();
  library = createLibrary();
  // 直接种一个可用的来源：启动自动恢复会把照片扫回来，省掉导入对话框那一步
  seedConfig({ appDataDir: workspace, libraryDir: library.dir });
  ({ electronApp, page } = await launchApp({ appDataDir: workspace }));
  await waitForLoadingGone(page);
  await waitForFirstScreen(page, { min: 10 });
});

test.afterAll(async () => {
  await electronApp?.close();
  disposeDir(workspace);
  disposeDir(library?.dir);
});

test('挑片：标记一张后退出，总结给出待删数量；继续挑片能回到预览', async () => {
  const firstCard = page.getByTestId('photo-card').first();
  await firstCard.click();

  // 情境条的「挑片」（主内容区，不是侧栏那一行）：有选中时从所选第一张开始
  await page.locator('main').getByRole('button', { name: '挑片', exact: true }).click();
  const preview = page.getByRole('dialog', { name: /^预览 / });
  await expect(preview).toBeVisible();

  // X：标记当前并前进（不删除，只记待删）
  await page.keyboard.press('x');
  await expect(preview.getByText(/标记删除\s*1/)).toBeVisible();

  // Esc：挑片中的 Esc 不是「关预览」，而是结束本轮并给总结
  await page.keyboard.press('Escape');
  const summary = page.getByRole('dialog', { name: '本轮挑片总结' });
  await expect(summary).toBeVisible();
  await expect(summary.getByText('本轮挑片完成')).toBeVisible();
  await expect(summary.getByRole('button', { name: '删除 1 张' })).toBeVisible();

  // 继续挑片：从最后看的那张之后接着来，标记应已清空
  await summary.getByRole('button', { name: '继续挑片' }).click();
  const resumed = page.getByRole('dialog', { name: /^预览 / });
  await expect(resumed).toBeVisible();
  // 「已看」由 effect 在首帧之后记录；一张都没看就退出时应用会刻意不出总结，
  // 所以这里等一拍，避免按键早于 effect 造成假失败（进度带按索引算，不能当证据）
  await page.waitForTimeout(300);
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog', { name: '本轮挑片总结' })).toBeVisible();
  await expect(page.getByRole('button', { name: '删除 1 张' })).toHaveCount(0);

  // 关掉总结：不删除任何文件，磁盘张数不变
  await page
    .getByRole('dialog', { name: '本轮挑片总结' })
    .getByRole('button', { name: '关闭' })
    .click();
  await expect(page.getByRole('dialog', { name: '本轮挑片总结' })).toBeHidden();
  expect(fs.readdirSync(library.dir)).toHaveLength(library.names.length);
});
