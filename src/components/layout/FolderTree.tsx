import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { LibraryLocation } from '@/types';
import type { FolderTreeSource, FolderTreeNode } from '@/lib/filter/folderTree';
import {
  ancestorPathsOf,
  DROP_HOVER_EXPAND_DELAY_MS,
  withExpandedNode,
} from '@/lib/filter/folderTree';
import { normalizeDirPath } from '@/lib/persistence/sources';
import { clearInternalDrag, isInternalDrag } from '@/lib/drag/internalDrag';
import { filePathsFromDrop } from '@/lib/drag/dropPaths';
import { RefreshIcon } from '@/components/icons';
import { FolderIcon, RemoveSourceIcon, WarningIcon } from './sidebarIcons';
import { Stat } from '@/components/common/Stat';

/**
 * 侧栏文件夹树（v0.7.2）。
 *
 * 三条约束写在最前面，因为它们决定这个组件为什么长这样：
 *
 * 1. **树是视图树**：节点来自已加载的照片路径（见 `folderTree.ts`），
 *    所以不会出现「点开一个空目录再等扫描」的中间态，也不需要异步加载。
 * 2. **点击即收窄范围**：行本身就是筛选入口，不是「展开 / 收起」开关 ——
 *    展开/收起交给行首的箭头，两者分开点，避免一次点击同时做两件事。
 * 3. **数字必须等于点进去看到的张数**：计数口径是「当前筛选命中数」，
 *    与条件条右侧的命中数同源；不可用来源不给数字，因为「不知道」不能伪装成 0。
 *
 * 结构上刻意让「行」不是一个包住箭头的按钮：按钮里嵌按钮在 HTML 里是非法结构，
 * 点击事件也会互相吞掉。现在整行是一个 div，箭头与标签各是一个同级按钮。
 */

interface FolderTreeProps {
  /** 以来源为根的树（来源顺序沿用侧栏来源顺序） */
  tree: FolderTreeSource[];
  /** 当前位置：决定高亮与自动展开 */
  location: LibraryLocation;
  /** 点击节点：`folderPath` 为 null 表示点的是来源根 */
  onSelect: (sourcePath: string, folderPath: string | null) => void;
  /** 重新扫描来源（悬停出现，与「移除」并列） */
  onRescan: (path: string) => void;
  /** 移除来源记录（磁盘文件不动） */
  onRemove: (path: string) => void;
  /**
   * 把照片拖到某个目录节点上：`targetDir` 是该节点的绝对路径。
   * 只接应用内拖出的照片（`isInternalDrag`），从访达拖进来的文件仍走全局导入。
   */
  onDropFiles: (filePaths: string[], targetDir: string) => void;
}

const activeRowClass =
  'bg-[var(--select-bg)] text-[var(--select-text)] shadow-[inset_0_0_0_1px_var(--select-border)]';

const idleRowClass =
  'text-[var(--text-secondary)] hover:bg-[var(--bg-sidebar-hover)] hover:shadow-[inset_0_0_0_1px_rgba(var(--accent-blue-rgb),0.12)] hover:text-[var(--text-primary)] active:bg-[var(--bg-glass-active)]';

const ROW_SHAPE =
  'w-full flex items-center rounded-sm text-body font-medium transition-all duration-120 outline-hidden focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[rgba(var(--accent-blue-rgb),0.55)]';

/**
 * 来源行的重扫 / 移除按钮在悬停**或键盘聚焦**时浮出。
 * 右侧计数（及不可用警告）必须按同样的条件让位，否则焦点落在展开箭头时，
 * 按钮会直接压在数字上；长文件名也要同步留出操作区，避免被按钮盖住。
 */
const SOURCE_META_HIDE = 'group-hover/source:opacity-0 group-focus-within/source:opacity-0';
const SOURCE_ACTION_RESERVE = 'group-hover/source:pr-14 group-focus-within/source:pr-14';

const Chevron: React.FC<{
  expanded: boolean;
  disabled?: boolean;
  onClick: () => void;
  label: string;
}> = ({ expanded, disabled, onClick, label }) => (
  <button
    type="button"
    onClick={onClick}
    disabled={disabled}
    aria-expanded={expanded}
    aria-label={label}
    title={label}
    className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-md transition-transform duration-120 ${
      disabled ? 'opacity-30' : 'hover:bg-[var(--bg-glass-hover)]'
    } ${expanded ? 'rotate-90' : ''}`}
  >
    <svg
      width="10"
      height="10"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2.4"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <polyline points="9 6 15 12 9 18" />
    </svg>
  </button>
);

/** 缩进引导线：每层一条细线，让深层目录仍能看出从属关系 */
const IndentGuides: React.FC<{ depth: number }> = ({ depth }) => (
  <>
    {Array.from({ length: depth }, (_, index) => (
      <span
        key={index}
        aria-hidden="true"
        className="ml-[9px] w-px shrink-0 self-stretch bg-[var(--border-sidebar-divider)]"
      />
    ))}
  </>
);

/** 叶子节点没有箭头，留一段等宽空位，保证文件夹图标在各级对齐 */
const LeafSpacer: React.FC = () => <span className="h-5 w-5 shrink-0" aria-hidden="true" />;

/**
 * 拖放落点高亮。
 *
 * 不把 ring 直接加在行上：行本身可能正带着选中态的光晕（`activeRowClass`），
 * 两个 ring 叠在同一元素上谁赢取决于 Tailwind 生成 CSS 的先后，不可控。
 * 独立一层绝对定位覆盖，两套状态互不干扰。
 */
const DropHighlight: React.FC = () => (
  <span
    aria-hidden="true"
    className="pointer-events-none absolute inset-0 rounded-sm bg-[rgba(var(--accent-blue-rgb),0.14)] ring-2 ring-inset ring-[var(--accent-blue)]"
  />
);

const FolderTree: React.FC<FolderTreeProps> = ({
  tree,
  location,
  onSelect,
  onRescan,
  onRemove,
  onDropFiles,
}) => {
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(new Set());
  /** 正在被拖到其上的节点路径：只用于高亮与目标路径提示，不参与任何业务判断 */
  const [dropTarget, setDropTarget] = useState<string | null>(null);
  /** 悬停自动展开的定时器：离开该行或松手必须清掉，避免拖到别处后突然展开 */
  const hoverExpandTimerRef = useRef<number | null>(null);
  /** 当前等待展开的节点：dragover 会高频触发，同一节点上不重置计时 */
  const hoverExpandDirRef = useRef<string | null>(null);
  const clearHoverExpand = useCallback(() => {
    if (hoverExpandTimerRef.current !== null) {
      window.clearTimeout(hoverExpandTimerRef.current);
      hoverExpandTimerRef.current = null;
    }
    hoverExpandDirRef.current = null;
  }, []);
  useEffect(() => () => clearHoverExpand(), [clearHoverExpand]);

  const handleRowDragOver = useCallback(
    (e: React.DragEvent, dir: string, canExpand: boolean) => {
      // 只接应用内拖出的照片。从访达拖进来的文件不归侧栏管 ——
      // 那是导入，落点应当是列表，让全局遮罩处理。
      if (!isInternalDrag() || !e.dataTransfer.types.includes('Files')) return;
      e.preventDefault();
      e.stopPropagation();
      e.dataTransfer.dropEffect = 'move';
      setDropTarget(dir);
      if (!canExpand) {
        clearHoverExpand();
        return;
      }
      // 同一个节点上持续触发 dragover 不重置计时，否则鼠标微动就永远等不到展开
      if (hoverExpandDirRef.current === dir && hoverExpandTimerRef.current !== null) return;
      clearHoverExpand();
      hoverExpandDirRef.current = dir;
      hoverExpandTimerRef.current = window.setTimeout(() => {
        hoverExpandTimerRef.current = null;
        hoverExpandDirRef.current = null;
        setExpanded((prev) => withExpandedNode(prev, dir));
      }, DROP_HOVER_EXPAND_DELAY_MS);
    },
    [clearHoverExpand]
  );

  const handleRowDrop = useCallback(
    (e: React.DragEvent, dir: string) => {
      if (!isInternalDrag()) return;
      e.preventDefault();
      e.stopPropagation();
      clearHoverExpand();
      setDropTarget(null);
      const paths = filePathsFromDrop(e.dataTransfer);
      // 落点判定已完成，标志留着只会影响下一次导入的遮罩
      clearInternalDrag();
      if (paths.length > 0) onDropFiles(paths, dir);
    },
    [clearHoverExpand, onDropFiles]
  );

  /** 离开整棵树才收掉高亮：在行与行之间移动时由各行的 dragover 直接改写目标 */
  const handleTreeDragLeave = useCallback(
    (e: React.DragEvent) => {
      if (e.currentTarget.contains(e.relatedTarget as Node | null)) return;
      clearHoverExpand();
      setDropTarget(null);
    },
    [clearHoverExpand]
  );

  const toggle = useCallback((path: string) => {
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(path)) next.delete(path);
      else next.add(path);
      return next;
    });
  }, []);

  // 位置变化（含从条件条返回上级、启动恢复）时把树展开到可见。
  // 只加不减：用户手动展开的其它节点不该被这次定位收掉。
  useEffect(() => {
    if (!location.sourcePath) return;
    const target = location.folderPath ?? location.sourcePath;
    const source = tree.find(
      (node) => normalizeDirPath(node.path) === normalizeDirPath(location.sourcePath as string)
    );
    if (!source) return;
    const chain = ancestorPathsOf(source, target);
    setExpanded((prev) => {
      let changed = false;
      const next = new Set(prev);
      chain.slice(0, -1).forEach((path) => {
        if (!next.has(path)) {
          next.add(path);
          changed = true;
        }
      });
      return changed ? next : prev;
    });
  }, [location.sourcePath, location.folderPath, tree]);

  const isActive = useCallback(
    (sourcePath: string, nodePath: string | null): boolean => {
      if (!location.sourcePath) return false;
      if (normalizeDirPath(location.sourcePath) !== normalizeDirPath(sourcePath)) return false;
      const target = location.folderPath ?? location.sourcePath;
      return normalizeDirPath(target) === normalizeDirPath(nodePath ?? sourcePath);
    },
    [location]
  );

  const rows = useMemo(() => {
    const output: React.ReactNode[] = [];

    const renderNode = (source: FolderTreeSource, node: FolderTreeNode) => {
      const hasChildren = node.children.length > 0;
      const isOpen = expanded.has(node.path);
      const active = isActive(source.path, node.path);

      output.push(
        <li key={node.path}>
          <div
            className={`group/node relative flex items-center ${ROW_SHAPE} ${active ? activeRowClass : idleRowClass}`}
            style={{ paddingLeft: 4 }}
            onDragOver={(e) => handleRowDragOver(e, node.path, hasChildren)}
            onDrop={(e) => handleRowDrop(e, node.path)}
          >
            <IndentGuides depth={Math.max(0, node.depth - 1)} />
            {hasChildren ? (
              <Chevron
                expanded={isOpen}
                onClick={() => toggle(node.path)}
                label={isOpen ? `收起「${node.name}」` : `展开「${node.name}」`}
              />
            ) : (
              <LeafSpacer />
            )}
            <button
              type="button"
              onClick={() => onSelect(source.path, node.path)}
              title={`${node.path}\n${node.totalCount} 项（含子文件夹）`}
              aria-current={active ? 'true' : undefined}
              className="flex h-7 min-w-0 flex-1 items-center gap-1.5 text-left focus-visible:outline-none"
            >
              <span
                className={`shrink-0 transition-colors duration-120 ${
                  active
                    ? 'text-[var(--accent-contrast)]'
                    : 'text-[var(--text-tertiary)] group-hover/node:text-[var(--accent-cyan)]'
                }`}
              >
                <FolderIcon />
              </span>
              <span className="truncate">{node.name}</span>
              <Stat
                value={node.totalCount}
                emphasis="micro"
                inheritColor
                className={`ml-auto shrink-0 pl-1 transition-opacity duration-120 ${
                  active ? 'opacity-75' : 'text-[var(--text-tertiary)] group-hover/node:opacity-0'
                }`}
              />
            </button>
            {dropTarget === node.path && <DropHighlight />}
          </div>
        </li>
      );
      if (hasChildren && isOpen) node.children.forEach((child) => renderNode(source, child));
    };

    for (const source of tree) {
      const isOpen = expanded.has(source.path);
      const active = isActive(source.path, null);
      const hasChildren = source.children.length > 0;

      output.push(
        <li key={source.path} className="group/source relative">
          <div
            className={`${ROW_SHAPE} relative ${active ? activeRowClass : idleRowClass} ${
              source.unavailable && !active ? 'text-[var(--accent-orange)]' : ''
            }`}
            style={{ paddingLeft: 4 }}
            /* 不可用的来源（磁盘未挂载）不接受落点：移过去必然失败，
               不如从一开始就不亮 —— 否则用户拖过去、松手、才看到报错 */
            onDragOver={
              source.unavailable ? undefined : (e) => handleRowDragOver(e, source.path, hasChildren)
            }
            onDrop={source.unavailable ? undefined : (e) => handleRowDrop(e, source.path)}
          >
            {hasChildren ? (
              <Chevron
                expanded={isOpen}
                disabled={source.unavailable}
                onClick={() => toggle(source.path)}
                label={isOpen ? `收起「${source.name}」` : `展开「${source.name}」`}
              />
            ) : (
              <LeafSpacer />
            )}
            <button
              type="button"
              onClick={() => onSelect(source.path, null)}
              title={
                source.unavailable
                  ? `不可用：文件夹不存在或所在磁盘未挂载\n${source.path}\n（可点右侧 ✕ 移除来源）`
                  : `${source.path}\n${source.totalCount} 项（含子文件夹）`
              }
              aria-current={active ? 'true' : undefined}
              className={`flex h-8 min-w-0 flex-1 items-center gap-1.5 pr-1 text-left focus-visible:outline-none ${SOURCE_ACTION_RESERVE}`}
            >
              <span
                className={`shrink-0 transition-colors duration-120 ${
                  active
                    ? 'text-[var(--accent-contrast)]'
                    : source.unavailable
                      ? 'text-[var(--accent-orange)]'
                      : 'text-[var(--text-tertiary)] group-hover/source:text-[var(--accent-cyan)]'
                }`}
              >
                <FolderIcon />
              </span>
              <span className="truncate">{source.name}</span>
              {source.unavailable ? (
                <span
                  className={`ml-auto shrink-0 text-[var(--accent-orange)] transition-opacity duration-120 ${SOURCE_META_HIDE}`}
                >
                  <WarningIcon />
                </span>
              ) : (
                <Stat
                  value={source.totalCount}
                  emphasis="micro"
                  inheritColor
                  className={`ml-auto shrink-0 pl-1 transition-opacity duration-120 ${
                    active ? 'opacity-75' : 'text-[var(--text-tertiary)]'
                  } ${SOURCE_META_HIDE}`}
                />
              )}
            </button>

            {/* 悬停动作：重扫与移除。点击行为从「重扫」改成「定位」之后，
                重扫必须有一个显式出口，否则加了新文件就没法在应用里发现。 */}
            <div className="absolute right-1 top-1/2 flex -translate-y-1/2 items-center gap-0.5 opacity-0 pointer-events-none transition-opacity duration-120 group-hover/source:opacity-100 group-hover/source:pointer-events-auto group-focus-within/source:opacity-100 group-focus-within/source:pointer-events-auto">
              <button
                type="button"
                onClick={() => onRescan(source.path)}
                title={`重新扫描「${source.name}」，把新增的文件补进列表`}
                aria-label={`重新扫描来源 ${source.name}`}
                className="flex h-6 w-6 items-center justify-center rounded-md text-[var(--text-tertiary)] transition-colors hover:bg-[var(--bg-glass-hover)] hover:text-[var(--accent-cyan)]"
              >
                <RefreshIcon />
              </button>
              <button
                type="button"
                onClick={() => onRemove(source.path)}
                title={`移除来源「${source.name}」（磁盘文件不会被删除）`}
                aria-label={`移除来源 ${source.name}`}
                className="flex h-6 w-6 items-center justify-center rounded-md text-[var(--text-tertiary)] transition-colors hover:bg-[var(--bg-glass-hover)] hover:text-[var(--accent-pink)]"
              >
                <RemoveSourceIcon />
              </button>
            </div>
            {dropTarget === source.path && <DropHighlight />}
          </div>
        </li>
      );
      if (hasChildren && isOpen && !source.unavailable) {
        source.children.forEach((child) => renderNode(source, child));
      }
    }

    return output;
  }, [
    tree,
    expanded,
    isActive,
    onSelect,
    onRescan,
    onRemove,
    toggle,
    dropTarget,
    handleRowDragOver,
    handleRowDrop,
  ]);

  return (
    <div>
      <ul className="space-y-0.5" onDragLeave={handleTreeDragLeave}>
        {rows}
      </ul>
      {/* 拖拽中的目标路径提示：目录名被截断时也能确认松手会移到哪 */}
      {dropTarget && (
        <p
          className="truncate px-2 pt-1 text-micro text-[var(--accent-blue)]"
          title={dropTarget}
          aria-live="polite"
        >
          松手移动到：{dropTarget}
        </p>
      )}
    </div>
  );
};

export default FolderTree;
