import React, { memo, useMemo } from 'react';
import { Photo } from '@/types';
import { buildGridLayout, CARD_PADDING } from '@/lib/grid/justifiedLayout';
import { buildDayStartLabels, MOSAIC_GAP } from './timelineModel';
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
}

/**
 * 单个月份的「长卷」布局：复用图库的 justified 行几何，把照片按原始比例铺满整幅。
 *
 * 为什么不是水平胶片条：一个月的照片一多，横条会把大半内容藏到屏幕外，
 * 而滚动方向又是纵向的 —— 两种滚动叠在一起，回顾会变成操作。
 * 长卷让「向下 = 沿着时间走」只有一种方向，一个月有多少张都能一眼看全。
 *
 * 日期胶囊只落在当天第一张：它们像胶卷边缘的日期码，提示时间在走，
 * 又不会给每张照片都加一块角标。
 */
const TimelineMosaicBase: React.FC<TimelineMosaicProps> = ({
  photos,
  width,
  rowHeight,
  label,
  onQuickLook,
}) => {
  const layout = useMemo(
    () => buildGridLayout(photos, width, rowHeight, MOSAIC_GAP),
    [photos, width, rowHeight]
  );
  const dayLabels = useMemo(() => buildDayStartLabels(photos), [photos]);
  // 长卷的预载只发生在纵向：上下各多一屏，横向没有可滚内容
  const { activeIds, registerRef } = useCardVisibility('320px 0px');

  if (layout.rows.length === 0) return null;

  return (
    <div role="group" aria-label={label} className="flex flex-col" style={{ gap: MOSAIC_GAP }}>
      {layout.rows.map((row, rowIndex) => (
        <div
          key={rowIndex}
          className="flex"
          style={{
            height: row.height + CARD_PADDING * 2,
            paddingTop: CARD_PADDING,
            paddingBottom: CARD_PADDING,
            gap: MOSAIC_GAP,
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
              dayLabel={dayLabels.get(cell.photo.id)}
            />
          ))}
        </div>
      ))}
    </div>
  );
};

const TimelineMosaic = memo(TimelineMosaicBase);

export default TimelineMosaic;
