import { describe, expect, it } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { resolve } from 'node:path';

/**
 * 品牌口径的静态断言（v0.6.2 · P0-4，2026-11-06 拍板；v0.6.7 扩展）。
 *
 * 这组用例守的不是「文案好看」，而是几条会真实伤到用户的边界：
 *   1. 导出文件里的 `app: 'PhotoMinder'` 是**格式标识**，不是显示名。改了它，
 *      v0.6.1 及更早导出的备份会被 `import-config` 判成「不是本应用的文件」。
 *   2. `productName` / `appId` 保持英文：前者决定 `.app` 文件名与 `userData` 的
 *      默认取值，后者决定 LaunchServices 的升级身份。
 *   3. `userData` 必须在主进程里**显式钉死**为英文路径 —— 显示名改成中文后
 *      `app.name` 会跟着变，若不钉死，数据目录会迁到 `Application Support/显影/`，
 *      既有 config.json / 收藏 / 标签 / 人脸特征全部失联。
 *   4. 图标由 `build/icon-source.svg` 单一源生成，`icon.icns` 不手改。
 *   5. 英文名是 `Proof`，与中文名「显影」成对；它只出现在关于页与文档，
 *      不能顺手改成包名 —— 那会同时动摇升级身份与数据目录。
 *
 * 分工：显示名（含 Finder / Dock 下的中文名）走 `CFBundleDisplayName`，
 * 存储与包名走英文。两者由第 3 条断言强制解耦。
 */
const ROOT = resolve(import.meta.dirname, '../..');
const read = (relative: string) => readFileSync(resolve(ROOT, relative), 'utf8');

function walkSource(dir: string, acc: string[] = []): string[] {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = resolve(dir, entry.name);
    if (entry.isDirectory()) walkSource(full, acc);
    else if (/\.tsx?$/.test(entry.name)) acc.push(full);
  }
  return acc;
}

describe('品牌口径（P0-4）', () => {
  it('窗口标题与侧栏显示名统一为「显影」', () => {
    expect(read('index.html')).toContain('<title>显影</title>');
    expect(read('src/components/layout/Sidebar.tsx')).toContain('显影');
  });

  it('英文名为 Proof，且只落在显示层', () => {
    expect(read('src/lib/about/aboutContent.ts')).toContain("appNameEn: 'Proof'");
    // 关于页是英文名唯一的界面出口：写在别处会变成第二份事实源。
    expect(read('src/components/about/AboutView.tsx')).toContain('ABOUT_CONTENT.appNameEn');
  });

  it('英文名 Proof 在 src 里只有 aboutContent 一处', () => {
    // 反向扫描：上面两条只证明「该有的地方有」，证明不了「别处没有」。
    // 多一处字面量就是多一份事实源，改名时必然漏改一处。
    const offenders = walkSource(resolve(ROOT, 'src'))
      .filter((file) => readFileSync(file, 'utf8').includes('Proof'))
      .map((file) => file.slice(ROOT.length + 1));
    expect(offenders, `Proof 出现在 aboutContent 之外：${offenders.join(', ')}`).toEqual([
      'src/lib/about/aboutContent.ts',
    ]);
  });

  it('副标题「本地照片整理工作台」归到「关于与更新」，左栏只留名称', () => {
    // 2026-11-21：左栏顶带不再重复定位说明，副标题只在关于页出现一次。
    expect(read('src/lib/about/aboutContent.ts')).toContain("subtitle: '本地照片整理工作台'");
    const sidebar = read('src/components/layout/Sidebar.tsx');
    expect(sidebar).not.toContain('本地照片整理工作台');
    expect(sidebar).not.toContain('按时间线自动归档');
  });

  it('配置导入导出对话框用显示名', () => {
    const dataAssets = read('electron/main/data-assets.cjs');
    expect(dataAssets).toContain("title: '导出显影配置'");
    expect(dataAssets).toContain("title: '导入显影配置'");
    expect(dataAssets).toContain("defaultPath: '显影-config.json'");
  });

  it('导出格式标识保持 PhotoMinder，旧备份仍可导入', () => {
    const dataAssets = read('electron/main/data-assets.cjs');
    expect(dataAssets).toContain("app: 'PhotoMinder'");
    expect(dataAssets).toContain("payload.app !== 'PhotoMinder'");
  });

  it('productName / appId 保持英文，避免包名与升级身份漂移', () => {
    const pkg = JSON.parse(read('package.json')) as {
      build: { productName: string; appId: string };
    };
    expect(pkg.build.productName).toBe('PhotoMinder');
    expect(pkg.build.appId).toBe('com.photominder.app');
  });

  it('Finder / Dock 下的显示名走 CFBundleDisplayName，且不碰 CFBundleName', () => {
    const pkg = JSON.parse(read('package.json')) as {
      build: { mac?: { extendInfo?: Record<string, string> } };
    };
    const info = pkg.build.mac?.extendInfo ?? {};
    expect(info.CFBundleDisplayName).toBe('显影');
    // CFBundleName 不能改：Electron 用它拼出自己的 Helper 进程名（`<CFBundleName> Helper.app`）。
    // 改成中文后会去找「显影 Helper.app」，而实际文件是「PhotoMinder Helper.app」，
    // 启动即 FATAL: Unable to find helper app（2026-11-21 实测崩溃过一次）。
    expect(info.CFBundleName).toBeUndefined();
  });

  it('应用菜单里的应用名写死为显示名，不读 app.name', () => {
    // 开发环境 app.name 是 Electron、打包后是 PhotoMinder —— 两者都不是界面名，
    // 菜单若跟着 app.name 走，会出现「关于 Electron」「退出 PhotoMinder」。
    const menu = read('electron/main/menu.cjs');
    expect(menu).toContain("const appName = '显影'");
    expect(menu).not.toContain('app.name');
  });

  it('userData 在主进程里显式钉死为英文路径，与显示名解耦', () => {
    const main = read('electron/main.cjs');
    expect(main).toContain(
      "app.setPath('userData', path.join(app.getPath('appData'), 'PhotoMinder'))"
    );
    // 钉死必须发生在第一次 getPath('userData') 之前，否则前面已经读到中文目录了
    expect(main.indexOf("app.setPath('userData'")).toBeLessThan(
      main.indexOf("app.getPath('userData')")
    );
  });

  it('图标以 build/icon-source.svg 为唯一源，产物是 build/icon.icns', () => {
    const pkg = JSON.parse(read('package.json')) as { build: { mac?: { icon?: string } } };
    expect(pkg.build.mac?.icon).toBe('build/icon.icns');
    expect(read('build/icon-source.svg')).toContain('viewBox="0 0 1024 1024"');
    expect(read('build/make-icon.cjs')).toContain("path.join(BUILD_DIR, 'icon-source.svg')");
  });
});
