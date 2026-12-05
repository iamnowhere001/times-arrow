import React from 'react';
import { MediaFilter } from '@/types';
import { Stat } from '@/components/common/Stat';
import { PlusIcon } from '@/components/icons';
import { ChevronRightIcon } from '../sidebarIcons';

/**
 * 侧栏的行件工具箱：常量、行、标题、动作按钮。
 *
 * 为什么单独一件：`Sidebar.tsx` 曾有 1363 行，其中约 180 行是「手动相簿」与
 * 「智能相簿」各写一遍同一行 —— 与文件头「一行只有一套走法，不是三种控件」的
 * 声明直接矛盾。这里把行收敛成一份，两种相簿只通过 `actions` 插槽表达差异。
 *
 * 归属约定：这些行件只服务侧栏，不进 `components/icons/index.tsx`（那里的门槛是
 * 「图形相同且被两处以上使用」，见 AGENTS.md §4.7）。
 */

/** 一行只有一套走法。全栏共用这三个片段拼行，只调密度不做新控件。 */
export const GROUP_CARD = 'rounded-lg bg-[var(--bg-sidebar-group)] p-1';
export const GROUP_DIVIDER = 'my-1.5 mx-1 border-t border-[var(--border-sidebar-divider)]';

export const ROW_BASE =
  'group w-full flex items-center rounded-sm font-medium transition-all duration-150 outline-hidden focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[rgba(var(--accent-blue-rgb),0.55)]';
export const ROW_STATE = (active: boolean, disabled?: boolean) =>
  active
    ? 'bg-[linear-gradient(135deg,var(--accent-blue),var(--accent-blue-deep))] text-[var(--accent-contrast)] shadow-[0_4px_14px_-4px_rgba(var(--accent-blue-rgb),0.45)] ring-1 ring-inset ring-[rgba(255,255,255,0.14)]'
    : disabled
      ? 'text-[var(--text-quaternary)] cursor-not-allowed'
      : 'text-[var(--text-secondary)] hover:bg-[var(--bg-sidebar-hover)] hover:shadow-[inset_0_0_0_1px_rgba(var(--accent-blue-rgb),0.12)] hover:text-[var(--text-primary)] active:bg-[var(--bg-glass-active)]';
/** 图标静止时只作「行首标尺」存在，不参与彩色叙事；悬停才给一点琥珀 */
export const ROW_ICON = (active: boolean, dim?: boolean) =>
  `shrink-0 transition-colors duration-150 ${
    active
      ? 'text-[var(--accent-contrast)]'
      : dim
        ? 'text-[var(--text-quaternary)]'
        : 'text-[var(--text-tertiary)] group-hover:text-[var(--accent-cyan)]'
  }`;

/** 导航项的数据形状：分类 + 媒体类型共同决定选中态（见 viewContext.navItemActive） */
export interface SidebarNavItem {
  id: string;
  label: string;
  category: string;
  filter: MediaFilter;
  count: number;
  icon: React.ReactNode;
}

export interface NavRowProps {
  icon: React.ReactNode;
  label: string;
  onClick: () => void;
  /** 计数列：整栏右对齐成一竖排，用等宽数字对齐（见 styles.css 的 --font-numeric） */
  count?: number;
  /** 整页视图入口：右端显示箭头，代替计数 */
  chevron?: boolean;
  active?: boolean;
  disabled?: boolean;
  title?: string;
}

export const NavRow: React.FC<NavRowProps> = ({
  icon,
  label,
  onClick,
  count,
  chevron,
  active,
  disabled,
  title,
}) => {
  const isZero = count === 0;
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      aria-current={active ? 'page' : undefined}
      title={title}
      className={`${ROW_BASE} h-8 gap-2 px-2 text-body ${ROW_STATE(!!active, disabled)}`}
    >
      <span className={ROW_ICON(!!active, isZero && !active)}>{icon}</span>
      <span className={`truncate ${isZero && !active ? 'text-[var(--text-tertiary)]' : ''}`}>
        {label}
      </span>
      {chevron ? (
        <span
          className={`ml-auto shrink-0 transition-colors duration-150 ${
            active
              ? 'text-[var(--accent-contrast)] opacity-70'
              : 'text-[var(--text-quaternary)] group-hover:text-[var(--text-tertiary)]'
          }`}
        >
          <ChevronRightIcon />
        </span>
      ) : count === 0 ? null : (
        <Stat
          value={count}
          emphasis="micro"
          inheritColor
          className={`ml-auto shrink-0 transition-colors duration-150 ${
            active
              ? 'opacity-75'
              : 'text-[var(--text-tertiary)] group-hover:text-[var(--text-secondary)]'
          }`}
        />
      )}
    </button>
  );
};

/** 行尾小图标按钮：相簿行在 244px 里要放四个动作，用统一尺寸压住视觉噪音 */
export const IconMini: React.FC<{
  label: string;
  onClick: () => void;
  disabled?: boolean;
  danger?: boolean;
  /** 所在行处于选中态：图标要反转成对比色，否则在渐变底上看不见 */
  active?: boolean;
  children: React.ReactNode;
}> = ({ label, onClick, disabled, danger, active, children }) => (
  <button
    type="button"
    onClick={onClick}
    disabled={disabled}
    title={label}
    aria-label={label}
    className={`flex items-center justify-center w-5 h-5 rounded-md transition-colors duration-150 ${
      disabled
        ? 'text-[var(--text-quaternary)] opacity-30 cursor-not-allowed'
        : active
          ? 'text-[var(--accent-contrast)] opacity-80 hover:opacity-100 hover:bg-[var(--accent-contrast-soft)]'
          : danger
            ? 'text-[var(--accent-pink)] hover:bg-[rgba(var(--accent-pink-rgb),0.14)]'
            : 'text-[var(--text-tertiary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-glass-hover)]'
    }`}
  >
    {children}
  </button>
);

/** 分段标题：只做「这一段是什么」，提亮暖调锚点色以区分组内层级 */
export const SectionLabel: React.FC<{
  children: React.ReactNode;
  action?: React.ReactNode;
  title?: string;
}> = ({ children, action, title }) => (
  <div className="flex items-center justify-between h-5 px-2 mb-0.5">
    <h2
      title={title}
      className="text-micro font-semibold tracking-[0.06em] text-[var(--text-group-heading)] transition-colors"
    >
      {children}
    </h2>
    {action}
  </div>
);

/**
 * 可展开的分段标题：与 SectionLabel 同一套字号与高度，只在行首多一个箭头。
 *
 * 用于「智能分类」与「标签与相簿」这类二级入口：默认收起，让侧栏先回答
 * 「我现在能做什么」；被筛选命中时标题右侧亮一个点，收起也不会丢方位。
 */
export const DisclosureLabel: React.FC<{
  open: boolean;
  onToggle: () => void;
  children: React.ReactNode;
  action?: React.ReactNode;
  title?: string;
  active?: boolean;
}> = ({ open, onToggle, children, action, title, active }) => (
  <div className="flex items-center justify-between h-5 px-2 mb-0.5">
    <button
      type="button"
      onClick={onToggle}
      aria-expanded={open}
      title={title}
      className="group flex min-w-0 items-center gap-1 rounded-sm outline-hidden focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[rgba(var(--accent-blue-rgb),0.55)]"
    >
      <span
        aria-hidden="true"
        className={`shrink-0 text-[var(--text-quaternary)] transition-transform duration-150 ${open ? 'rotate-90' : ''}`}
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
        >
          <polyline points="9 5 16 12 9 19" />
        </svg>
      </span>
      <span className="truncate text-micro font-semibold tracking-[0.06em] text-[var(--text-group-heading)] transition-colors group-hover:text-[var(--text-secondary)]">
        {children}
      </span>
      {active && (
        <span
          aria-hidden="true"
          className="h-1.5 w-1.5 shrink-0 rounded-full bg-[var(--accent-blue)]"
        />
      )}
    </button>
    {action}
  </div>
);

/**
 * 分段标题右侧的「+」：三处（标签与相簿、相簿、智能相簿）样式本来一字不差，
 * 只留尺寸差异（`md` 用在可展开标题上，`sm` 用在段内小标题上）。
 */
export const SectionActionButton: React.FC<{
  label: string;
  title: string;
  onClick: () => void;
  size?: 'md' | 'sm';
}> = ({ label, title, onClick, size = 'sm' }) => (
  <button
    type="button"
    onClick={onClick}
    title={title}
    aria-label={label}
    className={`flex items-center justify-center ${size === 'md' ? 'w-6 h-6 -mr-0.5' : 'w-5 h-5'} rounded-md text-[var(--text-tertiary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-sidebar-hover)] transition-colors duration-150`}
  >
    <PlusIcon />
  </button>
);

/** macOS 风格的「添加」：文件夹 + 加号（文件与文件夹共用一个导入入口） */
export const FolderPlusIcon = () => (
  <svg
    width="16"
    height="16"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="1.8"
    strokeLinecap="round"
    strokeLinejoin="round"
  >
    <path d="M3.5 7.5a2 2 0 0 1 2-2h3.8l1.9 2.2h7.3a2 2 0 0 1 2 2v8.8a2 2 0 0 1-2 2h-13a2 2 0 0 1-2-2V7.5z"></path>
    <path d="M8.5 13.5v4M6.5 15.5h4"></path>
  </svg>
);

/** 相簿内联重命名输入框：手动 / 智能相簿共用，差异只在提交回调和 aria 文案 */
export const AlbumRenameInput: React.FC<{
  value: string;
  onChange: (value: string) => void;
  onCommit: () => void;
  onCancel: () => void;
  inputRef: React.RefObject<HTMLInputElement | null>;
  ariaLabel: string;
}> = ({ value, onChange, onCommit, onCancel, inputRef, ariaLabel }) => (
  <input
    ref={inputRef}
    type="text"
    value={value}
    onChange={(e) => onChange(e.target.value)}
    onKeyDown={(e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        onCommit();
      } else if (e.key === 'Escape') {
        e.preventDefault();
        onCancel();
      }
    }}
    // 失焦视为放弃，不自动提交：避免 Esc 取消后 blur 又把旧名字写回去
    onBlur={onCancel}
    title="Enter 保存 · Esc 取消"
    aria-label={ariaLabel}
    className="w-full h-8 px-2 rounded-sm bg-[var(--bg-input)] border border-[var(--accent-blue)] text-caption text-[var(--text-primary)] outline-hidden"
  />
);

/**
 * 悬停时给动作按钮让出的右侧内距。必须写成完整类名再查表：
 * Tailwind 只扫描源码里的字面量类名，`group-hover/album:${x}` 这种拼接不会生成 CSS。
 */
const ACTION_PADDING = {
  'pr-14': 'group-hover/album:pr-14 group-focus-within/album:pr-14',
  'pr-24': 'group-hover/album:pr-24 group-focus-within/album:pr-24',
} as const;

/**
 * 相簿行：手动与智能相簿的骨架完全相同 —— 图标 + 名字 + 计数，
 * 悬停时计数让位给动作按钮。差异只有动作集合与预留宽度，用插槽表达。
 */
export const AlbumRow: React.FC<{
  name: string;
  count: number;
  active: boolean;
  editing: boolean;
  editingName: string;
  onEditingNameChange: (value: string) => void;
  onCommitRename: () => void;
  onCancelRename: () => void;
  onSelect: () => void;
  inputRef: React.RefObject<HTMLInputElement | null>;
  /** 行尾动作按钮（上移 / 下移 / 重命名 / 删除）：只有悬停或行内聚焦时才接管右侧空间 */
  actions?: React.ReactNode;
  /** 动作按钮占用的右侧内距；手动相簿有四个动作，需要更宽 */
  actionsWidth?: 'pr-14' | 'pr-24';
  title: string;
  icon: React.ReactNode;
}> = ({
  name,
  count,
  active,
  editing,
  editingName,
  onEditingNameChange,
  onCommitRename,
  onCancelRename,
  onSelect,
  inputRef,
  actions,
  actionsWidth = 'pr-14',
  title,
  icon,
}) => (
  <li className="group/album relative">
    {editing ? (
      <AlbumRenameInput
        value={editingName}
        onChange={onEditingNameChange}
        onCommit={onCommitRename}
        onCancel={onCancelRename}
        inputRef={inputRef}
        ariaLabel={`重命名相簿 ${name}`}
      />
    ) : (
      <button
        type="button"
        onClick={onSelect}
        aria-current={active ? 'page' : undefined}
        title={title}
        className={`${ROW_BASE} h-8 gap-2.5 px-2 ${ACTION_PADDING[actionsWidth]} text-caption ${ROW_STATE(active)}`}
      >
        <span className={ROW_ICON(active)}>{icon}</span>
        <span className="truncate">{name}</span>
        <Stat
          value={count}
          emphasis="micro"
          inheritColor
          className={`ml-auto shrink-0 transition-opacity duration-150 group-hover/album:opacity-0 group-focus-within/album:opacity-0 ${
            active ? 'opacity-75' : 'text-[var(--text-tertiary)]'
          }`}
        />
      </button>
    )}
    {!editing && actions && (
      <div className="absolute right-1 top-1/2 -translate-y-1/2 flex items-center gap-0.5 opacity-0 pointer-events-none group-hover/album:opacity-100 group-hover/album:pointer-events-auto group-focus-within/album:opacity-100 group-focus-within/album:pointer-events-auto transition-opacity duration-150">
        {actions}
      </div>
    )}
  </li>
);

/** 空状态的「新建相簿」虚线按钮：两种相簿各一句文案，样式同一份 */
export const EmptyAlbumButton: React.FC<{
  label: string;
  title: string;
  onClick: () => void;
}> = ({ label, title, onClick }) => (
  <button
    type="button"
    onClick={onClick}
    title={title}
    className="group/empty mt-0.5 w-full flex items-center gap-2.5 h-8 px-2 rounded-sm border border-dashed border-[var(--border-default)] text-caption text-[var(--text-tertiary)] hover:border-[rgba(var(--accent-blue-rgb),0.3)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-sidebar-hover)] transition-colors duration-150"
  >
    <span className="shrink-0 flex items-center justify-center w-[18px] transition-colors duration-150 group-hover/empty:text-[var(--accent-cyan)]">
      <PlusIcon />
    </span>
    <span className="truncate">{label}</span>
  </button>
);
