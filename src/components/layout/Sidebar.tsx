import React from 'react';
import { LibraryLocation, ManualAlbum, MediaFilter, SmartAlbum } from '@/types';
import UpdatePill, { type UpdatePillState } from '@/components/common/UpdatePill';
import { hasLocation } from '@/lib/filter/location';
import { isElectronRuntime } from '@/lib/platform/runtime';
import type { RankedTag } from '@/lib/tags/tagOperations';
import { useSidebarResize, useSidebarScrollFade } from '@/hooks/useSidebarChrome';
import { useLayout } from '@/hooks/useLayout';
import { useEffectiveLayout } from '@/hooks/useEffectiveLayout';
import { layoutActions } from '@/lib/state/layout';
import { SettingsIcon } from './sidebarIcons';
import LocationSection, { type LocationSectionProps } from './sidebar/LocationSection';
import PhotoSection from './sidebar/PhotoSection';
import ViewSection from './sidebar/ViewSection';
import OrganizeSection from './sidebar/OrganizeSection';
import SidebarResizer from './sidebar/SidebarResizer';
import { FolderPlusIcon } from './sidebar/parts';

/** 非图库视图下用来清空图库侧的高亮：常量引用保证各 section 的 memo 不被击穿 */
const EMPTY_LOCATION: LibraryLocation = { sourcePath: null, folderPath: null };
const EMPTY_TAGS: string[] = [];

interface SidebarProps extends LocationSectionProps {
  /** 当前是否在图库视图：非图库时只高亮当前模块，图库筛选与位置取消选中态 */
  isLibraryView: boolean;
  /** 统一导入：图片 / 视频文件与文件夹都能批量选择（顶部主按钮） */
  onImport: () => void;
  counts: {
    all: number;
    images: number;
    videos: number;
    audios: number;
    favorites: number;
    /** 本地媒体分类计数（启发式规则，见 mediaTypes.ts） */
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
  /** 手动相簿：成员集合，与智能相簿并列 */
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
  /** 照片拖到手动相簿行上：把这些路径对应的照片加入该相簿 */
  onDropPhotosToAlbum: (filePaths: string[], albumId: string) => void;
  /** 照片拖到标签行上：给这些照片直接打上该标签 */
  onDropPhotosToTag: (filePaths: string[], tagName: string) => void;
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
  /** 打开时光画廊（整页时间线视图） */
  onSelectTimeline: () => void;
  /** 当前是否处于时光画廊视图 */
  isTimelineActive: boolean;
  /** 打开按地点浏览（整页地图视图，数据来自照片的 EXIF GPS） */
  onSelectMap: () => void;
  /** 当前是否处于按地点浏览视图 */
  isMapActive: boolean;
  /** 打开人物（整页视图）：本地人脸识别后按人物浏览 */
  onSelectPeople: () => void;
  /** 当前是否处于人物视图 */
  isPeopleActive: boolean;
  /** 打开连拍挑选（整页视图）：连拍分组 + 画质建议保留 */
  onSelectBursts: () => void;
  /** 当前是否处于连拍挑选视图 */
  isBurstsActive: boolean;
  /** 打开相似照片（整页视图）：与筛选无关，属「视图」而非分类 */
  onCheckDuplicates: () => void;
  /** 当前是否处于重复照片视图 */
  isDuplicatesActive: boolean;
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
}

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
 *
 * 组件边界（2026-12-05 拆分后）：本文件只负责外壳 —— 宽度状态、滚动渐隐、四组顺序、
 * 顶带与底栏。每组内容在 `sidebar/*Section.tsx`，行件在 `sidebar/parts.tsx`。
 * 各 section 都是 `React.memo` 的：父级因拖拽 / 滚动而重渲染时，内容不会跟着重算。
 */
const Sidebar: React.FC<SidebarProps> = ({
  isLibraryView,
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
  onDropPhotosToAlbum,
  onDropPhotosToTag,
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
  onSelectBursts,
  isBurstsActive,
  onCheckDuplicates,
  isDuplicatesActive,
  onStartCulling,
  onRequestReset,
  hasPhotos,
  onOpenSettings,
  updatePill,
}) => {
  // 宽度与开合属于布局域：侧栏直接订阅，不再由 App 逐层转发。
  // 可见性用派生结果：窄窗下装不下「侧栏 + 详情 + 最小网格」时自动让位，
  // 但不改用户的 leftPaneOpen 偏好，窗口拉宽后自动恢复。
  const { sidebarWidth: width } = useLayout();
  const { sidebarVisible: isOpen } = useEffectiveLayout(isLibraryView);
  /** 拖拽中关闭宽度过渡，否则指针跟手、边界却在 300ms 后才追上 */
  const { isResizing, beginResize, resizeByKeyboard } = useSidebarResize({
    isOpen,
    width,
    onWidthChange: layoutActions.setSidebarWidth,
  });
  /** 导航区滚动渐隐：macOS 滚动条不常驻，被切开的边缘需要柔化提示「下面还有内容」 */
  const { navRef, navEdge } = useSidebarScrollFade();

  /** 桌面端隐藏标题栏时左上角需为红绿灯留出安全区（--sidebar-safe-left）；Web 端无红绿灯，左齐更舒展 */
  const hasMacTrafficLights = isElectronRuntime();
  /**
   * 位置生效时「所有照片」不再高亮（它此刻名不副实），见 viewContext.navItemActive。
   * 整页视图（时光画廊 / 按地点 / 人物 / 连拍 / 重复照片）下只有当前模块高亮，
   * 图库的分类 / 位置 / 标签 / 相簿一律取消选中态，避免两处同时亮起。
   */
  const isLocationActive = isLibraryView && hasLocation(location);
  const libraryLocation = isLibraryView ? location : EMPTY_LOCATION;
  const libraryCategory = isLibraryView ? activeCategory : '';
  const libraryMediaFilter: MediaFilter = isLibraryView ? mediaFilter : 'all';
  const libraryActiveTags = isLibraryView ? activeTags : EMPTY_TAGS;
  const libraryActiveAlbumId = isLibraryView ? activeAlbumId : null;
  const libraryActiveManualAlbumId = isLibraryView ? activeManualAlbumId : null;

  return (
    <aside
      inert={!isOpen}
      aria-hidden={!isOpen}
      style={{ width: isOpen ? width : 0 }}
      className={`${isOpen ? '' : 'border-0'} sidebar-glass isolate relative border-r border-[var(--border-subtle)] h-full select-none ${isResizing ? '' : 'transition-[width] duration-240 ease-entrance'} overflow-hidden shrink-0`}
    >
      {/*
        玻璃底光层：只在本栏内部、垫在所有内容之下（-z-10 配合 isolate）。
        它给「磨砂」一个可被看的理由 —— 没有它，半透明底只是在纸面上变浅一点，
        看不出玻璃；有了它，光像从玻璃后面透出来，卡片与文字才有层级。
      */}
      <div aria-hidden="true" className="sidebar-aura -z-10" />

      {/* 抽屉式收展：内层锁定当前宽度，收起时整块滑出而不挤压内部文字换行 */}
      <div
        style={{ width }}
        className={`h-full flex flex-col transition-[opacity,transform] duration-180 ease-entrance ${isOpen ? 'opacity-100 translate-x-0 delay-75' : 'opacity-0 -translate-x-3'}`}
      >
        {/*
          顶带只留红绿灯、拖拽区与右端两个常驻位（更新 / 导入）。
          磨砂玻璃栏不再给顶带铺实色与底线：整栏要从头到尾是一块连续的玻璃，
          顶带一旦有自己的底色和横线，玻璃在 40px 处就被「截断」成两段。
          高度与右邻 Toolbar 统一为 48px，红绿灯才不会错位，整屏首行也落在同一条基线上。
        */}
        <div
          className={`app-drag flex h-12 shrink-0 items-center justify-end gap-2 pr-3 ${
            hasMacTrafficLights ? 'pl-[var(--sidebar-safe-left)]' : ''
          }`}
        >
          {updatePill && <UpdatePill {...updatePill} />}
          {/* 导入图标：更新槽位（隐藏时不占位）右边常驻，裸图标 + title，
              与工具按钮同一档视觉重量，不与顶栏那套按钮重复。 */}
          <button
            type="button"
            onClick={onImport}
            title="导入图片、视频或文件夹（可批量多选）"
            aria-label="导入文件或文件夹"
            className="app-no-drag flex h-8 w-8 shrink-0 items-center justify-center rounded-md text-[var(--text-secondary)] transition-[color,background-color,transform] duration-180 hover:bg-[var(--bg-glass-hover)] hover:text-[var(--text-primary)] active:scale-[0.97] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[rgba(var(--accent-blue-rgb),0.45)]"
          >
            <FolderPlusIcon />
          </button>
        </div>

        <div className="relative min-h-0 flex-1">
          <nav
            ref={navRef}
            className="h-full overflow-y-auto px-2.5 py-2 space-y-2.5 custom-scrollbar"
          >
            {/*
            品牌标题：从顶带下移到这里，成为内容区的第一行。
            只留名称 —— 副标题已收进「关于与更新」的概览区（见 aboutContent.subtitle），
            在 244px 宽的栏里每天重复一次定位说明，只是噪音。
          */}
            <div className="app-drag px-1.5">
              {/* 品牌字：暖纸白 + 一道安全灯竖线，不再用三色渐变文字。
                  渐变字是网页 hero 的语言；暗房里只有一盏灯，名字应当安静地立着，
                  琥珀只做左侧那一道「灯亮着」的暗示。 */}
              <h1 className="flex w-fit items-center gap-2 truncate text-title font-semibold tracking-[-0.01em] text-[var(--text-primary)]">
                <span
                  aria-hidden="true"
                  className="h-3.5 w-[3px] shrink-0 rounded-full bg-[var(--accent-blue)]"
                />
                显影
              </h1>
            </div>

            <LocationSection
              directorySources={directorySources}
              folderTree={folderTree}
              location={libraryLocation}
              onSelectFolder={onSelectFolder}
              fileSources={fileSources}
              unavailableSourcePaths={unavailableSourcePaths}
              onRescanDirectorySource={onRescanDirectorySource}
              onRemoveDirectorySource={onRemoveDirectorySource}
              onDropFilesToFolder={onDropFilesToFolder}
              onSelectFileSources={onSelectFileSources}
              onRemoveFileSources={onRemoveFileSources}
            />

            <PhotoSection
              counts={counts}
              activeCategory={libraryCategory}
              mediaFilter={libraryMediaFilter}
              isLocationActive={isLocationActive}
              onSelectNav={onSelectNav}
            />

            <ViewSection
              hasPhotos={hasPhotos}
              isTimelineActive={isTimelineActive}
              isMapActive={isMapActive}
              isPeopleActive={isPeopleActive}
              isBurstsActive={isBurstsActive}
              onSelectTimeline={onSelectTimeline}
              onSelectMap={onSelectMap}
              onSelectPeople={onSelectPeople}
              onSelectBursts={onSelectBursts}
            />

            <OrganizeSection
              hasPhotos={hasPhotos}
              counts={counts}
              onStartCulling={onStartCulling}
              onCheckDuplicates={onCheckDuplicates}
              isDuplicatesActive={isDuplicatesActive}
              onRequestReset={onRequestReset}
              rankedTags={rankedTags}
              activeTags={libraryActiveTags}
              onSelectTag={onSelectTag}
              onOpenTagManager={onOpenTagManager}
              albums={albums}
              albumCounts={albumCounts}
              activeAlbumId={libraryActiveAlbumId}
              onSelectAlbum={onSelectAlbum}
              onDeleteAlbum={onDeleteAlbum}
              onRenameAlbum={onRenameAlbum}
              onRequestSaveAlbum={onRequestSaveAlbum}
              manualAlbums={manualAlbums}
              manualAlbumCounts={manualAlbumCounts}
              activeManualAlbumId={libraryActiveManualAlbumId}
              onSelectManualAlbum={onSelectManualAlbum}
              onRequestCreateManualAlbum={onRequestCreateManualAlbum}
              onRenameManualAlbum={onRenameManualAlbum}
              onDeleteManualAlbum={onDeleteManualAlbum}
              onMoveManualAlbum={onMoveManualAlbum}
              onDropPhotosToAlbum={onDropPhotosToAlbum}
              onDropPhotosToTag={onDropPhotosToTag}
            />
          </nav>

          {/* 滚动渐隐：只让「被切开的边缘」柔化，不拦截指针、不遮挡内容 */}
          <div
            aria-hidden="true"
            className={`pointer-events-none absolute inset-x-0 top-0 h-7 bg-gradient-to-b from-[var(--sidebar-fade)] to-transparent transition-opacity duration-180 ${
              navEdge.top ? 'opacity-100' : 'opacity-0'
            }`}
          />
          <div
            aria-hidden="true"
            className={`pointer-events-none absolute inset-x-0 bottom-0 h-7 bg-gradient-to-t from-[var(--sidebar-fade)] to-transparent transition-opacity duration-180 ${
              navEdge.bottom ? 'opacity-100' : 'opacity-0'
            }`}
          />
        </div>

        {/*
          底栏只留一个「设置」入口。
          原先这里放外观三段控件，「帮助」组放快捷键与关于 —— 三者都是应用级配置，
          现在统一收进设置模块（通用 / 外观 / 快捷键 / 关于），主侧栏回归「只看照片」。
        */}
        <div className="shrink-0 border-t border-[var(--border-hairline)] px-3 py-2.5">
          <button
            type="button"
            onClick={onOpenSettings}
            title="通用、外观、快捷键与关于"
            className="group flex h-8 w-full items-center gap-2.5 rounded-md px-2.5 text-body font-medium text-[var(--text-secondary)] transition-all duration-120 hover:bg-[var(--bg-sidebar-hover)] hover:text-[var(--text-primary)] active:scale-[0.99] outline-hidden focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[rgba(var(--accent-blue-rgb),0.55)]"
          >
            <span className="shrink-0 text-[var(--text-tertiary)] group-hover:text-[var(--text-primary)]">
              <SettingsIcon />
            </span>
            设置
          </button>
        </div>
      </div>

      {/* 右缘拖拽条：默认透明，悬停 / 聚焦时亮成一条细线。
          双击复位到 244px；方向键每次 8px，Home 复位 —— 不靠鼠标也能调。 */}
      {isOpen && (
        <SidebarResizer
          width={width}
          onWidthChange={layoutActions.setSidebarWidth}
          beginResize={beginResize}
          resizeByKeyboard={resizeByKeyboard}
        />
      )}
    </aside>
  );
};

// 侧栏内容随图库计数 / 相簿变化，但与「选中项、QuickLook、右键菜单」等高频状态无关。
// 用 memo 包一层：只要父级传入的回调保持稳定引用，点选照片时就不会白重渲染整栏。
export default React.memo(Sidebar);
