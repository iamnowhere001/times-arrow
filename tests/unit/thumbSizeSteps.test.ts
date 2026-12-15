import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { BASE_THUMB_SIZE, quantizeThumbSize } from '@/lib/cache/thumbCache';

/**
 * 缩略图落盘档位（2026-12 审查 2.2）。
 *
 * 两件事必须同时成立：
 * 1. 只有 **3 档** —— 旧实现是 7 档，缩放滑块每进一档就多一份落盘副本；
 * 2. 渲染层与主进程的档位表**完全一致** —— 不一致时「探测磁盘上有没有这张缩略图」
 *    会永远落空，重复检测就退化成读原图解码（万级库上差一个数量级）。
 */

const ROOT = resolve(process.cwd());

const stepsIn = (file: string, pattern: RegExp): number[] => {
  const source = readFileSync(join(ROOT, file), 'utf8');
  const match = source.match(pattern);
  expect(match, `${file} 里没找到档位表，守卫已空转`).not.toBeNull();
  return (match as RegExpMatchArray)[1]
    .split(',')
    .map((value) => Number(value.trim()))
    .filter((value) => Number.isFinite(value));
};

describe('缩略图档位', () => {
  it('渲染层只有 3 档', () => {
    const steps = stepsIn(
      'src/lib/cache/thumbCache.ts',
      /THUMB_SIZE_STEPS = \[([^\]]+)\] as const/
    );
    expect(steps).toEqual([320, 640, 1024]);
    expect(steps[0]).toBe(BASE_THUMB_SIZE);
  });

  it('主进程的档位表与渲染层一致', () => {
    const renderer = stepsIn(
      'src/lib/cache/thumbCache.ts',
      /THUMB_SIZE_STEPS = \[([^\]]+)\] as const/
    );
    const main = stepsIn(
      'electron/main/media/thumbnail-service.cjs',
      /THUMB_SIZE_STEPS = \[([^\]]+)\]/
    );
    expect(main).toEqual(renderer);
  });

  it('量化结果永远落在档位内，且取最近的一档', () => {
    const allowed = new Set([320, 640, 1024]);
    for (const px of [0, 100, 320, 350, 480, 639, 640, 700, 900, 1024, 2000, 4000]) {
      expect(allowed.has(quantizeThumbSize(px)), `${px} → ${quantizeThumbSize(px)}`).toBe(true);
    }
    expect(quantizeThumbSize(350)).toBe(320);
    expect(quantizeThumbSize(480)).toBe(640);
    expect(quantizeThumbSize(4000)).toBe(1024);
  });
});
