import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { LibraryLocation, LibrarySource, ManualAlbum, MediaFilter, SmartAlbum } from '@/types';
import { CullIcon, PlusIcon, RefreshIcon } from '@/components/icons';
import UpdatePill, { type UpdatePillState } from '@/components/common/UpdatePill';
import { DotPinIcon } from '@/components/common/DotField';
import { Stat } from '@/components/common/Stat';
import { navItemActive } from '@/lib/filter/viewContext';
import { hasLocation } from '@/lib/filter/location';
import type { FolderTreeSource } from '@/lib/filter/folderTree';
import { isElectronRuntime } from '@/lib/platform/runtime';
import type { RankedTag } from '@/lib/tags/tagOperations';
import FolderTree from './FolderTree';
import {
  AlbumIcon,
  ChevronRightIcon,
  RemoveSourceIcon,
  DuplicateIcon,
  FileIcon,
  HeartIcon,
  LivePhotoIcon,
  PeopleIcon,
  PhotosIcon,
  SettingsIcon,
  ScreenshotIcon,
  SelfieIcon,
  TagIcon,
  TimelineIcon,
  TrashIcon,
  VideoIcon,
  WarningIcon,
} from './sidebarIcons';

interface SidebarProps {
  /** 统一导入：图片 / 视频文件与文件夹都能批量选择（顶部主按钮） */
  onImport: () => void;
  counts: {
    all: number;
    images: number;
    videos: number;
    favorites: number;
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
  /** 手动相簿（F1）：成员集合，与智能相簿并列 */
  manualAlbums: ManualAlbum[];
  /** 每本手动相簿在当前图库里的可见张数 */
  manualAlbumCounts: Record<string, number>;
  /** 当前打开的手动相簿 */
  activeManualAlbumId: string | null;
  onSelectManualAlbum: (album: ManualAlbum) => void;
  /** 新建空相簿（打开命名弹窗） */
  onRequestCreateManualAlbum: () => void;
  /** 重命名手动相簿；返回 false 表示重名 / 无效 */
  onRenameManualAlbum: (id: string, name: string) => boolean;
  /** 删除手动相簿（App 侧二次确认 + 可撤销） */
  onDeleteManualAlbum: (id: string) => void;
  /** 在侧栏里上移 / 下移，改变相簿排序 */
  onMoveManualAlbum: (id: string, offset: -1 | 1) => void;
  /** 打开标签管理（重命名 / 合并 / 删除） */
  onOpenTagManager: () => void;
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
  /** 文件夹树（来源为根、子目录带计数）：与 directorySources 同源，但多了层级与计数 */
  folderTree: FolderTreeSource[];
  /** 当前位置（来源 / 文件夹）：树的高亮来源 */
  location: LibraryLocation;
  /** 点树节点收窄范围；`folderPath` 为 null 表示点的是来源根 */
  onSelectFolder: (sourcePath: string, folderPath: string | null) => void;
  /** 单独添加的文件来源：聚合成一行，点击原地补进列表 */
  fileSources: LibrarySource[];
  /** 当前不可用的来源路径（不存在 / 卷未挂载），单独标注而不是静默丢弃 */
  unavailableSourcePaths: Set<string>;
  /** 重新扫描来源：点击行改成「定位」之后，重扫需要独立出口 */
  onRescanDirectorySource: (path: string) => void;
  onRemoveDirectorySource: (path: string) => void;
  /** 把照片拖到树节点上：移动进该目录（与「移动到文件夹…」同一套落盘逻辑） */
  onDropFilesToFolder: (filePaths: string[], targetDir: string) => void;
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
  /** 进入挑片：逐张过当前视图，F 收藏 / X 标记待删 */
  onStartCulling: () => void;
  /** 请求清空照片列表：破坏性操作，由 App 统一弹二次确认。入口在「整理 · 文件夹」末尾 */
  onRequestReset: () => void;
  /** 库中是否有内容：决定「相似照片 / 清空照片列表」是否可用 */
  hasPhotos: boolean;
  /** 打开设置模块（通用 / 外观 / 快捷键 / 关于），从底栏进入 */
  onOpenSettings: () => void;
  /** 更新入口：仅在检查到新版本 / 下载中 / 已就绪时出现 */
  updatePill?: UpdatePillState;
  isOpen: boolean;
  /** 侧栏宽度（220–300，可拖拽右缘调整） */
  width: number;
  onWidthChange: (width: number) => void;
}

/**
 * 一行只有一套走法。全栏共用这三个片段拼行，
 * 保证「导航行 / 相簿行 / 最近打开行」只是同一件事的不同密度，而不是三种控件。
 */
const GROUP_CARD = 'rounded-lg bg-[var(--bg-sidebar-group)] p-1';
const GROUP_DIVIDER = 'my-1.5 mx-1 border-t border-[var(--border-sidebar-divider)]';

const ROW_BASE =
  'group w-full flex items-center rounded-sm font-medium transition-all duration-150 outline-hidden focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[rgba(var(--accent-blue-rgb),0.55)]';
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
const IconMini: React.FC<{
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
const SectionLabel: React.FC<{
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
const DisclosureLabel: React.FC<{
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
 * 左栏：按用户任务分为「位置 / 照片 / 视图 / 整理」四组，底部只留设置。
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
 * 7. 导入收在顶带右端的「更新」槽位之后，只占一个图标位：常驻可达，
 *    又不把 244px 的第一屏让给一个大按钮。
 */
/** macOS 风格的「添加」：文件夹 + 加号（文件与文件夹共用一个导入入口） */
const FolderPlusIcon = () => (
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

const Sidebar: React.FC<SidebarProps> = ({
  onImport,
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
  manualAlbums,
  manualAlbumCounts,
  activeManualAlbumId,
  onSelectManualAlbum,
  onRequestCreateManualAlbum,
  onRenameManualAlbum,
  onDeleteManualAlbum,
  onMoveManualAlbum,
  onOpenTagManager,
  rankedTags,
  activeTags,
  onSelectTag,
  directorySources,
  fileSources,
  folderTree,
  location,
  onSelectFolder,
  unavailableSourcePaths,
  onRescanDirectorySource,
  onRemoveDirectorySource,
  onDropFilesToFolder,
  onSelectFileSources,
  onRemoveFileSources,
  onSelectTimeline,
  isTimelineActive,
  onSelectMap,
  isMapActive,
  onSelectPeople,
  isPeopleActive,
  onCheckDuplicates,
  onStartCulling,
  onRequestReset,
  hasPhotos,
  onOpenSettings,
  updatePill,
  isOpen,
  width,
  onWidthChange,
}) => {
  /** 拖拽中关闭宽度过渡，否则指针跟手、边界却在 300ms 后才追上 */
  const [isResizing, setIsResizing] = useState(false);

  const beginResize = useCallback(
    (event: React.PointerEvent<HTMLDivElement>) => {
      if (!isOpen) return;
      event.preventDefault();
      const startX = event.clientX;
      const startWidth = width;
      setIsResizing(true);
      document.body.style.cursor = 'col-resize';
      document.body.style.userSelect = 'none';

      const onMove = (moveEvent: PointerEvent) => {
        onWidthChange(Math.min(300, Math.max(220, startWidth + (moveEvent.clientX - startX))));
      };
      const onUp = () => {
        setIsResizing(false);
        document.body.style.cursor = '';
        document.body.style.userSelect = '';
        window.removeEventListener('pointermove', onMove);
        window.removeEventListener('pointerup', onUp);
      };
      window.addEventListener('pointermove', onMove);
      window.addEventListener('pointerup', onUp, { once: true });
    },
    [isOpen, width, onWidthChange]
  );

  const resizeByKeyboard = useCallback(
    (event: React.KeyboardEvent<HTMLDivElement>) => {
      if (event.key === 'ArrowLeft') {
        event.preventDefault();
        onWidthChange(Math.max(220, width - 8));
      } else if (event.key === 'ArrowRight') {
        event.preventDefault();
        onWidthChange(Math.min(300, width + 8));
      } else if (event.key === 'Home') {
        event.preventDefault();
        onWidthChange(244);
      }
    },
    [width, onWidthChange]
  );
  /** 相簿内联重命名（v0.6.2 · K26）：编辑态只在侧栏，查重与落盘交给 hook */
  const [editingAlbumId, setEditingAlbumId] = useState<string | null>(null);
  const [editingName, setEditingName] = useState('');
  const [showAllTags, setShowAllTags] = useState(false);
  /** 智能分类默认收起：自拍 / 实况 / 截屏是本地启发式，不该常驻四行 */
  const [isSmartOpen, setIsSmartOpen] = useState(false);
  /** 标签与相簿默认收起：它们是「归档」动作，先让侧栏回答「现在能做什么」 */
  const [isCollectionsOpen, setIsCollectionsOpen] = useState(
    activeTags.length > 0 || !!activeAlbumId || !!activeManualAlbumId
  );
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
  /** 手动相簿走同一套内联编辑态；两边的 id 前缀不同（manual- / album-），不会互相误伤 */
  const startManualRename = (album: ManualAlbum) => {
    setEditingAlbumId(album.id);
    setEditingName(album.name);
  };
  const commitManualRename = (id: string) => {
    if (onRenameManualAlbum(id, editingName)) setEditingAlbumId(null);
  };

  /** 桌面端隐藏标题栏时左上角需为红绿灯留出 78px；Web 端无红绿灯，左齐更舒展 */
  const hasMacTrafficLights = isElectronRuntime();
  /** 位置生效时「所有照片」不再高亮（它此刻名不副实），见 viewContext.navItemActive */
  const isLocationActive = hasLocation(location);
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

  // 「照片」：三个入口回答「我现在要看哪一类照片」。
  // 「图片」与「所有照片」几乎等价，不再单列；智能分类（自拍 / 实况 / 截屏）
  // 是本地启发式，折进一行可展开的「智能分类」，不再与主入口抢四行。
  const photoItems: NavItem[] = [
    {
      id: 'all',
      label: '所有照片',
      category: 'all',
      filter: 'all',
      count: counts.all,
      icon: <PhotosIcon />,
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
      id: 'videos',
      label: '视频',
      category: 'all',
      filter: 'video',
      count: counts.videos,
      icon: <VideoIcon />,
    },
  ];

  const smartItems: NavItem[] = [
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

  const smartActive = smartItems.some((item) =>
    navItemActive(item, activeCategory, mediaFilter, isLocationActive)
  );
  const hasSmartItems = smartActive || smartItems.some((item) => item.count > 0);

  // 通过筛选面板选中某个智能分类时自动展开，避免「已经筛了却看不见」。
  // 用户仍可手动收起；只有 active 变化才会再次展开。
  useEffect(() => {
    if (smartActive) setIsSmartOpen(true);
  }, [smartActive]);

  // 标签 / 相簿被命中时自动展开；否则保持收起，侧栏先回答「现在能做什么」。
  useEffect(() => {
    if (activeTags.length > 0 || activeAlbumId || activeManualAlbumId) setIsCollectionsOpen(true);
  }, [activeTags.length, activeAlbumId, activeManualAlbumId]);

  return (
    <aside
      inert={!isOpen}
      aria-hidden={!isOpen}
      style={{ width: isOpen ? width : 0 }}
      className={`${isOpen ? '' : 'border-0'} sidebar-glass isolate relative border-r border-[var(--border-subtle)] h-full select-none ${isResizing ? '' : 'transition-[width] duration-300 ease-entrance'} overflow-hidden shrink-0`}
    >
      {/*
        玻璃底光层：只在本栏内部、垫在所有内容之下（-z-10 配合 isolate）。
        它给「磨砂」一个可被看的理由 —— 没有它，半透明底只是在纸面上变浅一点，
        看不出玻璃；有了它，光像从玻璃后面透出来，卡片与文字才有层级。
      */}
      <div aria-hidden="true" className="sidebar-aura -z-10" />

      {/* 抽屉式收展：内层锁定 244px 宽，收起时整块滑出而不挤压内部文字换行 */}
      {/* 抽屉式收展：内层锁定当前宽度，收起时整块滑出而不挤压内部文字换行 */}
      <div
        style={{ width }}
        className={`h-full flex flex-col transition-[opacity,transform] duration-200 ease-entrance ${isOpen ? 'opacity-100 translate-x-0 delay-75' : 'opacity-0 -translate-x-3'}`}
      >
        {/*
          顶带只留红绿灯、拖拽区与右端两个常驻位（更新 / 导入）。
          磨砂玻璃栏不再给顶带铺实色与底线：整栏要从头到尾是一块连续的玻璃，
          顶带一旦有自己的底色和横线，玻璃在 40px 处就被「截断」成两段。
          高度仍与右邻 Toolbar 对齐（40px），红绿灯才不会错位。
        */}
        <div
          className={`app-drag flex h-10 shrink-0 items-center justify-end gap-2 pr-3 ${
            hasMacTrafficLights ? 'pl-[78px]' : ''
          }`}
        >
          {updatePill && <UpdatePill {...updatePill} />}
          {/* 导入图标：更新槽位（隐藏时不占位）右边常驻，裸图标 + title，
              与工具按钮同一档视觉重量，不与顶栏那套按钮重复。 */}
          <button
            type="button"
            onClick={onImport}
            title="添加图片、视频或文件夹（可批量多选）"
            aria-label="导入图片或文件夹"
            className="app-no-drag flex h-8 w-8 shrink-0 items-center justify-center rounded-md text-[var(--text-secondary)] transition-[color,background-color,transform] duration-200 hover:bg-[var(--bg-glass-hover)] hover:text-[var(--text-primary)] active:scale-[0.97] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[rgba(var(--accent-blue-rgb),0.45)]"
          >
            <FolderPlusIcon />
          </button>
        </div>

        <div className="relative min-h-0 flex-1">
          <nav
            ref={navRef}
            className="h-full overflow-y-auto px-2.5 py-2 space-y-2 custom-scrollbar"
          >
            {/*
            品牌标题：从顶带下移到这里，成为内容区的第一行。
            只留名称 —— 副标题已收进「关于与更新」的概览区（见 aboutContent.subtitle），
            在 244px 宽的栏里每天重复一次定位说明，只是噪音。
          */}
            <div className="app-drag px-1.5">
              <h1 className="w-fit truncate text-title font-semibold tracking-tight bg-gradient-to-r from-[var(--accent-yellow)] via-[var(--accent-blue)] to-[var(--accent-purple)] bg-clip-text text-transparent">
                显影
              </h1>
            </div>

            {/* 分组卡 · 位置：文件夹是这套工作台的骨架。
                产品不建影子库，所以「我在哪个真实目录」应先于「我要什么分类」；
                树只展开当前层级，深度浏览交给 Finder。 */}
            <section aria-label="位置" className={GROUP_CARD}>
              <SectionLabel title="打开或拖入的文件夹；点文件夹收窄范围，箭头展开子目录">
                位置
              </SectionLabel>
              {directorySources.length === 0 && fileSourceCount === 0 ? (
                <p className="px-2 pt-0.5 text-caption leading-relaxed text-[var(--text-secondary)]">
                  打开或拖入文件夹，会记在这里。
                </p>
              ) : (
                <div className="max-h-[42vh] overflow-y-auto overscroll-contain pr-0.5">
                  {folderTree.length > 0 && (
                    <FolderTree
                      tree={folderTree}
                      location={location}
                      onSelect={onSelectFolder}
                      onRescan={onRescanDirectorySource}
                      onRemove={onRemoveDirectorySource}
                      onDropFiles={onDropFilesToFolder}
                    />
                  )}
                  {fileSourceCount > 0 && (
                    <ul className="space-y-0.5">
                      {/* 单独添加的文件没有目录可聚合，收成一行；点击把所有文件来源补进列表 */}
                      <li className="group/source relative">
                        <button
                          type="button"
                          onClick={onSelectFileSources}
                          title={`${fileSourceCount} 个单独添加的文件：${filePreview}${
                            fileSourceCount > 3 ? ' 等' : ''
                          }${unavailableFileCount > 0 ? `\n其中 ${unavailableFileCount} 个已不可用` : ''}\n点击再次补进列表`}
                          className={`${ROW_BASE} h-8 gap-2.5 px-2 group-hover/source:pr-8 group-focus-within/source:pr-8 text-left text-caption ${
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
                    </ul>
                  )}
                </div>
              )}
            </section>

            {/* 分组卡 · 照片：只看哪一类。智能分类折成一行，默认收起。 */}
            <section aria-label="照片" className={GROUP_CARD}>
              <SectionLabel title="按全部、收藏或媒体类型浏览照片">照片</SectionLabel>
              <ul className="space-y-0.5">
                {photoItems.map((item) => (
                  <li key={item.id}>
                    <NavRow
                      icon={item.icon}
                      label={item.label}
                      count={item.count}
                      active={navItemActive(item, activeCategory, mediaFilter, isLocationActive)}
                      onClick={() => onSelectNav(item.category, item.filter)}
                    />
                  </li>
                ))}
              </ul>

              {hasSmartItems && (
                <>
                  <div aria-hidden="true" className={GROUP_DIVIDER} />
                  <DisclosureLabel
                    open={isSmartOpen}
                    onToggle={() => setIsSmartOpen((prev) => !prev)}
                    title="自拍 / 实况照片 / 截屏：本地启发式分类，点开查看"
                    active={smartActive}
                  >
                    智能分类
                  </DisclosureLabel>
                  {isSmartOpen && (
                    <ul className="space-y-0.5">
                      {smartItems.map((item) => (
                        <li key={item.id}>
                          <NavRow
                            icon={item.icon}
                            label={item.label}
                            count={item.count}
                            active={navItemActive(
                              item,
                              activeCategory,
                              mediaFilter,
                              isLocationActive
                            )}
                            onClick={() => onSelectNav(item.category, item.filter)}
                          />
                        </li>
                      ))}
                    </ul>
                  )}
                </>
              )}
            </section>

            {/* 分组卡 · 视图：整页沉浸式入口，右端箭头表示会离开当前列表 */}
            <section aria-label="视图" className={GROUP_CARD}>
              <SectionLabel title="按时间线、地图或人物重新查看照片">视图</SectionLabel>
              <div className="space-y-0.5">
                <NavRow
                  icon={<TimelineIcon />}
                  label="时光画廊"
                  onClick={onSelectTimeline}
                  active={isTimelineActive}
                  chevron
                  title="按时间线沉浸式回顾全部记忆"
                />
                {/* 空库时三行「导入后可用」的置灰入口只是一面墙，折成一句提示；
                    有内容后自动展开成正常的导航行。 */}
                {hasPhotos ? (
                  <>
                    <NavRow
                      icon={<DotPinIcon />}
                      label="按地点"
                      onClick={onSelectMap}
                      active={isMapActive}
                      chevron
                      title="把带 GPS 的照片落到地图上，按拍摄地点浏览"
                    />
                    <NavRow
                      icon={<PeopleIcon />}
                      label="人像"
                      onClick={onSelectPeople}
                      active={isPeopleActive}
                      chevron
                      title="本地识别照片里的人物并按人物浏览；照片不会上传"
                    />
                  </>
                ) : (
                  <p className="px-2 pb-1 pt-0.5 text-caption leading-relaxed text-[var(--text-secondary)]">
                    添加照片后解锁：按地点 · 人像
                  </p>
                )}
              </div>
            </section>

            {/* 分组卡 · 整理：决定留哪些、怎么归档。
                挑片与重复照片是「清理」动作，标签与相簿是「归档」动作；
                默认收起后者，让侧栏一屏内先回答「我现在能做什么」。 */}
            <section aria-label="整理" className={GROUP_CARD}>
              <NavRow
                icon={<CullIcon size={18} strokeWidth={1.8} />}
                label="挑片"
                onClick={onStartCulling}
                disabled={!hasPhotos}
                title="逐张过片：F 收藏 / X 标记待删 / Z 撤销，⌘⌫ 一次删除"
              />
              <NavRow
                icon={<DuplicateIcon />}
                label="重复照片"
                onClick={onCheckDuplicates}
                disabled={!hasPhotos}
                chevron
                title="找出完全相同与相似的照片，逐组比对后清理"
              />

              <div aria-hidden="true" className={GROUP_DIVIDER} />

              <DisclosureLabel
                open={isCollectionsOpen}
                onToggle={() => setIsCollectionsOpen((prev) => !prev)}
                title="标签与相簿：默认收起，点开查看；+ 新建相簿"
                active={activeTags.length > 0 || !!activeAlbumId || !!activeManualAlbumId}
                action={
                  <button
                    type="button"
                    onClick={onRequestCreateManualAlbum}
                    title="新建一本空相簿，再把照片放进去"
                    aria-label="新建相簿"
                    className="flex items-center justify-center w-6 h-6 -mr-0.5 rounded-md text-[var(--text-tertiary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-sidebar-hover)] transition-colors duration-150"
                  >
                    <PlusIcon />
                  </button>
                }
              >
                标签与相簿
              </DisclosureLabel>

              {isCollectionsOpen && (
                <>
                  {/* 标签按使用频次排序，点击即筛（与筛选面板共用 filters.tags） */}
                  {rankedTags.length > 0 && (
                    <>
                      <div>
                        <SectionLabel
                          title="按使用频次排列，点击即筛选"
                          action={
                            <button
                              type="button"
                              onClick={onOpenTagManager}
                              title="管理标签：重命名 / 合并 / 删除"
                              className="rounded-md px-1.5 py-0.5 text-micro font-medium text-[var(--text-tertiary)] hover:bg-[var(--bg-sidebar-hover)] hover:text-[var(--text-primary)] transition-colors duration-150"
                            >
                              管理
                            </button>
                          }
                        >
                          标签
                        </SectionLabel>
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
                                  className={`${ROW_BASE} h-8 gap-2.5 px-2 text-caption ${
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
                            className="mt-1 px-2 py-1 text-caption font-medium text-[var(--text-tertiary)] hover:text-[var(--text-primary)] transition-colors"
                          >
                            {showAllTags ? '收起标签' : `展开全部 ${rankedTags.length} 个标签`}
                          </button>
                        )}
                      </div>
                      <div aria-hidden="true" className={GROUP_DIVIDER} />
                    </>
                  )}

                  {/* 相簿（手动）：成员是用户显式放进去的，与下面的智能相簿并列 */}
                  <div>
                    <SectionLabel
                      title="手动相簿：放进去的照片才在里面，图库变化不会自动增删"
                      action={
                        <button
                          type="button"
                          onClick={onRequestCreateManualAlbum}
                          title="新建相簿"
                          aria-label="新建相簿"
                          className="flex items-center justify-center w-5 h-5 rounded-md text-[var(--text-tertiary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-sidebar-hover)] transition-colors duration-150"
                        >
                          <PlusIcon />
                        </button>
                      }
                    >
                      相簿
                    </SectionLabel>

                    {manualAlbums.length === 0 ? (
                      <button
                        type="button"
                        onClick={onRequestCreateManualAlbum}
                        title="新建一本相簿，把挑好的照片放进去"
                        className="group/empty mt-0.5 w-full flex items-center gap-2.5 h-8 px-2 rounded-sm border border-dashed border-[var(--border-default)] text-caption text-[var(--text-tertiary)] hover:border-[rgba(var(--accent-blue-rgb),0.3)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-sidebar-hover)] transition-colors duration-150"
                      >
                        <span className="shrink-0 flex items-center justify-center w-[18px] transition-colors duration-150 group-hover/empty:text-[var(--accent-cyan)]">
                          <PlusIcon />
                        </span>
                        <span className="truncate">新建相簿</span>
                      </button>
                    ) : (
                      <ul className="space-y-0.5">
                        {manualAlbums.map((album, index) => {
                          const active = activeManualAlbumId === album.id;
                          const count = manualAlbumCounts[album.id] ?? 0;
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
                                      commitManualRename(album.id);
                                    } else if (e.key === 'Escape') {
                                      e.preventDefault();
                                      setEditingAlbumId(null);
                                    }
                                  }}
                                  onBlur={() => setEditingAlbumId(null)}
                                  title="Enter 保存 · Esc 取消"
                                  aria-label={`重命名相簿 ${album.name}`}
                                  className="w-full h-8 px-2 rounded-sm bg-[var(--bg-input)] border border-[var(--accent-blue)] text-caption text-[var(--text-primary)] outline-hidden"
                                />
                              ) : (
                                <button
                                  type="button"
                                  onClick={() => onSelectManualAlbum(album)}
                                  aria-current={active ? 'page' : undefined}
                                  title={`${album.name}（${count} 张，照片仍在原处）`}
                                  className={`${ROW_BASE} h-8 gap-2.5 px-2 group-hover/album:pr-24 group-focus-within/album:pr-24 text-caption ${ROW_STATE(active)}`}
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
                                  <IconMini
                                    label="上移"
                                    disabled={index === 0}
                                    onClick={() => onMoveManualAlbum(album.id, -1)}
                                    active={active}
                                  >
                                    <svg
                                      className="w-3 h-3"
                                      fill="none"
                                      stroke="currentColor"
                                      viewBox="0 0 24 24"
                                      strokeWidth="2.4"
                                      strokeLinecap="round"
                                      strokeLinejoin="round"
                                    >
                                      <polyline points="6 14 12 8 18 14" />
                                    </svg>
                                  </IconMini>
                                  <IconMini
                                    label="下移"
                                    disabled={index === manualAlbums.length - 1}
                                    onClick={() => onMoveManualAlbum(album.id, 1)}
                                    active={active}
                                  >
                                    <svg
                                      className="w-3 h-3"
                                      fill="none"
                                      stroke="currentColor"
                                      viewBox="0 0 24 24"
                                      strokeWidth="2.4"
                                      strokeLinecap="round"
                                      strokeLinejoin="round"
                                    >
                                      <polyline points="6 10 12 16 18 10" />
                                    </svg>
                                  </IconMini>
                                  <IconMini
                                    label="重命名"
                                    onClick={() => startManualRename(album)}
                                    active={active}
                                  >
                                    <svg
                                      className="w-3 h-3"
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
                                  </IconMini>
                                  <IconMini
                                    label="删除相簿"
                                    danger
                                    onClick={() => onDeleteManualAlbum(album.id)}
                                    active={active}
                                  >
                                    <TrashIcon />
                                  </IconMini>
                                </div>
                              )}
                            </li>
                          );
                        })}
                      </ul>
                    )}
                  </div>

                  <div aria-hidden="true" className={GROUP_DIVIDER} />

                  {/* 智能相簿 */}
                  <div>
                    <SectionLabel
                      title="按自己的规则把照片归组：新照片符合条件会自动进来"
                      action={
                        <button
                          type="button"
                          onClick={onRequestSaveAlbum}
                          title="把当前筛选条件存为智能相簿"
                          aria-label="新建智能相簿"
                          className="flex items-center justify-center w-5 h-5 rounded-md text-[var(--text-tertiary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-sidebar-hover)] transition-colors duration-150"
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
                        className="group/empty mt-0.5 w-full flex items-center gap-2.5 h-8 px-2 rounded-sm border border-dashed border-[var(--border-default)] text-caption text-[var(--text-tertiary)] hover:border-[rgba(var(--accent-blue-rgb),0.3)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-sidebar-hover)] transition-colors duration-150"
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
                                  className="w-full h-8 px-2 rounded-sm bg-[var(--bg-input)] border border-[var(--accent-blue)] text-caption text-[var(--text-primary)] outline-hidden"
                                />
                              ) : (
                                <button
                                  type="button"
                                  onClick={() => onSelectAlbum(album)}
                                  aria-current={active ? 'page' : undefined}
                                  title={album.name}
                                  className={`${ROW_BASE} h-8 gap-2.5 px-2 group-hover/album:pr-14 group-focus-within/album:pr-14 text-caption ${ROW_STATE(active)}`}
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
                </>
              )}

              <div aria-hidden="true" className={GROUP_DIVIDER} />

              {/* 清空列表：会话操作，放在「整理」末尾；磁盘文件不受影响。 */}
              <div>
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
                  className={`${ROW_BASE} h-8 gap-2.5 px-2 text-caption ${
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
          </nav>

          {/* 滚动渐隐：只让「被切开的边缘」柔化，不拦截指针、不遮挡内容 */}
          <div
            aria-hidden="true"
            className={`pointer-events-none absolute inset-x-0 top-0 h-7 bg-gradient-to-b from-[var(--sidebar-fade)] to-transparent transition-opacity duration-200 ${
              navEdge.top ? 'opacity-100' : 'opacity-0'
            }`}
          />
          <div
            aria-hidden="true"
            className={`pointer-events-none absolute inset-x-0 bottom-0 h-7 bg-gradient-to-t from-[var(--sidebar-fade)] to-transparent transition-opacity duration-200 ${
              navEdge.bottom ? 'opacity-100' : 'opacity-0'
            }`}
          />
        </div>

        {/*
          底栏只留一个「设置」入口。
          原先这里放外观三段控件，「帮助」组放快捷键与关于 —— 三者都是应用级配置，
          现在统一收进设置模块（通用 / 外观 / 快捷键 / 关于），主侧栏回归「只看照片」。
        */}
        <div className="shrink-0 border-t border-[var(--border-subtle)] px-3 py-2.5">
          <button
            type="button"
            onClick={onOpenSettings}
            title="通用、外观、快捷键与关于"
            className="flex w-full items-center gap-2.5 rounded-sm px-3 py-2 text-body font-medium text-[var(--text-secondary)] transition-all duration-150 hover:bg-[var(--bg-sidebar-hover)] hover:text-[var(--text-primary)] active:scale-[0.99] outline-hidden focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[rgba(var(--accent-blue-rgb),0.55)]"
          >
            <span className="shrink-0 text-[var(--text-tertiary)] group-hover:text-[var(--accent-cyan)]">
              <SettingsIcon />
            </span>
            设置
          </button>
        </div>
      </div>

      {/* 右缘拖拽条：默认透明，悬停 / 聚焦时亮成一条细线。
          双击复位到 244px；方向键每次 8px，Home 复位 —— 不靠鼠标也能调。 */}
      {isOpen && (
        <div
          role="separator"
          aria-orientation="vertical"
          aria-label="调整侧栏宽度"
          aria-valuenow={width}
          aria-valuemin={220}
          aria-valuemax={300}
          tabIndex={0}
          onPointerDown={beginResize}
          onDoubleClick={() => onWidthChange(244)}
          onKeyDown={resizeByKeyboard}
          title="拖拽调整侧栏宽度（双击复位）"
          className="absolute right-0 top-0 z-30 h-full w-1.5 cursor-col-resize bg-transparent transition-colors duration-150 hover:bg-[rgba(var(--accent-blue-rgb),0.2)] focus-visible:bg-[rgba(var(--accent-blue-rgb),0.24)] focus-visible:outline-none"
        />
      )}
    </aside>
  );
};

// 侧栏内容随图库计数 / 相簿变化，但与「选中项、QuickLook、右键菜单」等高频状态无关。
// 用 memo 包一层：只要父级传入的回调保持稳定引用，点选照片时就不会白重渲染整栏。
export default React.memo(Sidebar);
