import React, { memo, useMemo } from 'react';
import { Photo } from '@/types';
import { CARD_PADDING, type GridLayout } from '@/lib/grid/justifiedLayout';
import {
  DAY_HEADING_GAP,
  DAY_HEADING_HEIGHT,
  DAY_SECTION_GAP,
  MONTH_HEADER_HEIGHT,
  MOSAIC_GAP,
  buildDayMosaicLayout,
  buildMosaicLayout,
  formatMonthDay,
  formatWeekday,
  isMosaicRowCentered,
  type DayMosaicSection,
} from './timelineModel';
import TimelineCard from './TimelineCard';
import { useCardVisibility } from './useCardVisibility';

interface TimelineMosaicProps {
  photos: Photo[];
  /** 月份内容区可用宽度（已扣掉左侧装订线）；0 表示尚未测量 */
  width: number;
  /** justified 行的目标行高，由密度档位决定 */
  rowHeight: number;
  label: string;
  onQuickLook: (photo: Photo) => void;
  /** 今天的本地日历日 key（`calendarDayKey`），命中时在日标题上点亮「今天」 */
  todayKey?: number;
  /** 是否按自然日切章；未知时间没有日期，按连续长卷铺排 */
  groupByDay?: boolean;
}

/**
 * 单个月份的「长卷」布局：复用图库的 justified 行几何，把照片按原始比例铺满整幅。
 *
 * 为什么不是水平胶片条：一个月的照片一多，横条会把大半内容藏到屏幕外，
 * 而滚动方向又是纵向的 —— 两种滚动叠在一起，回顾会变成操作。
 * 长卷让「向下 = 沿着时间走」只有一种方向，一个月有多少张都能一眼看全。
 *
 * 长卷内再按「天」切章：每天一条吸顶在月份胶囊正下方的日期标题
 * （6月11日 · 周三 · 3 项），像胶卷边缘的日期码从角标升级成时间刻度——
 * 滚到月中时，你同时知道自己走到了哪一天。
 */
const TimelineMosaicBase: React.FC<TimelineMosaicProps> = ({
  photos,
  width,
  rowHeight,
  label,
  onQuickLook,
  todayKey,
  groupByDay = true,
}) => {
  const dayLayout = useMemo(
    () => (groupByDay ? buildDayMosaicLayout(photos, width, rowHeight, MOSAIC_GAP) : null),
    [groupByDay, photos, width, rowHeight]
  );
  // 未知时间不按日切章，沿用同一套长卷几何直接铺满
  const flatLayout = useMemo(
    () => (!groupByDay ? buildMosaicLayout(photos, width, rowHeight, MOSAIC_GAP) : null),
    [groupByDay, photos, width, rowHeight]
  );
  // 长卷的预载只发生在纵向：上下各多一屏，横向没有可滚内容
  const { activeIds, registerRef } = useCardVisibility('320px 0px');

  const renderRows = (layout: GridLayout) => (
    <div className="flex flex-col" style={{ gap: MOSAIC_GAP }}>
      {layout.rows.map((row, rowIndex) => (
        <div
          key={rowIndex}
          className="flex"
          style={{
            height: row.height + CARD_PADDING * 2,
            paddingTop: CARD_PADDING,
            paddingBottom: CARD_PADDING,
            gap: MOSAIC_GAP,
            justifyContent: isMosaicRowCentered(row, width) ? 'center' : undefined,
          }}
        >
          {row.cells.map((cell) => (
            /* cell.width 已含 1px 内边距；卡片自身的 1px 边框正好落在这里，
               再把宽度减 2 会让整行短 2n 像素，右侧出现一条越往下越宽的缝。 */
            <TimelineCard
              key={cell.photo.id}
              photo={cell.photo}
              width={cell.width}
              height={row.height}
              active={activeIds.has(cell.photo.id)}
              onOpen={onQuickLook}
              registerRef={registerRef}
            />
          ))}
        </div>
      ))}
    </div>
  );

  const renderDay = (day: DayMosaicSection) => {
    const dayLabel = day.timestamp
      ? `${formatMonthDay(day.timestamp)} ${formatWeekday(day.timestamp)}`
      : '未知时间';
    const isToday = Boolean(todayKey && day.dayKey === todayKey);
    return (
      <div
        key={day.dayKey}
        role="group"
        aria-label={`${dayLabel}，${day.count} 项`}
        data-day-key={day.dayKey}
      >
        {/* 日标题：吸附在月份胶囊（40px）正下方，整块背景盖住下方滚过的照片 */}
        <div
          className="sticky z-20 flex items-start bg-[var(--bg-primary)]"
          style={{ top: MONTH_HEADER_HEIGHT, height: DAY_HEADING_HEIGHT + DAY_HEADING_GAP }}
        >
          <div className="flex h-7 w-full items-center gap-2">
            <span className="flex items-baseline gap-1.5">
              <span className="text-body-lg font-semibold leading-none text-[var(--text-primary)]">
                {day.timestamp ? formatMonthDay(day.timestamp) : '未知时间'}
              </span>
              {day.timestamp > 0 && (
                <span className="text-caption leading-none text-[var(--text-tertiary)]">
                  {formatWeekday(day.timestamp)}
                </span>
              )}
            </span>
            {isToday && (
              <span className="inline-flex h-4 items-center rounded-full bg-[rgba(var(--accent-blue-rgb),0.14)] px-1.5 text-micro font-medium leading-none text-[var(--accent-blue)]">
                今天
              </span>
            )}
            <span className="font-numeric text-caption tabular-nums leading-none text-[var(--text-quaternary)]">
              {day.count} 项
            </span>
            <span
              aria-hidden
              className="h-px flex-1 bg-gradient-to-r from-[var(--border-default)] to-transparent"
            />
          </div>
        </div>
        {renderRows(day.layout)}
      </div>
    );
  };

  if (groupByDay) {
    if (!dayLayout || dayLayout.days.length === 0) return null;
    return (
      <div
        role="group"
        aria-label={label}
        className="flex flex-col"
        style={{ gap: DAY_SECTION_GAP }}
      >
        {dayLayout.days.map(renderDay)}
      </div>
    );
  }

  if (!flatLayout || flatLayout.rows.length === 0) return null;
  return (
    <div role="group" aria-label={label}>
      {renderRows(flatLayout)}
    </div>
  );
};

const TimelineMosaic = memo(TimelineMosaicBase);

export default TimelineMosaic;
