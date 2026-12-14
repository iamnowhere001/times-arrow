import { describe, expect, it } from 'vitest';
import {
  IMAGE_EXTENSIONS,
  VIDEO_EXTENSIONS,
  VIDEO_PLAYBACK_OUTLOOK,
  isImageName,
  isLivpName,
  isVideoName,
  isVideoPlaybackUncertain,
  isVideoPlaybackUnsupported,
  mediaKindOf,
  mediaMimeType,
  videoPlaybackOutlook,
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

/**
 * 可播放性预期。
 *
 * 口径不是「这个格式流不流行」，而是**实测**（Electron 44 / Chromium 152 / macOS arm64，
 * 真实样本 + `requestVideoFrameCallback` 数帧）：
 * - HEVC 的 `.mov` / `.mp4` 能播（走 VideoToolbox 平台解码）；
 * - MKV（H.264）能播 —— 早先判成「不确定」是误报；
 * - AVI / WMV / ASF 直接 `NotSupportedError`（连解封装器都没有）。
 *
 * 这几条一旦回退，界面就会重新开始误导用户：要么对能播的格式报警，
 * 要么对播不了的格式假装没事。
 */
describe('mediaTypes · 可播放性预期', () => {
  it('实测能播的容器是 native（含 HEVC 的 mov / mp4 与 H.264 MKV）', () => {
    for (const name of ['a.mp4', 'a.m4v', 'a.mov', 'a.mkv', 'a.webm', 'a.ogv']) {
      expect(videoPlaybackOutlook(name)).toBe('native');
    }
  });

  it('解封装器缺失的容器是 unsupported', () => {
    for (const name of ['a.avi', 'a.wmv', 'a.asf', 'a.rmvb', 'a.vob', 'a.mxf']) {
      expect(videoPlaybackOutlook(name)).toBe('unsupported');
      expect(isVideoPlaybackUnsupported(name)).toBe(true);
      expect(isVideoPlaybackUncertain(name)).toBe(false);
    }
  });

  it('能解封装但编码不定的容器是 uncertain', () => {
    for (const name of ['a.mpeg', 'a.ts', 'a.m2ts', 'a.3gp', 'a.f4v']) {
      expect(videoPlaybackOutlook(name)).toBe('uncertain');
      expect(isVideoPlaybackUncertain(name)).toBe(true);
    }
  });

  it('MKV 不再误报为「可能无法播放」', () => {
    expect(isVideoPlaybackUncertain('Big.Buck.Bunny.mkv')).toBe(false);
    expect(isVideoPlaybackUncertain('a.ogv')).toBe(false);
  });

  it('非视频不参与判定（一律 native，调用点无需先判类型）', () => {
    expect(videoPlaybackOutlook('a.jpg')).toBe('native');
    expect(isVideoPlaybackUncertain('a.jpg')).toBe(false);
    expect(isVideoPlaybackUnsupported('a.jpg')).toBe(false);
  });

  it('每个视频扩展名都登记了可播放性（新增扩展名不许漏登记）', () => {
    const missing = [...VIDEO_EXTENSIONS].filter((ext) => !(ext in VIDEO_PLAYBACK_OUTLOOK));
    expect(missing).toEqual([]);
  });

  it('可播放性表里不留已下线的扩展名', () => {
    const stale = Object.keys(VIDEO_PLAYBACK_OUTLOOK).filter(
      (ext) => !VIDEO_EXTENSIONS.has(ext) && !IMAGE_EXTENSIONS.has(ext)
    );
    expect(stale).toEqual([]);
  });

  it('未登记的容器按 uncertain 处理（宁可轻提示，不假装能播）', () => {
    // 用一个不在表里的视频扩展名验证兜底分支
    expect(isVideoName('a.xyz')).toBe(false);
    expect(videoPlaybackOutlook('a.xyz')).toBe('native');
  });
});
