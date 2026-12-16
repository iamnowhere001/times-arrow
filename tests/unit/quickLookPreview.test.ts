/**
 * QuickLook 两段式取图（P1）：首帧 2560 预览，放大过阈值才加载原图；
 * 相邻预加载改为 2560 档路径而不是原图 URL。
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import {
  FULL_ORIGINAL_MIN_SCALE,
  QUICK_LOOK_PREVIEW_SIZE,
  shouldLoadFullOriginal,
} from '@/lib/media/quickLookPreview';

const ROOT = resolve(process.cwd());
const read = (rel: string) => readFileSync(join(ROOT, rel), 'utf8');

describe('QuickLook 预览档位口径', () => {
  it('预览取 2560 档（与缩略图最大档一致）', () => {
    expect(QUICK_LOOK_PREVIEW_SIZE).toBe(2560);
  });

  it('只有放大到阈值（1.25x）才需要原图；1x 适应窗口不切', () => {
    expect(shouldLoadFullOriginal(1)).toBe(false);
    expect(shouldLoadFullOriginal(1.2)).toBe(false);
    expect(shouldLoadFullOriginal(FULL_ORIGINAL_MIN_SCALE)).toBe(true);
    expect(shouldLoadFullOriginal(2)).toBe(true);
    expect(shouldLoadFullOriginal(Number.NaN)).toBe(false);
  });
});

describe('QuickLook 两段式取图接线', () => {
  it('QuickLook 首帧走预览 Hook，原图仅在 zoomed 时启用', () => {
    const source = read('src/components/detail/QuickLook.tsx');
    expect(source).toContain('useQuickLookPreviewSrc(photo, isImage)');
    expect(source).toContain('usePhotoFullSrc(photo, { enabled: zoomed })');
    expect(source).toContain('shouldLoadFullOriginal(scale)');
    expect(source).toContain('zoomed && fullSrc ? fullSrc : previewSrc');
  });

  it('预览 Hook 复用缩略图请求队列与 2560 档', () => {
    const source = read('src/hooks/useQuickLookPreviewSrc.ts');
    expect(source).toContain('requestThumbnail(filePath, QUICK_LOOK_PREVIEW_SIZE');
    expect(source).toContain('preview.id === photo.id ? preview.src : null');
  });

  it('相邻预加载改为 2560 档路径请求（不再直接预加载原图 URL）', () => {
    const preload = read('src/hooks/useAdjacentPreload.ts');
    expect(preload).toContain('requestThumbnail(filePath, QUICK_LOOK_PREVIEW_SIZE');
    expect(preload).toContain("priority: 'low'");
    expect(preload).not.toContain('photo.url');
    const quickLook = read('src/hooks/useQuickLook.ts');
    expect(quickLook).toContain('item.path as string');
    expect(quickLook).not.toContain('.map((item) => item.url)');
  });

  it('翻页淡出层快照复用上一张已解码地址，不为淡出层再加载原图', () => {
    const crossfade = read('src/hooks/usePhotoCrossfade.ts');
    expect(crossfade).not.toContain('usePhotoFullSrc');
    expect(crossfade).toContain('currentSrc');
    expect(crossfade).toContain('src: prev.src');
  });

  it('缩放按 photoId 归属：翻页首帧直接是 1x（避免旧 2x 触发新图原图解码）', () => {
    const zoom = read('src/hooks/usePhotoZoom.ts');
    expect(zoom).toContain('view.photoId === photoId ? view : viewFor(photoId)');
    expect(zoom).not.toMatch(/useEffect\(\(\) => \{\s*setScale\(1\)/);
  });

  it('usePhotoFullSrc 支持 enabled=false 时不解码', () => {
    const source = read('src/hooks/usePhotoFullSrc.ts');
    expect(source).toContain('enabled = true');
    expect(source).toContain('if (!enabled) return null;');
  });
});
