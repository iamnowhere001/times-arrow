import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

/**
 * 三处浏览视图的统一排版口径（2026-12-18）：
 *   - 卡片网格从内容区左缘起算，不按组 / 不满行居中；
 *   - `object-contain` 的照片靠左贴齐，不用左右对称留白。
 *
 * 这是视觉偏好，靠人眼复核容易在下次重构里悄悄翻回去，所以落成静态守卫。
 */
const ROOT = resolve(process.cwd());
const read = (path: string) => readFileSync(resolve(ROOT, path), 'utf8');

describe('照片靠左对齐', () => {
  it('图库网格的行从左边起算', () => {
    const source = read('src/components/grid/VirtualGrid.tsx');
    expect(source).toContain('left: cell.left');
    expect(source).not.toMatch(/justifyContent:\s*['"]center['"]/);
  });

  it('重复照片的组卡片网格不居中', () => {
    const source = read('src/components/duplicate/DuplicateGroupRow.tsx');
    expect(source).toContain('grid w-full gap-3');
    expect(source).not.toContain('mx-auto grid w-full gap-3');
  });

  it('时光画廊长卷与骨架都不做未满行居中', () => {
    for (const path of [
      'src/components/timeline/TimelineMosaic.tsx',
      'src/components/timeline/MonthBlock.tsx',
    ]) {
      const source = read(path);
      expect(source, `${path} 未包含行布局`).toContain('gap: MOSAIC_GAP');
      expect(source, `${path} 又引入了居中偏移`).not.toMatch(/justifyContent:\s*['"]center['"]/);
    }
  });

  it('三处 contain 图片都靠左贴齐', () => {
    const sources = [
      read('src/components/grid/ImageCard.tsx'),
      read('src/components/timeline/TimelineCard.tsx'),
      read('src/components/duplicate/DuplicatePhotoCard.tsx'),
    ];
    expect(sources.length).toBe(3);
    for (const source of sources) {
      expect(source).toContain('object-contain object-left');
      expect(source).not.toContain("'object-contain'");
    }
  });
});
