import { describe, expect, it } from 'vitest';
import {
  deriveEmptyStateCopy,
  deriveLibraryViewState,
  libraryViewName,
  type EmptyKind,
} from '@/lib/filter/libraryViewState';
import type { MediaFilter } from '@/types';

const base: { searchQuery: string; mediaFilter: MediaFilter; totalCount: number } = {
  searchQuery: '海边',
  mediaFilter: 'all',
  totalCount: 1204,
};

function copyOf(kind: EmptyKind, overrides: Partial<typeof base> = {}) {
  return deriveEmptyStateCopy({ ...base, kind, ...overrides });
}

describe('deriveEmptyStateCopy', () => {
  it('首屏引导导入，且不显示旁注', () => {
    const copy = copyOf('library');
    expect(copy.title).toBe('打开你的图库');
    expect(copy.action).toBe('import');
    expect(copy.hint).toBeUndefined();
  });

  it('搜索无结果时把关键词带进描述，动作为清除搜索', () => {
    const copy = copyOf('search');
    expect(copy.title).toBe('没有匹配的结果');
    expect(copy.description).toContain('「海边」');
    expect(copy.action).toBe('clearSearch');
    expect(copy.hint).toContain('1204');
  });

  it('筛选无结果时动作为清除筛选', () => {
    const copy = copyOf('filter');
    expect(copy.action).toBe('clearFilters');
    expect(copy.actionLabel).toBe('清除筛选');
  });

  it('媒体类型为空时文案跟随当前类型', () => {
    const copy = copyOf('media', { mediaFilter: 'video' });
    expect(copy.title).toBe('还没有视频');
    expect(copy.description).toContain('视频');
    expect(copy.action).toBe('showAllMedia');
  });

  it('收藏夹为空时引导回所有照片', () => {
    const copy = copyOf('favorites');
    expect(copy.action).toBe('showAll');
    expect(copy.actionLabel).toBe('前往「所有照片」');
  });
});

describe('libraryViewName（左栏收起时顶栏的方位提示）', () => {
  const name = (category: string, mediaFilter: MediaFilter, albumName?: string): string =>
    libraryViewName({ category, mediaFilter, albumName });

  it('默认视图与侧栏同名：所有照片，而不是「所有媒体」', () => {
    expect(name('all', 'all')).toBe('所有照片');
  });

  it('只筛媒体类型时直接用类型名', () => {
    expect(name('all', 'video')).toBe('视频');
    expect(name('all', 'screenshot')).toBe('截屏');
  });

  it('分类与媒体类型可以叠加，用 · 连接', () => {
    expect(name('favorites', 'all')).toBe('收藏夹');
    expect(name('favorites', 'screenshot')).toBe('收藏夹 · 截屏');
  });

  it('相簿视图用相簿名，压过分类与媒体类型', () => {
    expect(name('all', 'all', '2026 海边')).toBe('2026 海边');
    expect(name('favorites', 'video', ' 旅行 ')).toBe('旅行');
  });
});

describe('deriveLibraryViewState · 位置（v0.7.2 · F11）', () => {
  const baseState = {
    photoCount: 100,
    visibleCount: 0,
    searchQuery: '',
    activeCategory: 'all',
    mediaFilter: 'all' as const,
    hasAdvancedFilters: false,
    favoritesOnly: false,
  };

  it('位置收窄后没有命中 → folder 空态，并带上位置名', () => {
    const state = deriveLibraryViewState({
      ...baseState,
      hasLocation: true,
      locationLabel: 'Photos › 2024',
    });
    expect(state.emptyKind).toBe('folder');
    expect(state.isLocationEmpty).toBe(true);
    expect(state.locationLabel).toBe('Photos › 2024');
  });

  it('搜索无结果优先于位置空：先告诉用户是关键词把它筛没了', () => {
    const state = deriveLibraryViewState({
      ...baseState,
      searchQuery: '海边',
      hasLocation: true,
    });
    expect(state.emptyKind).toBe('search');
  });

  it('有位置但可见不为空时不算空态', () => {
    const state = deriveLibraryViewState({
      ...baseState,
      visibleCount: 3,
      hasLocation: true,
    });
    expect(state.isLocationEmpty).toBe(false);
  });
});

describe('空文件夹文案与「现在在看什么」', () => {
  it('空文件夹指名道姓，出口是返回上级而不是清除筛选', () => {
    const copy = deriveEmptyStateCopy({
      kind: 'folder',
      searchQuery: '',
      mediaFilter: 'all',
      totalCount: 1204,
      locationLabel: 'Photos › 2024',
    });
    expect(copy.description).toContain('Photos › 2024');
    expect(copy.action).toBe('goUp');
    expect(copy.actionLabel).toBe('返回上级');
  });

  it('位置排在分类与媒体类型之前，因为它们分属「在哪」与「要什么」', () => {
    expect(
      libraryViewName({
        category: 'favorites',
        mediaFilter: 'video',
        locationLabel: 'Photos › 2024',
      })
    ).toBe('Photos › 2024 · 收藏夹 · 视频');
  });

  it('没有位置时口径不变', () => {
    expect(libraryViewName({ category: 'all', mediaFilter: 'all' })).toBe('所有照片');
  });
});
