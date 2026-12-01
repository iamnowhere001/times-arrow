/**
 * 整图预览地址（QuickLook / 详情面板）。
 *
 * 非 HEIC 直接返回 `pm://` 原图地址；HEIC 走渲染层 WebCodecs 硬解
 * （见 `lib/heic/heicDisplay.ts`），失败时回退到主进程转码的 `pm://file`。
 *
 * 两个刻意的设计：
 * - 返回值按 photo.id 归属：切图后的首帧宁可返回 null（显示占位与转圈），
 *   也不返回上一张的地址 —— 那会出现「先显示旧图、再闪成新图」。
 * - `passive` 用于翻页时垫在底层的「上一张定格」：只复用已解码结果，
 *   绝不为了即将淡出的图再启动一次解码。
 */

import { useEffect, useState } from 'react';
import type { Photo } from '@/types';
import { isHeicPhoto, peekHeicDisplayUrl, resolveHeicDisplayUrl } from '@/lib/heic/heicDisplay';

export interface UsePhotoFullSrcOptions {
  /** 只复用已解码结果，不启动新的解码 */
  passive?: boolean;
}

export function usePhotoFullSrc(
  photo: Photo | null,
  options: UsePhotoFullSrcOptions = {}
): string | null {
  const { passive = false } = options;
  const [state, setState] = useState<{ id: string | null; src: string | null }>(() => ({
    id: photo?.id ?? null,
    src: peekHeicDisplayUrl(photo),
  }));

  useEffect(() => {
    const id = photo?.id ?? null;
    if (!photo || !id) {
      setState({ id: null, src: null });
      return;
    }

    const cached = peekHeicDisplayUrl(photo);
    if (cached) {
      setState({ id, src: cached });
      return;
    }
    if (!isHeicPhoto(photo)) {
      setState({ id, src: photo.url });
      return;
    }
    if (passive) {
      setState({ id, src: null });
      return;
    }

    let cancelled = false;
    setState({ id, src: null });
    void resolveHeicDisplayUrl(photo).then((url) => {
      if (cancelled) return;
      // 硬解失败时回退到主进程转码；再失败由 <img onError> 兜底
      setState({ id, src: url ?? photo.url });
    });
    return () => {
      cancelled = true;
    };
  }, [photo, passive]);

  const currentId = photo?.id ?? null;
  // 渲染期直接判定归属：effect 要等绘制之后才跑，不能靠它兜住「上一张的地址」
  if (state.id !== currentId) return peekHeicDisplayUrl(photo);
  return state.src;
}
