import { describe, expect, it } from 'vitest';
import { Photo } from '@/types';
import { pmFileUrl } from '@/lib/fs/pathUtils';
import { applyPathRestores } from '@/lib/fs/undoSync';

/** 只关心撤销会改的字段，其余按类型补齐 */
const photo = (id: string, photoPath: string): Photo =>
  ({
    id,
    path: photoPath,
    name: photoPath.split('/').pop(),
    url: `pm://file/old/${id}`,
    thumbnail: 'blob:stale-thumb',
    size: 1,
    kind: 'image',
  }) as Photo;

describe('applyPathRestores', () => {
  it('把路径、文件名、pm:// 地址换回原位，并丢弃旧路径的缩略图', () => {
    const before = photo('p1', '/lib/新名字.jpg');
    const [restored] = applyPathRestores(
      [before],
      [{ from: '/lib/老名字.jpg', to: '/lib/新名字.jpg' }]
    );

    expect(restored.path).toBe('/lib/老名字.jpg');
    expect(restored.name).toBe('老名字.jpg');
    expect(restored.url).toBe(pmFileUrl('/lib/老名字.jpg'));
    expect(restored.thumbnail).toBeUndefined();
    expect(restored.id).toBe('p1');
    expect(restored.size).toBe(1);
  });

  it('没有条目命中时返回原数组引用（不触发无意义的网格重渲染）', () => {
    const photos = [photo('p1', '/lib/a.jpg')];
    expect(applyPathRestores(photos, [{ from: '/lib/x.jpg', to: '/lib/y.jpg' }])).toBe(photos);
  });

  it('空映射直接返回原数组', () => {
    const photos = [photo('p1', '/lib/a.jpg')];
    expect(applyPathRestores(photos, [])).toBe(photos);
  });

  it('只改命中的那一条，其余条目引用不变', () => {
    const hit = photo('p1', '/lib/b.jpg');
    const other = photo('p2', '/lib/c.jpg');
    const next = applyPathRestores([hit, other], [{ from: '/lib/a.jpg', to: '/lib/b.jpg' }]);

    expect(next[0].path).toBe('/lib/a.jpg');
    expect(next[1]).toBe(other);
  });
});
