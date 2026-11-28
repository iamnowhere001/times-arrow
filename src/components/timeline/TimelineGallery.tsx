import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Photo } from '@/types';
import { isVideoPhoto } from '@/utils';
import ImmersiveView from '@/components/common/ImmersiveView';
import { DotGrid } from '@/components/common/DotField';
import YearRail from './YearRail';
import YearSection from './YearSection';
import FilmStrip from './FilmStrip';
import TimelineHeader from './TimelineHeader';
import {
  CONTENT_PAD,
  DENSITY_OPTIONS,
  DENSITY_STORAGE_KEY,
  MONTH_DOT,
  MONTH_DOT_LEFT,
  MONTH_LABELS,
  MONTH_NODE_CENTER,
  SPINE_LEFT,
  SPINE_WIDTH,
  formatYearMonth,
  groupByTime,
  photoTimestamp,
  type DensityKey,
  type MonthGroup,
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
  <svg
    width="14"
    height="14"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="2"
    strokeLinecap="round"
    strokeLinejoin="round"
  >
    <line x1="12" y1="19" x2="12" y2="5"></line>
    <polyline points="5 12 12 5 19 12"></polyline>
  </svg>
);

const ClockIcon = ({ size = 22 }: { size?: number }) => (
  <svg
    width={size}
    height={size}
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="1.6"
    strokeLinecap="round"
    strokeLinejoin="round"
  >
    <circle cx="12" cy="12" r="9"></circle>
    <polyline points="12 7 12 12 15.5 14"></polyline>
  </svg>
);

const EmptyState: React.FC<{ onBack: () => void }> = ({ onBack }) => (
  <div className="relative flex flex-1 items-center justify-center overflow-hidden px-8">
    {/* 空态也留在点阵世界里：底噪退到几乎不可见，只提供「同一套语言」的连续性（K30） */}
    <DotGrid
      cols={32}
      rows={10}
      className="pointer-events-none absolute left-1/2 top-1/2 w-[min(560px,80%)] -translate-x-1/2 -translate-y-1/2 text-[var(--text-quaternary)] opacity-[0.12]"
    />
    <div className="relative max-w-sm text-center animate-fadeInUp">
      <div className="mx-auto mb-6 flex h-20 w-20 items-center justify-center rounded-3xl bg-[rgba(var(--accent-blue-rgb),0.1)] border border-[rgba(var(--accent-blue-rgb),0.22)] text-[var(--accent-blue)]">
        <ClockIcon size={30} />
      </div>
      <h2 className="mb-2 text-xl font-semibold text-[var(--text-primary)]">还没有可回顾的时光</h2>
      <p className="mb-6 text-sm leading-relaxed text-[var(--text-tertiary)]">
        导入一些照片或视频后，时光画廊会按拍摄时间把它们整理成一条可漫步的记忆长卷。
      </p>
      <button
        type="button"
        onClick={onBack}
        className="rounded-xl border border-[var(--border-default)] px-4 py-2 text-sm font-medium text-[var(--text-secondary)] transition-all duration-200 hover:bg-[var(--bg-glass-hover)] hover:text-[var(--text-primary)] active:scale-[0.98]"
      >
        返回图库去导入
      </button>
    </div>
  </div>
);

/**
 * 时光画廊：沿一条真正的时间轴沉浸式回顾全部记忆。
 *
 * 结构：左侧年份轨道（体量条编码该年照片数量，当前年份展开月份密度网格）
 * + 右侧贯穿上下的「时间脊」——年份是大节点、月份是小节点，
 * 已浏览的段落会逐段点亮，滚动因此读起来像在时间上行走。
 * 整页自上而下由近及远（年倒序、年内月份倒序），月份内的一张胶片从左到右即拍摄顺序；
 * 点击任意一张进入 QuickLook 逐张翻阅。纯本地视图。
 */
const TimelineGallery: React.FC<TimelineGalleryProps> = ({
  photos,
  onQuickLook,
  onBack,
  isLeftPaneOpen,
}) => {
  const { years, unknown } = useMemo(() => groupByTime(photos), [photos]);
  const totalPhotos = photos.length;

  // 密度偏好：持久化到 localStorage，与图库的网格缩放同一心智
  const [density, setDensity] = useState<DensityKey>(() => {
    try {
      const saved = localStorage.getItem(DENSITY_STORAGE_KEY);
      if (saved && DENSITY_OPTIONS.some((o) => o.key === saved)) return saved as DensityKey;
    } catch {
      /* 忽略 */
    }
    return 'comfortable';
  });
  const cardHeight = DENSITY_OPTIONS.find((o) => o.key === density)?.height ?? 164;

  const handleDensityChange = useCallback((key: DensityKey) => {
    setDensity(key);
    try {
      localStorage.setItem(DENSITY_STORAGE_KEY, key);
    } catch {
      /* 忽略 */
    }
  }, []);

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

  /** 每个年份的 12 个月份计数（0 基），供导航轨画密度网格 */
  const monthCountsByYear = useMemo(() => {
    const map = new Map<number, number[]>();
    for (const yearGroup of years) {
      const counts = new Array(12).fill(0);
      for (const month of yearGroup.months) counts[month.month] = month.photos.length;
      map.set(yearGroup.year, counts);
    }
    return map;
  }, [years]);

  /** 按时间顺序（新 → 旧、月升序）展开的月份 key，键盘导航与「当前月份」判定据此 */
  const orderedMonthKeys = useMemo(
    () => years.flatMap((yearGroup) => yearGroup.months.map((month) => month.key)),
    [years]
  );
  const monthByKey = useMemo(() => {
    const map = new Map<string, MonthGroup>();
    for (const yearGroup of years) {
      for (const month of yearGroup.months) map.set(month.key, month);
    }
    return map;
  }, [years]);

  const maxYearTotal = useMemo(() => years.reduce((m, y) => Math.max(m, y.total), 0), [years]);

  /**
   * 「这一天 / 这一年」的锚点。
   *
   * 只做跳转，不新增一级入口：入口必须说得清它去哪，且库里确实有对应内容才出现，
   * 否则按钮会把用户带到一个空月份。Q9 已明确不从侧栏进入。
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
  const thisYear = new Date().getFullYear();
  const hasThisYear = years.some((group) => group.year === thisYear);

  // ---- 滚动状态：当前月份 / 年份、时间脊进度、回到顶部 ----
  const [activeMonthKey, setActiveMonthKey] = useState<string | null>(null);
  /** 时间脊点亮到「当前月份节点」的比例（0-1）：读的是你走到哪个月，而不是整页滚动进度 */
  const [spineAt, setSpineAt] = useState(0);
  const [showBackToTop, setShowBackToTop] = useState(false);
  const scrollRef = useRef<HTMLDivElement>(null);
  /** 时间脊与年 / 月节点共同依附的内容列，用来把锚点位置换算成脊线比例 */
  const contentRef = useRef<HTMLDivElement>(null);
  const yearAnchorsRef = useRef<Map<number, HTMLElement>>(new Map());
  const monthAnchorsRef = useRef<Map<string, HTMLElement>>(new Map());

  const activeYear = useMemo(() => {
    if (!activeMonthKey) return years[0]?.year ?? null;
    const parsed = Number(activeMonthKey.split('-')[0]);
    return Number.isFinite(parsed) ? parsed : (years[0]?.year ?? null);
  }, [activeMonthKey, years]);
  const activeMonth = useMemo(() => {
    if (!activeMonthKey) return null;
    const parsed = Number(activeMonthKey.split('-')[1]);
    return Number.isFinite(parsed) ? parsed : null;
  }, [activeMonthKey]);

  const registerYear = useCallback((year: number, el: HTMLElement | null) => {
    if (el) yearAnchorsRef.current.set(year, el);
    else yearAnchorsRef.current.delete(year);
  }, []);
  const registerMonth = useCallback((key: string, el: HTMLElement | null) => {
    if (el) monthAnchorsRef.current.set(key, el);
    else monthAnchorsRef.current.delete(key);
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

  // 滚动监听（rAF 节流）：更新当前月份、时间脊进度与回到顶部按钮
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;

    let raf = 0;
    const measure = () => {
      raf = 0;
      const scrollTop = el.scrollTop;
      setShowBackToTop(scrollTop > 900);

      const boundaryTop = el.getBoundingClientRect().top + 150;
      let current: string | null = null;
      // 按渲染顺序（orderedMonthKeys）逐月判定，取最后一个越过边界的区块即为当前区块。
      // 不能依赖 Map 的插入序：新增照片会挂载新月份区块并追加到 Map 末尾，
      // 但它的 DOM 位置在上方，「取最后一个」就会把当前月份判成那个新块。
      for (const key of orderedMonthKeys) {
        const node = monthAnchorsRef.current.get(key);
        if (!node) continue;
        if (node.getBoundingClientRect().top <= boundaryTop) current = key;
        else break;
      }
      if (!current && orderedMonthKeys.length > 0) current = orderedMonthKeys[0];
      setActiveMonthKey((prev) => (prev === current ? prev : current));

      // 时间脊点亮到「当前月份节点」所在的位置，而不是整页滚动比例：
      // 脊线与月份圆点因此说的是同一件事——你走到哪个月，光就停在哪个月。
      // 量化到 0.1%：滚动一帧就重渲染整页代价不小，这点误差肉眼不可见。
      const content = contentRef.current;
      const anchor = current ? monthAnchorsRef.current.get(current) : null;
      let next = 0;
      if (content && anchor) {
        const contentRect = content.getBoundingClientRect();
        const anchorTop = anchor.getBoundingClientRect().top - contentRect.top;
        const centerY = anchorTop + MONTH_NODE_CENTER;
        next = contentRect.height > 0 ? Math.min(1, Math.max(0, centerY / contentRect.height)) : 0;
      }
      setSpineAt((prev) => (Math.abs(prev - next) < 0.001 ? prev : next));
    };
    const onScroll = () => {
      if (raf) return;
      raf = requestAnimationFrame(measure);
    };

    el.addEventListener('scroll', onScroll, { passive: true });
    const ro = new ResizeObserver(onScroll);
    ro.observe(el);
    measure();
    return () => {
      el.removeEventListener('scroll', onScroll);
      ro.disconnect();
      if (raf) cancelAnimationFrame(raf);
    };
  }, [orderedMonthKeys]);

  const scrollToEl = useCallback((target: HTMLElement | undefined | null) => {
    const el = scrollRef.current;
    if (!target || !el) return;
    const top = target.getBoundingClientRect().top - el.getBoundingClientRect().top + el.scrollTop;
    el.scrollTo({ top: Math.max(0, top - 14), behavior: 'smooth' });
  }, []);

  const scrollToYear = useCallback(
    (year: number) => scrollToEl(yearAnchorsRef.current.get(year)),
    [scrollToEl]
  );
  const scrollToMonth = useCallback(
    (key: string) => scrollToEl(monthAnchorsRef.current.get(key)),
    [scrollToEl]
  );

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
        (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable)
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

      const currentIndex = activeMonthKey ? orderedMonthKeys.indexOf(activeMonthKey) : 0;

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
        const month = activeMonthKey ? monthByKey.get(activeMonthKey) : null;
        if (month && month.photos.length > 0) {
          e.preventDefault();
          onQuickLook(month.photos[0]);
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
    jumpToMonthIndex,
    handleDensityChange,
    onQuickLook,
  ]);

  // 当前所在区间的无障碍播报（不能写成 `!activeMonth`——一月是 0，会被误判为空）
  const activeLabel = useMemo(() => {
    if (!activeMonthKey) return '';
    const month = monthByKey.get(activeMonthKey);
    if (!month) return '';
    return `${month.year} 年 ${MONTH_LABELS[month.month]}，共 ${month.photos.length} 项`;
  }, [activeMonthKey, monthByKey]);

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
        density={density}
        onDensityChange={handleDensityChange}
        onJumpToday={todayTarget ? () => scrollToMonth(todayTarget.monthKey) : undefined}
        onJumpThisYear={hasThisYear ? () => scrollToYear(thisYear) : undefined}
      />

      {/* 屏幕阅读器播报：当前浏览到的年月，配合键盘导航成为可感知的状态 */}
      <p className="sr-only" aria-live="polite">
        {activeLabel}
      </p>

      <div className="flex flex-1 overflow-hidden">
        {years.length > 0 && (
          <YearRail
            years={years}
            activeYear={activeYear}
            activeMonth={activeMonth}
            maxYearTotal={maxYearTotal}
            monthCountsByYear={monthCountsByYear}
            onJumpYear={scrollToYear}
            onJumpMonth={scrollToMonth}
          />
        )}

        {/* 右侧主时间线流：滚动层与浮层分离，否则浮层会随内容一起滚走 */}
        <div className="relative flex-1 overflow-hidden">
          <div ref={scrollRef} className="custom-scrollbar h-full overflow-y-auto">
            <div className="mx-auto max-w-[1440px] px-5 py-8 sm:px-7 md:px-10">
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
                    activeMonthKey={activeMonthKey}
                    onQuickLook={onQuickLook}
                    registerYear={registerYear}
                    registerMonth={registerMonth}
                  />
                ))}

                {/* 未知时间的照片：归到末尾，避免丢失 */}
                {unknown.length > 0 && (
                  <section aria-label="未知时间" className="relative pb-4">
                    <div className="sticky top-0 z-10 mb-3 flex items-center py-1.5">
                      <span
                        aria-hidden
                        className="absolute rounded-full bg-[var(--border-hover)]"
                        style={{
                          left: MONTH_DOT_LEFT,
                          top: '50%',
                          width: MONTH_DOT,
                          height: MONTH_DOT,
                          transform: 'translateY(-50%)',
                        }}
                      />
                      <span className="inline-flex h-7 items-center gap-2 rounded-full border border-[var(--border-subtle)] bg-[var(--bg-secondary)] pl-3 pr-2 shadow-[var(--shadow-sm)]">
                        <span className="flex items-center gap-1.5 text-[13px] font-semibold text-[var(--text-primary)]">
                          <ClockIcon size={14} />
                          未知时间
                        </span>
                        <span className="h-3 w-px bg-[var(--border-default)]" aria-hidden />
                        <span className="font-numeric text-xs tabular-nums text-[var(--text-quaternary)]">
                          {unknown.length} 项
                        </span>
                      </span>
                    </div>
                    <p className="-mt-1 mb-3 text-[11px] leading-relaxed text-[var(--text-quaternary)]">
                      这些条目缺少拍摄时间，暂时按文件时间放在最后；可在详情面板里手动修正拍摄日期。
                    </p>
                    <FilmStrip
                      photos={unknown}
                      height={cardHeight}
                      label="未知时间"
                      onQuickLook={onQuickLook}
                    />
                  </section>
                )}

                <div className="h-16" />
              </div>
            </div>
          </div>

          {/* 回到最近：滚动超过一屏后出现，一键回到最新的记忆 */}
          <button
            type="button"
            onClick={() => scrollRef.current?.scrollTo({ top: 0, behavior: 'smooth' })}
            aria-hidden={!showBackToTop}
            tabIndex={showBackToTop ? 0 : -1}
            className={`app-no-drag absolute bottom-6 left-1/2 z-20 flex h-8 -translate-x-1/2 items-center gap-1.5 rounded-full border border-[var(--border-default)] bg-[var(--bg-elevated)] px-3.5 text-[12px] font-medium text-[var(--text-secondary)] shadow-lg backdrop-blur-xl transition-all duration-300 hover:border-[var(--border-hover)] hover:text-[var(--text-primary)] active:scale-[0.98] ${
              showBackToTop
                ? 'translate-y-0 opacity-100'
                : 'pointer-events-none translate-y-2 opacity-0'
            }`}
          >
            <ArrowUpIcon />
            回到最近
          </button>
        </div>
      </div>
    </ImmersiveView>
  );
};

export default TimelineGallery;
