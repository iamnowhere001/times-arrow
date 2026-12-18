import { describe, expect, it } from 'vitest';
import type { ManualAlbum } from '@/types';
import { computeAlbumDeleteImpact, describeAlbumDeleteImpact } from '@/lib/album/albumImpact';
import {
  EXPORT_PRESETS,
  findExportPreset,
  relativeExportSubdir,
  sanitizeRelativeSubdir,
  scaledExportSize,
} from '@/lib/export/exportPresets';
import { DROP_HOVER_EXPAND_DELAY_MS, withExpandedNode } from '@/lib/filter/folderTree';
import {
  buildMapTimeBounds,
  buildMapTimeTicks,
  clampMapTimeRange,
  filterPhotosByMapTime,
  formatMapTimeLabel,
  isFullMapTimeRange,
} from '@/lib/geo/mapTimeRange';
import { adjacentAudioTrack, audioTrackIndex, buildAudioPlaylist } from '@/lib/media/audioPlaylist';
import { localTime, makePhoto } from './fixtures';

describe('删除前相簿影响', () => {
  const album = (id: string, name: string, itemKeys: string[]): ManualAlbum => ({
    id,
    name,
    itemKeys,
    createdAt: 0,
  });

  it('统计受影响照片数与相簿名，不把无关相簿算进来', () => {
    const photos = [
      makePhoto({ id: 'p1', fileId: 'k1' }),
      makePhoto({ id: 'p2', fileId: 'k2' }),
      makePhoto({ id: 'p3', fileId: 'k3' }),
    ];
    const albums = [
      album('a', '旅行', ['k1', 'k2']),
      album('b', '家人', ['k2']),
      album('c', '无关', ['k9']),
    ];
    const impact = computeAlbumDeleteImpact(photos, albums);
    expect(impact.photoCount).toBe(2);
    expect(impact.albumCount).toBe(2);
    expect(impact.albumNames).toEqual(['旅行', '家人']);
    expect(describeAlbumDeleteImpact(impact)).toContain('其中 2 张在 2 个相簿中（旅行、家人）');
  });

  it('没有命中相簿时返回空影响与 null 文案', () => {
    const photos = [makePhoto({ id: 'p1', fileId: 'k1' })];
    const impact = computeAlbumDeleteImpact(photos, [album('a', '旅行', ['k9'])]);
    expect(impact).toEqual({ photoCount: 0, albumCount: 0, albumNames: [] });
    expect(describeAlbumDeleteImpact(impact)).toBeNull();
    expect(computeAlbumDeleteImpact([], [album('a', '旅行', ['k1'])])).toEqual({
      photoCount: 0,
      albumCount: 0,
      albumNames: [],
    });
  });
});

describe('导出预设与目录结构', () => {
  it('三档预设是参数组合：分享缩长边、归档保留结构', () => {
    expect(EXPORT_PRESETS.map((preset) => preset.id)).toEqual(['original', 'share', 'archive']);
    expect(findExportPreset('share')).toMatchObject({
      format: 'image/jpeg',
      quality: 0.8,
      maxEdge: 1600,
      keepStructure: false,
    });
    expect(findExportPreset('archive')).toMatchObject({
      format: 'original',
      maxEdge: null,
      keepStructure: true,
    });
    expect(findExportPreset('missing' as 'share').id).toBe('original');
  });

  it('长边缩放不放大、不产生 0 像素', () => {
    expect(scaledExportSize(4000, 3000, 1600)).toEqual({ width: 1600, height: 1200 });
    expect(scaledExportSize(1200, 900, 1600)).toEqual({ width: 1200, height: 900 });
    expect(scaledExportSize(3000, 4000, 1600)).toEqual({ width: 1200, height: 1600 });
    expect(scaledExportSize(0, 100, 1600)).toEqual({ width: 0, height: 0 });
  });

  it('按最深来源根还原相对目录，清洗 .. 与绝对路径', () => {
    const roots = ['/Users/me/Pictures', '/Users/me/Pictures/2024'];
    expect(relativeExportSubdir('/Users/me/Pictures/2024/05/a.jpg', roots)).toBe('05');
    expect(relativeExportSubdir('/Users/me/Pictures/2023/b.jpg', roots)).toBe('2023');
    expect(relativeExportSubdir('/Users/me/Pictures/top.jpg', roots)).toBe('');
    expect(relativeExportSubdir('/elsewhere/x/y.jpg', roots)).toBe('');
    expect(sanitizeRelativeSubdir('a/../b/./c//')).toBe('a/b/c');
    expect(sanitizeRelativeSubdir('../../etc')).toBe('etc');
  });
});

describe('文件夹树拖拽悬停展开', () => {
  it('只加不减，已展开时返回原集合引用', () => {
    const initial = new Set(['/a']);
    expect(withExpandedNode(initial, '/a')).toBe(initial);
    const next = withExpandedNode(initial, '/a/b');
    expect(Array.from(next).sort()).toEqual(['/a', '/a/b']);
    expect(initial.has('/a/b')).toBe(false);
    expect(DROP_HOVER_EXPAND_DELAY_MS).toBeGreaterThan(0);
  });
});

describe('地图时间范围', () => {
  const photos = [
    makePhoto({ id: 'a', dateTaken: localTime(2020, 1, 10) }),
    makePhoto({ id: 'b', dateTaken: localTime(2022, 6, 1) }),
    makePhoto({ id: 'c', dateTaken: localTime(2024, 12, 31) }),
    // 没有可用时间：不参与范围，也不被时间筛选藏掉
    makePhoto({ id: 'd', dateTaken: 0, lastModified: 0 }),
  ];

  it('算范围与计数，跳过无时间照片', () => {
    const bounds = buildMapTimeBounds(photos);
    expect(bounds?.total).toBe(3);
    expect(bounds?.min).toBe(localTime(2020, 1, 10));
    expect(bounds?.max).toBe(localTime(2024, 12, 31));
    expect(buildMapTimeBounds([photos[3]])).toBeNull();
  });

  it('按范围筛选并保留无时间照片', () => {
    const range = { start: localTime(2021, 1, 1), end: localTime(2023, 1, 1) };
    expect(filterPhotosByMapTime(photos, range).map((p) => p.id)).toEqual(['b', 'd']);
    expect(filterPhotosByMapTime(photos, null).map((p) => p.id)).toEqual(['a', 'b', 'c', 'd']);
  });

  it('滑块归一与全范围判断', () => {
    const bounds = buildMapTimeBounds(photos)!;
    expect(clampMapTimeRange(bounds, bounds.max, bounds.min)).toEqual({
      start: bounds.min,
      end: bounds.max,
    });
    expect(isFullMapTimeRange(bounds, null)).toBe(true);
    expect(isFullMapTimeRange(bounds, { start: bounds.min, end: bounds.max })).toBe(true);
    expect(isFullMapTimeRange(bounds, { start: bounds.min, end: bounds.max - 1 })).toBe(false);
    expect(formatMapTimeLabel(localTime(2024, 6, 15))).toBe('2024-06');
  });

  it('时间尺刻度锚定首尾、中间取整年且不超过上限', () => {
    const longBounds = {
      min: localTime(2014, 6, 15),
      max: localTime(2021, 1, 20),
      total: 3,
    };
    const ticks = buildMapTimeTicks(longBounds);
    expect(ticks.map((tick) => tick.label)).toEqual(['2014', '2016', '2018', '2020', '2021']);
    expect(ticks[0].timestamp).toBe(longBounds.min);
    expect(ticks[ticks.length - 1].timestamp).toBe(longBounds.max);
    expect(ticks[1].timestamp).toBe(new Date(2016, 0, 1).getTime());

    const shortBounds = {
      min: localTime(2024, 3, 2),
      max: localTime(2024, 11, 8),
      total: 2,
    };
    expect(buildMapTimeTicks(shortBounds).map((tick) => tick.label)).toEqual([
      '2024-03',
      '2024-11',
    ]);
    expect(buildMapTimeTicks(longBounds, 4).length).toBeLessThanOrEqual(4);
  });
});

describe('音频播放列表', () => {
  const audio = (id: string, path: string) =>
    makePhoto({ id, name: path.split('/').pop() ?? id, path, kind: 'audio' });

  it('只收同文件夹音频并按文件名自然排序', () => {
    const current = audio('a', '/music/album/02-track.flac');
    const photos = [
      current,
      audio('b', '/music/album/10-track.flac'),
      audio('c', '/music/album/1-track.flac'),
      audio('d', '/music/other/03-track.mp3'),
      makePhoto({ id: 'img', name: 'cover.jpg', path: '/music/album/cover.jpg' }),
    ];
    const playlist = buildAudioPlaylist(photos, current);
    expect(playlist.map((p) => p.id)).toEqual(['c', 'a', 'b']);
    expect(audioTrackIndex(playlist, current)).toBe(1);
    expect(adjacentAudioTrack(playlist, current, -1)?.id).toBe('c');
    expect(adjacentAudioTrack(playlist, current, 1)?.id).toBe('b');
    expect(adjacentAudioTrack(playlist, playlist[0], -1)).toBeNull();
    expect(adjacentAudioTrack(playlist, playlist[2], 1)).toBeNull();
  });

  it('当前照片不在全库列表里时仍把自己放进列表', () => {
    const current = audio('a', '/music/album/a.mp3');
    expect(buildAudioPlaylist([], current).map((p) => p.id)).toEqual(['a']);
  });

  it('非音频返回空列表', () => {
    const image = makePhoto({ id: 'img', name: 'a.jpg', path: '/music/a.jpg' });
    expect(buildAudioPlaylist([image], image)).toEqual([]);
  });
});
