/**
 * 主链路回归：导入 → 首屏 → QuickLook → 重命名 → 撤销 → ⌘Z 撤销 → 去重。
 *
 * 这些不是「功能演示」，而是每次 UI 改动最容易被无声弄坏的路径：
 * 导入链断了会白屏，选择与情境条断了批量操作就消失，去重断了清理链路就断，
 * 撤销断了则「可逆」的承诺不再成立。
 *
 * 用例串行共享同一个应用实例：它们本来就是同一次整理会话里的连续动作，
 * 拆成六个独立启动只会变慢，并把「上一步的副作用」排除在观察之外。
 */
import fs from 'node:fs';
import path from 'node:path';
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
} from './helpers/workspace.mjs';

test.describe.configure({ mode: 'serial' });

let workspace;
let library;
let electronApp;
let page;
/** 被重命名的那张照片原文件名：撤销用例要用它断言「回来了」 */
let renamedFrom = null;

test.beforeAll(async () => {
  workspace = createAppDataDir();
  library = createLibrary();
  // 空来源 + 已完成首启：从「用户点导入」开始，走真实的扫描 / 入库链路
  seedConfig({ appDataDir: workspace, libraryDir: path.join(workspace, 'no-source-yet') });
  ({ electronApp, page } = await launchApp({ appDataDir: workspace }));
});

test.afterAll(async () => {
  await electronApp?.close();
  disposeDir(workspace);
  disposeDir(library?.dir);
});

test('导入目录后首屏出现照片', async () => {
  // 系统文件面板是原生窗口，Playwright 点不到；在主进程里把它换成一个确定的返回值。
  // 授权仍然由真实 handler 完成（它拿到路径后照常 authorizePaths），没有被绕过。
  await electronApp.evaluate(({ dialog }, dir) => {
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [dir] });
  }, library.dir);

  await page.getByRole('button', { name: '导入文件或文件夹' }).click();

  await waitForLoadingGone(page);
  const count = await waitForFirstScreen(page, { min: 10 });
  expect(count).toBeGreaterThanOrEqual(10);
});

test('双击打开 QuickLook，Esc 关闭', async () => {
  const card = page.getByTestId('photo-card').first();
  const name = await card.getAttribute('data-photo-name');
  expect(name).toBeTruthy();

  await card.dblclick();
  const preview = page.getByRole('dialog', { name: `预览 ${name}` });
  await expect(preview).toBeVisible();

  await page.keyboard.press('Escape');
  await expect(preview).toBeHidden();
});

test('QuickLook 首帧取 2560 预览，放大后切原图，翻页回到预览', async () => {
  const card = page.getByTestId('photo-card').first();
  const name = await card.getAttribute('data-photo-name');
  expect(name).toBeTruthy();

  await card.dblclick();
  const preview = page.getByRole('dialog', { name: `预览 ${name}` });
  await expect(preview).toBeVisible();
  const mainImg = preview.locator('img[alt]:not([alt=""])');
  await expect(mainImg).toHaveAttribute('src', /^pm:\/\/local\/thumb\//);

  // 放大到 2x（超过 1.25x 阈值）才切原图
  await mainImg.dblclick();
  await expect(mainImg).toHaveAttribute('src', /^pm:\/\/local\/file\//, { timeout: 8000 });

  // 翻到下一张：缩放按 photoId 回到 1x，首帧应重新是预览档而不是沿用上一张的原图
  const dialog = page.locator('[role="dialog"][aria-modal="true"]');
  await page.keyboard.press('ArrowRight');
  await expect(dialog).not.toHaveAttribute('aria-label', `预览 ${name}`);
  await expect(dialog.locator('img[alt]:not([alt=""])')).toHaveAttribute(
    'src',
    /^pm:\/\/local\/thumb\//
  );
  await page.keyboard.press('Escape');
});

test('选中后批量重命名，磁盘文件名真的改变', async () => {
  const card = page.getByTestId('photo-card').first();
  const originalName = await card.getAttribute('data-photo-name');
  renamedFrom = originalName;
  const originalPath = path.join(library.dir, originalName);
  expect(fs.existsSync(originalPath)).toBe(true);

  await card.click();
  await expect(page.getByTestId('details-pane')).toHaveAttribute('data-details-state', 'photo');
  await page.getByTitle('批量重命名').click();

  const modal = page.getByRole('dialog', { name: '批量重命名' });
  await expect(modal).toBeVisible();
  // 默认模板是 {date}_{seq}：预览里应该已经算出新名字，按钮直接可用
  await modal.getByRole('button', { name: /^重命名 \d+ 项$/ }).click();

  await expect(modal).toBeHidden();
  // 不改磁盘就无法证明「重命名真的落盘了」，所以这里直接读文件系统
  await expect.poll(() => fs.existsSync(originalPath), { timeout: 20_000 }).toBe(false);
  const renamed = fs.readdirSync(library.dir).filter((name) => name !== originalName);
  expect(renamed.length).toBe(library.names.length);
  expect(renamed.some((name) => /^2024-06-30_\d{3}\.png$/.test(name))).toBe(true);
});

test('撤销上一批重命名：磁盘与界面都回到原样', async () => {
  expect(fs.readdirSync(library.dir).some((name) => name.startsWith('2024-06-30_'))).toBe(true);

  // 走成功提示条上的「撤销本次改名」：这是用户刚做完就后悔时最可能点的入口，
  // 也是唯一会把「界面里的文件名」一起改回来的链路。
  await page.getByRole('button', { name: '撤销本次改名' }).click();

  await expect(page.getByText(/已撤销本次重命名（\d+ 项）/)).toBeVisible({ timeout: 20_000 });
  // 原文件名必须逐字回来（撤销不是「再起一个名字」）
  await expect
    .poll(() => fs.readdirSync(library.dir).sort(), { timeout: 20_000 })
    .toEqual([...library.names].sort());
  // 磁盘回来了、界面也得回来：卡片上的文件名必须同步，否则接着去重会读到不存在的路径
  await expect(page.locator(`[data-photo-name="${renamedFrom}"]`)).toHaveCount(1);
});

test('⌘Z 撤销最近一次改名：磁盘与网格一起回到原名', async () => {
  const card = page.getByTestId('photo-card').first();
  const originalName = await card.getAttribute('data-photo-name');
  const originalPath = path.join(library.dir, originalName);

  await card.click();
  await page.getByTitle('批量重命名').click();
  const modal = page.getByRole('dialog', { name: '批量重命名' });
  await expect(modal).toBeVisible();
  await modal.getByRole('button', { name: /^重命名 \d+ 项$/ }).click();
  await expect(modal).toBeHidden();
  await expect
    .poll(() => fs.readdirSync(library.dir).some((name) => name.startsWith('2024-06-30_')), {
      timeout: 20_000,
    })
    .toBe(true);

  // ⌘Z 与成功提示条上的「撤销本次改名」是两条不同链路：前者只撤日志里最近一条。
  // 它此前只改磁盘、不回写列表，网格与去重页会一直显示新名字（可逆的承诺只兑现了一半）。
  await page.keyboard.press('Meta+z');
  await expect(page.getByText(/已撤销最近一次重命名/)).toBeVisible({ timeout: 20_000 });
  await expect.poll(() => fs.existsSync(originalPath), { timeout: 20_000 }).toBe(true);
  await expect(page.locator(`[data-photo-name="${originalName}"]`)).toHaveCount(1);
});

test('详情面板：预览固定，分区导航能跳转并同步高亮', async () => {
  await page.getByTestId('photo-card').first().click();
  const pane = page.getByTestId('details-pane');
  await expect(pane).toHaveAttribute('data-details-state', 'photo');

  const nav = pane.getByRole('navigation', { name: '详情分区' });
  await expect(nav.getByRole('button')).toHaveText(['信息', '标签', 'AI 分析']);
  await expect(nav.getByRole('button', { name: '信息' })).toHaveAttribute('aria-current', 'true');

  // 预览不参与正文滚动：滚到底之后它的纵向位置必须一动不动
  const preview = pane.locator('img').first();
  await expect(preview).toBeVisible();
  const previewTop = (await preview.boundingBox())?.y;
  const body = pane.getByTestId('details-body');
  await body.evaluate((el) => {
    el.scrollTop = el.scrollHeight;
  });
  await expect.poll(() => body.evaluate((el) => el.scrollTop)).toBeGreaterThan(0);
  expect((await preview.boundingBox())?.y).toBe(previewTop);

  // 点「标签」：正文滚回对应段落，高亮也跟着走（滚动联动的反向同步）
  await nav.getByRole('button', { name: '标签' }).click();
  await expect(nav.getByRole('button', { name: '标签' })).toHaveAttribute('aria-current', 'true');
  await expect(pane.getByPlaceholder(/输入标签/)).toBeVisible();
});

test('960×640 窄窗：侧栏自动让位，点显示侧栏先收起详情', async () => {
  await setWindowContentSize(electronApp, 960, 640);
  const sidebar = page.locator('aside.sidebar-glass');

  // 装不下「侧栏 244 + 详情 380 + 最小网格 520」：侧栏自动收起（偏好不改）。
  // 侧栏宽度有 300ms 过渡，主区宽度要等过渡落定再量。
  await expect(sidebar).toHaveAttribute('aria-hidden', 'true');
  await expect
    .poll(() =>
      page.locator('main.main-content').evaluate((el) => el.getBoundingClientRect().width)
    )
    .toBeGreaterThanOrEqual(560);

  // 点「显示侧栏」：先收起详情让位，侧栏回来，而不是点了没反应
  await page.getByRole('button', { name: '显示侧栏' }).click();
  await expect(sidebar).toHaveAttribute('aria-hidden', 'false');
  await expect(page.getByTestId('details-pane')).toHaveAttribute('aria-hidden', 'true');

  // 窗口拉宽：偏好仍是「侧栏开」，侧栏继续可见；再把详情打开供后续用例使用
  await setWindowContentSize(electronApp, 1440, 900);
  await page.getByRole('button', { name: '展开详情面板' }).click();
  await expect(page.getByTestId('details-pane')).toHaveAttribute('aria-hidden', 'false');
});

test('重复检测能找出那对完全相同的照片', async () => {
  // 进入整页视图即自动开扫（不需要再点「开始检测」）
  await page.getByRole('button', { name: '重复照片' }).click();
  const view = page.getByTestId('duplicates-view');
  await expect(view).toBeVisible();

  await expect(page.getByText(/检测完成，找到 \d+ 组重复照片/)).toBeVisible({ timeout: 90_000 });
  // 样张里的 dup-a / dup-b 字节完全相同，必须落在同一组且被标为「指纹一致」
  const identicalGroup = view.getByRole('button', {
    name: /第 \d+ 组，共 \d+ 组：dup-a\.png 等 2 张.*指纹一致/,
  });
  await expect(identicalGroup).toBeVisible();
  // 组默认是收起的：展开后组员文件名必须真的出现在界面上
  await identicalGroup.click();
  await expect(view.getByText('dup-b.png', { exact: true })).toBeVisible();

  // 并排对比：两张同屏 + 同步缩放 + 键盘可达（重复检测与连拍共用同一套视口逻辑）
  const identicalRow = identicalGroup.locator('xpath=ancestor::div[contains(@class,"group/row")]');
  await identicalRow.getByRole('button', { name: '并排对比' }).click();
  const compare = page.getByRole('dialog', { name: '并排对比重复照片' });
  await expect(compare).toBeVisible();
  await expect(compare.getByRole('img', { name: 'dup-a.png' })).toBeVisible();
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('+');
  await expect(compare.getByText('150%')).toBeVisible();
  await page.keyboard.press('0');
  await expect(compare.getByText('100%')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(compare).toBeHidden();
});
