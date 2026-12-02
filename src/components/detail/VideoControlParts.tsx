import React from 'react';

/**
 * 视频控制条的基础零件。
 *
 * 只放「图形相同、被控制条多处复用」的按钮 / 气泡 / 图标，尺寸与线宽由调用点决定；
 * 这里不持有任何播放状态，纯展示。
 */

export const ControlButton: React.FC<{
  label: string;
  onClick: () => void;
  active?: boolean;
  children: React.ReactNode;
}> = ({ label, onClick, active, children }) => (
  <button
    type="button"
    onClick={onClick}
    title={label}
    aria-label={label}
    className={`w-9 h-9 flex items-center justify-center rounded-lg transition-colors active:scale-95 ${
      active
        ? 'text-[var(--accent-blue)] bg-[rgba(var(--accent-blue-rgb),0.15)]'
        : 'text-[rgba(255,255,255,0.85)] hover:text-white hover:bg-[rgba(255,255,255,0.12)]'
    }`}
  >
    {children}
  </button>
);

export const Popover: React.FC<{ children: React.ReactNode }> = ({ children }) => (
  <div className="absolute bottom-full right-0 mb-2 py-1 min-w-[88px] rounded-xl bg-[rgba(22,20,18,0.96)] backdrop-blur-xl border border-[rgba(255,255,255,0.14)] shadow-2xl animate-scaleIn origin-bottom-right">
    {children}
  </div>
);

export const PopoverItem: React.FC<{
  active?: boolean;
  onClick: () => void;
  children: React.ReactNode;
}> = ({ active, onClick, children }) => (
  <button
    type="button"
    onClick={onClick}
    className={`w-full px-3 py-1.5 text-left text-xs font-medium whitespace-nowrap transition-colors ${
      active
        ? 'text-[var(--accent-blue)] bg-[rgba(var(--accent-blue-rgb),0.14)]'
        : 'text-[rgba(255,255,255,0.82)] hover:bg-[rgba(255,255,255,0.1)] hover:text-white'
    }`}
  >
    {children}
  </button>
);

/** 快退 10 秒：环形箭头 + 数字 */
export const RewindIcon: React.FC = () => (
  <span className="relative flex items-center justify-center">
    <svg
      width="20"
      height="20"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="M11 19a8 8 0 1 0-7.4-5" />
      <path d="M3 4v5h5" />
    </svg>
    <span className="absolute text-[8px] font-bold leading-none pt-0.5">10</span>
  </span>
);

/** 快进 10 秒 */
export const ForwardIcon: React.FC = () => (
  <span className="relative flex items-center justify-center">
    <svg
      width="20"
      height="20"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="M13 19a8 8 0 1 1 7.4-5" />
      <path d="M21 4v5h-5" />
    </svg>
    <span className="absolute text-[8px] font-bold leading-none pt-0.5">10</span>
  </span>
);

/** 音量图标：按档位切换静音 / 低 / 高 */
export const VolumeIcon: React.FC<{ level: number }> = ({ level }) => {
  if (level <= 0) {
    return (
      <svg
        width="18"
        height="18"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        <polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5" fill="currentColor" stroke="none" />
        <line x1="23" y1="9" x2="17" y2="15" />
        <line x1="17" y1="9" x2="23" y2="15" />
      </svg>
    );
  }
  return (
    <svg
      width="18"
      height="18"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5" fill="currentColor" stroke="none" />
      {level < 0.55 ? (
        <path d="M15.5 8.5a5 5 0 0 1 0 7" />
      ) : (
        <>
          <path d="M15.5 8.5a5 5 0 0 1 0 7" />
          <path d="M18.5 5.5a9 9 0 0 1 0 13" />
        </>
      )}
    </svg>
  );
};
