import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

/**
 * 依赖健康：把「`npm audit` 报的漏洞到底会不会进 DMG」变成离线可判定的结论。
 *
 * 为什么不能只靠 `npm audit`：
 * - 它要联网（`npm audit --offline` 依赖本地 advisory 缓存，干净 clone 上不一定有），
 *   和 `tests/main-process` 全程打桩、CI 只读的约定不一致；
 * - 它把 devDependencies 与运行时依赖混在一张报告里，让人误以为应用本身有洞。
 *
 * 事实（2026-12 审计）：24 个 CVE 全部落在 eslint / electron-builder 的构建链
 * （cross-spawn、glob、tar、brace-expansion、minimatch），`npm audit --omit=dev`
 * 为 0；打包时 `electron-builder` 只带 `dependencies`，这些包根本不进产物。
 *
 * 该用例守住两条不变式：
 * 1. **运行时依赖树里不允许出现已知脆弱包**——有人把 tar / cross-spawn 之类挪进
 *    `dependencies` 时先红，而不是等发版后才发现。
 * 2. **已知脆弱包只允许以 dev 身份存在于 lock**——lock 结构或 `dev` 标记被改坏时
 *    （例如被提升成生产依赖）先红。
 *
 * 修补方案落地（`npm audit fix` 升级到安全版本）后，把对应条目从清单里删掉，
 * 清单只会变短，不会变长 —— 和 `quality.md` §3 的棘轮规则一致。
 */

const ROOT = resolve(import.meta.dirname, '../..');
const read = (relative: string) => readFileSync(resolve(ROOT, relative), 'utf8');

/**
 * 已知带 CVE、但仍只以 devDependencies 身份存在的包。
 * 每个条目都记录来源，便于下次审计时判断能不能删。
 * 新增前先确认：`npm ls --omit=dev <包名>` 必须是空的。
 */
const KNOWN_DEV_ONLY_VULNERABLE = new Set([
  'brace-expansion', // GHSA-q2hr-2g5m-vwhr 等：quadratic / 递归 DoS
  'cross-spawn', // GHSA-ghv9-86vm-4v8m 等：Windows 参数注入（本应用不发 Windows 包）
  'glob', // GHSA-c6wh-w8c3-cv3g：root 含花括号时 ignore 失效
  'minimatch', // 经由 brace-expansion
  'tar', // GHSA-25mm-r35j-6hgm 等：符号链接逃逸 / PAX 注入
]);

type LockPkg = {
  version?: string;
  dev?: boolean;
  link?: boolean;
  dependencies?: Record<string, string>;
  devDependencies?: Record<string, string>;
};

describe('依赖健康', () => {
  const lock = JSON.parse(read('package-lock.json')) as {
    packages: Record<string, LockPkg>;
  };
  const pkg = JSON.parse(read('package.json')) as {
    dependencies?: Record<string, string>;
    devDependencies?: Record<string, string>;
  };

  /** 从根出发，只沿 `dependencies` 边遍历——这就是打包进产物的那棵树。 */
  const runtimeClosure = (): Map<string, string> => {
    const seen = new Map<string, string>();
    const stack = Object.keys(pkg.dependencies ?? {});
    while (stack.length > 0) {
      const name = stack.pop()!;
      if (seen.has(name)) continue;
      const entry = lock.packages[`node_modules/${name}`];
      seen.set(name, entry?.version ?? 'unknown');
      for (const child of Object.keys(entry?.dependencies ?? {})) stack.push(child);
    }
    return seen;
  };

  it('运行时直接依赖保持最小集合', () => {
    // 打包时 electron-builder 只带 dependencies，每加一个都会直接进 DMG，
    // 也会扩大「纯本地」的审计面（AGENTS.md §4.8）。新增前先评估能否复用现有实现，
    // 并同步更新这条清单，让改动在评审里显式可见。
    expect(Object.keys(pkg.dependencies ?? {}).sort()).toEqual([
      'adm-zip',
      'exifreader',
      'heic-convert',
      'onnxruntime-node',
    ]);
  });

  it('运行时依赖树里不出现已知脆弱包', () => {
    const runtime = runtimeClosure();
    // 防止解析逻辑失效导致遍历出空集、用例变成空转。
    expect(runtime.size).toBeGreaterThan(5);
    const offenders = [...runtime.keys()].filter((name) => KNOWN_DEV_ONLY_VULNERABLE.has(name));
    expect(
      offenders,
      `这些包有已知 CVE，不能进运行时依赖：${offenders.join(', ')}。` +
        '要么升级到安全版本，要么换成不依赖它的替代实现。'
    ).toEqual([]);
  });

  it('已知脆弱包在 lock 里都只以 dev 身份存在', () => {
    const misplaced: string[] = [];
    for (const [key, value] of Object.entries(lock.packages)) {
      if (!key.includes('node_modules/')) continue;
      const name = key.slice(key.lastIndexOf('node_modules/') + 'node_modules/'.length);
      if (!KNOWN_DEV_ONLY_VULNERABLE.has(name)) continue;
      if (value.dev !== true) misplaced.push(`${key}@${value.version}`);
    }
    expect(misplaced, `这些包被提升成了生产依赖：${misplaced.join(', ')}`).toEqual([]);
  });

  it('棘轮：清单不会悄悄变长', () => {
    // 清单变长意味着「又发现一个漏洞却决定放过」。要改这条，先改注释里的处置理由。
    expect(KNOWN_DEV_ONLY_VULNERABLE.size).toBeLessThanOrEqual(5);
  });
});
