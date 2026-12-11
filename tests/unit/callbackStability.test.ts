import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

/**
 * 回调稳定性守卫（2026-12 审查 3.1）。
 *
 * 组件层大量 `React.memo`，而 memo 唯一的前提是「传进去的回调是稳定引用」。
 * 这条不变式此前只有注释在提醒 —— 没有任何测试能发现「某个回调引用不稳定」，
 * 等于把性能正确性押在「每个人每次都记得」上，而这正是 AGENTS.md 自己反对的做法。
 *
 * 这里只做机器能可靠判断的那一半：**hook 对外返回的函数必须是 `useCallback` 包装过的**。
 * 「依赖有没有列全」由 `react/exhaustive-deps`（oxlint）守，两者互补。
 *
 * 静态解析源码、不渲染组件。
 */

const ROOT = resolve(import.meta.dirname, '../..');
const read = (relative: string) => readFileSync(resolve(ROOT, relative), 'utf8');

/** 这些 hook 的返回值会直接进 React.memo 组件的 props，因此必须稳定 */
const GUARDED_HOOKS = ['src/hooks/useFileOperations.ts'];

/** `const name = useCallback(` 形式声明的稳定回调 */
function useCallbackNames(source: string): Set<string> {
  return new Set([...source.matchAll(/const (\w+) = useCallback\b/g)].map((m) => m[1]));
}

/** hook 末尾 `return { a, b, c }` 里的键 */
function returnedKeys(source: string): string[] {
  const start = source.lastIndexOf('\n  return {');
  if (start < 0) return [];
  const body = source.slice(start, source.indexOf('};', start));
  return [...body.matchAll(/^ {4}(\w+),$/gm)].map((m) => m[1]);
}

describe('回调稳定性', () => {
  for (const file of GUARDED_HOOKS) {
    describe(file, () => {
      const source = read(file);

      it('返回对象里的每个函数都经 useCallback 包装', () => {
        const keys = returnedKeys(source);
        expect(keys.length).toBeGreaterThan(0);
        const wrapped = useCallbackNames(source);
        const unstable = keys.filter((key) => !wrapped.has(key));
        expect(unstable).toEqual([]);
      });

      it('返回对象里没有内联箭头函数', () => {
        const start = source.lastIndexOf('\n  return {');
        const body = source.slice(start, source.indexOf('};', start));
        expect(body).not.toContain('=>');
      });

      it('被返回的函数本身是 useCallback 定义（不是普通 const 包装）', () => {
        // 反例：`const handleX = async () => {}` 之后 `return { handleX }`
        const plainAsync = [...source.matchAll(/^ {2}const (\w+) = async \(/gm)].map((m) => m[1]);
        const keys = new Set(returnedKeys(source));
        expect(plainAsync.filter((name) => keys.has(name))).toEqual([]);
      });
    });
  }
});
