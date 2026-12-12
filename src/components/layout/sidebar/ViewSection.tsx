import React from 'react';
import { DotPinIcon } from '@/components/icons/dotPin';
import { BurstIcon, PeopleIcon, TimelineIcon } from '../sidebarIcons';
import { GROUP_CARD, NavRow, SectionLabel } from './parts';

/** 分组卡 · 视图：整页沉浸式入口，右端箭头表示会离开当前列表 */
interface ViewSectionProps {
  /** 库中是否有内容：空库时三行「导入后可用」的置灰入口只是一面墙，折成一句提示 */
  hasPhotos: boolean;
  isTimelineActive: boolean;
  isMapActive: boolean;
  isPeopleActive: boolean;
  isBurstsActive: boolean;
  onSelectTimeline: () => void;
  onSelectMap: () => void;
  onSelectPeople: () => void;
  onSelectBursts: () => void;
}

const ViewSection: React.FC<ViewSectionProps> = ({
  hasPhotos,
  isTimelineActive,
  isMapActive,
  isPeopleActive,
  isBurstsActive,
  onSelectTimeline,
  onSelectMap,
  onSelectPeople,
  onSelectBursts,
}) => (
  <section aria-label="视图" className={GROUP_CARD}>
    <SectionLabel title="按时间线、地图、人物或连拍重新查看照片">视图</SectionLabel>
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
          <NavRow
            icon={<BurstIcon />}
            label="连拍挑选"
            onClick={onSelectBursts}
            active={isBurstsActive}
            chevron
            title="把连拍分组，先淘汰糊了 / 曝光砸了的废片；建议保留项可逐组确认"
          />
        </>
      ) : (
        <p className="px-2 pb-1 pt-0.5 text-caption leading-relaxed text-[var(--text-secondary)]">
          添加照片后解锁：按地点 · 人像 · 连拍挑选
        </p>
      )}
    </div>
  </section>
);

export default React.memo(ViewSection);
