import { describe, expect, it } from 'vitest';
import { ancestorPathsOf, buildFolderTree } from '@/lib/filter/folderTree';
import { makePhoto } from './fixtures';

const photoAt = (id: string, path: string) => makePhoto({ id, path });

const sources = [
  { path: '/photos', kind: 'directory' as const },
  { path: '/photos/2024', kind: 'directory' as const },
];

describe('buildFolderTree', () => {
  it('只为有照片的目录建节点，天然就是视图树而不是磁盘树', () => {
    const tree = buildFolderTree({
      sources,
      photos: [photoAt('1', '/photos/a.jpg'), photoAt('2', '/photos/2024/b.jpg')],
    });
    const root = tree.find((node) => node.path === '/photos');
    expect(root?.directCount).toBe(1);
    expect(root?.children.map((child) => child.name)).toEqual(['2024']);
  });

  it('totalCount 含子目录，directCount 只算当前层', () => {
    const tree = buildFolderTree({
      sources: [{ path: '/photos', kind: 'directory' }],
      photos: [
        photoAt('1', '/photos/a.jpg'),
        photoAt('2', '/photos/2024/b.jpg'),
        photoAt('3', '/photos/2024/旅行/c.jpg'),
        photoAt('4', '/photos/2024/旅行/d.jpg'),
      ],
    });
    const root = tree[0];
    expect(root.totalCount).toBe(4);
    expect(root.directCount).toBe(1);
    const y2024 = root.children[0];
    expect(y2024.name).toBe('2024');
    expect(y2024.totalCount).toBe(3);
    expect(y2024.directCount).toBe(1);
    expect(y2024.depth).toBe(1);
    const travel = y2024.children[0];
    expect(travel.name).toBe('旅行');
    expect(travel.totalCount).toBe(2);
    expect(travel.directCount).toBe(2);
    expect(travel.path).toBe('/photos/2024/旅行');
    expect(travel.depth).toBe(2);
  });

  it('来源套来源时两个来源各算一份，数字必须等于各自的作用域', () => {
    const tree = buildFolderTree({
      sources,
      photos: [photoAt('1', '/photos/2024/a.jpg')],
    });
    const outer = tree.find((node) => node.path === '/photos');
    const inner = tree.find((node) => node.path === '/photos/2024');
    // 外层来源点进去同样能看到这张（位置按目录前缀收窄），数字就不能是 0
    expect(outer?.totalCount).toBe(1);
    expect(outer?.directCount).toBe(0);
    expect(outer?.children[0].path).toBe('/photos/2024');
    expect(inner?.totalCount).toBe(1);
    expect(inner?.directCount).toBe(1);
  });

  it('子目录按名称排序，数字感知（2 排在 10 前面）', () => {
    const tree = buildFolderTree({
      sources: [{ path: '/photos', kind: 'directory' }],
      photos: [
        photoAt('1', '/photos/10/a.jpg'),
        photoAt('2', '/photos/2/a.jpg'),
        photoAt('3', '/photos/9/a.jpg'),
      ],
    });
    expect(tree[0].children.map((node) => node.name)).toEqual(['2', '9', '10']);
  });

  it('不可用来源照常出现，并带上标记', () => {
    const tree = buildFolderTree({
      sources,
      photos: [photoAt('1', '/photos/a.jpg')],
      unavailable: new Set(['/photos']),
    });
    expect(tree.find((node) => node.path === '/photos')?.unavailable).toBe(true);
    expect(tree.find((node) => node.path === '/photos/2024')?.unavailable).toBe(false);
  });

  it('跳过没有磁盘路径的条目与单文件来源', () => {
    const tree = buildFolderTree({
      sources: [...sources, { path: '/photos/a.jpg', kind: 'file' as const }],
      photos: [makePhoto({ id: 'drop' }), photoAt('1', '/photos/a.jpg')],
    });
    expect(tree).toHaveLength(2);
    expect(tree.reduce((sum, node) => sum + node.totalCount, 0)).toBe(1);
  });

  it('来源下没有任何命中时仍保留节点（空文件夹要能解释自己为什么空）', () => {
    const tree = buildFolderTree({ sources, photos: [] });
    expect(tree.map((node) => node.totalCount)).toEqual([0, 0]);
  });

  it('来源路径末尾带斜杠也能正确归属', () => {
    const tree = buildFolderTree({
      sources: [{ path: '/photos/', kind: 'directory' }],
      photos: [photoAt('1', '/photos/2024/a.jpg')],
    });
    expect(tree[0].path).toBe('/photos');
    expect(tree[0].children[0].path).toBe('/photos/2024');
  });
});

describe('ancestorPathsOf', () => {
  const tree = buildFolderTree({
    sources: [{ path: '/photos', kind: 'directory' }],
    photos: [photoAt('1', '/photos/2024/旅行/a.jpg')],
  });

  it('返回从来源根到目标的完整链', () => {
    expect(ancestorPathsOf(tree[0], '/photos/2024/旅行')).toEqual([
      '/photos',
      '/photos/2024',
      '/photos/2024/旅行',
    ]);
  });

  it('目标是来源根本身时只返回它', () => {
    expect(ancestorPathsOf(tree[0], '/photos')).toEqual(['/photos']);
  });

  it('目标不在树里时退回来源根，展开一个不存在的路径没有意义', () => {
    expect(ancestorPathsOf(tree[0], '/photos/1999')).toEqual(['/photos']);
  });
});
