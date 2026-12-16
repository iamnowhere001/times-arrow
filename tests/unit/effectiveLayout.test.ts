import { describe, expect, it } from 'vitest';
import {
  MIN_GRID_WIDTH,
  resolveEffectiveLayout,
  sidebarTogglePatch,
  type EffectiveLayoutInput,
} from '@/lib/state/effectiveLayout';

const BASE: EffectiveLayoutInput = {
  viewportWidth: 1440,
  sidebarWidth: 244,
  detailsPaneWidth: 380,
  leftPaneOpen: true,
  detailsPaneOpen: true,
  isLibraryView: true,
};

describe('窄窗布局派生（effectiveLayout）', () => {
  it('窗口足够宽时侧栏与详情同时显示', () => {
    const result = resolveEffectiveLayout(BASE);
    expect(result).toEqual({
      sidebarVisible: true,
      sidebarAutoHidden: false,
      detailsVisible: true,
    });
  });

  it('刚好装下「侧栏 + 详情 + 最小网格」时不让位（边界取等号）', () => {
    const exact = 244 + 380 + MIN_GRID_WIDTH;
    const result = resolveEffectiveLayout({ ...BASE, viewportWidth: exact });
    expect(result.sidebarVisible).toBe(true);
    expect(result.sidebarAutoHidden).toBe(false);
  });

  it('再窄 1px 就自动收起侧栏，但详情仍展开', () => {
    const exact = 244 + 380 + MIN_GRID_WIDTH;
    const result = resolveEffectiveLayout({ ...BASE, viewportWidth: exact - 1 });
    expect(result).toEqual({
      sidebarVisible: false,
      sidebarAutoHidden: true,
      detailsVisible: true,
    });
  });

  it('960×640 下详情打开时侧栏让位，主区留出 580px', () => {
    const result = resolveEffectiveLayout({ ...BASE, viewportWidth: 960 });
    expect(result.sidebarVisible).toBe(false);
    expect(result.sidebarAutoHidden).toBe(true);
    expect(960 - BASE.detailsPaneWidth).toBeGreaterThanOrEqual(MIN_GRID_WIDTH);
  });

  it('窄窗但详情已收起时，侧栏仍然可见', () => {
    const result = resolveEffectiveLayout({ ...BASE, viewportWidth: 960, detailsPaneOpen: false });
    expect(result).toEqual({
      sidebarVisible: true,
      sidebarAutoHidden: false,
      detailsVisible: false,
    });
  });

  it('用户主动收起侧栏时不标记为「自动收起」', () => {
    const result = resolveEffectiveLayout({ ...BASE, viewportWidth: 960, leftPaneOpen: false });
    expect(result).toEqual({
      sidebarVisible: false,
      sidebarAutoHidden: false,
      detailsVisible: true,
    });
  });

  it('整页视图（非图库）里侧栏仍可见，详情面板不占宽', () => {
    const result = resolveEffectiveLayout({ ...BASE, isLibraryView: false });
    expect(result).toEqual({
      sidebarVisible: true,
      sidebarAutoHidden: false,
      detailsVisible: false,
    });
  });

  it('整页视图窄窗下不会因详情偏好自动收起侧栏', () => {
    const result = resolveEffectiveLayout({ ...BASE, isLibraryView: false, viewportWidth: 960 });
    expect(result).toEqual({
      sidebarVisible: true,
      sidebarAutoHidden: false,
      detailsVisible: false,
    });
  });

  describe('侧栏开关的写入语义', () => {
    const toggleBase = {
      viewportWidth: BASE.viewportWidth,
      sidebarWidth: BASE.sidebarWidth,
      detailsPaneWidth: BASE.detailsPaneWidth,
      leftPaneOpen: BASE.leftPaneOpen,
      detailsPaneOpen: BASE.detailsPaneOpen,
    };

    it('侧栏可见时点击 = 收起侧栏', () => {
      expect(sidebarTogglePatch(toggleBase)).toEqual({ leftPaneOpen: false });
    });

    it('窄窗被自动收起时点击 = 收起详情、让侧栏回来（偏好仍为开）', () => {
      expect(sidebarTogglePatch({ ...toggleBase, viewportWidth: 960 })).toEqual({
        leftPaneOpen: true,
        detailsPaneOpen: false,
      });
    });

    it('用户主动关掉侧栏后，窄窗下再点显示也会先收起详情', () => {
      expect(
        sidebarTogglePatch({ ...toggleBase, viewportWidth: 960, leftPaneOpen: false })
      ).toEqual({ leftPaneOpen: true, detailsPaneOpen: false });
    });

    it('宽窗下打开侧栏不会动详情', () => {
      expect(sidebarTogglePatch({ ...toggleBase, leftPaneOpen: false })).toEqual({
        leftPaneOpen: true,
      });
    });

    it('详情本来就关着时，窄窗下打开侧栏不需要再写详情', () => {
      expect(
        sidebarTogglePatch({
          ...toggleBase,
          viewportWidth: 960,
          leftPaneOpen: false,
          detailsPaneOpen: false,
        })
      ).toEqual({ leftPaneOpen: true });
    });

    it('整页视图里窄窗打开侧栏不会改写详情偏好', () => {
      expect(
        sidebarTogglePatch({
          ...toggleBase,
          viewportWidth: 960,
          leftPaneOpen: false,
          isLibraryView: false,
        })
      ).toEqual({ leftPaneOpen: true });
    });
  });
});
