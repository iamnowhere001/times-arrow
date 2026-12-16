import { Stat, StatPill } from '@/components/common/Stat';
import type { UpdatePillState } from '@/components/common/UpdatePill';
import { DotPinIcon } from '@/components/icons/dotPin';
import ViewHeader from '@/components/layout/ViewHeader';

interface LocationMapHeaderProps {
  onBack: () => void;
  /** 侧栏收起时补位显示的更新胶囊 */
  updatePill?: UpdatePillState;
  /** 没有任何带 GPS 的照片：统计区没有信息量，直接不渲染 */
  isEmpty: boolean;
  locationCount: number;
  photoCount: number;
  missingCount: number;
}

/** 地图视图标题栏：返回 + 地点 / 照片读数（窄窗口下只留标题） */
export default function LocationMapHeader({
  onBack,
  updatePill,
  isEmpty,
  locationCount,
  photoCount,
  missingCount,
}: LocationMapHeaderProps) {
  return (
    <ViewHeader onBack={onBack} updatePill={updatePill}>
      <div className="flex min-w-0 items-center gap-2.5">
        <h1 className="truncate text-heading font-semibold tracking-[-0.02em] text-[var(--text-primary)]">
          按地点浏览
        </h1>
        {!isEmpty && (
          <div className="hidden items-center gap-2 xl:flex">
            <StatPill
              icon={<DotPinIcon size={12} />}
              value={locationCount}
              unit="个地点"
              title="带 GPS 的拍摄地点数量"
            />
            <Stat value={photoCount} unit="张照片" emphasis="micro" />
            {missingCount > 0 && (
              <span className="text-micro text-[var(--text-quaternary)]">
                · 另有 {missingCount} 张未记录地点
              </span>
            )}
          </div>
        )}
      </div>
    </ViewHeader>
  );
}
