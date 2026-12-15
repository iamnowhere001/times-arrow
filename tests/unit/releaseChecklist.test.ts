import { describe, expect, it } from 'vitest';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

/**
 * `npm run release:checklist` 是 F68 的「机器可判定部分」。
 *
 * 它最大的风险不是报错，而是**假装通过**：清单里只剩几个永远为真的项，
 * 每次发版前都显示一片绿，人就不再看了。所以这里守三件事：
 * 1. 清单确实被接进了 package.json（别加了脚本忘了挂）；
 * 2. 脚本只读 —— 不含任何写文件 / 打 tag / push / 上传的调用；
 * 3. 判不了的项必须标 `ok: null`（输出成 ☐），不许当成通过。
 */
const ROOT = resolve(import.meta.dirname, '../..');
const read = (relative: string) => readFileSync(resolve(ROOT, relative), 'utf8');

describe('发布回归清单', () => {
  const source = read('scripts/release-checklist.cjs');

  it('挂在 package.json 的 release:checklist 上', () => {
    const pkg = JSON.parse(read('package.json')) as { scripts?: Record<string, string> };
    expect(pkg.scripts?.['release:checklist']).toBe('node scripts/release-checklist.cjs');
  });

  it('只读：不写文件、不打 tag、不 push、不构建', () => {
    // 允许 fs.existsSync / readFileSync；禁止一切写入型调用。
    // 先剥掉注释再查：文档里提到 release.sh / git push 是说明，不是调用。
    const code = source
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .replace(/(^|[^:])\/\/.*$/gm, '$1')
      .replace(/^\s*\*.*$/gm, '');
    const forbidden = [
      /\bwriteFileSync\b/,
      /\bappendFileSync\b/,
      /\bmkdirSync\b/,
      /\brmSync\b/,
      /\bunlinkSync\b/,
      /execFileSync\(\s*['"]git['"]\s*,\s*\[\s*['"]tag['"]\s*,\s*['"]-a/,
      /\bgit['"]\s*,\s*\[\s*['"]push['"]/,
      /npm\s+run\s+dist:mac/,
      /\brelease\.sh\b/,
    ];
    for (const pattern of forbidden) {
      expect(pattern.test(code), `清单脚本里出现了不该有的调用：${pattern}`).toBe(false);
    }
    // 剥注释不能把代码也剥没了，否则本用例变成空转。
    expect(code.length).toBeGreaterThan(500);
  });

  it('「判不了」用 ok: null 表达，不混进通过', () => {
    // 统计 machine(...) 里返回 null 的分支至少存在一个（tag 尚未创建就是这种情况），
    // 防止有人把所有 null 都改成 true。
    expect(source).toMatch(/ok:\s*null/);
    // 输出层必须把 null 渲染成 ☐，而不是 ✓。
    expect(source).toMatch(/result\.ok === true \? \['✓', GREEN\]/);
  });

  it('人工项与机器项分开登记', () => {
    expect(source).toMatch(/const manual = /);
    expect(source).toMatch(/\[人工\]/);
  });

  it('DMG 内附「打开前请读」且包含放行与校验命令', () => {
    const pkg = JSON.parse(read('package.json')) as {
      build?: { dmg?: { contents?: Array<{ type?: string; path?: string; name?: string }> } };
    };
    const entry = pkg.build?.dmg?.contents?.find((item) => item.type === 'file');
    expect(entry?.path, 'dmg.contents 缺少说明文件').toBe('build/打开前请读.txt');
    const notes = read(entry!.path!);
    expect(notes, '说明缺少右键打开步骤').toContain('右键');
    expect(notes, '说明缺少 xattr -cr 放行命令').toContain(
      'xattr -cr /Applications/PhotoMinder.app'
    );
    expect(notes, '说明缺少校验命令').toContain('shasum -a 256');
    // README 与 DMG 内说明必须同口径
    const readme = read('README.md');
    expect(readme).toContain('打开前请读.txt');
    expect(readme).toContain('xattr -cr /Applications/PhotoMinder.app');
    expect(readme).toContain('SHA256SUMS.txt');
  });

  it('实际运行退出码为 0 或 1（不抛异常）', () => {
    let status = 0;
    try {
      execFileSync('node', ['scripts/release-checklist.cjs'], {
        cwd: ROOT,
        stdio: 'ignore',
        env: { ...process.env, NO_COLOR: '1' },
      });
    } catch (error) {
      status = (error as { status?: number }).status ?? -1;
    }
    expect([0, 1]).toContain(status);
  });
});
