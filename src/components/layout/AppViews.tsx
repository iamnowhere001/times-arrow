import { lazy, Suspense, type ComponentProps } from 'react';
import type { Photo } from '@/types';
import type { UpdatePillState } from '@/components/common/UpdatePill';
import ErrorBoundary from '@/components/common/ErrorBoundary';
import ViewErrorFallback from '@/components/common/ViewErrorFallback';

/**
 * 整页视图路由：重复检测 / 时光画廊 / 按地点浏览 / 人像。
 *
 * ## 为什么只包含这四个
 *
 * 图库视图（工具栏 + 网格 + 详情面板）刻意留在这里之外 —— 它与 App 的状态
 * 有六十余处直接耦合，抽出去只能变成一次同规模的 props 转发，行数不减、
 * 维护点翻倍。真正的减负要靠「状态下沉」（把图库那批状态收进独立的 hook），
 * 那是一次结构性改动，不在本批次范围内。
 *
 * 设置也不在这里（2026-12-02）：它已改为居中 sheet（见 `settings/SettingsSheet`），
 * 打开设置不再替换主内容区，用户整理到一半去改主题，回来还在原处。
 *
 * 这四个视图的共同点才是路由该管的事：各自接管主内容区、自带返回入口、
 * 共享同一份「显示失败时回到图库」兜底；左侧栏仍由 App 渲染，作为跨模块共用导航。
 *
 * ## 为什么它们按需加载
 *
 * 四个视图合计约占渲染层代码的三成：相似检测要带上 dhHash 比对与整条检测
 * 状态机，地图要带上地名索引与陆地遮罩，时光画廊与人像各有一套自己的
 * 分组 / 扫脸逻辑。大多数会话只用到其中一个，甚至一个都不用。
 * 放在入口包里意味着每次启动都要解析、编译这三十万字符，只为可能不发生的点击。
 *
 * 从 file:// 加载没有网络往返，切一个视图就是读一次本地文件（几十毫秒），
 * 换来的是启动时少解析约四分之一的脚本。Suspense 只在首次进入时短暂挂起，
 * 之后模块已缓存，切回不再等待。
 *
 * ## 为什么用 ComponentProps 推导而不是手写 props
 *
 * 视图组件的 props 会变。用 `ComponentProps<typeof X>` 推导，
 * 加字段时这里不需要跟着改，typecheck 会直接指向真正的调用点。
 */

const DuplicateDetector = lazy(() => import('@/components/duplicate/DuplicateDetector'));
const TimelineGallery = lazy(() => import('@/components/timeline/TimelineGallery'));
const LocationMap = lazy(() => import('@/components/map/LocationMap'));
const PeopleView = lazy(() => import('@/components/people/PeopleView'));
const BurstView = lazy(() => import('@/components/culling/BurstView'));

type DuplicatesProps = ComponentProps<typeof DuplicateDetector>;
type TimelineGalleryProps = ComponentProps<typeof TimelineGallery>;
type LocationMapProps = ComponentProps<typeof LocationMap>;
type PeopleViewProps = ComponentProps<typeof PeopleView>;
type BurstViewProps = ComponentProps<typeof BurstView>;

export type FullPageView = 'duplicates' | 'timeline' | 'map' | 'people' | 'bursts';

export interface AppViewsProps {
  view: FullPageView;
  /** 各视图 ErrorBoundary 兜底的返回动作：一律回图库 */
  onBackToLibrary: () => void;
  /** 解析后的主题是否为浅色：只传给需要自己画像素的视图（地图 canvas） */
  isLight: boolean;
  /** 侧栏收起时在顶栏补位显示的更新胶囊 */
  updatePill?: UpdatePillState;

  duplicates: Omit<DuplicatesProps, 'updatePill'>;
  /** 连拍挑选：分组与画质建议（照片来自当前图库，不按筛选收窄） */
  bursts: Omit<BurstViewProps, 'updatePill'>;
  /** 时光画廊与地图同源：全部照片（带 GPS 的落成光点） */
  timelinePhotos: Photo[];
  onTimelineQuickLook: TimelineGalleryProps['onQuickLook'];
  onMapQuickLook: LocationMapProps['onQuickLook'];
  people: Omit<PeopleViewProps, 'onBack' | 'updatePill'>;
  onBackFromPeople: () => void;
}

/**
 * 按需加载的等待态。
 *
 * 本地文件读取通常在一两帧内完成，所以这里刻意不加进度文案、不加遮罩 ——
 * 只需要让「正在换页」看起来是同一块底色在准备，而不是白屏或图库残影。
 * 底色跟随主题（与整页视图一致），过渡时才不会先暗一下再变亮。
 */
const ViewLoading = () => (
  <div className="immersive-surface flex min-h-0 flex-1 items-center justify-center bg-[var(--bg-primary)]">
    <div
      role="status"
      aria-label="正在载入视图"
      className="h-8 w-8 animate-spin rounded-full border-2 border-[var(--border-default)] border-t-[var(--accent-blue)]"
    />
  </div>
);

export default function AppViews({
  view,
  onBackToLibrary,
  isLight,
  updatePill,
  duplicates,
  bursts,
  timelinePhotos,
  onTimelineQuickLook,
  onMapQuickLook,
  people,
  onBackFromPeople,
}: AppViewsProps) {
  if (view === 'bursts') {
    return (
      <ErrorBoundary
        label="连拍挑选"
        fallback={
          <ViewErrorFallback
            title="连拍挑选暂时无法显示"
            description="图库内容仍然完好，可返回图库继续浏览。"
            onAction={onBackToLibrary}
          />
        }
      >
        <Suspense fallback={<ViewLoading />}>
          <BurstView {...bursts} updatePill={updatePill} />
        </Suspense>
      </ErrorBoundary>
    );
  }

  if (view === 'duplicates') {
    return (
      <ErrorBoundary
        label="重复检测"
        fallback={
          <ViewErrorFallback
            title="重复检测暂时无法显示"
            description="图库内容仍然完好，可返回图库继续整理。"
            onAction={onBackToLibrary}
          />
        }
      >
        <Suspense fallback={<ViewLoading />}>
          <DuplicateDetector {...duplicates} updatePill={updatePill} />
        </Suspense>
      </ErrorBoundary>
    );
  }

  if (view === 'timeline') {
    return (
      <ErrorBoundary
        label="时光画廊"
        fallback={
          <ViewErrorFallback
            title="时光画廊暂时无法显示"
            description="图库内容仍然完好，可返回图库继续浏览。"
            onAction={onBackToLibrary}
          />
        }
      >
        <Suspense fallback={<ViewLoading />}>
          <TimelineGallery
            photos={timelinePhotos}
            onQuickLook={onTimelineQuickLook}
            onBack={onBackToLibrary}
            updatePill={updatePill}
          />
        </Suspense>
      </ErrorBoundary>
    );
  }

  if (view === 'map') {
    return (
      <ErrorBoundary
        label="按地点浏览"
        fallback={
          <ViewErrorFallback
            title="按地点暂时无法显示"
            description="图库内容仍然完好，可返回图库继续浏览。"
            onAction={onBackToLibrary}
          />
        }
      >
        <Suspense fallback={<ViewLoading />}>
          <LocationMap
            photos={timelinePhotos}
            onQuickLook={onMapQuickLook}
            onBack={onBackToLibrary}
            updatePill={updatePill}
            isLight={isLight}
          />
        </Suspense>
      </ErrorBoundary>
    );
  }

  // 人像是最后一个整页视图；FullPageView 的联合类型到此穷尽。
  // 「关于与更新」已收口到「设置 · 关于」，不再是整页视图。
  return (
    <ErrorBoundary
      label="人像"
      fallback={
        <ViewErrorFallback
          title="人像暂时无法显示"
          description="图库内容仍然完好，可返回图库继续浏览。人像索引不会因此丢失。"
          onAction={onBackToLibrary}
        />
      }
    >
      <Suspense fallback={<ViewLoading />}>
        <PeopleView {...people} onBack={onBackFromPeople} updatePill={updatePill} />
      </Suspense>
    </ErrorBoundary>
  );
}
