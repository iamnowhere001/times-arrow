import { describe, expect, it } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';

/**
 * lint 消音守卫（AGENTS.md §8「为了消 lint 加 eslint-disable」）。
 *
 * 消音本身不是罪——`no-await-in-loop` 在「必须顺序执行」的地方就是对的。
 * 真正的风险是**没有理由的消音**：它把「我知道这里有问题，但先放着」伪装成
 * 「这里没问题」，下一个读到的人（或 agent）无法判断该不该修。
 *
 * 三条断言：
 *   1. 每个 `-disable-next-line` 必须带 ` — 理由`（逐行消音最容易悄悄糊弄过去）——
 *      结构性规则除外（见第 2 条），它们的理由是规则本身的性质，逐行重写一遍只是噪声；
 *   2. 整文件 `/* …-disable rule *\/` 只允许用于结构性规则（顺序执行是既定写法的
 *      `no-await-in-loop`）；新增任何别的整文件消音即失败；
 *   3. `react-hooks/exhaustive-deps` 用**棘轮**：数量只能下降。
 *      它是唯一一条「关掉之后代码照常跑、但 bug 变成偶发」规则，所以单独钉住。
 *
 * 注释不剥离：这些指令本身就是注释，剥掉就什么都扫不到了。
 */
const ROOT = resolve(import.meta.dirname, '../..');
const SCAN_DIRS = ['src', 'electron', 'tests', 'build', 'scripts'];
const SOURCE_EXT = /\.(?:ts|tsx|mts|cjs|js|mjs)$/;

/** 当前 8 处，都是「依赖稳定 / 只读 ref」这类已论证过的例外；修掉一处就下调这个数 */
const EXHAUSTIVE_DEPS_BASELINE = 8;

/** 结构性规则：顺序执行是这些文件的既定写法，理由对整条规则成立，不必逐行重写 */
const STRUCTURAL_RULES = new Set(['no-await-in-loop']);

function walk(dir: string, acc: string[] = []): string[] {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) walk(full, acc);
    else if (SOURCE_EXT.test(entry.name)) acc.push(full);
  }
  return acc;
}

const files = SCAN_DIRS.flatMap((dir) => walk(resolve(ROOT, dir)));
const rel = (file: string) => file.slice(ROOT.length + 1);

// 指令名拆开拼，避免这份文件自己被扫成「无理由消音」
const NEXT_LINE = new RegExp(`(?:oxlint|eslint)-disable-next-line\\s+(\\S+)\\s*(.*)$`);
const BLANKET = new RegExp(`(?:oxlint|eslint)-disable(?!-next-line)\\s+([^\\s*]+)`);
const EXHAUSTIVE_DEPS = new RegExp(
  `(?:oxlint|eslint)-disable-next-line\\s+react-hooks/exhaustive-deps`
);

describe('lint 消音纪律（AGENTS.md §8）', () => {
  it('扫到了源码文件', () => {
    expect(files.length, '扫描为空，守卫已空转').toBeGreaterThan(100);
  });

  it('每个 -disable-next-line 都带理由（结构性规则除外）', () => {
    const missing: string[] = [];
    for (const file of files) {
      for (const [index, line] of readFileSync(file, 'utf8').split('\n').entries()) {
        const match = NEXT_LINE.exec(line);
        if (!match) continue;
        if (STRUCTURAL_RULES.has(match[1])) continue;
        const reason = match[2].trim();
        // 分隔符有两种，都是各自的 linter 认的：ESLint 只认 `--`（写成 `—` 会把后面的
        // 中文当成规则名，报 "Definition for rule … was not found"）；oxlint 两种都收。
        if (!/^(?:--|—)/.test(reason) || reason.length < 10) {
          missing.push(`${rel(file)}:${index + 1}  ${line.trim()}`);
        }
      }
    }
    expect(
      missing,
      `下列消音没有写理由（格式：…-disable-next-line <rule> -- <为什么必须关掉>；ESLint 侧必须用 --，用 — 会被当成规则名）：\n${missing.join('\n')}`
    ).toEqual([]);
  });

  it('整文件消音只用于结构性规则', () => {
    const offenders: string[] = [];
    for (const file of files) {
      for (const [index, line] of readFileSync(file, 'utf8').split('\n').entries()) {
        const match = BLANKET.exec(line);
        if (!match) continue;
        if (!STRUCTURAL_RULES.has(match[1])) {
          offenders.push(`${rel(file)}:${index + 1}  ${match[1]}`);
        }
      }
    }
    expect(
      offenders,
      `整文件消音只允许 ${[...STRUCTURAL_RULES].join(' / ')}；其余规则请逐行消音并写理由：\n${offenders.join('\n')}`
    ).toEqual([]);
  });

  it('exhaustive-deps 消音数量只降不升（棘轮）', () => {
    let count = 0;
    for (const file of files) {
      const source = readFileSync(file, 'utf8');
      count += [...source.matchAll(new RegExp(EXHAUSTIVE_DEPS, 'g'))].length;
    }
    expect(count, '一条都没扫到，守卫已空转').toBeGreaterThan(0);
    expect(
      count,
      `exhaustive-deps 消音从 ${EXHAUSTIVE_DEPS_BASELINE} 涨到 ${count}：关掉它不会报错，只会让依赖过期变成偶发 bug`
    ).toBeLessThanOrEqual(EXHAUSTIVE_DEPS_BASELINE);
  });
});
