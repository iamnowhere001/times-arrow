/** 地图钉：与「按地点」的语义直接对应 */
export const MapPinIcon = ({ size = 14 }: { size?: number }) => (
  <svg
    width={size}
    height={size}
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="1.9"
    strokeLinecap="round"
    strokeLinejoin="round"
  >
    <path d="M20 10c0 6-8 12-8 12s-8-6-8-12a8 8 0 0 1 16 0z"></path>
    <circle cx="12" cy="10" r="3"></circle>
  </svg>
);

/** 复位视野：准星 */
export const CrosshairIcon = () => (
  <svg
    width="15"
    height="15"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="1.9"
    strokeLinecap="round"
    strokeLinejoin="round"
  >
    <circle cx="12" cy="12" r="7.5"></circle>
    <line x1="12" y1="2" x2="12" y2="5"></line>
    <line x1="12" y1="19" x2="12" y2="22"></line>
    <line x1="2" y1="12" x2="5" y2="12"></line>
    <line x1="19" y1="12" x2="22" y2="12"></line>
    <circle cx="12" cy="12" r="1.6" fill="currentColor" stroke="none"></circle>
  </svg>
);

export const MinusIcon = () => (
  <svg
    width="15"
    height="15"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="2"
    strokeLinecap="round"
  >
    <line x1="5" y1="12" x2="19" y2="12"></line>
  </svg>
);

/** 视频角标：与图库 / 时光画廊同一套语汇 */
export const DurationBadge = ({ text }: { text: string }) => (
  <span className="absolute bottom-1 right-1 z-20 rounded-md bg-black/62 px-1.5 py-0.5 font-numeric text-xs leading-none tabular-nums text-white/92">
    {text}
  </span>
);
