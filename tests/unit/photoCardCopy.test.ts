import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { isImagePhoto } from '@/lib/media/mediaTypes';
import type { Photo } from '@/types';

/**
 * 卡片复制按钮守卫。
 *
 * 复制能力本身早就有（右键「复制图片」→ copy-image IPC），这次只是把它放到
 * 选中卡片的浮层上。链路有三段，任一漏接都是「点了没反应」：
 *
 *   1. App 把 usePhotoActions 的 copyImage 交给 ImageGrid；
 *   2. ImageGrid 经 handlersRef 转发成稳定引用（否则 memo 失效）；
 *   3. ImageCard 只在「选中 + 图片」时渲染按钮，调用前先阻止冒泡。
 */

const read = (rel: string) => readFileSync(resolve(process.cwd(), rel), 'utf8');

describe('卡片复制按钮接线（静态断言）', () => {
  const card = read('src/components/grid/ImageCard.tsx');
  const grid = read('src/components/grid/ImageGrid.tsx');
  const app = read('src/App.tsx');

  it('App 把 copyImage 交给 ImageGrid', () => {
    expect(app).toContain('<ImageGrid');
    expect(app).toContain('onCopyImage={copyImage}');
  });

  it('ImageGrid 经 handlersRef 转发为稳定回调', () => {
    expect(grid).toContain('onCopyImage?: (photo: Photo) => void;');
    expect(grid).toContain('const handleCopyImage = useCallback((photo: Photo) => {');
    expect(grid).toContain('handlersRef.current.onCopyImage?.(photo);');
    expect(grid).toContain('onCopyImage={handleCopyImage}');
    // renderCard 的依赖数组必须带上它，否则卡片拿到旧闭包
    expect(grid).toMatch(/^\s+handleCopyImage,$/m);
  });

  it('卡片只在选中且是图片时渲染复制按钮', () => {
    expect(card).toContain('const isImage = isImagePhoto(photo);');
    expect(card).toContain('{isSelected && (');
    expect(card).toContain('{isImage && (');
  });

  it('点击复制先阻止冒泡，再调用 onCopyImage(photo)', () => {
    const start = card.indexOf('{isSelected && (');
    const end = card.indexOf('title="删除"', start);
    expect(start).toBeGreaterThan(-1);
    expect(end).toBeGreaterThan(start);
    const block = card.slice(start, end);
    const stop = block.indexOf('e.stopPropagation();');
    const call = block.indexOf('onCopyImage(photo);');
    expect(stop).toBeGreaterThan(-1);
    expect(call).toBeGreaterThan(stop);
  });

  it('复制按钮沿用浮层几何（圆底 + 16px 图标），并有可读标签', () => {
    const start = card.indexOf('{isSelected && (');
    const end = card.indexOf('title="删除"', start);
    const block = card.slice(start, end);
    expect(block).toContain('${OVERLAY_BTN}');
    expect(block).toContain('{OVERLAY_ICON}');
    expect(block).toContain('title="复制图片"');
    expect(block).toContain('aria-label="复制图片"');
  });
});

describe('复制按钮的媒体类型门槛', () => {
  const base = { id: 'a', path: '/tmp/a', name: 'a', isFavorite: false } as unknown as Photo;

  it('图片可复制', () => {
    expect(isImagePhoto({ ...base, name: 'IMG_0001.jpg', kind: 'image' })).toBe(true);
    // 旧数据没写 kind 时按扩展名推断
    expect(isImagePhoto({ ...base, name: 'IMG_0002.HEIC' })).toBe(true);
  });

  it('视频与音频不显示复制按钮', () => {
    expect(isImagePhoto({ ...base, name: 'clip.mov', kind: 'video' })).toBe(false);
    expect(isImagePhoto({ ...base, name: 'voice.m4a', kind: 'audio' })).toBe(false);
  });
});
