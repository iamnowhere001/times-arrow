import { describe, expect, it } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';

/**
 * 手写淘汰守卫（AGENTS.md §4.6）。
 *
 * 「Map 满了 clear()」的坏处是刚滚动过的缩略图会被整批重算，表现为一次卡顿尖峰；
 * 但**更贵**的问题是每个手写实现都有自己的淘汰语义：有的按插入顺序（等于 FIFO），
 * 有的按最近使用，有的超限时一次砍掉大半。读代码的人无法从 `Map` 这个类型看出
 * 哪一种，于是「这个缓存会丢什么」变成了一件需要通读实现才能回答的事。
 *
 * 断言：淘汰惯用法（`.keys().next()` 取最老键 / `while (x.size > N)` 逐项删）
 * 只允许出现在下面两张表里。新增即失败，强迫改动者先回答「为什么不能用
 * `createLruCache`」。
 *
 * 两处豁免都不是「先放着」：
 *   - `aiCache.ts` 的 Map 会被整体序列化落盘，迭代顺序是**持久化契约**的一部分
 *     （淘汰「最早写入」）。换成命中刷新的 LRU 会把语义改成「最久未用」，
 *     属于数据模型变更，不是重构。
 *   - `media/hash-cache.cjs` 在主进程。分层守卫禁止 `electron → src`，
 *     所以它**用不了**渲染层的 `createLruCache`，只能自己实现同语义的真 LRU。
 *   - `authorization.cjs` 同理在主进程；它的缓存是「已判定通过」的路径（不存负结果），
 *     淘汰按插入顺序近似使用顺序 —— 命中一次就重算 realpath，代价可接受，
 *     语义上不需要真 LRU，但同样用不了渲染层实现。
 */
const ROOT = resolve(import.meta.dirname, '../..');

const EXEMPT: Record<string, string> = {
  'src/lib/cache/cacheManager.ts': '唯一实现本体',
  'src/lib/persistence/aiCache.ts': 'Map 整体落盘，迭代顺序是持久化契约（淘汰「最早写入」）',
  'electron/main/media/hash-cache.cjs':
    '主进程 CommonJS，分层禁止 electron → src，用不了渲染层实现',
  'electron/main/authorization.cjs':
    '主进程 CommonJS（同上）；缓存只存已授权的路径，近似 FIFO 足够',
};

/** 取最老键 / 超限逐项淘汰：手写 LRU 必然留下的两个形状 */
const EVICTION = /\.keys\(\)\.next\(\)|while \(\s*[A-Za-z_$][\w$]*\.size\s*>/;

/** 注释里的示例不是实现，扫进来只会制造假失败 */
const stripComments = (source: string): string =>
  source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/[^\n]*/g, '$1');

function walk(dir: string, pattern: RegExp, acc: string[] = []): string[] {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) walk(full, pattern, acc);
    else if (pattern.test(entry.name)) acc.push(full.slice(ROOT.length + 1));
  }
  return acc;
}

const files = [
  ...walk(join(ROOT, 'src'), /\.(ts|tsx)$/),
  ...walk(join(ROOT, 'electron'), /\.cjs$/),
];

describe('进程内缓存只有一份淘汰实现（AGENTS.md §4.6）', () => {
  it('扫到了源码文件', () => {
    expect(files.length, '扫描为空，守卫已空转').toBeGreaterThan(100);
  });

  it('淘汰惯用法只出现在豁免清单里', () => {
    const offenders = files
      .filter((file) => EVICTION.test(stripComments(readFileSync(join(ROOT, file), 'utf8'))))
      .filter((file) => !(file in EXEMPT))
      .sort();
    expect(
      offenders,
      `下列文件手写了淘汰逻辑（渲染层请改用 createLruCache）：\n${offenders.join('\n')}`
    ).toEqual([]);
  });

  it('豁免清单里的文件都真实存在且确实在用淘汰逻辑', () => {
    // 清单和实现互相钉住：文件被删 / 改写后，这条会失败并提示清掉过期豁免。
    const stale = Object.keys(EXEMPT).filter((file) => {
      if (!files.includes(file)) return true;
      return !EVICTION.test(stripComments(readFileSync(join(ROOT, file), 'utf8')));
    });
    expect(stale, `豁免清单已过期，请删掉：${stale.join(', ') || '（无）'}`).toEqual([]);
  });

  it('createLruCache 确实被广泛使用（守卫不是空转）', () => {
    const users = files.filter((file) =>
      // 泛型调用是 `createLruCache<K, V>(`，只认紧跟的 `(` 会一条都扫不到
      /createLruCache\s*[<(]/.test(stripComments(readFileSync(join(ROOT, file), 'utf8')))
    );
    expect(users.length, '没有任何地方在用 createLruCache').toBeGreaterThanOrEqual(5);
  });
});
