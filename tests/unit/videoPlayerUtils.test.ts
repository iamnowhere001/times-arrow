import { describe, expect, it } from 'vitest';
import { formatClock } from '@/lib/format/videoClock';
import { bufferedEndAt } from '@/lib/media/videoBuffered';
import { describeMediaError, isDecoderMissing, NO_DECODER_REASON } from '@/lib/media/videoErrors';
import {
  DEFAULT_SLIDESHOW_INTERVAL,
  persistSlideshowInterval,
  readSlideshowInterval,
} from '@/lib/media/slideshow';
import { loadPrefs, savePrefs } from '@/components/detail/videoPrefs';
import {
  FRAME_STEP_SECONDS,
  isPlaybackRate,
  SPEED_OPTIONS,
  stepFrameTime,
  stepSpeed,
  surfaceDoubleClickAction,
} from '@/lib/media/videoPlayback';
import {
  clearRememberedPositions,
  forgetPosition,
  isResumablePosition,
  recallPosition,
  rememberPosition,
} from '@/lib/media/videoResume';

/**
 * 播放器纯函数守卫（2026-12-02，VideoPlayer / QuickLook 拆分时抽出）。
 *
 * 这些逻辑原本内联在 1300 行的组件里，只能靠手测；拆成纯模块后由用例锁口。
 * 断言刻意贴住「用户看到什么」：时间码向下取整、缓冲取当前播放所在那段、
 * 错误码要翻成人话、localStorage 不可用时静默回退。
 */

describe('视频控制条时间码', () => {
  it('0 秒显示 0:00，而不是空串', () => {
    expect(formatClock(0)).toBe('0:00');
  });

  it('不足一小时不带小时位，分钟不补零', () => {
    expect(formatClock(7)).toBe('0:07');
    expect(formatClock(67)).toBe('1:07');
    expect(formatClock(600)).toBe('10:00');
  });

  it('超过一小时带小时位，分秒补齐两位', () => {
    expect(formatClock(3600)).toBe('1:00:00');
    expect(formatClock(3723)).toBe('1:02:03');
  });

  it('按秒向下取整：已经播到第 59 秒就不显示 1:00', () => {
    expect(formatClock(59.9)).toBe('0:59');
  });

  it('非法值统一回 0:00', () => {
    expect(formatClock(-1)).toBe('0:00');
    expect(formatClock(Number.NaN)).toBe('0:00');
    expect(formatClock(Number.POSITIVE_INFINITY)).toBe('0:00');
  });
});

describe('视频已缓冲末端', () => {
  /** 伪造 TimeRanges：只用到 length / start / end 三个成员 */
  const videoWith = (ranges: Array<[number, number]>, currentTime: number): HTMLVideoElement =>
    ({
      currentTime,
      buffered: {
        length: ranges.length,
        start: (i: number) => ranges[i][0],
        end: (i: number) => ranges[i][1],
      },
    }) as unknown as HTMLVideoElement;

  it('没有任何缓冲区间时返回 null，调用方保留旧值', () => {
    expect(bufferedEndAt(videoWith([], 0))).toBeNull();
  });

  it('只有一段时返回该段末端', () => {
    expect(bufferedEndAt(videoWith([[0, 5]], 2))).toBe(5);
  });

  it('取包含当前播放位置的那一段，而不是最后一段', () => {
    // 拖回已缓冲的前段时，进度条不该显示成整条都能无缝播放
    expect(
      bufferedEndAt(
        videoWith(
          [
            [0, 5],
            [10, 20],
          ],
          3
        )
      )
    ).toBe(5);
  });

  it('当前位置落在空隙里时退回最后一段末端', () => {
    expect(
      bufferedEndAt(
        videoWith(
          [
            [0, 5],
            [10, 20],
          ],
          7
        )
      )
    ).toBe(20);
  });
});

describe('媒体错误码文案', () => {
  it('四个标准错误码各有可执行的原因', () => {
    expect(describeMediaError(1)).toBe('播放被中断');
    expect(describeMediaError(2)).toContain('文件可能已被移动或删除');
    expect(describeMediaError(3)).toContain('视频解码失败');
    expect(describeMediaError(4)).toContain('ProRes');
  });

  it('code 4 的举例不含 HEVC —— 实测 HEVC 的 mov / mp4 能播，拿它当反例会误导用户', () => {
    expect(describeMediaError(4)).not.toContain('HEVC');
  });

  it('未知或缺失错误码也有兜底文案', () => {
    expect(describeMediaError(undefined)).toBe('编码格式可能不受支持');
    expect(describeMediaError(99)).toBe('编码格式可能不受支持');
  });
});

describe('解码看门狗的判据', () => {
  it('元数据已到但宽高仍为 0：判定解码器缺席（ProRes / DV 的静默失败）', () => {
    expect(isDecoderMissing(1, 0)).toBe(true);
    expect(isDecoderMissing(4, 0)).toBe(true);
  });

  it('文件头还没读完时不判定（大文件慢加载不能被当成解码失败）', () => {
    expect(isDecoderMissing(0, 0)).toBe(false);
  });

  it('拿到画面尺寸就说明解码正常', () => {
    expect(isDecoderMissing(1, 1920)).toBe(false);
    expect(isDecoderMissing(4, 3840)).toBe(false);
  });

  it('文案给出可执行的下一步，而不是只说「无法播放」', () => {
    expect(NO_DECODER_REASON).toContain('其他应用');
    expect(NO_DECODER_REASON).toContain('ProRes');
  });
});

describe('倍速档位步进', () => {
  it('标准档位覆盖慢放与 3× 加速', () => {
    expect(SPEED_OPTIONS[0]).toBe(0.25);
    expect(SPEED_OPTIONS[SPEED_OPTIONS.length - 1]).toBe(3);
  });

  it('按方向切到相邻档位，边界不越界', () => {
    expect(stepSpeed(1, 1)).toBe(1.25);
    expect(stepSpeed(1, -1)).toBe(0.75);
    expect(stepSpeed(0.25, -1)).toBe(0.25);
    expect(stepSpeed(3, 1)).toBe(3);
  });

  it('非标准倍速按方向找最近的标准档位', () => {
    expect(stepSpeed(1.1, 1)).toBe(1.25);
    expect(stepSpeed(1.1, -1)).toBe(1);
  });

  it('偏好校验只接受标准档位', () => {
    expect(isPlaybackRate(1.5)).toBe(true);
    expect(isPlaybackRate(0.25)).toBe(true);
    expect(isPlaybackRate(1.1)).toBe(false);
    expect(isPlaybackRate('1')).toBe(false);
  });
});

describe('双击画面分区', () => {
  it('左右两侧分别快退 / 快进，中间仍是全屏', () => {
    expect(surfaceDoubleClickAction(10, 1000)).toBe('seek-back');
    expect(surfaceDoubleClickAction(990, 1000)).toBe('seek-forward');
    expect(surfaceDoubleClickAction(500, 1000)).toBe('fullscreen');
  });

  it('宽度未知时退回全屏，不把双击误判成快进', () => {
    expect(surfaceDoubleClickAction(10, 0)).toBe('fullscreen');
    expect(surfaceDoubleClickAction(Number.NaN, 1000)).toBe('fullscreen');
  });
});

describe('逐帧步进', () => {
  it('前后移动一帧并钳制在片长内', () => {
    expect(stepFrameTime(10, 1, 60)).toBeCloseTo(10 + FRAME_STEP_SECONDS);
    expect(stepFrameTime(0, -1, 60)).toBe(0);
    expect(stepFrameTime(60, 1, 60)).toBe(60);
  });

  it('时长未知时仍可前进，不产生负数', () => {
    expect(stepFrameTime(1, 1, Number.NaN)).toBeGreaterThan(1);
    expect(stepFrameTime(-1, -1, Number.NaN)).toBe(0);
  });
});

describe('会话内续播位置', () => {
  it('只在片中段算可续播：片头与片尾附近不恢复', () => {
    expect(isResumablePosition(10, 60)).toBe(true);
    expect(isResumablePosition(2, 60)).toBe(false);
    expect(isResumablePosition(59, 60)).toBe(false);
    expect(isResumablePosition(10, 0)).toBe(false);
  });

  it('记住后可按当前片长读回；回到开头或接近结尾会清掉旧记录', () => {
    clearRememberedPositions();
    rememberPosition('file-a', 20, 120);
    expect(recallPosition('file-a', 120)).toBe(20);
    rememberPosition('file-a', 1, 120);
    expect(recallPosition('file-a', 120)).toBeNull();
    rememberPosition('file-b', 20, 120);
    forgetPosition('file-b');
    expect(recallPosition('file-b', 120)).toBeNull();
  });

  it('片长变化后旧位置不再合理时返回 null', () => {
    clearRememberedPositions();
    rememberPosition('file-c', 20, 120);
    expect(recallPosition('file-c', 15)).toBeNull();
  });
});

describe('localStorage 不可用时静默回退', () => {
  // vitest 的 environment 是 node：没有 window，读写都必须退回默认值而不是抛错
  it('幻灯片间隔读回默认值', () => {
    expect(readSlideshowInterval()).toBe(DEFAULT_SLIDESHOW_INTERVAL);
  });

  it('幻灯片间隔写入失败不影响调用方', () => {
    expect(() => persistSlideshowInterval(8)).not.toThrow();
  });

  it('播放偏好读回默认值', () => {
    expect(loadPrefs()).toEqual({ volume: 1, muted: false, rate: 1, loop: false, quality: 'fit' });
  });

  it('播放偏好写入失败不影响播放', () => {
    expect(() =>
      savePrefs({ volume: 0.5, muted: true, rate: 1.5, loop: true, quality: 'fit' })
    ).not.toThrow();
  });
});
