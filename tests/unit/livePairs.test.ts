import { describe, expect, it } from 'vitest';
import { buildLivePairs, buildLivePhotoIds } from '@/lib/media/mediaTypes';
import { makePhoto } from './fixtures';
import type { Photo } from '@/types';

const image = (id: string, path: string): Photo =>
  makePhoto({
    id,
    fileId: `fp-${id}`,
    name: path.split('/').pop()!,
    path,
    kind: 'image',
    type: 'image/heic',
  });

const video = (id: string, path: string): Photo =>
  makePhoto({
    id,
    fileId: `fp-${id}`,
    name: path.split('/').pop()!,
    path,
    kind: 'video',
    type: 'video/quicktime',
  });

describe('buildLivePairs · 实况照片配对', () => {
  it('同目录同名图片 + 视频构成一对，视频被吸收', () => {
    const pairs = buildLivePairs([
      image('i1', '/Photos/IMG_1234.HEIC'),
      video('v1', '/Photos/IMG_1234.MOV'),
    ]);
    expect([...pairs.livePhotoIds]).toEqual(['i1']);
    expect(pairs.videoOfImage.get('i1')).toBe('v1');
    expect([...pairs.pairedVideoIds]).toEqual(['v1']);
  });

  it('主干名大小写不同仍配对（iOS 会导出 .HEIC / .mov）', () => {
    const pairs = buildLivePairs([
      image('i1', '/Photos/IMG_9.heic'),
      video('v1', '/Photos/img_9.mov'),
    ]);
    expect(pairs.pairedVideoIds.has('v1')).toBe(true);
  });

  it('目录不同不配对', () => {
    const pairs = buildLivePairs([
      image('i1', '/Photos/A/IMG_1.HEIC'),
      video('v1', '/Photos/B/IMG_1.MOV'),
    ]);
    expect(pairs.pairedVideoIds.size).toBe(0);
    expect(pairs.livePhotoIds.size).toBe(0);
  });

  it('主干名不同不配对', () => {
    const pairs = buildLivePairs([
      image('i1', '/Photos/IMG_1.HEIC'),
      video('v1', '/Photos/IMG_2.MOV'),
    ]);
    expect(pairs.pairedVideoIds.size).toBe(0);
  });

  it('只有视频没有图片时不做任何隐藏', () => {
    const pairs = buildLivePairs([video('v1', '/Photos/clip.MOV')]);
    expect(pairs.pairedVideoIds.size).toBe(0);
  });

  it('同名多图共享一个配对视频，视频只被吸收一次', () => {
    const pairs = buildLivePairs([
      image('i1', '/Photos/IMG_1.HEIC'),
      image('i2', '/Photos/IMG_1.JPG'),
      video('v1', '/Photos/IMG_1.MOV'),
    ]);
    expect(pairs.livePhotoIds.size).toBe(2);
    expect(pairs.videoOfImage.get('i1')).toBe('v1');
    expect(pairs.videoOfImage.get('i2')).toBe('v1');
    expect([...pairs.pairedVideoIds]).toEqual(['v1']);
  });

  it('同名多视频只吸收第一个，其余保留为独立视频', () => {
    const pairs = buildLivePairs([
      image('i1', '/Photos/IMG_1.HEIC'),
      video('v1', '/Photos/IMG_1.MOV'),
      video('v2', '/Photos/IMG_1.MP4'),
    ]);
    expect(pairs.pairedVideoIds.has('v1')).toBe(true);
    expect(pairs.pairedVideoIds.has('v2')).toBe(false);
  });

  it('没有 path 的条目（纯浏览器降级）安全跳过', () => {
    const pairs = buildLivePairs([
      makePhoto({ id: 'a', name: 'IMG_1.HEIC' }),
      makePhoto({ id: 'b', name: 'IMG_1.MOV', kind: 'video' }),
    ]);
    expect(pairs.pairedVideoIds.size).toBe(0);
  });

  it('空图库安全', () => {
    const pairs = buildLivePairs([]);
    expect(pairs.livePhotoIds.size).toBe(0);
    expect(pairs.pairedVideoIds.size).toBe(0);
  });

  it('buildLivePhotoIds 与配对结果一致（旧调用点不受影响）', () => {
    const photos = [image('i1', '/P/IMG_1.HEIC'), video('v1', '/P/IMG_1.MOV')];
    expect([...buildLivePhotoIds(photos)]).toEqual([...buildLivePairs(photos).livePhotoIds]);
  });

  it('配对视频本身不会被标记为实况照片', () => {
    const pairs = buildLivePairs([image('i1', '/P/IMG_1.HEIC'), video('v1', '/P/IMG_1.MOV')]);
    expect(pairs.livePhotoIds.has('v1')).toBe(false);
  });

  it('.livp 包本身就是实况照片，不依赖同目录配对', () => {
    const pairs = buildLivePairs([
      image('i1', '/Photos/livp/2020-06-26 134049.livp'),
      image('i2', '/Photos/livp/2021-06-25 153627.livp'),
    ]);
    expect([...pairs.livePhotoIds].sort()).toEqual(['i1', 'i2']);
    // 包内视频不走「独立视频条目」那套配对，不能凭空产生 videoOfImage
    expect(pairs.videoOfImage.size).toBe(0);
    expect(pairs.pairedVideoIds.size).toBe(0);
  });

  it('没有配对视频时 .livp 仍然被标记（不能提前返回丢掉它）', () => {
    const pairs = buildLivePairs([image('i1', '/Photos/a.livp'), image('i2', '/Photos/b.jpg')]);
    expect(pairs.livePhotoIds.has('i1')).toBe(true);
    expect(pairs.livePhotoIds.has('i2')).toBe(false);
  });
});
