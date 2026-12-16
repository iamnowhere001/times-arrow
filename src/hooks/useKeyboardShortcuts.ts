/**
 * 全局键盘交互 Hook（从 App 抽出）。
 *
 * 主视图键盘闭环：
 *   空格 / Enter → QuickLook；⌘A → 全选当前视图；⌘⇧F → 批量收藏；⌘F → 聚焦搜索；
 *   方向键 / Home / End → 单选移动（网格上下键按真实行几何取落点）；
 * **Shift + 方向键 → 从锚点扩展选择**（v0.7.2）；
 *   ⌘Z → 撤销上次文件操作（输入框内让给 Chromium 的编辑撤销）；
 *   ⌘⌫ / Delete → 删除确认；Esc → 关闭右键菜单，其次清除选择；? → 快捷键总览。
 * 弹层打开或焦点在输入框内时全部让行。
 *
 * 另含两个配套行为：
 *   - 方向键导航（handleArrowNavigation）：移动单个选中项并让视口跟随；
 *   - 指针落在非交互区域时移开焦点，避免「上次点过工具栏按钮 → 按空格误触发它」。
 */

import { useCallback, useEffect, type Dispatch, type RefObject, type SetStateAction } from 'react';
import { Photo } from '@/types';
import type { ImageGridHandle } from '@/types/grid';

export interface UseKeyboardShortcutsParams {
  /** 当前视图真正展示的照片（方向键与全选的作用域） */
  visiblePhotos: Photo[];
  selectedIds: Set<string>;
  setSelectedIds: Dispatch<SetStateAction<Set<string>>>;
  /** 区间选择的锚点（方向键以此为起点） */
  selectionAnchorRef: RefObject<string | null>;
  /** 扩展选择的游标（Shift+方向键从这里继续延伸） */
  selectionCursorRef: RefObject<string | null>;
  /** Shift 区间选择：把「锚点 → 目标」整段并入选择（点击与键盘共用） */
  handleRangeSelect: (targetId: string) => void;
  gridRef: RefObject<ImageGridHandle | null>;
  viewMode: 'grid' | 'list';
  /** 右键菜单是否打开：打开时方向键 / 空格 / Home / End 让行 */
  contextMenu: unknown;
  setContextMenu: Dispatch<SetStateAction<{ x: number; y: number; photo?: Photo } | null>>;

  quickLookPhoto: Photo | null;
  setQuickLookPhoto: (photo: Photo | null) => void;

  isRenameModalOpen: boolean;
  isDeleteModalOpen: boolean;
  isExportModalOpen: boolean;
  isAiSettingsOpen: boolean;
  isAdjustDateModalOpen: boolean;
  isSaveAlbumModalOpen: boolean;
  isFilterPanelOpen: boolean;
  isClearListConfirmOpen: boolean;
  /** 挑片总结：打开时主视图快捷键全部让行 */
  isCullingSummaryOpen: boolean;
  isShortcutsOpen: boolean;
  setIsShortcutsOpen: (open: boolean) => void;
  isDuplicateDetectorOpen: boolean;
  isTimelineOpen: boolean;
  isMapOpen: boolean;
  /** 人物页在前台：Esc 返回图库，其余按键让行 */
  isPeopleOpen: boolean;
  /** 连拍挑选页在前台：Esc 返回图库，其余按键让行 */
  isBurstsOpen: boolean;
  /** 设置模块在前台：Esc 返回图库，其余按键让行 */
  isSettingsOpen: boolean;
  /** 返回图库（整页视图的 Esc） */
  onExitToLibrary: () => void;
  handleExitDuplicates: () => void;

  searchInputRef: RefObject<HTMLInputElement | null>;
  handleSelectAllVisible: () => void;
  handleFavoriteSelected: () => void;
  /** C：进入挑片（逐张过当前视图） */
  onStartCulling: () => void;
  setIsDeleteModalOpen: (open: boolean) => void;
  /** ⌘Z 在非输入框场景下执行：撤销上一次文件操作（与菜单「编辑 → 撤销」同一条路径） */
  onUndoLastOperation: () => void;
}

export function useKeyboardShortcuts({
  visiblePhotos,
  selectedIds,
  setSelectedIds,
  selectionAnchorRef,
  selectionCursorRef,
  handleRangeSelect,
  gridRef,
  viewMode,
  contextMenu,
  setContextMenu,
  quickLookPhoto,
  setQuickLookPhoto,
  isRenameModalOpen,
  isDeleteModalOpen,
  isExportModalOpen,
  isAiSettingsOpen,
  isAdjustDateModalOpen,
  isSaveAlbumModalOpen,
  isFilterPanelOpen,
  isClearListConfirmOpen,
  isCullingSummaryOpen,
  isShortcutsOpen,
  setIsShortcutsOpen,
  isDuplicateDetectorOpen,
  isTimelineOpen,
  isMapOpen,
  isPeopleOpen,
  isBurstsOpen,
  isSettingsOpen,
  onExitToLibrary,
  handleExitDuplicates,
  searchInputRef,
  handleSelectAllVisible,
  handleFavoriteSelected,
  onStartCulling,
  setIsDeleteModalOpen,
  onUndoLastOperation,
}: UseKeyboardShortcutsParams): void {
  // 指针落在非交互区域时，把焦点从按钮上移开：
  // 避免「上次点过工具栏按钮 → 按空格/回车误触发那个按钮」的经典问题
  useEffect(() => {
    const onPointerDown = (e: PointerEvent) => {
      const t = e.target as HTMLElement | null;
      if (!t || typeof t.closest !== 'function') return;
      if (t.closest('button, a, input, textarea, select, label, [contenteditable="true"]')) return;
      const ae = document.activeElement as HTMLElement | null;
      if (ae && ae !== document.body && typeof ae.blur === 'function') ae.blur();
    };
    window.addEventListener('pointerdown', onPointerDown, true);
    return () => window.removeEventListener('pointerdown', onPointerDown, true);
  }, []);

  /**
   * 方向键导航：移动单个选中项并让视口跟随（网格上下键按真实行几何找落点）。
   *
   * `extend` 为 true 时（Shift+方向键）走另一条语义：
   * 起点取**游标**而不是锚点，走到目标后只并入区间、不撤销已有选择。
   * 用游标是「连续往外扩」的关键 —— 否则第二下会退回锚点重新扩，永远扩不远。
   */
  const handleArrowNavigation = useCallback(
    (key: string, extend: boolean) => {
      if (visiblePhotos.length === 0) return;
      const ids = visiblePhotos.map((p) => p.id);
      const baseId = extend
        ? (selectionCursorRef.current ?? selectionAnchorRef.current)
        : selectionAnchorRef.current;
      const currentIndex = baseId ? ids.indexOf(baseId) : -1;

      // 还没有任何选中项时，任意方向键都先选中第一项并停住。
      // 若照常叠加步长，会变成「按 → 从第 2 张开始、按 ↓ 跳掉一整行」，左右上下不对称。
      if (currentIndex < 0) {
        const firstId = ids[0];
        setSelectedIds(new Set([firstId]));
        selectionAnchorRef.current = firstId;
        selectionCursorRef.current = firstId;
        gridRef.current?.scrollToPhoto(firstId);
        return;
      }

      // 左右键在任意视图里都是顺序步进。
      // 上下键：列表视图一次一行；网格视图交给布局按真实行几何找目标 ——
      // justified 布局每行张数随照片宽高比变化，固定列数硬跳会跳错列。
      let nextIndex = currentIndex;
      if (key === 'ArrowLeft') {
        nextIndex = Math.max(0, currentIndex - 1);
      } else if (key === 'ArrowRight') {
        nextIndex = Math.min(ids.length - 1, currentIndex + 1);
      } else if (viewMode === 'list') {
        nextIndex =
          key === 'ArrowUp'
            ? Math.max(0, currentIndex - 1)
            : Math.min(ids.length - 1, currentIndex + 1);
      } else {
        const neighbor = gridRef.current?.getVerticalNeighbor(
          ids[currentIndex],
          key === 'ArrowUp' ? 'up' : 'down'
        );
        const neighborIndex = neighbor ? ids.indexOf(neighbor) : -1;
        // 已在首 / 末行（没有相邻行）时保持原位，不再用固定列数硬跳
        if (neighborIndex >= 0) nextIndex = neighborIndex;
      }

      if (nextIndex === currentIndex && !extend && selectedIds.size === 1) return;
      const nextId = ids[nextIndex];
      if (extend) {
        handleRangeSelect(nextId);
        gridRef.current?.scrollToPhoto(nextId);
        return;
      }
      setSelectedIds(new Set([nextId]));
      selectionAnchorRef.current = nextId;
      selectionCursorRef.current = nextId;
      gridRef.current?.scrollToPhoto(nextId);
    },
    [
      gridRef,
      handleRangeSelect,
      selectedIds.size,
      selectionAnchorRef,
      selectionCursorRef,
      setSelectedIds,
      viewMode,
      visiblePhotos,
    ]
  );

  const isOverlayOpen =
    quickLookPhoto ||
    isRenameModalOpen ||
    isDeleteModalOpen ||
    isExportModalOpen ||
    isAiSettingsOpen ||
    isAdjustDateModalOpen ||
    isSaveAlbumModalOpen ||
    isFilterPanelOpen ||
    isClearListConfirmOpen ||
    isCullingSummaryOpen;

  // 主视图键盘闭环：
  // 空格 / Enter → QuickLook；⌘A → 全选当前视图；⌘⇧F → 批量收藏；⌘F → 聚焦搜索；
  // 方向键 → 单选移动；⌘⌫ / Delete → 删除确认；Esc → 关闭右键菜单，其次清除选择。
  // 弹层打开或焦点在输入框内时全部让行。
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.defaultPrevented || isOverlayOpen) return;
      // 快捷键总览已打开：Esc 或再按 ? 关闭，并吞掉其余按键，避免背后交互被误触
      if (isShortcutsOpen) {
        if (e.key === 'Escape' || e.key === '?') {
          e.preventDefault();
          setIsShortcutsOpen(false);
        }
        return;
      }
      // ⌘Z：按焦点分流。
      // 焦点在输入框 / 可编辑区时**不拦截** —— 事件交给 Chromium 自己的编辑撤销
      // （菜单里的 ⌘Z 已改成 registerAccelerator: false，按键因此能落到页面）；
      // 其余情况撤销上一次文件操作。放在整页视图守卫之前：在重复检测页删完照片后
      // 按 ⌘Z 也应该能退回来。
      if (
        (e.metaKey || e.ctrlKey) &&
        !e.shiftKey &&
        !e.altKey &&
        (e.key === 'z' || e.key === 'Z')
      ) {
        const focusTarget = e.target as HTMLElement | null;
        const inEditableField =
          !!focusTarget &&
          (focusTarget.tagName === 'INPUT' ||
            focusTarget.tagName === 'TEXTAREA' ||
            focusTarget.isContentEditable);
        // 设置面板打开时不撤销背后的文件操作 —— 面板里没有可撤销的文件动作
        if (!inEditableField && !isSettingsOpen) {
          e.preventDefault();
          onUndoLastOperation();
          return;
        }
      }

      // 重复检测页：Esc 返回图库（预览层打开时让行给它）
      if (isDuplicateDetectorOpen) {
        if (e.key === 'Escape' && !quickLookPhoto) {
          e.preventDefault();
          handleExitDuplicates();
        }
        return;
      }
      // 时光画廊：Esc 返回图库（预览层打开时让行给它）
      if (isTimelineOpen) {
        if (e.key === 'Escape' && !quickLookPhoto) {
          e.preventDefault();
          onExitToLibrary();
        }
        return;
      }
      // 按地点浏览：同上（地图自身的方向键平移 / 缩放由地图容器处理）
      if (isMapOpen) {
        if (e.key === 'Escape' && !quickLookPhoto) {
          e.preventDefault();
          onExitToLibrary();
        }
        return;
      }
      // 人物：Esc 返回图库（详情 / 多选等逐级返回由人物页在捕获阶段先接管）
      if (isPeopleOpen) {
        if (e.key === 'Escape' && !quickLookPhoto) {
          e.preventDefault();
          onExitToLibrary();
        }
        return;
      }
      // 连拍挑选：Esc 返回图库；删除确认与预览层由全屏预览 / 弹层自行处理
      if (isBurstsOpen) {
        if (e.key === 'Escape' && !quickLookPhoto) {
          e.preventDefault();
          onExitToLibrary();
        }
        return;
      }
      // 设置模块：Esc 退出；其余按键全部让行，避免落到背后的图库。
      // 内部子页切换用鼠标 / Tab，Esc 统一退出整个模块。
      if (isSettingsOpen) {
        if (e.key === 'Escape' && !quickLookPhoto) {
          e.preventDefault();
          onExitToLibrary();
        }
        return;
      }
      const target = e.target as HTMLElement | null;
      const isTextInput =
        target &&
        (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable);
      const isInteractive = target?.closest(
        'button, a, input, textarea, select, label, [contenteditable="true"], [role="button"], [role="checkbox"]'
      );

      const cmd = e.metaKey || e.ctrlKey;

      // ?（⇧/）：唤出快捷键总览。放在输入框守卫之后，确保在搜索框内打「？」不会被误触发
      if (!isTextInput && e.key === '?') {
        e.preventDefault();
        setIsShortcutsOpen(true);
        return;
      }

      // ⌘F：聚焦搜索框（输入框内也允许接管）
      if (cmd && !e.shiftKey && (e.key === 'f' || e.key === 'F')) {
        e.preventDefault();
        searchInputRef.current?.focus();
        searchInputRef.current?.select();
        return;
      }

      // ⌘K：对齐 Linear / Raycast 的肌肉记忆，直接进入搜索
      if (cmd && !e.shiftKey && (e.key === 'k' || e.key === 'K')) {
        e.preventDefault();
        searchInputRef.current?.focus();
        searchInputRef.current?.select();
        return;
      }

      if (isTextInput) return;

      // C：进入挑片（逐张过片）。单键与 Photo Mechanic 的肌肉记忆一致，
      // 且不与任何 ⌘ 组合冲突；输入框、弹层与整页视图都已在上方让行。
      if (!cmd && !e.altKey && !e.shiftKey && (e.key === 'c' || e.key === 'C')) {
        if (contextMenu || isInteractive) return;
        e.preventDefault();
        onStartCulling();
        return;
      }

      if (cmd && !e.shiftKey && (e.key === 'a' || e.key === 'A')) {
        e.preventDefault();
        handleSelectAllVisible();
        return;
      }
      if (cmd && e.shiftKey && (e.key === 'f' || e.key === 'F')) {
        e.preventDefault();
        if (selectedIds.size > 0) handleFavoriteSelected();
        return;
      }
      if (e.key === 'Escape') {
        if (contextMenu) {
          setContextMenu(null);
        } else if (selectedIds.size > 0) {
          setSelectedIds(new Set());
        }
        return;
      }
      if (e.key === ' ' || e.key === 'Enter') {
        if (contextMenu || isInteractive) return;
        if (visiblePhotos.length === 0) return;
        e.preventDefault();
        const targetPhoto = visiblePhotos.find((p) => selectedIds.has(p.id)) ?? visiblePhotos[0];
        setQuickLookPhoto(targetPhoto);
        return;
      }
      // Home / End：大库里逐行按方向键太慢，直接跳首尾
      if (e.key === 'Home' || e.key === 'End') {
        if (contextMenu || isInteractive) return;
        if (visiblePhotos.length === 0) return;
        e.preventDefault();
        const target =
          e.key === 'Home' ? visiblePhotos[0] : visiblePhotos[visiblePhotos.length - 1];
        if (e.shiftKey) {
          // Shift+Home / End：与 Shift+方向键同一条语义，扩到首 / 尾而不撤销已有选择
          handleRangeSelect(target.id);
          gridRef.current?.scrollToPhoto(target.id);
          return;
        }
        setSelectedIds(new Set([target.id]));
        selectionAnchorRef.current = target.id;
        selectionCursorRef.current = target.id;
        gridRef.current?.scrollToPhoto(target.id);
        return;
      }
      if (
        e.key === 'ArrowLeft' ||
        e.key === 'ArrowRight' ||
        e.key === 'ArrowUp' ||
        e.key === 'ArrowDown'
      ) {
        if (contextMenu || isInteractive) return;
        e.preventDefault();
        handleArrowNavigation(e.key, e.shiftKey);
        return;
      }
      // 破坏性操作对齐 macOS 习惯：⌘⌫ 删除（Finder 语义），Delete 键保留兼容。
      // 单按 ⌫ 不再触发删除，避免与「重命名」等肌肉记忆冲突导致误删。
      if (e.key === 'Delete' || (cmd && e.key === 'Backspace')) {
        if (selectedIds.size > 0) {
          e.preventDefault();
          setIsDeleteModalOpen(true);
        }
        return;
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    quickLookPhoto,
    isOverlayOpen,
    isRenameModalOpen,
    isDeleteModalOpen,
    isDuplicateDetectorOpen,
    isTimelineOpen,
    isMapOpen,
    isPeopleOpen,
    isBurstsOpen,
    isSettingsOpen,
    isExportModalOpen,
    isShortcutsOpen,
    isAiSettingsOpen,
    isAdjustDateModalOpen,
    isSaveAlbumModalOpen,
    isFilterPanelOpen,
    isClearListConfirmOpen,
    isCullingSummaryOpen,
    contextMenu,
    visiblePhotos,
    selectedIds,
    gridRef,
    handleArrowNavigation,
    handleExitDuplicates,
    handleFavoriteSelected,
    handleSelectAllVisible,
    onStartCulling,
    onUndoLastOperation,
    onExitToLibrary,
    searchInputRef,
    selectionAnchorRef,
    selectionCursorRef,
    handleRangeSelect,
    setContextMenu,
    setIsDeleteModalOpen,
    setIsShortcutsOpen,
    setQuickLookPhoto,
    setSelectedIds,
  ]);
}
