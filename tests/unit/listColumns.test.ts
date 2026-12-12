import { describe, expect, it } from 'vitest';
import {
  DEFAULT_LIST_COLUMN_WIDTHS,
  LIST_DATE_CREATED_MIN_CONTAINER,
  LIST_DATE_MIN_WIDTH,
  LIST_DATE_TAKEN_MIN_CONTAINER,
  LIST_NAME_MIN_WIDTH,
  LIST_SIZE_MIN_WIDTH,
  listColumnBoundaries,
  listColumnVisibility,
  listNameWidth,
  resizeListColumns,
  type ListColumnWidths,
} from '@/lib/grid/listColumns';

/**
 * 列表列宽的两条不变式：
 * 1. 名称列永远吃剩余空间，容器变宽时文件名能跟着变宽（不再有 280px 上限）；
 * 2. 拖动分隔线只做「相邻两列一增一减」，任何一列都不会小于自身最小宽度。
 */
const widths = (patch: Partial<ListColumnWidths> = {}): ListColumnWidths => ({
  ...DEFAULT_LIST_COLUMN_WIDTHS,
  ...patch,
});

const totalOf = (w: ListColumnWidths): number =>
  w.dateTaken + w.dateModified + w.dateCreated + w.size;

describe('列表列可见性', () => {
  it('窄容器只保留修改时间与大小列', () => {
    expect(listColumnVisibility(700)).toEqual({ dateTaken: false, dateCreated: false });
  });

  it('中等宽度放出内容创建时间', () => {
    expect(listColumnVisibility(LIST_DATE_TAKEN_MIN_CONTAINER)).toEqual({
      dateTaken: true,
      dateCreated: false,
    });
  });

  it('宽容器再放出创建时间', () => {
    expect(listColumnVisibility(LIST_DATE_CREATED_MIN_CONTAINER)).toEqual({
      dateTaken: true,
      dateCreated: true,
    });
  });
});

describe('名称列宽度', () => {
  it('吃满容器减去固定列后的空间', () => {
    const visibility = listColumnVisibility(1200);
    const name = listNameWidth(1200, widths(), visibility);
    const fixed =
      64 + 56 + widths().dateTaken + widths().dateModified + widths().dateCreated + widths().size;
    expect(name).toBe(1200 - fixed);
  });

  it('容器再窄也不低于最小宽度', () => {
    const visibility = listColumnVisibility(300);
    expect(listNameWidth(300, widths(), visibility)).toBe(LIST_NAME_MIN_WIDTH);
  });
});

describe('拖动分隔线', () => {
  it('名称列边界：向右拖把右侧日期列压窄，名称列自然变宽', () => {
    const visibility = listColumnVisibility(1200);
    const start = widths();
    const boundary = listColumnBoundaries(visibility).find((b) => b.left === 'name')!;
    const next = resizeListColumns(start, 1200, visibility, boundary, 24);
    expect(next.dateTaken).toBe(start.dateTaken - 24);
    expect(listNameWidth(1200, next, visibility)).toBe(listNameWidth(1200, start, visibility) + 24);
  });

  it('名称列边界：向左拖不会把名称列挤到最小宽度以下', () => {
    const visibility = listColumnVisibility(820);
    const start = widths({ dateTaken: 160 });
    const boundary = listColumnBoundaries(visibility)[0];
    const nameBefore = listNameWidth(820, start, visibility);
    const next = resizeListColumns(start, 820, visibility, boundary, -10_000);
    expect(next.dateTaken).toBe(start.dateTaken + (nameBefore - LIST_NAME_MIN_WIDTH));
    expect(listNameWidth(820, next, visibility)).toBe(LIST_NAME_MIN_WIDTH);
  });

  it('日期列之间是一增一减，总宽不变', () => {
    const visibility = listColumnVisibility(1200);
    const start = widths();
    const boundary = listColumnBoundaries(visibility).find((b) => b.left === 'dateModified')!;
    const next = resizeListColumns(start, 1200, visibility, boundary, 24);
    expect(totalOf(next)).toBe(totalOf(start));
    expect(next.dateModified).toBe(start.dateModified + 24);
    expect(next.dateCreated).toBe(start.dateCreated - 24);
  });

  it('相邻列都卡在最小宽度，位移不会把任何一列压穿', () => {
    const visibility = listColumnVisibility(980);
    const start = widths({ dateCreated: LIST_DATE_MIN_WIDTH + 8 });
    const boundary = listColumnBoundaries(visibility).find((b) => b.left === 'dateModified')!;
    const next = resizeListColumns(start, 980, visibility, boundary, 10_000);
    expect(next.dateCreated).toBe(LIST_DATE_MIN_WIDTH);
    expect(next.dateModified).toBeGreaterThan(start.dateModified);
  });

  it('大小列也有最小宽度', () => {
    const visibility = listColumnVisibility(980);
    const start = widths({ size: LIST_SIZE_MIN_WIDTH + 4 });
    const boundary = listColumnBoundaries(visibility).find((b) => b.left === 'dateCreated')!;
    const next = resizeListColumns(start, 980, visibility, boundary, 10_000);
    expect(next.size).toBe(LIST_SIZE_MIN_WIDTH);
  });
});
