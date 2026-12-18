import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { cardInfoDensity } from '@/lib/grid/cardDensity';
import { collectMarqueeHits } from '@/lib/grid/marqueeSelection';
import {
  FILMSTRIP_GAP,
  FILMSTRIP_ITEM_WIDTH,
  FILMSTRIP_THUMB_SIZE,
  filmstripContentWidth,
  filmstripScrollLeftFor,
  filmstripWindow,
} from '@/lib/ui/quickLookFilmstrip';
import { HISTOGRAM_BINS, computeHistogram, normalizeHistogramChannel } from '@/lib/media/histogram';
import {
  formatAperture,
  formatCamera,
  formatExifFields,
  formatFocalLength,
  formatIso,
  formatShutter,
} from '@/lib/media/exifSummary';
import { CARD_PEEK_DELAY_MS, CARD_PEEK_SIZE } from '@/lib/ui/cardPeek';
import { makePhoto } from './fixtures';

describe('卡片信息密度分档', () => {
  it('大档从 220px 起、中档从 140px 起', () => {
    expect(cardInfoDensity(220)).toBe('large');
    expect(cardInfoDensity(219)).toBe('medium');
    expect(cardInfoDensity(140)).toBe('medium');
    expect(cardInfoDensity(139)).toBe('small');
    expect(cardInfoDensity(0)).toBe('small');
  });
});

describe('框选命中计算', () => {
  const a = makePhoto({ id: 'a' });
  const b = makePhoto({ id: 'b' });
  const c = makePhoto({ id: 'c' });
  const rows = [
    {
      top: 0,
      height: 100,
      cells: [
        { photo: a, left: 0, width: 100 },
        { photo: b, left: 104, width: 100 },
      ],
    },
    {
      top: 104,
      height: 100,
      cells: [{ photo: c, left: 0, width: 100 }],
    },
  ];

  it('返回与框相交的卡片，按行优先顺序', () => {
    expect(collectMarqueeHits(rows, { x1: 90, y1: 10, x2: 150, y2: 50 })).toEqual(['a', 'b']);
    expect(collectMarqueeHits(rows, { x1: 0, y1: 0, x2: 200, y2: 220 })).toEqual(['a', 'b', 'c']);
  });

  it('支持反向拖拽与空交集', () => {
    expect(collectMarqueeHits(rows, { x1: 150, y1: 50, x2: 90, y2: 10 })).toEqual(['a', 'b']);
    expect(collectMarqueeHits(rows, { x1: 300, y1: 0, x2: 400, y2: 30 })).toEqual([]);
  });
});

describe('QuickLook 胶片条窗口', () => {
  it('只取 160 档缩略图', () => {
    expect(FILMSTRIP_THUMB_SIZE).toBe(160);
  });

  it('按滚动位置裁出视口附近条目，首帧不渲染整库', () => {
    const win = filmstripWindow(0, 720, 1000);
    expect(win.start).toBe(0);
    expect(win.end).toBeLessThan(20);

    const stride = FILMSTRIP_ITEM_WIDTH + FILMSTRIP_GAP;
    const mid = filmstripWindow(500 * stride, 720, 1000);
    expect(mid.start).toBeLessThan(500);
    expect(mid.end).toBeGreaterThan(500);
    expect(mid.end - mid.start).toBeLessThan(25);
  });

  it('空列表与非法尺寸安全返回', () => {
    expect(filmstripWindow(0, 720, 0)).toEqual({ start: 0, end: 0 });
    expect(filmstripWindow(100, 0, 10).end).toBeGreaterThan(0);
  });

  it('滚动到当前条目时居中并夹在可滚动范围内', () => {
    expect(filmstripScrollLeftFor(0, 720, 1000)).toBe(0);
    const stride = FILMSTRIP_ITEM_WIDTH + FILMSTRIP_GAP;
    expect(filmstripScrollLeftFor(500, 720, 1000)).toBe(
      Math.round(500 * stride + FILMSTRIP_ITEM_WIDTH / 2 - 360)
    );
    const max = filmstripContentWidth(1000) - 720;
    expect(filmstripScrollLeftFor(999, 720, 1000)).toBeLessThanOrEqual(max);
  });
});

describe('直方图纯计算', () => {
  it('按通道分箱并统计亮度', () => {
    const rgba = new Uint8ClampedArray([
      255,
      0,
      0,
      255, // 红
      0,
      255,
      0,
      255, // 绿
      0,
      0,
      255,
      255, // 蓝
      0,
      0,
      0,
      255, // 黑
    ]);
    const hist = computeHistogram(rgba);
    expect(hist.samples).toBe(4);
    expect(hist.red[HISTOGRAM_BINS - 1]).toBe(1);
    expect(hist.green[HISTOGRAM_BINS - 1]).toBe(1);
    expect(hist.blue[HISTOGRAM_BINS - 1]).toBe(1);
    expect(hist.luma[0]).toBe(1);
    expect(hist.max).toBeGreaterThan(0);
  });

  it('空数据不会除零，归一化得到 0 高度', () => {
    const hist = computeHistogram(new Uint8ClampedArray());
    expect(hist.max).toBe(0);
    expect(hist.samples).toBe(0);
    expect(normalizeHistogramChannel(hist.luma, hist.max).every((v) => v === 0)).toBe(true);
    expect(normalizeHistogramChannel([0, 5, 10], 10)).toEqual([0, 0.5, 1]);
  });

  it('pixelStride 可降采样计数', () => {
    const rgba = new Uint8ClampedArray(40).fill(128);
    expect(computeHistogram(rgba, 2).samples).toBe(5);
  });
});

describe('EXIF 摘要格式化', () => {
  it('补全单位并省略空字段', () => {
    expect(formatCamera({ make: 'Apple', model: 'iPhone 15 Pro' })).toBe('Apple iPhone 15 Pro');
    expect(formatCamera({ make: 'Sony', model: 'A7M4' })).toBe('Sony A7M4');
    expect(formatShutter('0.004')).toBe('1/250 s');
    expect(formatShutter('1/500')).toBe('1/500 s');
    expect(formatShutter('2')).toBe('2 s');
    expect(formatAperture('2.8')).toBe('f/2.8');
    expect(formatAperture('f/4')).toBe('f/4');
    expect(formatIso('100')).toBe('ISO 100');
    expect(formatFocalLength('24')).toBe('24 mm');
    expect(formatFocalLength('50mm')).toBe('50mm');
  });

  it('按固定顺序列出可用字段', () => {
    const fields = formatExifFields({
      make: 'Apple',
      model: 'iPhone 15 Pro',
      exposureTime: '1/250',
      fNumber: '1.8',
      iso: '100',
      focalLength: '6.765',
    });
    expect(fields.map((f) => f.key)).toEqual([
      'camera',
      'shutter',
      'aperture',
      'iso',
      'focalLength',
    ]);
    expect(fields[0].value).toBe('Apple iPhone 15 Pro');
    expect(formatExifFields(undefined)).toEqual([]);
  });

  it('历史缓存里的数值字段不触发 .trim 崩溃', () => {
    const dirty = {
      make: 1,
      model: 2,
      exposureTime: 0.004,
      fNumber: 2.8,
      iso: 100,
      focalLength: 6.765,
    } as never;
    expect(formatExifFields(dirty).map((f) => f.value)).toEqual([
      '1 2',
      '1/250 s',
      'f/2.8',
      'ISO 100',
      '6.765 mm',
    ]);
  });
});

describe('悬停 peek 常量', () => {
  it('停 500ms、取 2560 档', () => {
    expect(CARD_PEEK_DELAY_MS).toBe(500);
    expect(CARD_PEEK_SIZE).toBe(2560);
  });
});

describe('浏览体验接线守卫', () => {
  const ROOT = resolve(process.cwd());
  const read = (rel: string) => readFileSync(join(ROOT, rel), 'utf8');

  it('悬停 peek 走低优先级 2560 请求，并在移开 / 拖拽 / 快速滚动时取消', () => {
    const source = read('src/components/grid/ImageCard.tsx');
    expect(source).toContain("requestThumbnail(filePath, CARD_PEEK_SIZE, { priority: 'low' })");
    expect(source).toContain('onPointerEnter={handlePeekEnter}');
    expect(source).toContain('onPointerLeave={handlePeekLeave}');
    expect(source).toContain('onDragCapture={cancelPeek}');
    expect(source).toContain('if (deferLoad) cancelPeek();');
    expect(source).toContain('prefersReducedMotion()');
  });

  it('QuickLook 浮层接线：G 胶片条 / T 标签 / I 信息 / C 对比', () => {
    const source = read('src/components/detail/QuickLook.tsx');
    expect(source).toContain('<QuickLookFilmstrip');
    expect(source).toContain('<QuickLookTagPopover');
    expect(source).toContain('<QuickLookInfoOverlay');
    expect(source).toContain('<QuickLookCompareView');
    expect(source).toContain('setShowFilmstrip((prev) => !prev)');
    expect(source).toContain('setShowTagPopover((prev) => !prev)');
    expect(source).toContain('setShowInfo((prev) => !prev)');
    expect(source).toContain('setCompareHeld(true)');
    expect(source).toContain('setCompareHeld(false)');
    expect(source).toContain("window.addEventListener('keyup', handleKeyUp)");
  });

  it('胶片条只请求 160 档并走低优先级队列', () => {
    const source = read('src/components/detail/QuickLookFilmstrip.tsx');
    expect(source).toContain("useThumbnailSrc(photo, FILMSTRIP_THUMB_SIZE, { priority: 'low' })");
    expect(source).toContain('filmstripWindow(');
  });

  it('未命中 2560 时首帧先铺已有缩略图', () => {
    const source = read('src/hooks/useQuickLookPreviewSrc.ts');
    expect(source).toContain('peekThumbUrl(key) ?? photo.thumbnail ?? peekAnyThumbUrl(photo.path)');
  });

  it('情境条批量标签走 useBatchTags 的 applyTag 入口', () => {
    const contextBar = read('src/components/layout/ContextBar.tsx');
    expect(contextBar).toContain('<BatchTagMenu');
    const app = read('src/App.tsx');
    expect(app).toContain('onBatchTag={applyBatchTag}');
    const menu = read('src/components/layout/BatchTagMenu.tsx');
    expect(menu).toContain("onApply({ kind: 'add', tag })");
  });
});
