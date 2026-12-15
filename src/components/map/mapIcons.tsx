import Glyph from '@/components/common/Glyph';

/**
 * 地图专用图标。
 *
 * 只有「按地点浏览」用得到，所以不放进通用图标入口；
 * 描边口径与通用图标一致（24 网格 / 圆头圆角 / 1.9），差异只在图形本身。
 */

/** 地图钉：与「按地点」的语义直接对应 */
export const MapPinIcon = ({ size = 14 }: { size?: number }) => (
  <Glyph size={size} strokeWidth={1.9}>
    <path d="M20 10c0 6-8 12-8 12s-8-6-8-12a8 8 0 0 1 16 0z" />
    <circle cx="12" cy="10" r="3" />
  </Glyph>
);

/** 复位视野：准星 */
export const CrosshairIcon = () => (
  <Glyph size={15} strokeWidth={1.9}>
    <circle cx="12" cy="12" r="7.5" />
    <line x1="12" y1="2" x2="12" y2="5" />
    <line x1="12" y1="19" x2="12" y2="22" />
    <line x1="2" y1="12" x2="5" y2="12" />
    <line x1="19" y1="12" x2="22" y2="12" />
    <circle cx="12" cy="12" r="1.6" fill="currentColor" stroke="none" />
  </Glyph>
);

export const MinusIcon = () => (
  <Glyph size={15} strokeWidth={2} strokeLinejoin="miter">
    <line x1="5" y1="12" x2="19" y2="12" />
  </Glyph>
);

/** 视频角标：与图库 / 时光画廊同一套语汇 */
export const DurationBadge = ({ text }: { text: string }) => (
  <span className="absolute bottom-1 right-1 z-20 rounded-md bg-black/62 px-1.5 py-0.5 font-numeric text-caption leading-none tabular-nums text-white/92">
    {text}
  </span>
);
