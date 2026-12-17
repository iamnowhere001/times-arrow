import React, { useEffect, useMemo, useRef, useState } from 'react';
import type { Photo } from '@/types';
import {
  HISTOGRAM_BINS,
  computeHistogram,
  normalizeHistogramChannel,
  type HistogramBins,
} from '@/lib/media/histogram';
import { formatExifFields } from '@/lib/media/exifSummary';

export interface QuickLookInfoOverlayProps {
  photo: Photo;
  /** 当前实际显示的预览地址（2560 档或原图） */
  src: string | null;
  show: boolean;
}

/** 取样画布边长：96×96 共九千余像素，主线程现算直方图也远低于一帧预算 */
const SAMPLE_SIZE = 96;
const CANVAS_WIDTH = 232;
const CANVAS_HEIGHT = 68;

/**
 * QuickLook 信息浮层：EXIF 摘要 + 由当前预览现算的直方图。
 *
 * 浮层默认关闭，由 `I` 键切换；固定在左上角，不遮挡画面中心。
 * 直方图只读已显示的预览图（缩到小画布取样），不写回 EXIF，也不请求原图。
 */
const QuickLookInfoOverlay: React.FC<QuickLookInfoOverlayProps> = ({ photo, src, show }) => {
  const [histogram, setHistogram] = useState<HistogramBins | null>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const fields = useMemo(() => formatExifFields(photo.exif), [photo.exif]);

  useEffect(() => {
    if (!show) {
      setHistogram(null);
      return;
    }
    if (!src) {
      setHistogram(null);
      return;
    }
    let cancelled = false;
    setHistogram(null);
    const image = new Image();
    image.crossOrigin = 'anonymous';
    image.decoding = 'async';
    image.onload = () => {
      if (cancelled) return;
      try {
        const canvas = document.createElement('canvas');
        canvas.width = SAMPLE_SIZE;
        canvas.height = SAMPLE_SIZE;
        const ctx = canvas.getContext('2d', { willReadFrequently: true });
        if (!ctx) return;
        ctx.drawImage(image, 0, 0, SAMPLE_SIZE, SAMPLE_SIZE);
        const pixels = ctx.getImageData(0, 0, SAMPLE_SIZE, SAMPLE_SIZE).data;
        if (!cancelled) setHistogram(computeHistogram(pixels));
      } catch {
        // 跨源 / 解码失败时保留「暂无直方图」而不是让整个浮层报错
        if (!cancelled) setHistogram(null);
      }
    };
    image.onerror = () => {
      if (!cancelled) setHistogram(null);
    };
    image.src = src;
    return () => {
      cancelled = true;
      image.onload = null;
      image.onerror = null;
    };
  }, [show, src]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.clearRect(0, 0, CANVAS_WIDTH, CANVAS_HEIGHT);
    if (!histogram || histogram.max <= 0) return;

    const styles = getComputedStyle(canvas);
    const color = (name: string, fallback: string) =>
      styles.getPropertyValue(name).trim() || fallback;
    const lumaColor = color('--text-primary', 'rgba(255,255,255,0.85)');
    const redColor = color('--accent-pink', 'rgba(233,88,94,0.8)');
    const greenColor = color('--accent-green', 'rgba(99,192,138,0.8)');
    const blueColor = color('--accent-cyan', 'rgba(82,168,236,0.8)');

    const binWidth = CANVAS_WIDTH / HISTOGRAM_BINS;
    const drawChannel = (channel: readonly number[], fill: string, alpha: number) => {
      const heights = normalizeHistogramChannel(channel, histogram.max);
      ctx.globalAlpha = alpha;
      ctx.fillStyle = fill;
      for (let i = 0; i < heights.length; i += 1) {
        const h = Math.max(0, heights[i] * (CANVAS_HEIGHT - 2));
        if (h <= 0) continue;
        ctx.fillRect(i * binWidth, CANVAS_HEIGHT - h, Math.max(1, binWidth - 0.6), h);
      }
    };

    drawChannel(histogram.luma, lumaColor, 0.28);
    ctx.globalCompositeOperation = 'lighter';
    drawChannel(histogram.red, redColor, 0.55);
    drawChannel(histogram.green, greenColor, 0.55);
    drawChannel(histogram.blue, blueColor, 0.55);
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = 'source-over';
  }, [histogram]);

  if (!show) return null;

  return (
    <aside
      data-testid="quicklook-info"
      aria-label="照片信息与直方图"
      onClick={(event) => event.stopPropagation()}
      className="glass-surface glass-surface--strong absolute left-6 top-20 z-30 max-h-[calc(100vh-11rem)] w-64 overflow-y-auto rounded-xl p-3 shadow-xl"
    >
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-caption font-semibold text-[var(--text-primary)]">信息</h2>
        <span className="text-micro text-[var(--text-tertiary)]">
          <kbd className="kbd">I</kbd> 关闭
        </span>
      </div>

      {fields.length > 0 ? (
        <dl className="mt-2.5 grid grid-cols-[auto_1fr] gap-x-3 gap-y-1.5">
          {fields.map((field) => (
            <React.Fragment key={field.key}>
              <dt className="text-caption text-[var(--text-tertiary)]">{field.label}</dt>
              <dd
                className={`min-w-0 truncate text-right text-caption text-[var(--text-primary)] ${
                  field.key === 'shutter' ||
                  field.key === 'aperture' ||
                  field.key === 'iso' ||
                  field.key === 'focalLength'
                    ? 'font-numeric tabular-nums'
                    : ''
                }`}
                title={field.value}
              >
                {field.value}
              </dd>
            </React.Fragment>
          ))}
        </dl>
      ) : (
        <p className="mt-2.5 text-caption text-[var(--text-tertiary)]">没有可读的 EXIF 信息</p>
      )}

      <div className="mt-3 border-t border-[var(--border-hairline)] pt-2.5">
        <div className="mb-1.5 flex items-center justify-between">
          <span className="text-caption font-semibold text-[var(--text-primary)]">直方图</span>
          <span className="text-micro text-[var(--text-tertiary)]">当前预览 · 现算</span>
        </div>
        <canvas
          ref={canvasRef}
          width={CANVAS_WIDTH}
          height={CANVAS_HEIGHT}
          data-testid="quicklook-histogram"
          aria-label="当前预览的亮度与色彩分布"
          className="block h-[68px] w-full rounded-md bg-[rgba(0,0,0,0.28)]"
        />
        {!histogram && (
          <p className="mt-1 text-micro text-[var(--text-quaternary)]">
            {src ? '正在统计当前画面…' : '当前画面暂不可统计'}
          </p>
        )}
      </div>
    </aside>
  );
};

export default QuickLookInfoOverlay;
