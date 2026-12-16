/**
 * QuickLook 翻页时的交叉淡入（图片 ⇄ 图片）。
 *
 * 翻页时把上一张的定格快照垫在底层，新图就绪后再一起淡出淡入；
 * 快照连带读走当时的缩放 / 平移变换 —— 放大端详时翻页，旧图不会「弹回原位」。
 * 涉及视频时由播放器接管，直接切换。
 */

import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Photo } from '@/types';
import { isVideoPhoto } from '@/utils';

/** 图片交叉淡入的过渡时长；与舞台层 CSS duration 保持一致 */
const MEDIA_CROSSFADE_MS = 500;
/** 新图迟迟没就绪时的兜底：宁可多停一会儿，也不要永远盖着旧图 */
const OUTGOING_GUARD_MS = 6000;

export interface PhotoCrossfadeSnapshot {
  photo: Photo;
  /** 快照读到的当时变换（缩放 / 平移） */
  transform: string;
  /** 快照读到的当时画面地址（预览档 / 原图）；不重新解码上一张的原图 */
  src: string | null;
}

export interface UsePhotoCrossfadeParams {
  photo: Photo;
  /** 读主图层此刻的 transform：快照要连读它当时的缩放 / 平移 */
  readTransform: () => string;
  /** 当前实际显示的地址（QuickLook 两段式取图的第一段 / 第二段） */
  currentSrc: string | null;
  imageReady: boolean;
  imageFailed: boolean;
}

export interface UsePhotoCrossfadeResult {
  /** 上一张的定格快照；null 表示当前没有过渡层 */
  outgoing: PhotoCrossfadeSnapshot | null;
  /** 淡出层的地址：只复用已解码结果，不为「即将消失的上一张」再启动一次解码 */
  outgoingSrc: string | null;
  /** 快照层是否按原图宽高比撑开（与它当时在主层里的分支保持一致） */
  outgoingBoxed: boolean;
  outgoingRatio: number;
}

export function usePhotoCrossfade({
  photo,
  readTransform,
  currentSrc,
  imageReady,
  imageFailed,
}: UsePhotoCrossfadeParams): UsePhotoCrossfadeResult {
  const prevRef = useRef<{ photo: Photo; src: string | null }>({ photo, src: currentSrc });
  const [outgoing, setOutgoing] = useState<PhotoCrossfadeSnapshot | null>(null);
  const outgoingSrc = outgoing?.src ?? null;

  // 快照层的尺寸规则：与它当时在主层里的呈现方式保持一致（占位分支 / 自适应分支），
  // 否则过渡的瞬间会看到一次尺寸跳动
  const outgoingDims = outgoing?.photo.dimensions;
  const outgoingRatio =
    outgoingDims?.width && outgoingDims?.height ? outgoingDims.width / outgoingDims.height : 0;
  const outgoingBoxed = Boolean(outgoing?.photo.thumbnail) && outgoingRatio > 0;

  useLayoutEffect(() => {
    const prev = prevRef.current;
    prevRef.current = { photo, src: currentSrc };
    if (prev.photo.id === photo.id) return;

    if (isVideoPhoto(prev.photo) || isVideoPhoto(photo)) {
      setOutgoing(null);
      return;
    }
    // 此时 DOM 上仍是上一张的变换（缩放重置发生在 passive effect 里，晚于这里）；
    // 快照只复用上一张已经解码的预览地址，不再为淡出层加载原图。
    setOutgoing({ photo: prev.photo, transform: readTransform(), src: prev.src });
  }, [photo, currentSrc, readTransform]);

  useEffect(() => {
    if (!outgoing) return;
    // 新图未就绪时先垫着旧图：宁可多停一会儿，也不要在加载中途把画面抽走
    if (!imageReady && !imageFailed) {
      const guard = window.setTimeout(() => setOutgoing(null), OUTGOING_GUARD_MS);
      return () => window.clearTimeout(guard);
    }
    const timer = window.setTimeout(() => setOutgoing(null), MEDIA_CROSSFADE_MS);
    return () => window.clearTimeout(timer);
  }, [outgoing, imageReady, imageFailed]);

  return { outgoing, outgoingSrc, outgoingBoxed, outgoingRatio };
}
