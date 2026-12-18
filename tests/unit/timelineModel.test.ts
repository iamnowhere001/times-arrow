import { describe, expect, it } from 'vitest';
import {
  buildAtlasData,
  buildDayMosaicLayout,
  buildDayStartLabels,
  buildMosaicLayout,
  buildOnThisDay,
  countPhotoDays,
  daySectionOffset,
  DAY_HEADING_GAP,
  DAY_HEADING_HEIGHT,
  DAY_SECTION_GAP,
  DENSITY_OPTIONS,
  formatDayTime,
  formatWeekday,
  groupByTime,
  groupPhotosByDay,
  mosaicRowHeight,
  nearestAtlasIndex,
  stepAtlasIndex,
  type AtlasMonth,
} from '@/components/timeline/timelineModel';
import { localTime, makePhoto } from './fixtures';

const at = (year: number, month: number, day = 12) => localTime(year, month, day);

/** 用真实分组结果造 Atlas 输入：避免测试里手写一份会和实现漂移的 YearGroup */
const atlasFrom = (photos: ReturnType<typeof makePhoto>[]) => {
  const { years, unknown } = groupByTime(photos);
  return buildAtlasData(years, unknown.length);
};

describe('buildAtlasData', () => {
  it('从最早到最晚补齐连续月份：空档保留 0 计数', () => {
    const atlas = atlasFrom([
      makePhoto({ id: 'a', dateTaken: at(2019, 7) }),
      makePhoto({ id: 'b', dateTaken: at(2019, 9) }),
      makePhoto({ id: 'c', dateTaken: at(2021, 1) }),
    ]);

    const keys = atlas.months.map((month) => month.key);
    expect(keys[0]).toBe('2019-6');
    expect(keys[keys.length - 1]).toBe('2021-0');
    // 2019-07 ~ 2021-01 一共 19 个月，不能只留「有照片的 3 个月」
    expect(atlas.months).toHaveLength(19);
    expect(atlas.months.filter((month) => month.count === 0).length).toBe(16);
    const emptyIndex = atlas.indexByKey.get('2019-7');
    expect(emptyIndex).toBeTypeOf('number');
    expect(atlas.months[emptyIndex as number].count).toBe(0);
  });

  it('年份分段按时间正序，未知时间单独放在最后', () => {
    const atlas = atlasFrom([
      makePhoto({ id: 'old', dateTaken: at(2018, 3) }),
      makePhoto({ id: 'new', dateTaken: at(2020, 5) }),
      makePhoto({ id: 'unknown', dateTaken: 0, lastModified: 0 }),
    ]);

    expect(atlas.bands.map((band) => band.year)).toEqual([2018, 2019, 2020, null]);
    const lastBand = atlas.bands[atlas.bands.length - 1];
    expect(lastBand.months[0].key).toBe('unknown');
    expect(lastBand.total).toBe(1);
    // 未知时间没有月份位置，键仍然要在索引里，指针才能落到它身上
    expect(atlas.indexByKey.get('unknown')).toBe(atlas.months.length - 1);
  });

  it('柱高基准只看有日期的月份，未知时间不把其它月份压扁', () => {
    const atlas = atlasFrom([
      makePhoto({ id: 'a', dateTaken: at(2024, 0) }),
      makePhoto({ id: 'b', dateTaken: at(2024, 0) }),
      makePhoto({ id: 'c', dateTaken: at(2024, 1) }),
      makePhoto({ id: 'u1', dateTaken: 0, lastModified: 0 }),
      makePhoto({ id: 'u2', dateTaken: 0, lastModified: 0 }),
      makePhoto({ id: 'u3', dateTaken: 0, lastModified: 0 }),
      makePhoto({ id: 'u4', dateTaken: 0, lastModified: 0 }),
    ]);

    expect(atlas.maxCount).toBe(2);
  });

  it('没有可分组照片时返回空轴，不抛错', () => {
    const atlas = buildAtlasData([], 0);
    expect(atlas.months).toEqual([]);
    expect(atlas.bands).toEqual([]);
    expect(atlas.maxCount).toBe(0);
  });
});

describe('nearestAtlasIndex', () => {
  const months: AtlasMonth[] = [
    { key: '2020-0', year: 2020, month: 0, count: 3 },
    { key: '2020-1', year: 2020, month: 1, count: 0 },
    { key: '2020-2', year: 2020, month: 2, count: 0 },
    { key: '2020-3', year: 2020, month: 3, count: 5 },
    { key: 'unknown', year: null, month: null, count: 2 },
  ];

  it('有内容的月份原样返回', () => {
    expect(nearestAtlasIndex(months, 3)).toBe(3);
    expect(nearestAtlasIndex(months, 4)).toBe(4);
  });

  it('落在空档时吸附到最近的有内容月份', () => {
    expect(nearestAtlasIndex(months, 1)).toBe(0);
    expect(nearestAtlasIndex(months, 2)).toBe(3);
  });

  it('距离相同时优先向前（更早），保证拖拽不会跳过一整段', () => {
    const symmetric: AtlasMonth[] = [
      { key: '2020-0', year: 2020, month: 0, count: 1 },
      { key: '2020-1', year: 2020, month: 1, count: 0 },
      { key: '2020-2', year: 2020, month: 2, count: 1 },
    ];
    expect(nearestAtlasIndex(symmetric, 1)).toBe(0);
  });

  it('越界索引先夹到两端', () => {
    expect(nearestAtlasIndex(months, -5)).toBe(0);
    expect(nearestAtlasIndex(months, 99)).toBe(4);
  });
});

describe('stepAtlasIndex', () => {
  const months: AtlasMonth[] = [
    { key: '2020-0', year: 2020, month: 0, count: 1 },
    { key: '2020-1', year: 2020, month: 1, count: 0 },
    { key: '2020-2', year: 2020, month: 2, count: 0 },
    { key: '2020-3', year: 2020, month: 3, count: 2 },
  ];

  it('左右移动跳过空档，停到下一个有内容的月份', () => {
    expect(stepAtlasIndex(months, 0, 1)).toBe(3);
    expect(stepAtlasIndex(months, 3, -1)).toBe(0);
  });

  it('没有下一站时停在原位，不越界', () => {
    expect(stepAtlasIndex(months, 3, 1)).toBe(3);
    expect(stepAtlasIndex(months, 0, -1)).toBe(0);
  });

  it('空轴返回 -1', () => {
    expect(stepAtlasIndex([], 0, 1)).toBe(-1);
  });
});

describe('buildDayStartLabels', () => {
  it('只给每天的第一张加日期胶囊', () => {
    const photos = [
      makePhoto({ id: 'a', dateTaken: localTime(2024, 4, 12, 9) }),
      makePhoto({ id: 'b', dateTaken: localTime(2024, 4, 12, 18) }),
      makePhoto({ id: 'c', dateTaken: localTime(2024, 4, 13, 8) }),
    ];
    const labels = buildDayStartLabels(photos);

    expect(labels.get('a')).toBe('4月12日');
    expect(labels.has('b')).toBe(false);
    expect(labels.get('c')).toBe('4月13日');
  });

  it('按本地日历日切分；无时间的条目跳过而不是归到某一天', () => {
    const photos = [
      makePhoto({ id: 'late', dateTaken: localTime(2024, 4, 12, 23, 59) }),
      makePhoto({ id: 'next', dateTaken: localTime(2024, 4, 13, 0, 1) }),
      makePhoto({ id: 'none', dateTaken: 0, lastModified: 0 }),
    ];
    const labels = buildDayStartLabels(photos);

    expect(labels.get('late')).toBe('4月12日');
    expect(labels.get('next')).toBe('4月13日');
    expect(labels.has('none')).toBe(false);
  });
});

describe('formatDayTime', () => {
  it('00:00 只显示日期：EXIF 常常没有时刻，不该假装有', () => {
    expect(formatDayTime(localTime(2024, 4, 12, 0, 0))).toBe('4月12日');
  });

  it('有具体时刻时补 HH:mm，个位数补零', () => {
    expect(formatDayTime(localTime(2024, 4, 12, 8, 5))).toBe('4月12日 08:05');
  });
});

describe('groupPhotosByDay', () => {
  it('按本地自然日切章，保留月内时间顺序与每天张数', () => {
    const photos = [
      makePhoto({ id: 'a', dateTaken: localTime(2024, 6, 11, 9) }),
      makePhoto({ id: 'b', dateTaken: localTime(2024, 6, 11, 18) }),
      makePhoto({ id: 'c', dateTaken: localTime(2024, 6, 25, 11) }),
    ];
    const days = groupPhotosByDay(photos);

    expect(days.map((day) => day.count)).toEqual([2, 1]);
    expect(days[0].photos.map((photo) => photo.id)).toEqual(['a', 'b']);
    expect(days[1].photos.map((photo) => photo.id)).toEqual(['c']);
  });

  it('无时间条目归到最后，不抢月初的位置', () => {
    const photos = [
      makePhoto({ id: 'none', dateTaken: 0, lastModified: 0 }),
      makePhoto({ id: 'a', dateTaken: localTime(2024, 6, 11) }),
    ];
    const days = groupPhotosByDay(photos);

    expect(days.map((day) => day.dayKey)).toEqual([20240611, 0]);
    expect(days[1].timestamp).toBe(0);
  });
});

describe('formatWeekday', () => {
  it('按本地日期返回星期几', () => {
    expect(formatWeekday(localTime(2024, 4, 12))).toBe('周五');
    expect(formatWeekday(localTime(2024, 4, 14))).toBe('周日');
  });
});

describe('buildDayMosaicLayout', () => {
  it('总高度等于各日章节高度之和再加章节间距（骨架与真实内容同源）', () => {
    const photos = [
      makePhoto({
        id: 'a',
        dateTaken: localTime(2024, 6, 11, 9),
        dimensions: { width: 800, height: 600 },
      }),
      makePhoto({
        id: 'b',
        dateTaken: localTime(2024, 6, 11, 10),
        dimensions: { width: 800, height: 600 },
      }),
      makePhoto({
        id: 'c',
        dateTaken: localTime(2024, 6, 25, 11),
        dimensions: { width: 600, height: 900 },
      }),
    ];
    const result = buildDayMosaicLayout(photos, 800, 120, 4);

    expect(result.days).toHaveLength(2);
    for (const day of result.days) {
      expect(day.height).toBe(DAY_HEADING_HEIGHT + DAY_HEADING_GAP + day.layout.totalHeight);
      expect(day.layout.rows.length).toBeGreaterThan(0);
    }
    expect(result.totalHeight).toBe(
      result.days.reduce((sum, day) => sum + day.height, 0) +
        DAY_SECTION_GAP * (result.days.length - 1)
    );
  });

  it('日章节偏移等于前面各日高度与章节间距之和', () => {
    const photos = [
      makePhoto({ id: 'a', dateTaken: localTime(2024, 6, 11, 9) }),
      makePhoto({ id: 'b', dateTaken: localTime(2024, 6, 25, 11) }),
    ];
    const result = buildDayMosaicLayout(photos, 800, 120, 4);

    expect(daySectionOffset(result, result.days[0].dayKey)).toBe(0);
    expect(daySectionOffset(result, result.days[1].dayKey)).toBe(
      result.days[0].height + DAY_SECTION_GAP
    );
    expect(daySectionOffset(result, 99999999)).toBeNull();
  });

  it('宽度未测量或无照片时返回空布局', () => {
    const photos = [makePhoto({ id: 'a', dateTaken: localTime(2024, 6, 11) })];
    expect(buildDayMosaicLayout(photos, 0, 120)).toEqual({ days: [], totalHeight: 0 });
    expect(buildDayMosaicLayout([], 800, 120)).toEqual({ days: [], totalHeight: 0 });
  });
});

describe('buildMosaicLayout', () => {
  it('未铺满的末行按上限放大，几何仍从左边起算', () => {
    const short = [
      makePhoto({ id: 'a', dimensions: { width: 400, height: 300 } }),
      makePhoto({ id: 'b', dimensions: { width: 400, height: 300 } }),
      makePhoto({ id: 'c', dimensions: { width: 400, height: 300 } }),
    ];
    const layout = buildMosaicLayout(short, 600, 100, 4);
    expect(layout.rows).toHaveLength(1);
    expect(layout.rows[0].height).toBeGreaterThan(100);
    expect(layout.rows[0].cells[0].left).toBe(0);
    expect(layout.rows[0].cells.reduce((sum, cell) => sum + cell.width, 0)).toBeLessThanOrEqual(
      600
    );

    const full = Array.from({ length: 6 }, (_, i) =>
      makePhoto({ id: `f${i}`, dimensions: { width: 400, height: 300 } })
    );
    const fullLayout = buildMosaicLayout(full, 600, 100, 4);
    expect(fullLayout.rows.some((row) => row.cells[0]?.left === 0)).toBe(true);
  });
});

describe('countPhotoDays', () => {
  it('同一自然日多张只算一天，无时间条目不计入', () => {
    const photos = [
      makePhoto({ id: 'a', dateTaken: localTime(2024, 6, 11, 9) }),
      makePhoto({ id: 'b', dateTaken: localTime(2024, 6, 11, 20) }),
      makePhoto({ id: 'c', dateTaken: localTime(2024, 6, 25) }),
      makePhoto({ id: 'none', dateTaken: 0, lastModified: 0 }),
    ];
    expect(countPhotoDays(photos)).toBe(2);
  });
});

describe('buildOnThisDay', () => {
  it('只收往年同月同日，按年份由近到远、组内按时间升序', () => {
    const now = new Date(2026, 5, 11, 12, 0, 0);
    const photos = [
      makePhoto({ id: 'y2023', dateTaken: localTime(2023, 6, 11, 9) }),
      makePhoto({ id: 'y2024-b', dateTaken: localTime(2024, 6, 11, 18) }),
      makePhoto({ id: 'y2024-a', dateTaken: localTime(2024, 6, 11, 8) }),
      makePhoto({ id: 'today', dateTaken: localTime(2026, 6, 11, 10) }),
      makePhoto({ id: 'other-day', dateTaken: localTime(2024, 6, 12, 10) }),
      makePhoto({ id: 'other-month', dateTaken: localTime(2024, 5, 11, 10) }),
      makePhoto({ id: 'none', dateTaken: 0, lastModified: 0 }),
    ];
    const groups = buildOnThisDay(photos, now);

    expect(groups.map((group) => group.year)).toEqual([2024, 2023]);
    expect(groups.map((group) => group.count)).toEqual([2, 1]);
    expect(groups[0].photos.map((photo) => photo.id)).toEqual(['y2024-a', 'y2024-b']);
    expect(groups[0].month).toBe(5);
    expect(groups[0].day).toBe(11);
  });

  it('没有往年今天的照片时返回空数组', () => {
    const photos = [makePhoto({ id: 'a', dateTaken: localTime(2024, 6, 12, 10) })];
    expect(buildOnThisDay(photos, new Date(2026, 5, 11))).toEqual([]);
  });
});

describe('mosaicRowHeight', () => {
  it('每个密度档位都给长卷一个正的行高', () => {
    for (const option of DENSITY_OPTIONS) {
      expect(mosaicRowHeight(option.key)).toBe(option.rowHeight);
      expect(option.rowHeight).toBeGreaterThan(0);
    }
  });

  it('长卷行高始终小于同级胶片高度：铺满整幅需要更多行', () => {
    for (const option of DENSITY_OPTIONS) {
      expect(option.rowHeight).toBeLessThan(option.height);
    }
  });
});
