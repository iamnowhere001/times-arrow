import { beforeEach, describe, expect, it } from 'vitest';
import {
  cacheThumbUrl,
  clearThumbnailCache,
  invalidateThumbUrl,
  peekAnyThumbUrl,
  peekThumbUrl,
} from '@/lib/cache/thumbCache';

/**
 * 「按路径取任意尺寸缩略图」的行为守卫。
 *
 * 这条索引服务的是一次具体的体验缺陷：精确尺寸没命中时（缩放档位变了、
 * 卡片被虚拟化重挂载），明明磁盘上有这张图的小尺寸版本，卡片却要先白一帧。
 * 索引必须 O(1)、只收 pm:// 地址，并随统一清空一起释放。
 */
describe('缩略图路径索引', () => {
  beforeEach(() => {
    clearThumbnailCache();
  });

  it('任意尺寸都能按路径取回已解析地址', () => {
    cacheThumbUrl('/photos/a.jpg|640', 'pm://thumb/a-640', '/photos/a.jpg');
    expect(peekAnyThumbUrl('/photos/a.jpg')).toBe('pm://thumb/a-640');
    expect(peekThumbUrl('/photos/a.jpg|640')).toBe('pm://thumb/a-640');
    expect(peekAnyThumbUrl('/photos/missing.jpg')).toBeUndefined();
  });

  it('同一路径保留最近一次解析的尺寸', () => {
    cacheThumbUrl('/photos/a.jpg|320', 'pm://thumb/a-320', '/photos/a.jpg');
    cacheThumbUrl('/photos/a.jpg|960', 'pm://thumb/a-960', '/photos/a.jpg');
    expect(peekAnyThumbUrl('/photos/a.jpg')).toBe('pm://thumb/a-960');
  });

  it('未传来源路径时只写精确缓存，不污染路径索引', () => {
    cacheThumbUrl('/photos/b.jpg|640', 'pm://thumb/b-640');
    expect(peekThumbUrl('/photos/b.jpg|640')).toBe('pm://thumb/b-640');
    expect(peekAnyThumbUrl('/photos/b.jpg')).toBeUndefined();
  });

  it('data: URL 不进入路径索引（首帧 base64 已单独限量）', () => {
    cacheThumbUrl('video|/videos/v.mov|640', 'data:image/jpeg;base64,AAAA', '/videos/v.mov');
    expect(peekThumbUrl('video|/videos/v.mov|640')).toBe('data:image/jpeg;base64,AAAA');
    expect(peekAnyThumbUrl('/videos/v.mov')).toBeUndefined();
  });

  it('清空缓存时一并释放路径索引', () => {
    cacheThumbUrl('/photos/a.jpg|640', 'pm://thumb/a-640', '/photos/a.jpg');
    clearThumbnailCache();
    expect(peekAnyThumbUrl('/photos/a.jpg')).toBeUndefined();
    expect(peekThumbUrl('/photos/a.jpg|640')).toBeUndefined();
  });

  it('作废坏地址时只清掉确实坏掉的那一条', () => {
    cacheThumbUrl('/photos/c.jpg|320', 'pm://thumb/c-320', '/photos/c.jpg');
    cacheThumbUrl('/photos/c.jpg|640', 'pm://thumb/c-640', '/photos/c.jpg');
    invalidateThumbUrl('/photos/c.jpg', 320, 'pm://thumb/c-320');
    expect(peekThumbUrl('/photos/c.jpg|320')).toBeUndefined();
    expect(peekAnyThumbUrl('/photos/c.jpg')).toBe('pm://thumb/c-640');

    invalidateThumbUrl('/photos/c.jpg', 640, 'pm://thumb/c-640');
    expect(peekAnyThumbUrl('/photos/c.jpg')).toBeUndefined();
  });
});
