import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { LibrarySource, MediaFilter, SmartAlbum } from '@/types';
import { PlusIcon, RefreshIcon } from '@/components/icons';
import { DotPinIcon } from '@/components/common/DotField';
import { Stat } from '@/components/common/Stat';
import { navItemActive } from '@/lib/filter/viewContext';
import { isElectronRuntime } from '@/lib/platform/runtime';
import type { RankedTag } from '@/lib/tags/tagOperations';

type Theme = 'dark' | 'light' | 'system';

interface SidebarProps {
  counts: {
    all: number;
    images: number;
    videos: number;
    favorites: number;
    /** 已隐藏项数量 */
    hidden: number;
    /** 智能分类计数（本地启发式，见 mediaTypes.ts） */
    selfies: number;
    livePhotos: number;
    screenshots: number;
  };
  /** 智能相簿（只存筛选条件） */
  albums: SmartAlbum[];
  /** 每个相簿当前命中的数量 */
  albumCounts: Record<string, number>;
  /** 当前视图正好等价于哪个相簿 */
  activeAlbumId: string | null;
  onSelectAlbum: (album: SmartAlbum) => void;
  onDeleteAlbum: (id: string) => void;
  /** 重命名相簿；返回 false 表示重名 / 无效，侧栏保持编辑态 */
  onRenameAlbum: (id: string, name: string) => boolean;
  /** 打开「存为智能相簿」弹窗 */
  onRequestSaveAlbum: () => void;
  /** v0.7.0：全库标签频次（与批量标签面板同源） */
  rankedTags: RankedTag[];
  /** 当前作为筛选条件生效的标签 */
  activeTags: string[];
  onSelectTag: (name: string) => void;
  activeCategory: string;
  /** 当前媒体类型筛选：与分类共同决定哪一项处于选中态 */
  mediaFilter: MediaFilter;
  /** 选择图库分类（分类 + 媒体类型同时落地，避免出现「收藏夹里的视频」这类组合） */
  onSelectNav: (category: string, filter: MediaFilter) => void;
  /** 常驻文件夹来源（新在前）：重启后可一键重开，是图库的「骨架」 */
  directorySources: LibrarySource[];
  /** 单独添加的文件来源：聚合成一行，点击原地补进列表 */
  fileSources: LibrarySource[];
  /** 当前不可用的来源路径（不存在 / 卷未挂载），单独标注而不是静默丢弃 */
  unavailableSourcePaths: Set<string>;
  onSelectDirectorySource: (path: string) => void;
  onRemoveDirectorySource: (path: string) => void;
  onSelectFileSources: () => void;
  onRemoveFileSources: () => void;
  /** 打开时光画廊（整页时间线视图） */
  onSelectTimeline: () => void;
  /** 当前是否处于时光画廊视图 */
  isTimelineActive: boolean;
  /** 打开按地点浏览（整页地图视图，数据来自照片的 EXIF GPS） */
  onSelectMap: () => void;
  /** 当前是否处于按地点浏览视图 */
  isMapActive: boolean;
  /** 打开人像（整页视图）：本地人脸识别后按人物浏览 */
  onSelectPeople: () => void;
  /** 当前是否处于人像视图 */
  isPeopleActive: boolean;
  /** 打开相似照片（整页视图）：与筛选无关，属「视图」而非分类 */
  onCheckDuplicates: () => void;
  /** 请求清空照片列表：破坏性操作，由 App 统一弹二次确认。入口在「整理 · 文件夹」末尾 */
  onRequestReset: () => void;
  /** 库中是否有内容：决定「相似照片 / 清空照片列表」是否可用 */
  hasPhotos: boolean;
  /** 打开快捷键总览层：归在「帮助」组，与「关于与更新」并列，不作用于当前视图 */
  onOpenShortcuts: () => void;
  /** 打开「关于与更新」整页视图：功能介绍 / 技巧 / 迭代计划 / 更新记录 */
  onOpenAbout: () => void;
  isOpen: boolean;
  /** 当前外观模式 */
  themeMode: Theme;
  /** 选择外观模式（明亮 / 暗黑 / 跟随系统） */
  onThemeModeChange: (mode: Theme) => void;
}

const PhotosIcon = () => (
  <svg
    width="18"
    height="18"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="2"
    strokeLinecap="round"
    strokeLinejoin="round"
  >
    <rect x="3" y="3" width="18" height="18" rx="2" ry="2"></rect>
    <circle cx="8.5" cy="8.5" r="1.5"></circle>
    <polyline points="21 15 16 10 5 21"></polyline>
  </svg>
);

const PhotoIcon = () => (
  <svg
    width="18"
    height="18"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="2"
    strokeLinecap="round"
    strokeLinejoin="round"
  >
    <rect x="2.5" y="4.5" width="19" height="15" rx="2.5"></rect>
    <circle cx="8" cy="10" r="1.5"></circle>
    <polyline points="21 15 16 10 5 19"></polyline>
  </svg>
);

const VideoIcon = () => (
  <svg
    width="18"
    height="18"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="2"
    strokeLinecap="round"
    strokeLinejoin="round"
  >
    <rect x="2" y="5" width="14" height="14" rx="2"></rect>
    <polygon points="16 10 22 7 22 17 16 14 16 10" fill="currentColor" stroke="none"></polygon>
  </svg>
);

/** 自拍：人像轮廓 */
const SelfieIcon = () => (
  <svg
    width="18"
    height="18"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="1.9"
    strokeLinecap="round"
    strokeLinejoin="round"
  >
    <rect x="3" y="3" width="18" height="18" rx="3"></rect>
    <circle cx="12" cy="10" r="2.6"></circle>
    <path d="M7.4 18c.9-2 2.6-3.1 4.6-3.1s3.7 1.1 4.6 3.1"></path>
  </svg>
);

/** 实况照片：同心圆（与系统图标语义一致） */
const LivePhotoIcon = () => (
  <svg
    width="18"
    height="18"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="1.9"
    strokeLinecap="round"
    strokeLinejoin="round"
  >
    <circle cx="12" cy="12" r="9"></circle>
    <circle cx="12" cy="12" r="5.4"></circle>
    <circle cx="12" cy="12" r="1.8" fill="currentColor" stroke="none"></circle>
  </svg>
);

/** 截屏：取景框内的相机 */
const ScreenshotIcon = () => (
  <svg
    width="18"
    height="18"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="1.9"
    strokeLinecap="round"
    strokeLinejoin="round"
  >
    <path d="M3 8.5V6a3 3 0 0 1 3-3h2.5"></path>
    <path d="M15.5 3H18a3 3 0 0 1 3 3v2.5"></path>
    <path d="M21 15.5V18a3 3 0 0 1-3 3h-2.5"></path>
    <path d="M8.5 21H6a3 3 0 0 1-3-3v-2.5"></path>
    <rect x="8" y="9" width="8" height="6" rx="1.6"></rect>
  </svg>
);

const HeartIcon = ({ filled }: { filled?: boolean }) => (
  <svg
    width="18"
    height="18"
    viewBox="0 0 24 24"
    fill={filled ? 'currentColor' : 'none'}
    stroke="currentColor"
    strokeWidth="2"
    strokeLinecap="round"
    strokeLinejoin="round"
  >
    <path d="M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 0 0-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 0 0 0-7.78z"></path>
  </svg>
);

/** 已隐藏：闭眼 */
const HiddenIcon = () => (
  <svg
    width="18"
    height="18"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="1.9"
    strokeLinecap="round"
    strokeLinejoin="round"
  >
    <path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94"></path>
    <path d="M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19"></path>
    <path d="M14.12 14.12a3 3 0 1 1-4.24-4.24"></path>
    <line x1="1" y1="1" x2="23" y2="23"></line>
  </svg>
);

/** 智能相簿：叠放的照片 */
const AlbumIcon = () => (
  <svg
    width="18"
    height="18"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="1.9"
    strokeLinecap="round"
    strokeLinejoin="round"
  >
    <rect x="3" y="7" width="14" height="12" rx="2"></rect>
    <path d="M7 7V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2h-2"></path>
  </svg>
);

/** 时光画廊：时钟 + 胶片，表达「沿时间线回顾记忆」 */
const TimelineIcon = () => (
  <svg
    width="18"
    height="18"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="1.9"
    strokeLinecap="round"
    strokeLinejoin="round"
  >
    <circle cx="12" cy="12" r="9"></circle>
    <polyline points="12 7 12 12 15.5 14"></polyline>
    <rect
      x="3.2"
      y="10.5"
      width="2.2"
      height="3"
      rx="0.6"
      fill="currentColor"
      stroke="none"
      opacity="0.55"
    ></rect>
    <rect
      x="18.6"
      y="10.5"
      width="2.2"
      height="3"
      rx="0.6"
      fill="currentColor"
      stroke="none"
      opacity="0.55"
    ></rect>
  </svg>
);

/** 人像：两个人物轮廓，表达「按人物聚照片」 */
const PeopleIcon = () => (
  <svg
    width="18"
    height="18"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="1.9"
    strokeLinecap="round"
    strokeLinejoin="round"
  >
    <circle cx="9" cy="8" r="3.2"></circle>
    <path d="M3.5 19c.6-3.2 2.8-5 5.5-5s4.9 1.8 5.5 5"></path>
    <circle cx="17" cy="9" r="2.4"></circle>
    <path d="M15 14.4c2.6-.5 5 1.2 5.6 4.2"></path>
  </svg>
);

/** 按地点：点阵销钉，与地图底图用同一种颗粒（K30） */
/** 相似照片检测：叠放的两张照片 */
const DuplicateIcon = () => (
  <svg
    width="18"
    height="18"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="1.8"
    strokeLinecap="round"
    strokeLinejoin="round"
  >
    <rect x="8" y="8" width="12" height="12" rx="2"></rect>
    <path d="M16 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h2"></path>
  </svg>
);

/** 「关于与更新」入口图标：细描边圆环 + i，与视图类图标同一线宽 */
const InfoIcon = () => (
  <svg
    width="18"
    height="18"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="1.8"
    strokeLinecap="round"
    strokeLinejoin="round"
  >
    <circle cx="12" cy="12" r="9"></circle>
    <line x1="12" y1="11" x2="12" y2="16.5"></line>
    <line x1="12" y1="7.6" x2="12.01" y2="7.6"></line>
  </svg>
);

/** 整页视图入口的右侧标记：不是计数，而是「会离开当前列表」 */
const ChevronRightIcon = () => (
  <svg
    width="14"
    height="14"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="2.2"
    strokeLinecap="round"
    strokeLinejoin="round"
  >
    <polyline points="9 5 16 12 9 19"></polyline>
  </svg>
);

/** 文件夹来源：常驻入口，重启后据此重建图库 */
const FolderIcon = () => (
  <svg
    width="13"
    height="13"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="2"
    strokeLinecap="round"
    strokeLinejoin="round"
  >
    <path d="M3 7a2 2 0 0 1 2-2h4l2 2.5h8a2 2 0 0 1 2 2V17a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7z"></path>
  </svg>
);

/** 单独添加的文件：来源聚合行 */
const FileIcon = () => (
  <svg
    width="13"
    height="13"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="2"
    strokeLinecap="round"
    strokeLinejoin="round"
  >
    <path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8l-5-5z"></path>
    <path d="M14 3v5h5"></path>
  </svg>
);

/** 来源不可用：小三角感叹号，只在需要提示时占位 */
const WarningIcon = () => (
  <svg
    width="12"
    height="12"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="2.2"
    strokeLinecap="round"
    strokeLinejoin="round"
  >
    <path d="M12 3.6 21 19.4H3L12 3.6z"></path>
    <path d="M12 10v4"></path>
    <path d="M12 17h.01"></path>
  </svg>
);

/** 移除来源：×（移除的是「记住的来源」，不是磁盘上的文件，所以不用垃圾桶） */
const RemoveSourceIcon = () => (
  <svg
    width="12"
    height="12"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="2.4"
    strokeLinecap="round"
    strokeLinejoin="round"
  >
    <path d="M6 6l12 12M18 6 6 18"></path>
  </svg>
);

const TrashIcon = () => (
  <svg
    width="13"
    height="13"
    fill="none"
    stroke="currentColor"
    viewBox="0 0 24 24"
    strokeWidth="2"
    strokeLinecap="round"
    strokeLinejoin="round"
  >
    <polyline points="3 6 5 6 21 6"></polyline>
    <path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"></path>
  </svg>
);

/** 标签：# 轮廓，与图库/相簿图标同宽对齐 */
const TagIcon = () => (
  <svg
    width="15"
    height="15"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="2"
    strokeLinecap="round"
    strokeLinejoin="round"
  >
    <line x1="4" y1="9" x2="20" y2="9"></line>
    <line x1="4" y1="15" x2="20" y2="15"></line>
    <line x1="10" y1="3" x2="8" y2="21"></line>
    <line x1="16" y1="3" x2="14" y2="21"></line>
  </svg>
);

/**
 * 快捷键：键盘轮廓。比一个「?」更直说它打开的是什么 ——
 * 「?」是「我不懂」的求助语义，而这里给的是操作说明。
 * 尺寸与其它导航行图标同为 18，行首才能对齐成一竖列。
 */
const KeyboardIcon = () => (
  <svg
    width="18"
    height="18"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="1.9"
    strokeLinecap="round"
    strokeLinejoin="round"
  >
    <rect x="2" y="5" width="20" height="14" rx="2.5"></rect>
    <path d="M6 9.5h.01M10 9.5h.01M14 9.5h.01M18 9.5h.01M6 13h.01M18 13h.01M9 16.5h6"></path>
  </svg>
);

const SunIcon = () => (
  <svg
    width="15"
    height="15"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="2"
    strokeLinecap="round"
    strokeLinejoin="round"
  >
    <circle cx="12" cy="12" r="5"></circle>
    <line x1="12" y1="1" x2="12" y2="3"></line>
    <line x1="12" y1="21" x2="12" y2="23"></line>
    <line x1="4.22" y1="4.22" x2="5.64" y2="5.64"></line>
    <line x1="18.36" y1="18.36" x2="19.78" y2="19.78"></line>
    <line x1="1" y1="12" x2="3" y2="12"></line>
    <line x1="21" y1="12" x2="23" y2="12"></line>
    <line x1="4.22" y1="19.78" x2="5.64" y2="18.36"></line>
    <line x1="18.36" y1="5.64" x2="19.78" y2="4.22"></line>
  </svg>
);

const MoonIcon = () => (
  <svg
    width="15"
    height="15"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="2"
    strokeLinecap="round"
    strokeLinejoin="round"
  >
    <path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"></path>
  </svg>
);

const MonitorIcon = () => (
  <svg
    width="15"
    height="15"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="2"
    strokeLinecap="round"
    strokeLinejoin="round"
  >
    <rect x="2" y="3" width="20" height="14" rx="2"></rect>
    <line x1="8" y1="21" x2="16" y2="21"></line>
    <line x1="12" y1="17" x2="12" y2="21"></line>
  </svg>
);

/**
 * 一行只有一套走法。全栏共用这三个片段拼行，
 * 保证「导航行 / 相簿行 / 最近打开行」只是同一件事的不同密度，而不是三种控件。
 */
const GROUP_CARD =
  'rounded-xl bg-[var(--bg-sidebar-group)] border border-[var(--border-subtle)] p-1.5';
const GROUP_DIVIDER = 'my-2 mx-1.5 border-t border-[var(--border-sidebar-divider)]';

const ROW_BASE =
  'group w-full flex items-center rounded-[9px] font-medium transition-all duration-150 outline-hidden focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[rgba(var(--accent-blue-rgb),0.55)]';
const ROW_STATE = (active: boolean, disabled?: boolean) =>
  active
    ? 'bg-[linear-gradient(135deg,var(--accent-blue),var(--accent-blue-deep))] text-[var(--accent-contrast)] shadow-[0_4px_14px_-4px_rgba(var(--accent-blue-rgb),0.45)] ring-1 ring-inset ring-[rgba(255,255,255,0.14)]'
    : disabled
      ? 'text-[var(--text-quaternary)] cursor-not-allowed'
      : 'text-[var(--text-secondary)] hover:bg-[var(--bg-sidebar-hover)] hover:shadow-[inset_0_0_0_1px_rgba(var(--accent-blue-rgb),0.12)] hover:text-[var(--text-primary)] active:bg-[var(--bg-glass-active)]';
/** 图标静止时只作「行首标尺」存在，不参与彩色叙事；悬停才给一点琥珀 */
const ROW_ICON = (active: boolean, dim?: boolean) =>
  `shrink-0 transition-colors duration-150 ${
    active
      ? 'text-[var(--accent-contrast)]'
      : dim
        ? 'text-[var(--text-quaternary)]'
        : 'text-[var(--text-tertiary)] group-hover:text-[var(--accent-cyan)]'
  }`;

interface NavRowProps {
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

const NavRow: React.FC<NavRowProps> = ({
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
      className={`${ROW_BASE} h-9 gap-2.5 px-2 text-[13px] ${ROW_STATE(!!active, disabled)}`}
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
      ) : (
        <Stat
          value={count}
          emphasis="micro"
          inheritColor
          className={`ml-auto shrink-0 transition-colors duration-150 ${
            active
              ? 'opacity-75'
              : isZero
                ? 'text-[var(--text-quaternary)]'
                : 'text-[var(--text-tertiary)] group-hover:text-[var(--text-secondary)]'
          }`}
        />
      )}
    </button>
  );
};

/** 分段标题：只做「这一段是什么」，提亮暖调锚点色以区分组内层级 */
const SectionLabel: React.FC<{
  children: React.ReactNode;
  action?: React.ReactNode;
  title?: string;
}> = ({ children, action, title }) => (
  <div className="flex items-center justify-between h-6 px-2 mb-1">
    <h2
      title={title}
      className="text-[11px] font-semibold tracking-[0.06em] text-[var(--text-group-heading)] transition-colors"
    >
      {children}
    </h2>
    {action}
  </div>
);

/**
 * 左栏：按用户任务分为「浏览 / 回顾 / 整理 / 帮助」四组，底部只留外观切换。
 *
 * 组织原则：
 * 1. 分组名回答「我能做什么」（浏览、回顾、整理、帮助），不回答「这是什么模块」
 *    （视图、应用、个人整理与来源）——后者是新用户建立心智模型的主要障碍。
 * 2. 顺序按使用频率：浏览（每天）→ 回顾（偶尔）→ 整理（偶尔）→ 帮助（很少）。
 * 3. 全栏只有「视图行」（去往整页视图，右端是箭头）与「筛选行」（留下并改变列表，
 *    右端是计数）两类行；相簿与文件夹来源沿用同一套行走法，只调密度不做新控件。
 * 4. 计数右对齐成等宽数字列；分隔线只出现在「内容类型改变」处，不再每段一条。
 * 5. 彩色与体量只留给当前选中行；底栏只留外观切换，其余入口全部回到导航分组里。
 * 6. 品牌标题落在导航区顶部而不是顶带：顶带只负责拖拽与红绿灯，
 *    不再用一个图标 + 两行文字去挤占 244px 里的第一屏。
 */
const Sidebar: React.FC<SidebarProps> = ({
  counts,
  activeCategory,
  mediaFilter,
  onSelectNav,
  albums,
  albumCounts,
  activeAlbumId,
  onSelectAlbum,
  onDeleteAlbum,
  onRenameAlbum,
  onRequestSaveAlbum,
  rankedTags,
  activeTags,
  onSelectTag,
  directorySources,
  fileSources,
  unavailableSourcePaths,
  onSelectDirectorySource,
  onRemoveDirectorySource,
  onSelectFileSources,
  onRemoveFileSources,
  onSelectTimeline,
  isTimelineActive,
  onSelectMap,
  isMapActive,
  onSelectPeople,
  isPeopleActive,
  onCheckDuplicates,
  onRequestReset,
  hasPhotos,
  onOpenShortcuts,
  onOpenAbout,
  isOpen,
  themeMode,
  onThemeModeChange,
}) => {
  /** 相簿内联重命名（v0.6.2 · K26）：编辑态只在侧栏，查重与落盘交给 hook */
  const [editingAlbumId, setEditingAlbumId] = useState<string | null>(null);
  const [editingName, setEditingName] = useState('');
  const [showAllTags, setShowAllTags] = useState(false);
  const albumInputRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (editingAlbumId) albumInputRef.current?.select();
  }, [editingAlbumId]);

  /**
   * 导航区的滚动位置：上下两端各需要一层渐隐。
   *
   * macOS 的滚动条默认不常驻，「整理」卡片被切掉一半时看起来像渲染出错。
   * 渐隐同时是「下面还有内容」的唯一提示 —— 这里不引入额外箭头或文字，
   * 只让被切开的边缘柔化，注意力才不会被吸走。
   */
  const navRef = useRef<HTMLElement>(null);
  const [navEdge, setNavEdge] = useState({ top: false, bottom: false });

  const syncNavEdge = useCallback(() => {
    const el = navRef.current;
    if (!el) return;
    const top = el.scrollTop > 2;
    const bottom = el.scrollTop + el.clientHeight < el.scrollHeight - 2;
    setNavEdge((prev) => (prev.top === top && prev.bottom === bottom ? prev : { top, bottom }));
  }, []);

  // 相簿 / 标签 / 来源增删会改变内容高度但不触发 scroll，渲染后同步一次兜住
  useLayoutEffect(() => {
    syncNavEdge();
  });

  // 滚动用 rAF 节流：一个滚轮手势会触发几十次事件，不节流等于每帧 setState
  useEffect(() => {
    const el = navRef.current;
    if (!el) return;
    let frame = 0;
    const onScroll = () => {
      if (frame) return;
      frame = requestAnimationFrame(() => {
        frame = 0;
        syncNavEdge();
      });
    };
    el.addEventListener('scroll', onScroll, { passive: true });
    window.addEventListener('resize', onScroll);
    return () => {
      el.removeEventListener('scroll', onScroll);
      window.removeEventListener('resize', onScroll);
      if (frame) cancelAnimationFrame(frame);
    };
  }, [syncNavEdge]);

  const startRename = (album: SmartAlbum) => {
    setEditingAlbumId(album.id);
    setEditingName(album.name);
  };
  const commitRename = (id: string) => {
    if (onRenameAlbum(id, editingName)) setEditingAlbumId(null);
  };

  /** 桌面端隐藏标题栏时左上角需为红绿灯留出 78px；Web 端无红绿灯，左齐更舒展 */
  const hasMacTrafficLights = isElectronRuntime();
  const visibleTags = showAllTags ? rankedTags : rankedTags.slice(0, 8);

  /** 单独文件来源：聚合成一行，计数与不可用数量都在这里算好 */
  const fileSourceCount = fileSources.length;
  const unavailableFileCount = fileSources.reduce(
    (count, source) => (unavailableSourcePaths.has(source.path) ? count + 1 : count),
    0
  );
  const filePreview = fileSources
    .slice(0, 3)
    .map((source) => source.path.split(/[\\/]/).filter(Boolean).pop() ?? source.path)
    .join('、');

  type NavItem = {
    id: string;
    label: string;
    category: string;
    filter: MediaFilter;
    count: number;
    icon: React.ReactNode;
  };

  // 「图库」：分类入口（所有照片 / 图片 / 收藏夹 / 已隐藏）
  const libraryItems: NavItem[] = [
    {
      id: 'all',
      label: '所有照片',
      category: 'all',
      filter: 'all',
      count: counts.all,
      icon: <PhotosIcon />,
    },
    {
      id: 'images',
      label: '图片',
      category: 'all',
      filter: 'image',
      count: counts.images,
      icon: <PhotoIcon />,
    },
    {
      id: 'favorites',
      label: '收藏夹',
      category: 'favorites',
      filter: 'all',
      count: counts.favorites,
      icon: <HeartIcon filled={activeCategory === 'favorites'} />,
    },
    {
      id: 'hidden',
      label: '已隐藏',
      category: 'hidden',
      filter: 'all',
      count: counts.hidden,
      icon: <HiddenIcon />,
    },
  ];

  // 「媒体类型」：仿 macOS 照片的智能分类，与「图库」共用同一套选中语义
  const mediaTypeItems: NavItem[] = [
    {
      id: 'videos',
      label: '视频',
      category: 'all',
      filter: 'video',
      count: counts.videos,
      icon: <VideoIcon />,
    },
    {
      id: 'selfies',
      label: '自拍',
      category: 'all',
      filter: 'selfie',
      count: counts.selfies,
      icon: <SelfieIcon />,
    },
    {
      id: 'livePhotos',
      label: '实况照片',
      category: 'all',
      filter: 'live',
      count: counts.livePhotos,
      icon: <LivePhotoIcon />,
    },
    {
      id: 'screenshots',
      label: '截屏',
      category: 'all',
      filter: 'screenshot',
      count: counts.screenshots,
      icon: <ScreenshotIcon />,
    },
  ];

  return (
    <aside
      inert={!isOpen}
      aria-hidden={!isOpen}
      className={`${isOpen ? 'w-[244px]' : 'w-0 border-0'} bg-[var(--bg-secondary)] backdrop-blur-xl border-r border-[var(--border-subtle)] h-full select-none transition-[width] duration-300 ease-entrance overflow-hidden shrink-0`}
    >
      {/* 抽屉式收展：内层锁定 244px 宽，收起时整块滑出而不挤压内部文字换行 */}
      <div
        className={`w-[244px] h-full flex flex-col transition-[opacity,transform] duration-200 ease-entrance ${isOpen ? 'opacity-100 translate-x-0 delay-75' : 'opacity-0 -translate-x-3'}`}
      >
        {/*
          顶带只留红绿灯与拖拽区。
          高度 / 材质 / 底线仍与右邻 Toolbar 对齐（40px + --shadow-toolbar），
          否则左上角会出现接缝台阶。品牌信息整体下移到导航区顶部，
          这里不再放图标与文字 —— 顶带里空着比塞一个「不承载操作的 logo」更安静。
        */}
        <div
          aria-hidden="true"
          className={`app-drag h-10 shrink-0 bg-[var(--bg-elevated)] backdrop-blur-xl border-b border-[var(--border-subtle)] shadow-[var(--shadow-toolbar)] ${
            hasMacTrafficLights ? 'pl-[78px]' : ''
          }`}
        />

        <div className="relative min-h-0 flex-1">
          <nav
            ref={navRef}
            className="h-full overflow-y-auto px-2.5 py-3 space-y-2.5 custom-scrollbar"
          >
            {/*
            品牌标题：从顶带下移到这里，成为内容区的第一行。
            只留名称 —— 副标题已收进「关于与更新」的概览区（见 aboutContent.subtitle），
            在 244px 宽的栏里每天重复一次定位说明，只是噪音。
          */}
            <div className="app-drag px-1.5">
              <h1 className="truncate text-[16px] font-semibold tracking-tight text-[var(--text-primary)]">
                时光画框
              </h1>
            </div>

            {/* 分组卡 · 浏览：图库与媒体类型同卡承载，以极细暖调分割线区隔 */}
            <section aria-label="浏览" className={GROUP_CARD}>
              <div>
                <SectionLabel title="按全部 / 收藏 / 隐藏浏览照片">图库</SectionLabel>
                <ul className="space-y-0.5">
                  {libraryItems.map((item) => (
                    <li key={item.id}>
                      <NavRow
                        icon={item.icon}
                        label={item.label}
                        count={item.count}
                        active={navItemActive(item, activeCategory, mediaFilter)}
                        onClick={() => onSelectNav(item.category, item.filter)}
                      />
                    </li>
                  ))}
                </ul>
              </div>

              <div aria-hidden="true" className={GROUP_DIVIDER} />

              <div>
                <SectionLabel title="只看某一类媒体">媒体类型</SectionLabel>
                <ul className="space-y-0.5">
                  {mediaTypeItems.map((item) => (
                    <li key={item.id}>
                      <NavRow
                        icon={item.icon}
                        label={item.label}
                        count={item.count}
                        active={navItemActive(item, activeCategory, mediaFilter)}
                        onClick={() => onSelectNav(item.category, item.filter)}
                      />
                    </li>
                  ))}
                </ul>
              </div>
            </section>

            {/* 分组卡 · 回顾：整页沉浸式入口，右端箭头表示会离开当前列表 */}
            <section aria-label="回顾" className={GROUP_CARD}>
              <SectionLabel title="按时间线、地图、人物或相似度重新查看照片">回顾</SectionLabel>
              <div className="space-y-0.5">
                <NavRow
                  icon={<TimelineIcon />}
                  label="时光画廊"
                  onClick={onSelectTimeline}
                  active={isTimelineActive}
                  chevron
                  title="按时间线沉浸式回顾全部记忆"
                />
                <NavRow
                  icon={<DotPinIcon />}
                  label="按地点"
                  onClick={onSelectMap}
                  active={isMapActive}
                  disabled={!hasPhotos}
                  chevron
                  title={hasPhotos ? '把带 GPS 的照片落到地图上，按拍摄地点浏览' : '导入照片后可用'}
                />
                <NavRow
                  icon={<PeopleIcon />}
                  label="人像"
                  onClick={onSelectPeople}
                  active={isPeopleActive}
                  disabled={!hasPhotos}
                  chevron
                  title={
                    hasPhotos ? '本地识别照片里的人物并按人物浏览；照片不会上传' : '导入照片后可用'
                  }
                />
                <NavRow
                  icon={<DuplicateIcon />}
                  label="相似照片"
                  onClick={onCheckDuplicates}
                  disabled={!hasPhotos}
                  chevron
                  title={hasPhotos ? '找出相似照片，逐组比对后清理' : '导入照片后可用'}
                />
              </div>
            </section>

            {/* 分组卡 · 整理：标签、相簿与文件夹来源，卡内以极细暖调分割线串联各子组 */}
            <section aria-label="整理" className={GROUP_CARD}>
              {/* 标签按使用频次排序，点击即筛（与筛选面板共用 filters.tags） */}
              {rankedTags.length > 0 && (
                <>
                  <div>
                    <SectionLabel title="按使用频次排列，点击即筛选">标签</SectionLabel>
                    <ul className="space-y-0.5">
                      {visibleTags.map((item) => {
                        const active = activeTags.includes(item.name);
                        return (
                          <li key={item.name}>
                            <button
                              type="button"
                              onClick={() => onSelectTag(item.name)}
                              aria-pressed={active}
                              title={`${item.count} 张照片使用；点击${active ? '取消筛选' : '按此标签筛选'}`}
                              className={`${ROW_BASE} h-8 gap-2.5 px-2 text-[12.5px] ${
                                active
                                  ? 'bg-[rgba(var(--accent-blue-rgb),0.15)] text-[var(--accent-blue)] ring-1 ring-inset ring-[rgba(var(--accent-blue-rgb),0.3)]'
                                  : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-sidebar-hover)] hover:shadow-[inset_0_0_0_1px_rgba(var(--accent-blue-rgb),0.12)] active:bg-[var(--bg-glass-active)]'
                              }`}
                            >
                              <span
                                className={`shrink-0 transition-colors duration-150 ${
                                  active
                                    ? 'text-[var(--accent-blue)]'
                                    : 'text-[var(--text-tertiary)] group-hover:text-[var(--accent-cyan)]'
                                }`}
                              >
                                <TagIcon />
                              </span>
                              <span className="truncate">{item.name}</span>
                              <Stat
                                value={item.count}
                                emphasis="micro"
                                inheritColor
                                className={`ml-auto shrink-0 ${
                                  active ? 'opacity-90' : 'text-[var(--text-tertiary)]'
                                }`}
                              />
                            </button>
                          </li>
                        );
                      })}
                    </ul>
                    {rankedTags.length > 8 && (
                      <button
                        type="button"
                        onClick={() => setShowAllTags((prev) => !prev)}
                        className="mt-1 px-2 py-1 text-xs font-medium text-[var(--text-tertiary)] hover:text-[var(--text-primary)] transition-colors"
                      >
                        {showAllTags ? '收起标签' : `展开全部 ${rankedTags.length} 个标签`}
                      </button>
                    )}
                  </div>
                  <div aria-hidden="true" className={GROUP_DIVIDER} />
                </>
              )}

              {/* 智能相簿 */}
              <div>
                <SectionLabel
                  title="按自己的规则把照片归组"
                  action={
                    <button
                      type="button"
                      onClick={onRequestSaveAlbum}
                      title="把当前筛选条件存为相簿"
                      aria-label="新建智能相簿"
                      className="flex items-center justify-center w-6 h-6 -mr-0.5 rounded-md text-[var(--text-tertiary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-sidebar-hover)] transition-colors duration-150"
                    >
                      <PlusIcon />
                    </button>
                  }
                >
                  智能相簿
                </SectionLabel>

                {albums.length === 0 ? (
                  <button
                    type="button"
                    onClick={onRequestSaveAlbum}
                    title="把当前筛选条件存为相簿，之后一键回到同样的筛选"
                    className="group/empty mt-0.5 w-full flex items-center gap-2.5 h-8 px-2 rounded-[9px] border border-dashed border-[var(--border-default)] text-xs text-[var(--text-tertiary)] hover:border-[rgba(var(--accent-blue-rgb),0.3)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-sidebar-hover)] transition-colors duration-150"
                  >
                    <span className="shrink-0 flex items-center justify-center w-[18px] transition-colors duration-150 group-hover/empty:text-[var(--accent-cyan)]">
                      <PlusIcon />
                    </span>
                    <span className="truncate">把当前筛选存为相簿</span>
                  </button>
                ) : (
                  <ul className="space-y-0.5">
                    {albums.map((album) => {
                      const active = activeAlbumId === album.id;
                      const count = albumCounts[album.id] ?? 0;
                      const editing = editingAlbumId === album.id;
                      return (
                        <li key={album.id} className="group/album relative">
                          {editing ? (
                            <input
                              ref={albumInputRef}
                              type="text"
                              value={editingName}
                              onChange={(e) => setEditingName(e.target.value)}
                              onKeyDown={(e) => {
                                if (e.key === 'Enter') {
                                  e.preventDefault();
                                  commitRename(album.id);
                                } else if (e.key === 'Escape') {
                                  e.preventDefault();
                                  setEditingAlbumId(null);
                                }
                              }}
                              // 失焦视为放弃，不自动提交：避免 Esc 取消后 blur 又把旧名字写回去
                              onBlur={() => setEditingAlbumId(null)}
                              title="Enter 保存 · Esc 取消"
                              aria-label={`重命名相簿 ${album.name}`}
                              className="w-full h-8 px-2 rounded-[9px] bg-[var(--bg-input)] border border-[var(--accent-blue)] text-[12.5px] text-[var(--text-primary)] outline-hidden"
                            />
                          ) : (
                            <button
                              type="button"
                              onClick={() => onSelectAlbum(album)}
                              aria-current={active ? 'page' : undefined}
                              title={album.name}
                              className={`${ROW_BASE} h-8 gap-2.5 px-2 group-hover/album:pr-14 group-focus-within/album:pr-14 text-[12.5px] ${ROW_STATE(active)}`}
                            >
                              <span className={ROW_ICON(active)}>
                                <AlbumIcon />
                              </span>
                              <span className="truncate">{album.name}</span>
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
                          {!editing && (
                            <div className="absolute right-1 top-1/2 -translate-y-1/2 flex items-center gap-0.5 opacity-0 pointer-events-none group-hover/album:opacity-100 group-hover/album:pointer-events-auto group-focus-within/album:opacity-100 group-focus-within/album:pointer-events-auto transition-opacity duration-150">
                              <button
                                type="button"
                                onClick={() => startRename(album)}
                                title={`重命名相簿「${album.name}」`}
                                aria-label={`重命名相簿 ${album.name}`}
                                className={`flex items-center justify-center w-6 h-6 rounded-md transition-colors duration-150 ${
                                  active
                                    ? 'text-[var(--accent-contrast)] opacity-80 hover:opacity-100 hover:bg-[var(--accent-contrast-soft)]'
                                    : 'text-[var(--text-tertiary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-glass-hover)]'
                                }`}
                              >
                                <svg
                                  className="w-3.5 h-3.5"
                                  fill="none"
                                  stroke="currentColor"
                                  viewBox="0 0 24 24"
                                  strokeWidth="2"
                                  strokeLinecap="round"
                                  strokeLinejoin="round"
                                >
                                  <path d="M11 4H4a2 2 0 00-2 2v14a2 2 0 002 2h14a2 2 0 002-2v-7" />
                                  <path d="M18.5 2.5a2.121 2.121 0 013 3L12 15l-4 1 1-4 9.5-9.5z" />
                                </svg>
                              </button>
                              <button
                                type="button"
                                onClick={() => onDeleteAlbum(album.id)}
                                title={`删除相簿「${album.name}」`}
                                aria-label={`删除相簿 ${album.name}`}
                                className={`flex items-center justify-center w-6 h-6 rounded-md transition-colors duration-150 ${
                                  active
                                    ? 'text-[var(--accent-contrast)] opacity-80 hover:opacity-100 hover:bg-[var(--accent-contrast-soft)]'
                                    : 'text-[var(--accent-pink)] hover:bg-[rgba(var(--accent-pink-rgb),0.14)]'
                                }`}
                              >
                                <TrashIcon />
                              </button>
                            </div>
                          )}
                        </li>
                      );
                    })}
                  </ul>
                )}
              </div>

              <div aria-hidden="true" className={GROUP_DIVIDER} />

              {/* 文件夹：常驻来源（N8） */}
              <div>
                <SectionLabel title="打开或拖入的文件夹，重启后可一键恢复">文件夹</SectionLabel>
                {directorySources.length === 0 && fileSourceCount === 0 ? (
                  <p className="px-2 pt-0.5 text-xs leading-relaxed text-[var(--text-tertiary)]">
                    打开或拖入文件夹后会记在这里，重启后可一键恢复。
                  </p>
                ) : (
                  <ul className="space-y-0.5">
                    {directorySources.map((source) => {
                      const unavailable = unavailableSourcePaths.has(source.path);
                      const name = source.path.split(/[\\/]/).filter(Boolean).pop() ?? source.path;
                      return (
                        <li key={source.path} className="group/source relative">
                          <button
                            type="button"
                            onClick={() => onSelectDirectorySource(source.path)}
                            title={
                              unavailable
                                ? `不可用：文件夹不存在或所在磁盘未挂载\n${source.path}\n（可点右侧 ✕ 移除来源）`
                                : source.path
                            }
                            className={`${ROW_BASE} h-8 gap-2.5 px-2 group-hover/source:pr-8 group-focus-within/source:pr-8 text-left text-[12.5px] ${
                              unavailable
                                ? 'text-[var(--accent-orange)] hover:bg-[rgba(var(--accent-orange-rgb),0.12)]'
                                : 'text-[var(--text-secondary)] hover:bg-[var(--bg-sidebar-hover)] hover:shadow-[inset_0_0_0_1px_rgba(var(--accent-blue-rgb),0.12)] hover:text-[var(--text-primary)] active:bg-[var(--bg-glass-active)]'
                            }`}
                          >
                            <span
                              className={`shrink-0 ${unavailable ? 'text-[var(--accent-orange)]' : 'text-[var(--text-tertiary)] group-hover:text-[var(--accent-cyan)]'} transition-colors duration-150`}
                            >
                              <FolderIcon />
                            </span>
                            <span className="truncate">{name}</span>
                            {unavailable && (
                              <span className="ml-auto shrink-0 text-[var(--accent-orange)] transition-opacity duration-150 group-hover/source:opacity-0 group-focus-within/source:opacity-0">
                                <WarningIcon />
                              </span>
                            )}
                          </button>
                          <button
                            type="button"
                            onClick={() => onRemoveDirectorySource(source.path)}
                            title={`移除来源「${name}」（磁盘文件不会被删除）`}
                            aria-label={`移除来源 ${name}`}
                            className="absolute right-1 top-1/2 -translate-y-1/2 flex items-center justify-center w-6 h-6 rounded-md opacity-0 pointer-events-none group-hover/source:opacity-100 group-hover/source:pointer-events-auto group-focus-within/source:opacity-100 group-focus-within/source:pointer-events-auto focus-visible:opacity-100 focus-visible:pointer-events-auto text-[var(--text-tertiary)] hover:text-[var(--accent-pink)] hover:bg-[var(--bg-glass-hover)] transition-opacity duration-150"
                          >
                            <RemoveSourceIcon />
                          </button>
                        </li>
                      );
                    })}

                    {/* 单独添加的文件没有目录可聚合，收成一行；点击把所有文件来源补进列表 */}
                    {fileSourceCount > 0 && (
                      <li className="group/source relative">
                        <button
                          type="button"
                          onClick={onSelectFileSources}
                          title={`${fileSourceCount} 个单独添加的文件：${filePreview}${
                            fileSourceCount > 3 ? ' 等' : ''
                          }${unavailableFileCount > 0 ? `\n其中 ${unavailableFileCount} 个已不可用` : ''}\n点击再次补进列表`}
                          className={`${ROW_BASE} h-8 gap-2.5 px-2 group-hover/source:pr-8 group-focus-within/source:pr-8 text-left text-[12.5px] ${
                            unavailableFileCount > 0
                              ? 'text-[var(--accent-orange)] hover:bg-[rgba(var(--accent-orange-rgb),0.12)]'
                              : 'text-[var(--text-secondary)] hover:bg-[var(--bg-sidebar-hover)] hover:shadow-[inset_0_0_0_1px_rgba(var(--accent-blue-rgb),0.12)] hover:text-[var(--text-primary)] active:bg-[var(--bg-glass-active)]'
                          }`}
                        >
                          <span
                            className={`shrink-0 ${unavailableFileCount > 0 ? 'text-[var(--accent-orange)]' : 'text-[var(--text-tertiary)] group-hover:text-[var(--accent-cyan)]'} transition-colors duration-150`}
                          >
                            <FileIcon />
                          </span>
                          <span className="truncate">单独添加的文件</span>
                          <span className="ml-auto shrink-0 transition-opacity duration-150 group-hover/source:opacity-0 group-focus-within/source:opacity-0">
                            {unavailableFileCount > 0 ? (
                              <WarningIcon />
                            ) : (
                              <Stat
                                value={fileSourceCount}
                                emphasis="micro"
                                inheritColor
                                className="text-[var(--text-tertiary)]"
                              />
                            )}
                          </span>
                        </button>
                        <button
                          type="button"
                          onClick={onRemoveFileSources}
                          title="移除全部单独添加的文件来源（磁盘文件不会被删除）"
                          aria-label="移除单独添加的文件来源"
                          className="absolute right-1 top-1/2 -translate-y-1/2 flex items-center justify-center w-6 h-6 rounded-md opacity-0 pointer-events-none group-hover/source:opacity-100 group-hover/source:pointer-events-auto group-focus-within/source:opacity-100 group-focus-within/source:pointer-events-auto focus-visible:opacity-100 focus-visible:pointer-events-auto text-[var(--text-tertiary)] hover:text-[var(--accent-pink)] hover:bg-[var(--bg-glass-hover)] transition-opacity duration-150"
                        >
                          <RemoveSourceIcon />
                        </button>
                      </li>
                    )}
                  </ul>
                )}

                <div aria-hidden="true" className={GROUP_DIVIDER} />

                {/*
                清空列表：从底部纯图标带移到这里。
                它清的正是「列表 + 记住的来源」（N8 语义），与上面几行同属
                「重新开始」的语义域；带文字不靠猜，悬停才转粉，
                点击仍走 App 的二次确认，磁盘文件不受影响。
              */}
                <button
                  type="button"
                  onClick={onRequestReset}
                  disabled={!hasPhotos}
                  title={
                    hasPhotos
                      ? '清空列表中的全部照片并重置筛选与缓存；磁盘上的原文件不会被删除'
                      : '列表为空'
                  }
                  className={`${ROW_BASE} h-8 gap-2.5 px-2 text-[12.5px] ${
                    hasPhotos
                      ? 'text-[var(--text-secondary)] hover:bg-[rgba(var(--accent-pink-rgb),0.1)] hover:text-[var(--accent-pink)]'
                      : 'text-[var(--text-quaternary)] cursor-not-allowed'
                  }`}
                >
                  <span
                    className={`shrink-0 transition-colors duration-150 ${
                      hasPhotos
                        ? 'text-[var(--text-tertiary)] group-hover:text-[var(--accent-pink)]'
                        : 'text-[var(--text-quaternary)]'
                    }`}
                  >
                    <RefreshIcon size={13} strokeWidth={2} />
                  </span>
                  <span className="truncate">清空列表</span>
                  {hasPhotos && (
                    <Stat
                      value={counts.all}
                      emphasis="micro"
                      inheritColor
                      className="ml-auto shrink-0 text-[var(--text-quaternary)] transition-colors duration-150 group-hover:text-[var(--accent-pink)]"
                    />
                  )}
                </button>
              </div>
            </section>
            {/*
            分组卡 · 帮助：应用自身的信息入口，与照片内容无关。
            快捷键总览从底部图标带收进这里 —— 「怎么用这个应用」和
            「这个应用是什么」本就该在同一组里，而不是一个在底栏一个在帮助。
            常用的放在前面：快捷键比版本更新更常被打开。
          */}
            <section aria-label="帮助" className={GROUP_CARD}>
              <SectionLabel title="快捷键、功能介绍与版本更新">帮助</SectionLabel>
              <div className="space-y-0.5">
                <NavRow
                  icon={<KeyboardIcon />}
                  label="键盘快捷键"
                  onClick={onOpenShortcuts}
                  chevron
                  title="查看全部快捷键分组；也可以随时按 ? 唤出"
                />
                <NavRow
                  icon={<InfoIcon />}
                  label="关于与更新"
                  onClick={onOpenAbout}
                  chevron
                  title="主要功能、特色、操作技巧、迭代计划、更新记录与版本检查"
                />
              </div>
            </section>
          </nav>

          {/* 滚动渐隐：只让「被切开的边缘」柔化，不拦截指针、不遮挡内容 */}
          <div
            aria-hidden="true"
            className={`pointer-events-none absolute inset-x-0 top-0 h-7 bg-gradient-to-b from-[var(--bg-secondary)] to-transparent transition-opacity duration-200 ${
              navEdge.top ? 'opacity-100' : 'opacity-0'
            }`}
          />
          <div
            aria-hidden="true"
            className={`pointer-events-none absolute inset-x-0 bottom-0 h-7 bg-gradient-to-t from-[var(--bg-secondary)] to-transparent transition-opacity duration-200 ${
              navEdge.bottom ? 'opacity-100' : 'opacity-0'
            }`}
          />
        </div>

        {/*
          底部只剩外观切换。
          快捷键归「帮助」，清空列表归「整理 · 文件夹」—— 底栏不再承载任何操作，
          只留一个不作用于当前视图的显示偏好：这是唯一放在拇指区也不会出错的东西。
          三段拉满整宽，成为一条分段控件；不再配文字标签 —— 太阳 / 月亮 / 显示器
          三个图形本身就是这套语言里最不需要解释的一组。
        */}
        <div className="shrink-0 border-t border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-3 py-2.5 backdrop-blur-sm">
          <div
            role="radiogroup"
            aria-label="外观模式"
            className="relative flex items-center gap-0.5 p-0.5 rounded-[10px] bg-[var(--bg-input)] border border-[var(--border-subtle)]"
          >
            {/* 与顶栏视图切换同一套滑轨：三个档位始终只有一个琥珀底，切换是「滑过去」而不是两次淡入 */}
            <span
              aria-hidden="true"
              className={`pointer-events-none absolute top-0.5 bottom-0.5 left-0.5 w-[calc((100%-8px)/3)] rounded-lg bg-[rgba(var(--accent-blue-rgb),0.15)] ring-1 ring-inset ring-[rgba(var(--accent-blue-rgb),0.32)] transition-transform duration-300 ease-spring ${
                themeMode === 'dark'
                  ? 'translate-x-[calc(200%+4px)]'
                  : themeMode === 'light'
                    ? 'translate-x-[calc(100%+2px)]'
                    : 'translate-x-0'
              }`}
            />
            {(
              [
                { id: 'system', fullLabel: '跟随系统', icon: <MonitorIcon /> },
                { id: 'light', fullLabel: '明亮', icon: <SunIcon /> },
                { id: 'dark', fullLabel: '暗黑', icon: <MoonIcon /> },
              ] as const
            ).map((option) => {
              const active = themeMode === option.id;
              return (
                <button
                  key={option.id}
                  type="button"
                  role="radio"
                  aria-checked={active}
                  aria-label={`外观：${option.fullLabel}`}
                  title={
                    active
                      ? `当前为${option.fullLabel}模式`
                      : option.id === 'system'
                        ? '跟随系统深色 / 浅色偏好'
                        : `切换到${option.fullLabel}模式`
                  }
                  onClick={() => {
                    if (!active) onThemeModeChange(option.id);
                  }}
                  className={`relative z-10 flex flex-1 items-center justify-center h-7 rounded-lg border border-transparent transition-[color,background-color,transform] duration-150 active:scale-[0.96] ${
                    active
                      ? 'text-[var(--accent-blue)]'
                      : 'text-[var(--text-tertiary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-glass-hover)] active:bg-[var(--bg-glass-active)]'
                  }`}
                >
                  {option.icon}
                </button>
              );
            })}
          </div>
        </div>
      </div>
    </aside>
  );
};

// 侧栏内容随图库计数 / 相簿变化，但与「选中项、QuickLook、右键菜单」等高频状态无关。
// 用 memo 包一层：只要父级传入的回调保持稳定引用，点选照片时就不会白重渲染整栏。
export default React.memo(Sidebar);
