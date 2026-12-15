import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Photo } from '@/types';
import { isVideoPhoto } from '@/utils';
import ImmersiveView from '@/components/common/ImmersiveView';
import { DotGrid } from '@/components/common/DotField';
import YearSection from './YearSection';
import FilmStrip from './FilmStrip';
import TimelineMosaic from './TimelineMosaic';
import TimelineHeader from './TimelineHeader';
import TimelineAtlas from './TimelineAtlas';
import Glyph from '@/components/common/Glyph';
import {
  CONTENT_PAD,
  DEFAULT_CARD_HEIGHT,
  DENSITY_OPTIONS,
  MONTH_DOT,
  MONTH_DOT_LEFT,
  MONTH_LABELS,
  MONTH_NODE_CENTER,
  SPINE_LEFT,
  SPINE_WIDTH,
  buildAtlasData,
  formatYearMonth,
  groupByTime,
  mosaicRowHeight,
  persistTimelineDensity,
  persistTimelineLayout,
  photoTimestamp,
  readTimelineDensity,
  readTimelineLayout,
  type DensityKey,
  type MonthGroup,
  type TimelineLayout,
} from './timelineModel';

interface TimelineGalleryProps {
  /** 已按拍摄时间升序排列的照片 */
  photos: Photo[];
  /** 点击照片打开 QuickLook */
  onQuickLook: (photo: Photo) => void;
  /** 返回图库 */
  onBack: () => void;
  /** 侧栏是否展开：标题栏据此为红绿灯让位 */
  isLeftPaneOpen: boolean;
}

/** 记住上次离开时的滚动位置：图库 ↔ 时光画廊来回切换不丢进度 */
let savedScrollTop = 0;

const ArrowUpIcon = () => (
  <Glyph size={14}>
    <line x1="12" y1="19" x2="12" y2="5"></line>
    <polyline points="5 12 12 5 19 12"></polyline>
  </Glyph>
);

const ClockIcon = ({ size = 22 }: { size?: number }) => (
  <Glyph size={size} strokeWidth={1.6}>
    <circle cx="12" cy="12" r="9"></circle>
    <polyline points="12 7 12 12 15.5 14"></polyline>
  </Glyph>
);

const EmptyState: React.FC<{ onBack: () => void }> = ({ onBack }) => (
  <div className="relative flex flex-1 items-center justify-center overflow-hidden px-8">
    {/* 空态也留在点阵世界里：底噪退到几乎不可见，只提供「同一套语言」的连续性 */}
    <DotGrid
      cols={32}
      rows={10}
      className="pointer-events-none absolute left-1/2 top-1/2 w-[min(560px,80%)] -translate-x-1/2 -translate-y-1/2 text-[var(--text-quaternary)] opacity-[0.12]"
    />
    <div className="relative max-w-sm text-center animate-fadeInUp">
      <div className="mx-auto mb-6 flex h-20 w-20 items-center justify-center rounded-3xl border border-[rgba(var(--accent-blue-rgb),0.22)] bg-[rgba(var(--accent-blue-rgb),0.1)] text-[var(--accent-blue)]">
        <ClockIcon size={30} />
      </div>
      <h2 className="mb-2 text-xl font-semibold text-[var(--text-primary)]">还没有可回顾的时光</h2>
      <p className="mb-6 text-body-lg leading-relaxed text-[var(--text-tertiary)]">
        导入一些照片或视频后，时光画廊会按拍摄时间把它们整理成一条可漫步的记忆长卷。
      </p>
      <button
        type="button"
        onClick={onBack}
        className="rounded-xl border border-[var(--border-default)] px-4 py-2 text-body-lg font-medium text-[var(--text-secondary)] transition-all duration-200 hover:bg-[var(--bg-glass-hover)] hover:text-[var(--text-primary)] active:scale-[0.98]"
      >
        返回图库去导入
      </button>
    </div>
  </div>
);

/**
 * 时光画廊：沿一条真正的时间轴沉浸式回顾全部记忆。
 *
 * 结构分三层：
 * - 顶部「时间罗盘」——全库连续月份密度图，拖拽 / 键盘跳转；
 * - 左侧贯穿上下的「时间脊」——年份是大标题、月份是吸附节点，已走过的段落逐段点亮；
 * - 主内容「长卷」——每个月按原始比例铺满整幅，日期胶囊落在当天第一张；
 *   也可以切回「胶片」，用横向长条逐月左右翻。
 *
 * 纯本地视图：不联网、不写盘，只把阅读偏好（布局 / 密度）记在 localStorage。
 */
const TimelineGallery: React.FC<TimelineGalleryProps> = ({
  photos,
  onQuickLook,
  onBack,
  isLeftPaneOpen,
}) => {
  const { years, unknown } = useMemo(() => groupByTime(photos), [photos]);
  const totalPhotos = photos.length;

  // 阅读偏好：布局与密度各自持久化，与图库的网格缩放同一心智
  const [layout, setLayout] = useState<TimelineLayout>(readTimelineLayout);
  const [density, setDensity] = useState<DensityKey>(readTimelineDensity);
  const cardHeight = DENSITY_OPTIONS.find((o) => o.key === density)?.height ?? DEFAULT_CARD_HEIGHT;
  const rowHeight = mosaicRowHeight(density);

  // 当前月份要早于切换布局的回调声明：切换时用它把视野留在同一个月
  const [activeMonthKey, setActiveMonthKey] = useState<string | null>(null);
  const activeMonthKeyRef = useRef<string | null>(null);

  /** 切换布局 / 密度时先记住当前月份，重排后回到同一个月，不让用户丢失时间位置 */
  const pendingAnchorRef = useRef<string | null>(null);

  const handleDensityChange = useCallback(
    (key: DensityKey) => {
      if (key === density) return;
      pendingAnchorRef.current = activeMonthKeyRef.current;
      setDensity(key);
      persistTimelineDensity(key);
    },
    [density]
  );

  const handleLayoutChange = useCallback(
    (next: TimelineLayout) => {
      if (next === layout) return;
      pendingAnchorRef.current = activeMonthKeyRef.current;
      setLayout(next);
      persistTimelineLayout(next);
    },
    [layout]
  );

  // 时间范围文案（首张 — 末张，均取有效拍摄时间）
  const rangeLabel = useMemo(() => {
    const dated = photos.filter((p) => photoTimestamp(p) > 0);
    if (dated.length === 0) return '';
    const start = formatYearMonth(photoTimestamp(dated[0]));
    const end = formatYearMonth(photoTimestamp(dated[dated.length - 1]));
    return start === end ? start : `${start} – ${end}`;
  }, [photos]);

  const videoCount = useMemo(
    () => photos.reduce((n, photo) => n + (isVideoPhoto(photo) ? 1 : 0), 0),
    [photos]
  );
  const unknownVideos = useMemo(
    () => unknown.reduce((n, photo) => n + (isVideoPhoto(photo) ? 1 : 0), 0),
    [unknown]
  );

  const atlasData = useMemo(() => buildAtlasData(years, unknown.length), [years, unknown.length]);

  /** 按时间顺序（新 → 旧、月倒序）展开的锚点 key；未知时间永远在末尾 */
  const orderedMonthKeys = useMemo(
    () => [
      ...years.flatMap((yearGroup) => yearGroup.months.map((month) => month.key)),
      ...(unknown.length > 0 ? ['unknown'] : []),
    ],
    [years, unknown.length]
  );
  const monthByKey = useMemo(() => {
    const map = new Map<string, MonthGroup>();
    for (const yearGroup of years) {
      for (const month of yearGroup.months) map.set(month.key, month);
    }
    return map;
  }, [years]);

  /**
   * 「这一天」的锚点。
   *
   * 只做跳转，不新增一级入口：入口必须说得清它去哪，且库里确实有对应内容才出现，
   * 否则按钮会把用户带到一个空月份。入口只在这一处，刻意的：侧栏再放一个等于给「今天」造第二条路径。
   */
  const todayTarget = useMemo(() => {
    const now = new Date();
    const year = now.getFullYear();
    const month = now.getMonth();
    const day = now.getDate();
    const monthKey = `${year}-${month}`;
    const group = monthByKey.get(monthKey);
    if (!group) return null;
    const hasDay = group.photos.some((photo) => {
      const ts = photoTimestamp(photo);
      if (!ts) return false;
      const date = new Date(ts);
      return date.getFullYear() === year && date.getMonth() === month && date.getDate() === day;
    });
    return hasDay ? { monthKey } : null;
  }, [monthByKey]);

  // ---- 滚动状态：当前月份 / 时间脊进度、回到顶部 ----
  /** 时间脊点亮到「当前月份节点」的比例（0-1）：读的是你走到哪个月，而不是整页滚动进度 */
  const [spineAt, setSpineAt] = useState(0);
  const [showBackToTop, setShowBackToTop] = useState(false);
  const [layoutWidth, setLayoutWidth] = useState(0);
  const scrollRef = useRef<HTMLDivElement>(null);
  /** 时间脊与年 / 月节点共同依附的内容列，用来把锚点位置换算成脊线比例 */
  const contentRef = useRef<HTMLDivElement>(null);
  const monthAnchorsRef = useRef<Map<string, HTMLElement>>(new Map());
  const unknownAnchorRef = useRef<HTMLDivElement | null>(null);
  const anchorTopsRef = useRef<Array<{ key: string; top: number }>>([]);

  useEffect(() => {
    activeMonthKeyRef.current = activeMonthKey;
  }, [activeMonthKey]);

  const registerMonth = useCallback((key: string, el: HTMLElement | null) => {
    if (el) monthAnchorsRef.current.set(key, el);
    else monthAnchorsRef.current.delete(key);
  }, []);

  const setUnknownAnchor = useCallback((el: HTMLDivElement | null) => {
    unknownAnchorRef.current = el;
  }, []);

  // 恢复上次离开时的滚动位置；离开时保存
  useEffect(() => {
    const el = scrollRef.current;
    if (el && savedScrollTop > 0) {
      requestAnimationFrame(() => {
        if (scrollRef.current) scrollRef.current.scrollTop = savedScrollTop;
      });
    }
    return () => {
      if (el) savedScrollTop = el.scrollTop;
    };
  }, []);

  /**
   * 锚点位置缓存。
   *
   * 旧实现在每个滚动帧里对每个月份调用 getBoundingClientRect，遇到最新月份时
   * 甚至会把整条时间线读一遍。这里把「每个月在滚动坐标里的 top」缓存下来，
   * 滚动时只做一次二分查找；布局 / 宽度 / 密度变化时重建。
   */
  const rebuildAnchorTops = useCallback(() => {
    const scroller = scrollRef.current;
    if (!scroller) return;
    const scrollRect = scroller.getBoundingClientRect();
    const tops: Array<{ key: string; top: number }> = [];
    for (const key of orderedMonthKeys) {
      const node = key === 'unknown' ? unknownAnchorRef.current : monthAnchorsRef.current.get(key);
      if (!node) continue;
      tops.push({
        key,
        top: node.getBoundingClientRect().top - scrollRect.top + scroller.scrollTop,
      });
    }
    anchorTopsRef.current = tops;
  }, [orderedMonthKeys]);

  useLayoutEffect(() => {
    rebuildAnchorTops();
  }, [rebuildAnchorTops, layout, density, layoutWidth, years]);

  // 宽度测量：长卷需要精确的可用宽度来预跑 justified 布局（骨架高度依赖它）。
  // 必须放在 layout effect：若等到首帧之后再量，月块会先按胶片高度占位，
  // 恢复上次滚动位置时内容总高不足，浏览器会把 scrollTop 夹到更前面。
  useLayoutEffect(() => {
    const el = contentRef.current;
    if (!el) return;
    const measure = () => {
      const next = Math.max(0, el.clientWidth - CONTENT_PAD);
      setLayoutWidth((prev) => (prev === next ? prev : next));
    };
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // 滚动监听（rAF 节流）：更新当前月份、时间脊进度与回到顶部按钮
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;

    let raf = 0;
    const measure = () => {
      raf = 0;
      const scrollTop = el.scrollTop;
      setShowBackToTop(scrollTop > 900);

      const anchors = anchorTopsRef.current;
      if (anchors.length === 0) {
        rebuildAnchorTops();
        return;
      }

      // 二分：取最后一个 top <= 边界 的月份。边界 150px 让吸附胶囊先于内容切换。
      const boundary = scrollTop + 150;
      let lo = 0;
      let hi = anchors.length - 1;
      let current = anchors[0]?.key ?? null;
      while (lo <= hi) {
        const mid = (lo + hi) >> 1;
        if (anchors[mid].top <= boundary) {
          current = anchors[mid].key;
          lo = mid + 1;
        } else {
          hi = mid - 1;
        }
      }
      setActiveMonthKey((prev) => (prev === current ? prev : current));

      // 时间脊点亮到「当前月份节点」所在的位置，而不是整页滚动比例：
      // 脊线与月份圆点因此说的是同一件事——你走到哪个月，光就停在哪个月。
      const content = contentRef.current;
      if (!content) return;
      const contentRect = content.getBoundingClientRect();
      const node =
        current === 'unknown'
          ? unknownAnchorRef.current
          : current
            ? monthAnchorsRef.current.get(current)
            : null;
      let next = 0;
      if (node) {
        const centerY = node.getBoundingClientRect().top - contentRect.top + MONTH_NODE_CENTER;
        next = contentRect.height > 0 ? Math.min(1, Math.max(0, centerY / contentRect.height)) : 0;
      }
      // 量化到 0.1%：滚动一帧就重渲染整页代价不小，这点误差肉眼不可见。
      setSpineAt((prev) => (Math.abs(prev - next) < 0.001 ? prev : next));
    };
    const onScroll = () => {
      if (raf) return;
      raf = requestAnimationFrame(measure);
    };

    el.addEventListener('scroll', onScroll, { passive: true });
    const ro = new ResizeObserver(() => {
      rebuildAnchorTops();
      onScroll();
    });
    ro.observe(el);
    if (contentRef.current) ro.observe(contentRef.current);
    onScroll();
    return () => {
      el.removeEventListener('scroll', onScroll);
      ro.disconnect();
      if (raf) cancelAnimationFrame(raf);
    };
  }, [rebuildAnchorTops]);

  // 切换布局 / 密度后回到同一个月：重排会改变卡片高度，保留滚动像素没有意义
  useLayoutEffect(() => {
    const key = pendingAnchorRef.current;
    if (!key) return;
    pendingAnchorRef.current = null;
    const node = key === 'unknown' ? unknownAnchorRef.current : monthAnchorsRef.current.get(key);
    const el = scrollRef.current;
    if (!node || !el) return;
    requestAnimationFrame(() => {
      rebuildAnchorTops();
      const target =
        key === 'unknown' ? unknownAnchorRef.current : monthAnchorsRef.current.get(key);
      if (!target) return;
      const top =
        target.getBoundingClientRect().top - el.getBoundingClientRect().top + el.scrollTop;
      el.scrollTo({ top: Math.max(0, top - 14), behavior: 'auto' });
    });
  }, [layout, density, rebuildAnchorTops]);

  const scrollToEl = useCallback((target: HTMLElement | undefined | null) => {
    const el = scrollRef.current;
    if (!target || !el) return;
    const top = target.getBoundingClientRect().top - el.getBoundingClientRect().top + el.scrollTop;
    // 跨越多屏时不做平滑滚动：几十屏的动画既慢又会一路触发月块挂载，
    // 反而比“直接到站”更像卡住。近距离保留平滑，远距离瞬移。
    const behavior: ScrollBehavior =
      Math.abs(top - el.scrollTop) > el.clientHeight * 3 ? 'auto' : 'smooth';
    el.scrollTo({ top: Math.max(0, top - 14), behavior });
  }, []);

  const scrollToMonth = useCallback(
    (key: string) => {
      if (key === 'unknown') scrollToEl(unknownAnchorRef.current);
      else scrollToEl(monthAnchorsRef.current.get(key));
    },
    [scrollToEl]
  );

  /** 「这一天」的点击回调要保持稳定：否则每秒多帧的滚动重渲染会连带重渲染整个顶栏 */
  const jumpToToday = useCallback(() => {
    if (todayTarget) scrollToMonth(todayTarget.monthKey);
  }, [scrollToMonth, todayTarget]);

  /** 键盘导航：在月份锚点间移动 / 打开当前月份首张（让整屏免鼠标浏览成为可能） */
  const jumpToMonthIndex = useCallback(
    (index: number) => {
      if (orderedMonthKeys.length === 0) return;
      const clamped = Math.min(orderedMonthKeys.length - 1, Math.max(0, index));
      scrollToMonth(orderedMonthKeys[clamped]);
    },
    [orderedMonthKeys, scrollToMonth]
  );

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.defaultPrevented) return;
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.isContentEditable ||
          target.getAttribute('role') === 'slider')
      )
        return;
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (orderedMonthKeys.length === 0) return;

      // 焦点已落在某个可交互元素（如卡片按钮）上时，Enter / 空格交还给原生的激活行为
      const onInteractive = Boolean(
        target &&
        typeof target.closest === 'function' &&
        target.closest('button, a, [role="button"], input, textarea, select')
      );

      if (
        onInteractive &&
        ['ArrowDown', 'ArrowUp', 'Home', 'End', 'Enter', ' ', '1', '2', '3'].includes(e.key)
      )
        return;

      // 尚未定位到任何月份时（刚进入页面），↓ 应该落到最新一个月而不是第二个月。
      const currentIndex = activeMonthKey ? orderedMonthKeys.indexOf(activeMonthKey) : -1;

      if (e.key === 'j' || e.key === 'J' || e.key === 'ArrowDown') {
        e.preventDefault();
        jumpToMonthIndex(currentIndex + 1);
      } else if (e.key === 'k' || e.key === 'K' || e.key === 'ArrowUp') {
        e.preventDefault();
        jumpToMonthIndex(currentIndex - 1);
      } else if (e.key === 'Home') {
        e.preventDefault();
        jumpToMonthIndex(0);
      } else if (e.key === 'End') {
        e.preventDefault();
        jumpToMonthIndex(orderedMonthKeys.length - 1);
      } else if ((e.key === 'Enter' || e.key === ' ') && !onInteractive) {
        const first =
          activeMonthKey === 'unknown'
            ? unknown[0]
            : activeMonthKey
              ? monthByKey.get(activeMonthKey)?.photos[0]
              : null;
        if (first) {
          e.preventDefault();
          onQuickLook(first);
        }
      } else if (e.key === '1') {
        handleDensityChange('compact');
      } else if (e.key === '2') {
        handleDensityChange('comfortable');
      } else if (e.key === '3') {
        handleDensityChange('immersive');
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    activeMonthKey,
    orderedMonthKeys,
    monthByKey,
    unknown,
    jumpToMonthIndex,
    handleDensityChange,
    onQuickLook,
  ]);

  // 当前所在区间的无障碍播报（不能写成 `!activeMonth`——一月是 0，会被误判为空）
  const activeLabel = useMemo(() => {
    if (!activeMonthKey) return '';
    if (activeMonthKey === 'unknown') return `未知时间，共 ${unknown.length} 项`;
    const month = monthByKey.get(activeMonthKey);
    if (!month) return '';
    return `${month.year} 年 ${MONTH_LABELS[month.month]}，共 ${month.photos.length} 项`;
  }, [activeMonthKey, monthByKey, unknown.length]);

  // 空状态
  if (totalPhotos === 0) {
    return (
      <ImmersiveView>
        <TimelineHeader
          onBack={onBack}
          isLeftPaneOpen={isLeftPaneOpen}
          total={0}
          yearsCount={0}
          rangeLabel=""
          videos={0}
          layout={layout}
          onLayoutChange={handleLayoutChange}
          density={density}
          onDensityChange={handleDensityChange}
        />
        <EmptyState onBack={onBack} />
      </ImmersiveView>
    );
  }

  return (
    <ImmersiveView>
      <TimelineHeader
        onBack={onBack}
        isLeftPaneOpen={isLeftPaneOpen}
        total={totalPhotos}
        yearsCount={years.length}
        rangeLabel={rangeLabel}
        videos={videoCount}
        layout={layout}
        onLayoutChange={handleLayoutChange}
        density={density}
        onDensityChange={handleDensityChange}
        onJumpToday={todayTarget ? jumpToToday : undefined}
      />

      <TimelineAtlas
        data={atlasData}
        activeMonthKey={activeMonthKey}
        onJumpMonth={scrollToMonth}
        isLeftPaneOpen={isLeftPaneOpen}
      />

      {/* 屏幕阅读器播报：当前浏览到的年月，配合键盘导航成为可感知的状态 */}
      <p className="sr-only" aria-live="polite">
        {activeLabel}
      </p>

      {/* 主时间线流：滚动层与浮层分离，否则浮层会随内容一起滚走 */}
      <div className="relative flex-1 overflow-hidden">
        <div ref={scrollRef} className="custom-scrollbar h-full overflow-y-auto">
          <div className="mx-auto max-w-[1800px] px-4 py-4 sm:px-5 md:px-6">
            <div ref={contentRef} className="relative" style={{ paddingLeft: CONTENT_PAD }}>
              {/* 时间脊：一条贯穿上下的细线。未读的一段向时间深处渐隐，
                  已读的一段点亮为安全灯琥珀，并停在当前月份的节点上——
                  整页只有这一种时间语言，「你在这里」就是那个发光的月份圆点。 */}
              <div
                aria-hidden
                className="pointer-events-none absolute bottom-0 top-0 rounded-full bg-gradient-to-b from-[var(--border-default)] via-[var(--border-subtle)] to-transparent"
                style={{ left: SPINE_LEFT, width: SPINE_WIDTH }}
              />
              <div
                aria-hidden
                className="pointer-events-none absolute top-0 rounded-full bg-gradient-to-b from-[var(--accent-blue)] to-[rgba(var(--accent-blue-rgb),0.35)] transition-[height] duration-300 ease-out"
                style={{ left: SPINE_LEFT, width: SPINE_WIDTH, height: `${spineAt * 100}%` }}
              />

              {years.map((yearGroup) => (
                <YearSection
                  key={yearGroup.year}
                  group={yearGroup}
                  height={cardHeight}
                  rowHeight={rowHeight}
                  width={layoutWidth}
                  layout={layout}
                  /* 只把「属于这一年的当前月」传下去：跨年滚动时其余年份的 prop
                     保持 null 不变，memo 才能跳过它们，不给每个月变化重排全库 */
                  activeMonthKey={
                    activeMonthKey?.startsWith(`${yearGroup.year}-`) ? activeMonthKey : null
                  }
                  onQuickLook={onQuickLook}
                  onJumpMonth={scrollToMonth}
                  registerMonth={registerMonth}
                />
              ))}

              {/* 未知时间的照片：归到末尾，避免丢失 */}
              {unknown.length > 0 && (
                <section
                  ref={setUnknownAnchor}
                  aria-label="未知时间"
                  aria-current={activeMonthKey === 'unknown' ? 'true' : undefined}
                  className="relative pb-2"
                  data-month-key="unknown"
                >
                  <div className="sticky top-0 z-10 mb-2 flex items-center py-1.5">
                    <span
                      aria-hidden
                      className={`absolute rounded-full transition-all duration-300 ${
                        activeMonthKey === 'unknown'
                          ? 'bg-[var(--accent-blue)] shadow-[0_0_10px_rgba(var(--accent-blue-rgb),0.6)]'
                          : 'bg-[var(--border-hover)]'
                      }`}
                      style={{
                        left: MONTH_DOT_LEFT,
                        top: '50%',
                        width: MONTH_DOT,
                        height: MONTH_DOT,
                        transform: 'translateY(-50%)',
                      }}
                    />
                    <span className="inline-flex h-7 items-center gap-2 rounded-full border border-[var(--border-subtle)] bg-[var(--bg-secondary)] pl-3 pr-2 shadow-[var(--shadow-sm)]">
                      <span className="flex items-center gap-1.5 text-body font-semibold text-[var(--text-primary)]">
                        <ClockIcon size={14} />
                        未知时间
                      </span>
                      <span className="h-3 w-px bg-[var(--border-default)]" aria-hidden />
                      <span className="font-numeric text-caption tabular-nums text-[var(--text-quaternary)]">
                        {unknown.length} 项
                      </span>
                      {unknownVideos > 0 && (
                        <span className="font-numeric text-caption tabular-nums text-[var(--text-quaternary)]">
                          视频 {unknownVideos}
                        </span>
                      )}
                    </span>
                  </div>
                  <p className="-mt-1 mb-2 text-micro leading-relaxed text-[var(--text-quaternary)]">
                    这些条目缺少拍摄时间，暂时按文件时间放在最后；可在详情面板里手动修正拍摄日期。
                  </p>
                  {layout === 'mosaic' ? (
                    <TimelineMosaic
                      photos={unknown}
                      width={layoutWidth}
                      rowHeight={rowHeight}
                      label="未知时间"
                      onQuickLook={onQuickLook}
                    />
                  ) : (
                    <FilmStrip
                      photos={unknown}
                      height={cardHeight}
                      label="未知时间"
                      onQuickLook={onQuickLook}
                    />
                  )}
                </section>
              )}

              <div className="h-8" />
            </div>
          </div>
        </div>

        {/* 回到最近：滚动超过一屏后出现，一键回到最新的记忆 */}
        <button
          type="button"
          onClick={() => {
            const el = scrollRef.current;
            if (!el) return;
            el.scrollTo({
              top: 0,
              behavior: el.scrollTop > el.clientHeight * 3 ? 'auto' : 'smooth',
            });
          }}
          aria-hidden={!showBackToTop}
          tabIndex={showBackToTop ? 0 : -1}
          className={`glass-surface glass-surface--strong app-no-drag absolute bottom-6 left-1/2 z-20 flex h-8 -translate-x-1/2 items-center gap-1.5 rounded-full px-3.5 text-body font-medium text-[var(--text-secondary)] transition-all duration-300 hover:text-[var(--text-primary)] active:scale-[0.98] ${
            showBackToTop
              ? 'translate-y-0 opacity-100'
              : 'pointer-events-none translate-y-2 opacity-0'
          }`}
        >
          <ArrowUpIcon />
          回到最近
        </button>
      </div>
    </ImmersiveView>
  );
};

export default TimelineGallery;
