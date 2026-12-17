import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { BASE_THUMB_SIZE, quantizeThumbSize, thumbRequestSize } from '@/lib/cache/thumbCache';

/**
 * 缩略图落盘档位与请求尺寸（2026-12 审查 2.2 + 清晰度修复 + 4K 适配）。
 *
 * 四件事必须同时成立：
 * 1. 只有 **6 档** —— 旧实现是 7 档，缩放滑块每进一档就多一份落盘副本；
 *    唯一低于 320 的 160 档只给 QuickLook 胶片条；
 * 2. 渲染层与主进程的档位表**完全一致** —— 不一致时「探测磁盘上有没有这张缩略图」
 *    会永远落空，重复检测就退化成读原图解码（万级库上差一个数量级）；
 * 3. 档位**向上取整**，且请求尺寸按渲染盒最长边计算 —— 主进程把 maxSize 套在最长边上，
 *    只按宽度请求会让竖图（手机截屏 / 竖拍）被低估一档以上，放大后整片发糊；
 * 4. 顶部两档（1600 / 2560）覆盖 Retina 大图与 4K 宽图 / 全景，普通卡片不会用到。
 */

const ROOT = resolve(process.cwd());
const STEPS = [160, 320, 640, 1024, 1600, 2560];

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
  it('渲染层只有 6 档，最低 160 只给胶片条', () => {
    const steps = stepsIn(
      'src/lib/cache/thumbCache.ts',
      /THUMB_SIZE_STEPS = \[([^\]]+)\] as const/
    );
    expect(steps).toEqual(STEPS);
    expect(steps[0]).toBe(160);
    expect(steps).toContain(BASE_THUMB_SIZE);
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

  it('量化结果落在档位内，且向上取整（绝不选小于请求像素的档位）', () => {
    const allowed = new Set(STEPS);
    for (const px of [0, 100, 160, 320, 321, 350, 480, 639, 640, 700, 900, 1024, 2000, 4000]) {
      expect(allowed.has(quantizeThumbSize(px)), `${px} → ${quantizeThumbSize(px)}`).toBe(true);
    }
    expect(quantizeThumbSize(0)).toBe(160);
    expect(quantizeThumbSize(160)).toBe(160);
    expect(quantizeThumbSize(161)).toBe(320);
    expect(quantizeThumbSize(320)).toBe(320);
    expect(quantizeThumbSize(321)).toBe(640);
    expect(quantizeThumbSize(350)).toBe(640);
    expect(quantizeThumbSize(400)).toBe(640);
    expect(quantizeThumbSize(480)).toBe(640);
    expect(quantizeThumbSize(640)).toBe(640);
    expect(quantizeThumbSize(641)).toBe(1024);
    expect(quantizeThumbSize(800)).toBe(1024);
    expect(quantizeThumbSize(1024)).toBe(1024);
    expect(quantizeThumbSize(1025)).toBe(1600);
    expect(quantizeThumbSize(1424)).toBe(1600);
    expect(quantizeThumbSize(1600)).toBe(1600);
    expect(quantizeThumbSize(1601)).toBe(2560);
    expect(quantizeThumbSize(2400)).toBe(2560);
    expect(quantizeThumbSize(4000)).toBe(2560);
  });
});

describe('缩略图请求尺寸（按最长边 × DPR）', () => {
  it('横图取宽、竖图取高', () => {
    expect(thumbRequestSize(320, 180, 2)).toBe(640);
    expect(thumbRequestSize(180, 320, 2)).toBe(640);
    expect(thumbRequestSize(180, 320, 1)).toBe(320);
  });

  it('非法输入有稳定兜底', () => {
    expect(thumbRequestSize(0, 0, 2)).toBe(0);
    expect(thumbRequestSize(100, 200, 0)).toBe(200);
    expect(thumbRequestSize(100, 200, Number.NaN)).toBe(200);
    expect(thumbRequestSize(100, 200, -2)).toBe(200);
  });

  it('手机截屏竖图不再被按宽度压到 320 档', () => {
    // 9:19.5 截屏在 400px 行高、2x 屏上：旧算法只拿宽度（≈184×2=368→320 档）请求，
    // 实际得到 148×320 再拉到 800px 显示 —— 现在应落到 1024 档。
    const target = thumbRequestSize(184, 400, 2);
    expect(target).toBe(800);
    expect(quantizeThumbSize(target)).toBe(1024);
  });

  it('4K 宽图 / 全景落到 1600 / 2560 档，而不是卡在 1024', () => {
    // 4K（2x）最后一行的 16:9 宽图：712 CSS px 宽 → 1424 物理像素
    expect(quantizeThumbSize(thumbRequestSize(712, 400, 2))).toBe(1600);
    // 3:1 全景在 4K（2x）上 1200 CSS px 宽 → 2400 物理像素
    expect(quantizeThumbSize(thumbRequestSize(1200, 400, 2))).toBe(2560);
    // 普通 4:3 卡片在 4K（2x）上仍只需 1024 档，不会无谓变大
    expect(quantizeThumbSize(thumbRequestSize(402, 302, 2))).toBe(1024);
  });

  it('渲染层确实把卡片高度传进来（静态断言，防止回归成只看宽度）', () => {
    const card = readFileSync(join(ROOT, 'src/components/grid/ImageCard.tsx'), 'utf8');
    expect(card).toContain('thumbRequestSize(cardWidth, cardHeight, dpr)');
    const grid = readFileSync(join(ROOT, 'src/components/grid/ImageGrid.tsx'), 'utf8');
    expect(grid).toContain('thumbRequestSize(width, height, dpr)');
    expect(grid).toContain('cardHeight={itemHeight}');
    const virtualGrid = readFileSync(join(ROOT, 'src/components/grid/VirtualGrid.tsx'), 'utf8');
    expect(virtualGrid).toContain('getItemBox');
    expect(virtualGrid).toContain('cell.width, row.height');
  });
});
