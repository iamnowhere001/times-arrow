import React, {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { Photo } from '@/types';
import { useVirtualViewport } from '@/hooks/useVirtualViewport';
// 网格几何的唯一入口：常量、行布局、行定位都从这里取（几何错误有纯函数单测守着）
import { buildGridLayout, findRowAt, CARD_CHROME_HEIGHT } from '@/lib/grid/justifiedLayout';
import { collectMarqueeHits, type MarqueeBox } from '@/lib/grid/marqueeSelection';

/**
 * 「今天 / 昨天」的日期串缓存。
 * 胶囊文案在滚动每一帧都会重新计算；原先每次都要构造两个 Date 并调用三次
 * `toDateString()`，长列表惯性滚动时是稳定的每秒几百次分配。按本地日历日缓存后，
 * 每帧只剩一次 `new Date(timestamp)` 与一次 `toDateString()`。
 */
let dayLabelCache = { stamp: '', today: '', yesterday: '' };

function currentDayLabels(): { today: string; yesterday: string } {
  const now = new Date();
  const stamp = `${now.getFullYear()}-${now.getMonth()}-${now.getDate()}`;
  if (stamp !== dayLabelCache.stamp) {
    const y = new Date(now);
    y.setDate(now.getDate() - 1);
    dayLabelCache = { stamp, today: now.toDateString(), yesterday: y.toDateString() };
  }
  return dayLabelCache;
}

/**
 * 把时间戳格式化为「今天 / 昨天 / 具体日期」，用于滚动日期胶囊。
 * 与 App 的日期分组语义保持一致，只是轻量展示用途。
 *
 * 导出是因为调用方在构造 `stickyDay` 回调时也要用同一套文案，
 * 两处各写一份会让「今天 / 昨天」的判定漂移。
 */
export function formatDayCapsule(timestamp?: number): string | null {
  if (!timestamp || Number.isNaN(timestamp)) return null;
  const d = new Date(timestamp);
  const { today, yesterday } = currentDayLabels();
  const dayKey = d.toDateString();
  if (dayKey === today) return '今天';
  if (dayKey === yesterday) return '昨天';
  return `${d.getFullYear()} 年 ${d.getMonth() + 1} 月 ${d.getDate()} 日`;
}

/** VirtualGrid 对外暴露的命令式句柄 */
export interface VirtualGridHandle {
  /** 滚动到指定照片（键盘导航跟随视口） */
  scrollToItem: (id: string) => void;
  /** 上下键导航：返回相邻行中水平位置最接近的项 id；已在首 / 末行时返回 null */
  getVerticalNeighbor: (id: string, direction: 'up' | 'down') => string | null;
  /**
   * 某张照片在网格里的渲染盒尺寸（CSS px，卡片宽 / 图片区高）。
   * 近视口预取要用它算出与卡片完全一致的缩略图档位，避免预取一张、卡片又生成一张。
   */
  getItemBox: (id: string) => { width: number; height: number } | null;
}

/**
 * 记住上次离开时的滚动位置：图库 ↔ 时光画廊 / 重复检测来回切换不丢进度。
 * 沿用时光画廊已验证的模块级变量模式（两个视图形态各记一份，互不干扰）。
 *
 * 状态留在本模块而不是提给调用方：它只服务于这个组件自己的挂载 / 卸载，
 * 提上去反而要求调用方每次挂载都记得传值。
 */
let savedGridScrollTop = 0;

/** 图库被清空时丢弃记忆位置，否则下次挂载会把新内容直接滚到旧偏移处 */
export function resetGridScrollMemory(): void {
  savedGridScrollTop = 0;
}

/**
 * 虚拟化网格：只渲染视口内（含 overscan）的卡片。
 * 行高按照片真实比例计算，长图（手机截屏等）会占据更高的行。
 * 额外支持：
 *  - onBlankClick：点击卡片间隙的空白 → 取消选择（Photos 式行为）
 *  - stickyDay：滚动时在顶部贴住当前首行照片对应的日期标签（可点击 → 只看这一天）
 *  - onColumnsChange：每行张数上报（仅供外部参考）
 */
const VirtualGrid = forwardRef<
  VirtualGridHandle,
  {
    items: Photo[];
    /** 目标行高（图片区高度），由缩放滑块控制 */
    targetRowHeight: number;
    gap: number;
    overscan?: number;
    onBlankClick?: () => void;
    onContainerContextMenu?: (e: React.MouseEvent) => void;
    onColumnsChange?: (columns: number) => void;
    /**
     * 顶部日期胶囊的文案与时间戳；返回 null 表示这张照片没有可用日期。
     * 时间戳要一并给出：胶囊可点击时会用它把筛选收敛到「这一天」，
     * 只回传文案的话调用方还得反解析字符串。
     */
    stickyDay?: (photo: Photo) => { label: string; timestamp: number } | null;
    /** 点击日期胶囊 → 只看这一天 */
    onFilterByDate?: (timestamp: number) => void;
    /**
     * 空白处拖拽框选（v0.7.2）。
     * 不传时完全不启用 —— 列表视图与重复检测页沿用各自的点击语义。
     */
    onMarqueeSelect?: (ids: string[], mode: 'replace' | 'add') => void;
    /**
     * 快速滚动状态（v0.7.2）：true 时卡片应延后请求缩略图。
     * 判据是 250ms 内累计滚动距离，而不是「是否在滚」——
     * 慢慢浏览时不该把图片压着不加载。
     */
    onFastScrollChange?: (fast: boolean) => void;
    /** 当前视口内的条目索引区间（含 overscan 外的真实可见范围），用于近视口预取 */
    onViewportItemsChange?: (startIndex: number, endIndex: number) => void;
    /** itemWidth 为卡片盒宽（含两侧 1px 内边距），itemHeight 为图片区高度，单位 CSS px */
    children: (
      photo: Photo,
      style: React.CSSProperties,
      itemWidth: number,
      itemHeight: number
    ) => React.ReactNode;
  }
>(
  (
    {
      items,
      targetRowHeight,
      gap,
      overscan = 2,
      onBlankClick,
      onContainerContextMenu,
      onColumnsChange,
      stickyDay,
      onFilterByDate,
      onMarqueeSelect,
      onFastScrollChange,
      onViewportItemsChange,
      children,
    },
    ref
  ) => {
    const scrollRef = useRef<HTMLDivElement>(null);
    // 卡片之间的空白落在「布局容器」上，不是滚动容器本身；两者都算空白点击
    const contentRef = useRef<HTMLDivElement>(null);
    const { viewport, scrollTop, handleScroll } = useVirtualViewport(scrollRef, {
      contentWidth: true,
      // 顺手记录最后位置：卸载时可能已读不到 DOM，这里持续写最稳
      onScroll: (top) => {
        savedGridScrollTop = top;
      },
    });

    /**
     * 快速滚动判定：250ms 窗口内累计位移超过 900px 才算「快」。
     * 用累计位移而不是单帧速度，是因为滚轮事件间隔不均，
     * 单帧速度会让「匀速但很慢的连续滚动」被误判成快速滚动。
     */
    const scrollSampleRef = useRef({ lastTop: 0, lastAt: 0, distance: 0, fast: false });
    const fastScrollTimerRef = useRef(0);

    const handleScrollWithSignal = useCallback(
      (event: React.UIEvent<HTMLDivElement>) => {
        handleScroll(event);
        if (!onFastScrollChange) return;
        const now = performance.now();
        const top = event.currentTarget.scrollTop;
        const sample = scrollSampleRef.current;
        if (now - sample.lastAt > 250) {
          sample.distance = 0;
          sample.lastAt = now;
        }
        sample.distance += Math.abs(top - sample.lastTop);
        sample.lastTop = top;

        const fast = sample.distance > 900;
        if (fast !== sample.fast) {
          sample.fast = fast;
          onFastScrollChange(fast);
        }
        // 停手 160ms 后解除：此时视口已经稳定，可以开始加载
        window.clearTimeout(fastScrollTimerRef.current);
        fastScrollTimerRef.current = window.setTimeout(() => {
          sample.distance = 0;
          sample.lastAt = performance.now();
          if (sample.fast) {
            sample.fast = false;
            onFastScrollChange(false);
          }
        }, 160);
      },
      [handleScroll, onFastScrollChange]
    );

    useEffect(
      () => () => {
        window.clearTimeout(fastScrollTimerRef.current);
      },
      []
    );

    const layout = useMemo(
      () => buildGridLayout(items, viewport.width, targetRowHeight, gap),
      [items, viewport.width, targetRowHeight, gap]
    );
    const { rows, rowOfItem, totalHeight } = layout;

    /** 每行首项的全局索引：预取需要「第几张」，而布局只按行组织 */
    const rowStartIndex = useMemo(() => {
      const starts: number[] = [];
      let acc = 0;
      for (const row of rows) {
        starts.push(acc);
        acc += row.cells.length;
      }
      return starts;
    }, [rows]);

    // 恢复上次离开图库时的滚动位置。
    // 必须等布局算出内容高度（totalHeight > 0）再落一次：首帧容器宽度还没量到，
    // 内容高度为 0，此时写 scrollTop 会被浏览器夹回 0。
    const scrollRestoredRef = useRef(false);
    // 用 layout effect 在首次绘制前落位：普通 effect 会先画一帧顶部内容，
    // 再跳到上次位置 —— 从时光画廊返回图库时那一下跳变就是可见的闪烁。
    useLayoutEffect(() => {
      if (scrollRestoredRef.current || totalHeight <= 0) return;
      scrollRestoredRef.current = true;
      const el = scrollRef.current;
      if (el && savedGridScrollTop > 0) el.scrollTop = savedGridScrollTop;
    }, [totalHeight]);

    /* -------------------------------------------------------------------------
     * 元数据回填时保持滚动锚点
     * 入库时还不知道 dimensions，首屏按 4:3 兜底铺排；随后每批回填真实尺寸，
     * 行高与行数都会变。若放任不管，正在看的照片会被上方高度的变化顶走。
     * 做法：持续记录「视口顶部那一行」及其相对偏移，等同一批照片（id 顺序不变）
     * 因尺寸变化重排后，把这一行重新对回原来的位置。
     * 只在「同一批照片的几何变化」时出手，排序 / 筛选导致的换序不去干预。
     * ----------------------------------------------------------------------- */
    const prevItemsRef = useRef<Photo[] | null>(null);
    const geometryChanged = useMemo(() => {
      const prev = prevItemsRef.current;
      const same =
        !!prev && prev.length === items.length && prev.every((p, i) => p.id === items[i].id);
      prevItemsRef.current = items;
      return same;
    }, [items]);
    const pendingAnchorFixRef = useRef(false);
    if (geometryChanged) pendingAnchorFixRef.current = true;

    const anchorRef = useRef<{ id: string; offset: number } | null>(null);

    // 回正要在「记录新锚点」之前跑（effect 按声明顺序执行），
    // 否则会先被新布局覆盖掉旧锚点，失去参照。
    useLayoutEffect(() => {
      if (!pendingAnchorFixRef.current) return;
      pendingAnchorFixRef.current = false;
      const el = scrollRef.current;
      const anchor = anchorRef.current;
      if (!el || !anchor) return;
      const index = items.findIndex((p) => p.id === anchor.id);
      if (index < 0) return;
      const row = rows[rowOfItem[index]];
      if (!row) return;
      const desired = Math.max(0, row.top - anchor.offset);
      if (Math.abs(el.scrollTop - desired) > 1) el.scrollTop = desired;
    }, [rows, rowOfItem, items]);

    // 读 DOM 真实 scrollTop：程序化滚动不会立刻反映到 state 上
    useLayoutEffect(() => {
      const el = scrollRef.current;
      if (!el || rows.length === 0) return;
      const top = el.scrollTop;
      const row = rows[findRowAt(rows, top)];
      const first = row?.cells[0];
      if (first) anchorRef.current = { id: first.photo.id, offset: row.top - top };
    }, [scrollTop, rows]);

    // 首屏可见行只需二分一次：起点与顶部日期胶囊共用，避免同一位置重复查找
    const firstVisibleRow = rows.length > 0 ? findRowAt(rows, scrollTop) : -1;
    const startRow = firstVisibleRow >= 0 ? Math.max(0, firstVisibleRow - overscan) : 0;
    const endRow =
      rows.length > 0
        ? Math.min(
            rows.length,
            findRowAt(rows, scrollTop + (viewport.height || 600)) + overscan + 1
          )
        : 0;

    // 每行张数上报（仅参考用；方向键导航已按真实行几何计算）
    const itemsPerRow = rows[0]?.cells.length ?? 1;
    useEffect(() => {
      onColumnsChange?.(itemsPerRow);
    }, [itemsPerRow, onColumnsChange]);

    /**
     * 视口内的条目区间上报（预取用）。
     * 只在区间真的变化时上报：滚动一帧就回调一次会让 ImageGrid 每帧重渲染。
     */
    const visibleStartIndex =
      startRow < rowStartIndex.length
        ? (rowStartIndex[startRow] ?? 0)
        : Math.max(0, items.length - 1);
    const visibleEndIndex =
      endRow > 0 && rowStartIndex.length > 0
        ? Math.min(
            items.length - 1,
            (rowStartIndex[Math.min(endRow, rowStartIndex.length) - 1] ?? 0) +
              (rows[Math.min(endRow, rows.length) - 1]?.cells.length ?? 1) -
              1
          )
        : visibleStartIndex;

    useEffect(() => {
      onViewportItemsChange?.(visibleStartIndex, visibleEndIndex);
    }, [visibleStartIndex, visibleEndIndex, onViewportItemsChange]);

    // 命令式滚动：键盘导航时让选中项滚入视口
    useImperativeHandle(
      ref,
      () => ({
        scrollToItem: (id: string) => {
          const el = scrollRef.current;
          if (!el) return;
          const index = items.findIndex((p) => p.id === id);
          if (index < 0) return;
          const row = rows[rowOfItem[index]];
          if (!row) return;
          const cardHeight = row.height + CARD_CHROME_HEIGHT;
          const targetTop = Math.max(0, row.top - 8);
          // 目标行在视口上方或下方时才滚动，避免每次按键都跳动
          if (targetTop < el.scrollTop || targetTop + cardHeight > el.scrollTop + el.clientHeight) {
            el.scrollTo({ top: targetTop, behavior: 'auto' });
          }
        },
        /**
         * 上下键的落点：justified 布局每行张数随照片宽高比变化，固定列数步进会跳错列。
         * 因此按真实行几何找「下一行里水平中心最接近当前项」的那张。
         */
        getVerticalNeighbor: (id: string, direction: 'up' | 'down') => {
          const index = items.findIndex((p) => p.id === id);
          if (index < 0) return null;
          const rowIndex = rowOfItem[index];
          const currentRow = rows[rowIndex];
          const targetRow = rows[direction === 'up' ? rowIndex - 1 : rowIndex + 1];
          if (!currentRow || !targetRow || targetRow.cells.length === 0) return null;

          const currentCell = currentRow.cells.find((c) => c.photo.id === id);
          const centerX = currentCell ? currentCell.left + currentCell.width / 2 : 0;
          let bestId: string | null = null;
          let bestDistance = Number.POSITIVE_INFINITY;
          for (const cell of targetRow.cells) {
            const distance = Math.abs(cell.left + cell.width / 2 - centerX);
            if (distance < bestDistance) {
              bestDistance = distance;
              bestId = cell.photo.id;
            }
          }
          return bestId;
        },
        getItemBox: (id: string) => {
          const index = items.findIndex((p) => p.id === id);
          if (index < 0) return null;
          const row = rows[rowOfItem[index]];
          if (!row) return null;
          const cell = row.cells.find((c) => c.photo.id === id);
          if (!cell) return null;
          return { width: cell.width, height: row.height };
        },
      }),
      [items, rows, rowOfItem]
    );

    /* -------------------------------------------------------------------------
     * 空白处框选（v0.7.2）
     *
     * 只认「落在滚动容器或布局容器的空白上」的按下：卡片自身的点击、双击、
     * 右键都不受影响。盒子坐标一律换算到**内容坐标系**（content 的 rect），
     * 因为内容会随滚动移动，而框选的起点必须钉在内容上。
     *
     * 与拖放导入不冲突：外部文件拖入走 HTML5 drag 事件，根本不产生 pointerdown，
     * 两套手势在事件层就已经分开。
     * ----------------------------------------------------------------------- */
    interface DragState {
      originX: number;
      originY: number;
      startClientX: number;
      startClientY: number;
      lastClientX: number;
      lastClientY: number;
      pointerId: number;
      active: boolean;
    }

    const dragRef = useRef<DragState | null>(null);
    const marqueeRef = useRef<MarqueeBox | null>(null);
    const [marquee, setMarquee] = useState<MarqueeBox | null>(null);
    const autoScrollRafRef = useRef(0);
    /** 拖完会紧跟一次 click：吞掉它，否则「框选」会立刻被当成「点空白清空」 */
    const suppressClickRef = useRef(false);

    const applyMarquee = useCallback((box: MarqueeBox | null) => {
      marqueeRef.current = box;
      setMarquee(box);
    }, []);

    /** 把客户端坐标换算到内容坐标并更新框 */
    const updateMarquee = useCallback(
      (clientX: number, clientY: number) => {
        const content = contentRef.current;
        const drag = dragRef.current;
        if (!content || !drag) return;
        const rect = content.getBoundingClientRect();
        drag.lastClientX = clientX;
        drag.lastClientY = clientY;
        applyMarquee({
          x1: drag.originX,
          y1: drag.originY,
          x2: clientX - rect.left,
          y2: clientY - rect.top,
        });
      },
      [applyMarquee]
    );

    /** 拖到视口上下边缘时自动滚动，否则「选到屏幕外」这件事做不到 */
    const startAutoScroll = useCallback(() => {
      if (autoScrollRafRef.current) return;
      const step = () => {
        const el = scrollRef.current;
        const drag = dragRef.current;
        if (!el || !drag?.active) {
          autoScrollRafRef.current = 0;
          return;
        }
        const bounds = el.getBoundingClientRect();
        const y = drag.lastClientY - bounds.top;
        const EDGE = 40;
        let delta = 0;
        if (y < EDGE) delta = -Math.ceil((EDGE - y) / 5);
        else if (y > bounds.height - EDGE) delta = Math.ceil((y - (bounds.height - EDGE)) / 5);
        if (delta !== 0) {
          el.scrollTop += delta;
          updateMarquee(drag.lastClientX, drag.lastClientY);
        }
        autoScrollRafRef.current = requestAnimationFrame(step);
      };
      autoScrollRafRef.current = requestAnimationFrame(step);
    }, [updateMarquee]);

    const endMarquee = useCallback(
      (commit: boolean, additive: boolean) => {
        const drag = dragRef.current;
        const box = marqueeRef.current;
        dragRef.current = null;
        if (autoScrollRafRef.current) {
          cancelAnimationFrame(autoScrollRafRef.current);
          autoScrollRafRef.current = 0;
        }
        applyMarquee(null);
        if (!commit || !drag?.active || !box) return;
        suppressClickRef.current = true;
        // 拖完的那次 click 在同一轮事件里紧跟而来；兜一个零延时重置，
        // 免得某些环境下没有 click（例如合成事件）时把下一次真实点击吞掉
        window.setTimeout(() => {
          suppressClickRef.current = false;
        }, 0);
        onMarqueeSelect?.(collectMarqueeHits(rows, box), additive ? 'add' : 'replace');
      },
      [applyMarquee, onMarqueeSelect, rows]
    );

    const handleMarqueePointerDown = useCallback(
      (e: React.PointerEvent<HTMLDivElement>) => {
        if (!onMarqueeSelect) return;
        // 触控板以外的触摸手势留给滚动，不在这里抢
        if (e.pointerType !== 'mouse') return;
        if (e.button !== 0) return;
        const content = contentRef.current;
        const target = e.target as Node;
        if (target !== e.currentTarget && target !== content) return;
        if (!content) return;

        const rect = content.getBoundingClientRect();
        dragRef.current = {
          originX: e.clientX - rect.left,
          originY: e.clientY - rect.top,
          startClientX: e.clientX,
          startClientY: e.clientY,
          lastClientX: e.clientX,
          lastClientY: e.clientY,
          pointerId: e.pointerId,
          active: false,
        };
        // 合成事件（测试 / 辅助技术）可能没有真实 pointerId，捕获会抛错 —— 不捕获也能工作
        try {
          e.currentTarget.setPointerCapture(e.pointerId);
        } catch {
          /* 忽略：没有指针捕获时，容器内移动依然收得到事件 */
        }
        // 空白区域没有可选文本，禁掉默认行为可以避免拖出一个文本选区
        e.preventDefault();
      },
      [onMarqueeSelect]
    );

    const handleMarqueePointerMove = useCallback(
      (e: React.PointerEvent<HTMLDivElement>) => {
        const drag = dragRef.current;
        if (!drag || e.pointerId !== drag.pointerId) return;
        if (!drag.active) {
          const dx = e.clientX - drag.startClientX;
          const dy = e.clientY - drag.startClientY;
          // 4px 阈值：小于它的抖动仍按「点击空白」处理，不打断清除选择
          if (Math.hypot(dx, dy) < 4) return;
          drag.active = true;
          startAutoScroll();
        }
        updateMarquee(e.clientX, e.clientY);
      },
      [startAutoScroll, updateMarquee]
    );

    const handleMarqueePointerUp = useCallback(
      (e: React.PointerEvent<HTMLDivElement>) => {
        const drag = dragRef.current;
        if (!drag || e.pointerId !== drag.pointerId) return;
        try {
          if (e.currentTarget.hasPointerCapture(e.pointerId)) {
            e.currentTarget.releasePointerCapture(e.pointerId);
          }
        } catch {
          /* 同上：没有捕获时无需释放 */
        }
        endMarquee(true, e.shiftKey || e.metaKey || e.ctrlKey);
      },
      [endMarquee]
    );

    const handleMarqueePointerCancel = useCallback(() => endMarquee(false, false), [endMarquee]);

    useEffect(
      () => () => {
        if (autoScrollRafRef.current) cancelAnimationFrame(autoScrollRafRef.current);
      },
      []
    );

    /**
     * 可见行的卡片元素只在「行区间 / 布局 / 渲染函数」变化时重建。
     *
     * 滚动时 scrollTop 每帧都会变，但大多数帧里可见行并没有换过（一帧只挪几像素），
     * 旧实现每帧都重新创建整屏卡片元素，再交给 React 逐项 diff —— 这部分工作完全是白做的。
     * 日期胶囊（依赖 scrollTop）仍按帧计算，不受影响。
     */
    const visible = useMemo(() => {
      const nodes: React.ReactNode[] = [];
      for (let r = startRow; r < endRow; r += 1) {
        const row = rows[r];
        if (!row) break;
        for (const cell of row.cells) {
          nodes.push(
            <div
              key={cell.photo.id}
              // 悬停卡片会轻微上浮，抬高一层保证阴影不被相邻卡片压住
              className="hover:z-10"
              style={{
                position: 'absolute',
                left: cell.left,
                top: row.top,
                width: cell.width,
                height: row.height + CARD_CHROME_HEIGHT,
              }}
            >
              {children(cell.photo, { width: '100%', height: '100%' }, cell.width, row.height)}
            </div>
          );
        }
      }
      return nodes;
    }, [rows, startRow, endRow, children]);

    /** 框选过程中实时命中数：与松手后提交的命中集合同一份纯函数 */
    const marqueeCount = useMemo(
      () => (marquee ? collectMarqueeHits(rows, marquee).length : 0),
      [marquee, rows]
    );

    // 顶部日期胶囊：仅当用户向下滚动超过首行、且提供了格式化函数时出现。
    // 取“最上方已滚动到的首行”对应的照片，随滚动实时换文案。
    let topCapsule: { label: string; timestamp: number } | null = null;
    if (stickyDay && firstVisibleRow >= 0) {
      const row = rows[firstVisibleRow];
      if (row && scrollTop >= (row.height + CARD_CHROME_HEIGHT) * 0.6 && row.cells.length > 0) {
        topCapsule = stickyDay(row.cells[0].photo);
      }
    }

    // 显式关掉横向滚动：行宽已按内容区算准，但卡片 hover 的 scale(1.005) 与
    // 亚像素取整仍可能让最右一张多出 1~2px，裁掉即可，不该给用户一条横向滚动条。
    return (
      <div
        ref={scrollRef}
        data-testid="photo-grid"
        onScroll={handleScrollWithSignal}
        onPointerDown={handleMarqueePointerDown}
        onPointerMove={handleMarqueePointerMove}
        onPointerUp={handleMarqueePointerUp}
        onPointerCancel={handleMarqueePointerCancel}
        onClick={(e) => {
          // 刚结束的框选会紧跟一次 click：丢掉它，否则选择会被立刻清空
          if (suppressClickRef.current) {
            suppressClickRef.current = false;
            return;
          }
          // 空白有两种：滚动容器自身，和卡片之间的间隙（内层布局容器）。
          // 只认 currentTarget 会让后者失效 —— 而间隙才是最常点到的空白。
          if (e.target === e.currentTarget || e.target === contentRef.current) {
            onBlankClick?.();
          }
        }}
        onContextMenu={(e) => {
          // 空白区域右键（卡片自身会 stopPropagation）
          onContainerContextMenu?.(e);
        }}
        className="flex-1 overflow-y-auto overflow-x-hidden custom-scrollbar min-h-0"
        style={{ overflowAnchor: 'none' }}
      >
        {topCapsule !== null && (
          <div
            className="pointer-events-none flex justify-start pl-4"
            style={{ position: 'sticky', top: 4, zIndex: 30 }}
          >
            {/* 不加 key：文案变化时原地更新即可，加 key 会让胶囊每换一天就重播一次入场动画 */}
            <button
              type="button"
              onClick={() => onFilterByDate?.(topCapsule.timestamp)}
              disabled={!onFilterByDate}
              title={onFilterByDate ? '只看这一天' : undefined}
              className={`glass-surface animate-scaleIn inline-flex items-center gap-2 rounded-full px-4 py-1.5 text-caption font-semibold text-[var(--text-primary)] ${
                onFilterByDate
                  ? 'pointer-events-auto cursor-pointer hover:border-[var(--accent-cyan)] hover:text-[var(--accent-cyan)] transition-colors'
                  : ''
              }`}
            >
              <svg
                className="w-3.5 h-3.5 text-[var(--accent-cyan)]"
                fill="none"
                stroke="currentColor"
                viewBox="0 0 24 24"
                strokeWidth="2"
                strokeLinecap="round"
              >
                <rect x="3" y="4" width="18" height="18" rx="2"></rect>
                <line x1="16" y1="2" x2="16" y2="6"></line>
                <line x1="8" y1="2" x2="8" y2="6"></line>
                <line x1="3" y1="10" x2="21" y2="10"></line>
              </svg>
              {topCapsule.label}
            </button>
          </div>
        )}
        <div
          ref={contentRef}
          style={{ position: 'relative', height: totalHeight }}
          className={marquee ? 'select-none' : undefined}
        >
          {marquee && (
            <>
              <div
                aria-hidden="true"
                className="pointer-events-none absolute rounded-[2px] border border-[var(--accent-blue)] bg-[rgba(var(--accent-blue-rgb),0.12)] shadow-[0_0_0_1px_rgba(var(--accent-blue-rgb),0.2)]"
                style={{
                  left: Math.min(marquee.x1, marquee.x2),
                  top: Math.min(marquee.y1, marquee.y2),
                  width: Math.abs(marquee.x2 - marquee.x1),
                  height: Math.abs(marquee.y2 - marquee.y1),
                  zIndex: 40,
                }}
              />
              <div
                data-testid="marquee-count"
                role="status"
                aria-live="polite"
                className="glass-surface glass-surface--strong pointer-events-none absolute z-[41] flex items-center gap-1.5 whitespace-nowrap rounded-full px-2.5 py-1 text-caption font-medium text-[var(--text-primary)] shadow-lg"
                style={{
                  left: Math.max(4, Math.min(marquee.x1, marquee.x2)),
                  top: Math.max(4, Math.min(marquee.y1, marquee.y2) - 30),
                }}
              >
                已框选
                <span className="font-numeric font-semibold tabular-nums text-[var(--accent-blue)]">
                  {marqueeCount}
                </span>
                张
              </div>
            </>
          )}
          {visible}
        </div>
      </div>
    );
  }
);

VirtualGrid.displayName = 'VirtualGrid';

export default VirtualGrid;
