/**
 * QuickLook 幻灯片：播放状态、自动翻页、间隔记忆与间隔菜单。
 *
 * 抽出来的原因：这些 effect 只服务「自动播放」这一件事，与缩放 / 视频外壳无关；
 * 放在 QuickLook 里会和键盘、控件显隐互相穿插，读起来分不清谁在驱动翻页。
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import type { Dispatch, RefObject, SetStateAction } from 'react';
import { persistSlideshowInterval, readSlideshowInterval } from '@/lib/media/slideshow';

export interface UseSlideshowParams {
  /** 视频由播放器接管，不参与幻灯片自动翻页 */
  /** 当前条目是视频 / 音频（需要自己计时，幻灯片不推进） */
  isPlayback: boolean;
  hasNext: boolean;
  onNext: () => void;
  /** 跳回第一张（幻灯片循环播放） */
  onFirst?: () => void;
}

export interface UseSlideshowResult {
  isSlideshow: boolean;
  /** 工具栏与空格键共用的开关 */
  toggleSlideshow: () => void;
  /** 幻灯片间隔（秒）：跨会话记忆，播放中可随时调整、立即生效 */
  slideshowInterval: number;
  setSlideshowInterval: Dispatch<SetStateAction<number>>;
  isIntervalMenuOpen: boolean;
  setIsIntervalMenuOpen: Dispatch<SetStateAction<boolean>>;
  /** 间隔菜单容器：用于「点到外面即收起」 */
  intervalMenuRef: RefObject<HTMLDivElement | null>;
}

export function useSlideshow({
  isPlayback,
  hasNext,
  onNext,
  onFirst,
}: UseSlideshowParams): UseSlideshowResult {
  const [isSlideshow, setIsSlideshow] = useState(false);
  const [slideshowInterval, setSlideshowInterval] = useState(readSlideshowInterval);
  const [isIntervalMenuOpen, setIsIntervalMenuOpen] = useState(false);

  const toggleSlideshow = useCallback(() => {
    setIsSlideshow((prev) => !prev);
  }, []);

  useEffect(() => {
    if (!isSlideshow || isPlayback) return;
    const timer = window.setInterval(() => {
      if (hasNext) {
        onNext();
      } else if (onFirst) {
        onFirst();
      } else {
        setIsSlideshow(false);
      }
    }, slideshowInterval * 1000);
    return () => window.clearInterval(timer);
  }, [isSlideshow, isPlayback, hasNext, onNext, onFirst, slideshowInterval]);

  // 间隔选择即记忆，下次打开预览沿用
  useEffect(() => {
    persistSlideshowInterval(slideshowInterval);
  }, [slideshowInterval]);

  // 切到视频 / 音频时自动退出幻灯片模式：这两类自己管节奏，
  // 让幻灯片去推进它们只会变成「每 5 秒自动切一首并开始外放」
  useEffect(() => {
    if (isPlayback && isSlideshow) setIsSlideshow(false);
  }, [isPlayback, isSlideshow]);

  // 间隔菜单：点到外面即收起
  const intervalMenuRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!isIntervalMenuOpen) return;
    const onPointerDown = (e: PointerEvent) => {
      if (!intervalMenuRef.current?.contains(e.target as Node)) setIsIntervalMenuOpen(false);
    };
    window.addEventListener('pointerdown', onPointerDown, true);
    return () => window.removeEventListener('pointerdown', onPointerDown, true);
  }, [isIntervalMenuOpen]);

  return {
    isSlideshow,
    toggleSlideshow,
    slideshowInterval,
    setSlideshowInterval,
    isIntervalMenuOpen,
    setIsIntervalMenuOpen,
    intervalMenuRef,
  };
}
