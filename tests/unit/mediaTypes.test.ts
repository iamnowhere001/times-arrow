import { describe, expect, it } from 'vitest';
import {
  isImageName,
  isLivpName,
  isVideoName,
  mediaKindOf,
  mediaMimeType,
} from '@/lib/media/mediaTypes';

describe('mediaTypes · .livp 实况照片包', () => {
  it('按图片导入（不是视频）', () => {
    expect(isImageName('2020-06-26 134049.livp')).toBe(true);
    expect(isVideoName('2020-06-26 134049.livp')).toBe(false);
    expect(mediaKindOf('2020-06-26 134049.livp')).toBe('image');
  });

  it('对外按 JPEG 提供（主进程 pm://file 会取出包内主图并转码）', () => {
    expect(mediaMimeType('2020-06-26 134049.livp')).toBe('image/jpeg');
  });

  it('扩展名判定大小写不敏感', () => {
    expect(isLivpName('/Photos/IMG_0001.LIVP')).toBe(true);
    expect(isLivpName('/Photos/IMG_0001.heic')).toBe(false);
  });
});
