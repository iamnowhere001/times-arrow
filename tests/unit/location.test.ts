import { describe, expect, it } from 'vitest';
import {
  EMPTY_LOCATION,
  applyLocationScope,
  deriveLocationBreadcrumb,
  dirOfFile,
  hasLocation,
  isPhotoInLocation,
  locationScopePath,
  normalizeLocation,
  parentLocation,
  selectLocation,
} from '@/lib/filter/location';
import { makePhoto } from './fixtures';

const photoAt = (id: string, path: string) => makePhoto({ id, path });

describe('位置基础判定', () => {
  it('未选位置时一律通过', () => {
    expect(isPhotoInLocation(photoAt('a', '/x/y.jpg'), EMPTY_LOCATION)).toBe(true);
    expect(applyLocationScope([photoAt('a', '/x/y.jpg')], EMPTY_LOCATION)).toHaveLength(1);
  });

  it('按目录而非完整文件路径匹配：同级文件都算，前缀相同的兄弟目录不算', () => {
    const location = { sourcePath: '/photos', folderPath: '/photos/2024' };
    expect(isPhotoInLocation(photoAt('a', '/photos/2024/a.jpg'), location)).toBe(true);
    // 无子目录前缀（裸 startsWith）会误判成命中
    expect(isPhotoInLocation(photoAt('b', '/photos/2024-旧/a.jpg'), location)).toBe(false);
    expect(isPhotoInLocation(photoAt('c', '/photos/2023/a.jpg'), location)).toBe(false);
  });

  it('落在来源根的文件命中来源，但不命中子文件夹', () => {
    const source = { sourcePath: '/photos', folderPath: null };
    expect(isPhotoInLocation(photoAt('a', '/photos/a.jpg'), source)).toBe(true);
    expect(isPhotoInLocation(photoAt('b', '/photos/2024/a.jpg'), source)).toBe(true);
    expect(isPhotoInLocation(photoAt('c', '/photos-2023/a.jpg'), source)).toBe(false);
  });

  it('没有磁盘路径的条目不进位置视图（拖放降级不猜目录）', () => {
    const location = { sourcePath: '/photos', folderPath: null };
    expect(isPhotoInLocation(makePhoto({ id: 'drop' }), location)).toBe(false);
  });

  it('收窄后保持原有顺序', () => {
    const photos = [
      photoAt('1', '/photos/2024/a.jpg'),
      photoAt('2', '/photos/2023/b.jpg'),
      photoAt('3', '/photos/2024/c.jpg'),
    ];
    const scoped = applyLocationScope(photos, {
      sourcePath: '/photos',
      folderPath: '/photos/2024',
    });
    expect(scoped.map((p) => p.id)).toEqual(['1', '3']);
  });
});

describe('normalizeLocation', () => {
  it('缺来源时整体作废，不留下半个位置', () => {
    expect(normalizeLocation(null)).toEqual(EMPTY_LOCATION);
    expect(normalizeLocation({ folderPath: '/photos/2024' })).toEqual(EMPTY_LOCATION);
  });

  it('文件夹越出来源、或等于来源时退回整个来源', () => {
    expect(normalizeLocation({ sourcePath: '/photos', folderPath: '/videos/a' })).toEqual({
      sourcePath: '/photos',
      folderPath: null,
    });
    expect(normalizeLocation({ sourcePath: '/photos/', folderPath: '/photos' })).toEqual({
      sourcePath: '/photos',
      folderPath: null,
    });
  });

  it('统一分隔符与末尾斜杠', () => {
    expect(normalizeLocation({ sourcePath: '/photos/', folderPath: '/photos/2024/' })).toEqual({
      sourcePath: '/photos',
      folderPath: '/photos/2024',
    });
  });
});

describe('面包屑与返回上级', () => {
  it('来源根：只有来源名，不能再往上', () => {
    const crumb = deriveLocationBreadcrumb({ sourcePath: '/Users/me/Photos', folderPath: null });
    expect(crumb).toEqual({
      sourceName: 'Photos',
      segments: [],
      label: 'Photos',
      canGoUp: false,
    });
  });

  it('深层目录：逐段展开', () => {
    const crumb = deriveLocationBreadcrumb({
      sourcePath: '/Users/me/Photos',
      folderPath: '/Users/me/Photos/2024/旅行',
    });
    expect(crumb?.segments).toEqual(['2024', '旅行']);
    expect(crumb?.label).toBe('Photos › 2024 › 旅行');
    expect(crumb?.canGoUp).toBe(true);
  });

  it('来源套来源时按显式 sourcePath 取名字，不靠最长前缀猜', () => {
    const crumb = deriveLocationBreadcrumb({
      sourcePath: '/Users/me/Photos/2024',
      folderPath: null,
    });
    expect(crumb?.sourceName).toBe('2024');
  });

  it('未选位置时没有面包屑', () => {
    expect(deriveLocationBreadcrumb(EMPTY_LOCATION)).toBeNull();
  });

  it('返回上级逐级上移，到来源根后回到整个图库', () => {
    const deep = { sourcePath: '/photos', folderPath: '/photos/2024/旅行' };
    expect(parentLocation(deep)).toEqual({ sourcePath: '/photos', folderPath: '/photos/2024' });
    const oneLevel = { sourcePath: '/photos', folderPath: '/photos/2024' };
    expect(parentLocation(oneLevel)).toEqual({ sourcePath: '/photos', folderPath: null });
    expect(parentLocation({ sourcePath: '/photos', folderPath: null })).toBeNull();
    expect(parentLocation(EMPTY_LOCATION)).toBeNull();
  });
});

describe('selectLocation', () => {
  it('点新节点即切换位置', () => {
    expect(selectLocation(EMPTY_LOCATION, '/photos', null)).toEqual({
      sourcePath: '/photos',
      folderPath: null,
    });
  });

  it('再点同一个子目录退回整个来源', () => {
    const current = { sourcePath: '/photos', folderPath: '/photos/2024' };
    expect(selectLocation(current, '/photos', '/photos/2024')).toEqual({
      sourcePath: '/photos',
      folderPath: null,
    });
  });

  it('再点同一个来源退回整个图库', () => {
    const current = { sourcePath: '/photos', folderPath: null };
    expect(selectLocation(current, '/photos', null)).toEqual(EMPTY_LOCATION);
  });
});

describe('路径小工具', () => {
  it('dirOfFile 取目录，根与裸文件名都有兜底', () => {
    expect(dirOfFile('/a/b/c.jpg')).toBe('/a/b');
    expect(dirOfFile('/c.jpg')).toBe('/');
    expect(dirOfFile('c.jpg')).toBe('/');
  });

  it('locationScopePath 优先文件夹，其次来源', () => {
    expect(locationScopePath({ sourcePath: '/p', folderPath: '/p/a' })).toBe('/p/a');
    expect(locationScopePath({ sourcePath: '/p', folderPath: null })).toBe('/p');
    expect(hasLocation(EMPTY_LOCATION)).toBe(false);
  });
});
