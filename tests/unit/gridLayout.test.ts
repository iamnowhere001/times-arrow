import { describe, expect, it } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  buildGridLayout,
  findRowAt,
  photoAspect,
  CARD_CHROME_HEIGHT,
  CARD_PADDING,
  GRID_GAP,
  MAX_CARD_ASPECT,
  TALL_ISOLATION_ASPECT,
  type GridRow,
} from '@/lib/grid/justifiedLayout';
import { DEFAULT_GRID_DENSITY, GRID_GAP_BY_DENSITY } from '@/lib/grid/gridDensity';
import { makePhoto } from './fixtures';

/**
 * 网格行布局的几何不变式。
 *
 * 守的是一条会直接伤到浏览体验的边界：**行宽必须落在内容区里**。
 * 图库滚动容器带 p-4 左右内边距，早期直接拿 clientWidth 铺行，最右一张会越出
 * 内容区约 32px；卡片 hover 的 scale(1.005) 再补上几个亚像素，横向滚动条就出现了。
 * 另外 48px 行高下限曾让「窄窗口 + 超宽全景图」的行反超容器宽度。
 */
const ROOT = resolve(import.meta.dirname, '../..');
const GRID_DIR = resolve(ROOT, 'src/components/grid');

/**
 * 渲染层源码快照：断言跨 `grid/` 下全部 tsx 拼接。
 *
 * 虚拟化与卡片已经从 `ImageGrid.tsx` 拆成独立文件，如果继续盯死单个文件名，
 * 正确的重构会让守卫失败、而「把代码挪回去」反倒能通过 —— 那是在守文件名，不是守行为。
 */
const readGrid = () =>
  readdirSync(GRID_DIR)
    .filter((name) => name.endsWith('.tsx'))
    .sort()
    .map((name) => readFileSync(resolve(GRID_DIR, name), 'utf8'))
    .join('\n');

const photo = (id: string, width = 4, height = 3) =>
  makePhoto({ id, dimensions: { width, height } });

/** 每行内容的右边界（最后一张卡片的右边缘） */
const rightEdge = (row: GridRow) => {
  const last = row.cells[row.cells.length - 1];
  return last.left + last.width;
};

/** 混合常见比例与极端比例，覆盖元数据回填前后的排列 */
const mixedItems = () => [
  photo('a', 4000, 3000),
  photo('b', 3000, 4000),
  photo('c', 5000, 1000),
  photo('d'), // dimensions 未回填，走 1:1 兜底
  photo('e', 1080, 2340), // 手机截屏
  photo('f', 1000, 200), // 超宽全景（会被钳到 5:1）
  photo('g', 100, 500), // 超长竖图（会被钳到 0.2:1）
  photo('h', 1600, 900),
];

describe('justified 行布局几何', () => {
  it('任意容器宽度 / 缩放档位下，每行右边界都不超过可用宽度', () => {
    const items = [...mixedItems(), ...mixedItems()];
    for (const width of [200, 320, 640, 868, 900, 1280, 1920]) {
      for (const targetRowHeight of [100, 200, 260, 400]) {
        const layout = buildGridLayout(items, width, targetRowHeight);
        expect(layout.rows.length).toBeGreaterThan(0);
        for (const row of layout.rows) {
          expect(rightEdge(row)).toBeLessThanOrEqual(width + 0.01);
          expect(row.height).toBeGreaterThan(0);
        }
      }
    }
  });

  it('满行恰好铺满内容区，末行不拉伸', () => {
    const width = 868; // 900 的 clientWidth 扣掉 p-4 之后的内容区宽度
    const items = Array.from({ length: 12 }, (_, i) => photo(`p${i}`, 3, 2));
    const layout = buildGridLayout(items, width, 200);

    expect(layout.rows.length).toBeGreaterThan(1);
    for (const row of layout.rows.slice(0, -1)) {
      expect(rightEdge(row)).toBeCloseTo(width, 5);
    }
    expect(rightEdge(layout.rows[layout.rows.length - 1])).toBeLessThanOrEqual(width + 0.01);
  });

  it('窄窗口 + 超宽全景图不会被 48px 行高下限撑出容器', () => {
    // 旧实现把行高钳到 48 后没有回算宽度：5:1 的图在 200px 容器里会占 242px。
    const items = Array.from({ length: 6 }, (_, i) => photo(`wide${i}`, 5000, 1000));
    const layout = buildGridLayout(items, 200, 100);
    for (const row of layout.rows) {
      expect(rightEdge(row)).toBeLessThanOrEqual(200.01);
    }
  });

  it('两档净留白：紧凑 2px / 舒适 4px，默认舒适', () => {
    // 2026-12-09 收紧：照片之间的缝只负责「分开」，呼吸感交给行高（缩放滑块）。
    // 净留白 = 行内 gap + 卡片两侧内边距
    expect(GRID_GAP_BY_DENSITY.compact + CARD_PADDING * 2).toBe(2);
    expect(GRID_GAP_BY_DENSITY.comfortable + CARD_PADDING * 2).toBe(4);
    expect(DEFAULT_GRID_DENSITY).toBe('comfortable');
    expect(CARD_CHROME_HEIGHT).toBe(CARD_PADDING * 2);
    // 缺省常量必须与紧凑档一致：忘了传 gap 时不该反而变宽
    expect(GRID_GAP).toBe(GRID_GAP_BY_DENSITY.compact);

    const gap = GRID_GAP_BY_DENSITY.comfortable;
    const layout = buildGridLayout(mixedItems(), 900, 260, gap);
    const row = layout.rows.find((r) => r.cells.length > 1);
    expect(row).toBeDefined();
    if (!row) return;
    expect(row.cells[1].left - (row.cells[0].left + row.cells[0].width)).toBeCloseTo(gap, 5);
    expect(layout.rows[1].top - (layout.rows[0].top + layout.rows[0].height)).toBeCloseTo(
      CARD_CHROME_HEIGHT + gap,
      5
    );
  });

  it('rowOfItem 与行内顺序对齐，totalHeight 收在最后一行底部', () => {
    const items = mixedItems();
    const layout = buildGridLayout(items, 900, 260);
    const allCells = layout.rows.flatMap((r) => r.cells.map((c) => c.photo.id));
    expect(allCells).toEqual(items.map((p) => p.id));
    items.forEach((p, i) => {
      expect(layout.rows[layout.rowOfItem[i]].cells.some((c) => c.photo.id === p.id)).toBe(true);
    });
    const last = layout.rows[layout.rows.length - 1];
    expect(layout.totalHeight).toBeCloseTo(last.top + last.height + CARD_CHROME_HEIGHT, 5);
  });

  it('末行拉伸按上限封顶，默认关闭时行为不变', () => {
    const items = Array.from({ length: 3 }, (_, i) => photo(`s${i}`, 4, 3));
    const plain = buildGridLayout(items, 600, 100, 4);
    const stretched = buildGridLayout(items, 600, 100, 4, {
      stretchLastRow: true,
      lastRowMaxHeight: 125,
    });

    expect(plain.rows).toHaveLength(1);
    expect(plain.rows[0].height).toBe(100);
    expect(stretched.rows[0].height).toBeCloseTo(125, 5);
    expect(rightEdge(stretched.rows[0])).toBeLessThanOrEqual(600.01);
  });

  it('空输入 / 零宽度不产生行', () => {
    expect(buildGridLayout([], 900, 200).rows).toEqual([]);
    expect(buildGridLayout([photo('a')], 0, 200).rows).toEqual([]);
  });

  it('findRowAt 返回 top <= y 的最后一行', () => {
    const layout = buildGridLayout(mixedItems(), 900, 260);
    for (let i = 0; i < layout.rows.length; i += 1) {
      expect(findRowAt(layout.rows, layout.rows[i].top)).toBe(i);
      expect(findRowAt(layout.rows, layout.rows[i].top + 1)).toBe(i);
    }
    expect(findRowAt(layout.rows, -1)).toBe(0);
    expect(findRowAt(layout.rows, Number.MAX_SAFE_INTEGER)).toBe(layout.rows.length - 1);
  });

  it('宽高比按极端值钳制，缺失尺寸走 1:1 兜底', () => {
    expect(photoAspect(photo('a', 1000, 100))).toBe(5);
    expect(photoAspect(photo('b', 100, 1000))).toBeCloseTo(0.2, 5);
    // 1:1 而不是 4:3：兜底比例的意义是「最不坏」，不该让竖图两侧空出 22%
    expect(photoAspect(makePhoto({ id: 'c' }))).toBe(1);
  });

  it('实测比例（gridAspect）优先于元数据尺寸', () => {
    // 缩略图按 EXIF 方向校正后量出来的比例，比 dimensions 更贴近眼睛看到的形状
    const measured = makePhoto({ id: 'm', dimensions: { width: 4000, height: 3000 } });
    measured.gridAspect = 3 / 4;
    expect(photoAspect(measured)).toBeCloseTo(0.75, 5);
    // 实测值同样受极端值钳制，避免一张全景把整行撑爆
    const panorama = makePhoto({ id: 'p' });
    panorama.gridAspect = 40;
    expect(photoAspect(panorama)).toBe(5);
  });
});

/**
 * 极端比例（ADR-044）：200% 缩放下，一张 8:1 的网页长截图按真实比例算出来的
 * 行高只有 130px 左右，单张就占满一整行；1:4 的长图与普通照片共行时只分到
 * 几十像素宽。两条规则分别把它们从两个极端拉回可用形状。
 */
describe('极端比例的卡片化与长图隔离', () => {
  const W = 1080;
  const TARGET = 400; // 200% 缩放档位

  it('极端宽图不再单张占满一行，而是按卡片比例与相邻照片共行', () => {
    const items = [
      photo('wide1', 8000, 1000), // 8:1 网页长截图
      photo('normal', 4000, 3000),
      photo('wide2', 8000, 1000),
      photo('normal2', 4000, 3000),
    ];
    const layout = buildGridLayout(items, W, TARGET, 4);

    expect(layout.rows[0].cells).toHaveLength(2);
    expect(layout.rows[1].cells).toHaveLength(2);
    for (const row of layout.rows) {
      expect(row.height).toBeLessThanOrEqual(TARGET);
      for (const cell of row.cells) {
        // 卡片形状被钳到 MAX_CARD_ASPECT 以内（+ 两侧 1px 内边距）
        expect(cell.width).toBeLessThanOrEqual(MAX_CARD_ASPECT * row.height + 2.01);
      }
    }
    // 宽图卡片不再占满整行
    const wideCell = layout.rows[0].cells[0];
    expect(wideCell.width).toBeLessThan(W - 100);
  });

  it('极端长图独占一行并按缩放档位放大，宽度不再被压成细条', () => {
    const tall = photo('tall', 1000, 4000); // 1:4
    const items = [photo('a', 4000, 3000), tall, photo('b', 4000, 3000)];
    const layout = buildGridLayout(items, W, TARGET, 4);

    const tallRow = layout.rows[layout.rowOfItem[1]];
    expect(tallRow.cells).toHaveLength(1);
    // 高度 = min(容器宽度, 4 × 目标行高)
    expect(tallRow.height).toBeCloseTo(Math.min(W, TARGET * 4), 5);
    // 宽度按真实比例算：0.25 × 行高，远宽于共行时的 ~90px
    expect(tallRow.cells[0].width).toBeCloseTo(0.25 * tallRow.height + CARD_PADDING * 2, 5);
    expect(tallRow.cells[0].width).toBeGreaterThan(200);

    // 长图前后的普通图仍按目标行高成行，不被拖成满屏一张
    for (const index of [0, 2]) {
      const row = layout.rows[layout.rowOfItem[index]];
      expect(row.height).toBeLessThanOrEqual(TARGET);
    }
  });

  it('长图隔离的高度跟着缩放档位走，不会在 50% 档仍占满容器', () => {
    const tall = photo('tall', 1000, 4000);
    const layout = buildGridLayout([tall], W, 100, 4);
    expect(layout.rows[0].height).toBeCloseTo(100 * 4, 5);
    expect(layout.rows[0].cells[0].width).toBeCloseTo(0.25 * 400 + 2, 5);
  });

  it('手机竖屏截屏（9:19.5）不触发长图隔离，仍与普通照片共行', () => {
    const shot = photo('shot', 1080, 2340);
    expect(photoAspect(shot)).toBeGreaterThan(TALL_ISOLATION_ASPECT);
    const items = [shot, photo('a', 4000, 3000), photo('b', 4000, 3000)];
    const layout = buildGridLayout(items, W, 200, 4);
    expect(layout.rows[0].cells.length).toBeGreaterThan(1);
    expect(layout.rows[0].height).toBeLessThanOrEqual(200);
  });
});

describe('布局常量与渲染层的一致性（静态断言）', () => {
  it('CARD_PADDING 与 ImageCard 的 className 内边距一致', () => {
    const paddingClass: Record<number, string> = { 1: 'p-px', 2: 'p-0.5', 4: 'p-1' };
    expect(paddingClass[CARD_PADDING]).toBeDefined();
    expect(readGrid()).toContain(`items-center ${paddingClass[CARD_PADDING]} rounded-xs`);
  });

  it('滚动容器扣掉横向 padding 后再铺行，并显式关掉横向滚动', () => {
    const source = readGrid();
    // padding 扣减收在共用视口 hook 里，网格必须显式开启 contentWidth
    const viewportHook = readFileSync(resolve(ROOT, 'src/hooks/useVirtualViewport.ts'), 'utf8');
    expect(viewportHook).toContain('width - paddingX');
    expect(source).toContain('contentWidth: true');
    expect(source).toContain('overflow-y-auto overflow-x-hidden');
  });

  it('卡片间隙也算空白：布局容器绑定 contentRef 并参与空白点击判定', () => {
    // VirtualGrid 注释承诺「点击卡片间隙 → 取消选择」，但间隙的 target 是内层
    // 布局容器而非滚动容器；只认 currentTarget 时这条契约是落空的。
    const source = readGrid();
    expect(source).toContain('const contentRef = useRef<HTMLDivElement>(null)');
    // 布局容器从单行标签改成多行（框选浮层要挂进去），只断言关键属性都在
    expect(source).toContain('ref={contentRef}');
    expect(source).toContain("position: 'relative', height: totalHeight");
    expect(source).toContain('e.target === e.currentTarget || e.target === contentRef.current');
  });

  it('悬停微交互：卡片轻抬 1px、悬停才出现描边，默认不画灰色描边', () => {
    const source = readGrid();
    const css = readFileSync(resolve(ROOT, 'src/styles/styles.css'), 'utf8');
    expect(source).toContain('group-hover:-translate-y-px');
    expect(source).toContain('group-hover:border-[var(--border-hover)]');
    // 2026-12-18：静止态不再画 1px 灰色描边（浅色底上像贴了一圈纸边），悬停才提亮
    expect(source).not.toContain('--photo-ring');
    expect(css).not.toContain('--photo-ring');
    expect(source).not.toContain('group-hover:scale-[1.04]');
    expect(source).not.toContain('cameraKeyOf(photo)');
    expect(css).toContain('--shadow-photo:');
  });
});
