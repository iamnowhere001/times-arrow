import { describe, expect, it } from 'vitest';
import { shouldKeepExternalChange } from '@/lib/watcher/loopFilter';

/**
 * 回环过滤的口径守卫（R7-14）。
 *
 * 这条规则曾经在两个调用点被写成相反的样子，且没有任何测试 ——
 * 结果是 TTL 过后的第一条真实外部变动被静默吞掉。
 * 这里把「未登记 / TTL 内 / 已过期」三种状态全部钉住。
 */
describe('shouldKeepExternalChange', () => {
  const NOW = 1_000_000;

  it('未登记的路径是真实外部变动', () => {
    const touched = new Map<string, number>();
    expect(shouldKeepExternalChange('/lib/a.jpg', touched, NOW)).toBe(true);
    expect(touched.size).toBe(0);
  });

  it('TTL 内的路径是回环，应丢弃', () => {
    const touched = new Map([['/lib/a.jpg', NOW + 8_000]]);
    expect(shouldKeepExternalChange('/lib/a.jpg', touched, NOW)).toBe(false);
    // 还在有效期内的登记不能被清掉，否则后续迟到的事件会被当成真实变动
    expect(touched.has('/lib/a.jpg')).toBe(true);
  });

  it('已过期的路径是真实变动，且登记被清掉', () => {
    const touched = new Map([['/lib/a.jpg', NOW - 1]]);
    expect(shouldKeepExternalChange('/lib/a.jpg', touched, NOW)).toBe(true);
    expect(touched.has('/lib/a.jpg')).toBe(false);
  });

  it('同一路径只吞掉 TTL 内的第一条回环，之后的外部变动正常通过', () => {
    const touched = new Map([['/lib/a.jpg', NOW + 100]]);
    expect(shouldKeepExternalChange('/lib/a.jpg', touched, NOW)).toBe(false);
    expect(shouldKeepExternalChange('/lib/a.jpg', touched, NOW + 101)).toBe(true);
    expect(shouldKeepExternalChange('/lib/a.jpg', touched, NOW + 102)).toBe(true);
  });

  it('刚好等于过期时间的条目按过期处理（边界不吞事件）', () => {
    const touched = new Map([['/lib/a.jpg', NOW]]);
    expect(shouldKeepExternalChange('/lib/a.jpg', touched, NOW)).toBe(true);
    expect(touched.size).toBe(0);
  });

  it('路径之间互不影响', () => {
    const touched = new Map([
      ['/lib/a.jpg', NOW + 8_000],
      ['/lib/b.jpg', NOW - 1],
    ]);
    expect(shouldKeepExternalChange('/lib/a.jpg', touched, NOW)).toBe(false);
    expect(shouldKeepExternalChange('/lib/b.jpg', touched, NOW)).toBe(true);
    expect(shouldKeepExternalChange('/lib/c.jpg', touched, NOW)).toBe(true);
  });
});
