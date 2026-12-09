import React from 'react';
import type { RefObject } from 'react';
import { SLIDESHOW_INTERVAL_OPTIONS } from '@/lib/media/slideshow';
import Glyph from '@/components/common/Glyph';

export interface QuickLookToolbarProps {
  showControls: boolean;
  isFavorite: boolean;
  /** 缺省表示调用方不提供收藏能力：收藏按钮与分隔线整块不渲染 */
  onToggleFavorite?: () => void;
  zoom: {
    scale: number;
    /** 相对当前比例增减（工具栏用 ±0.25） */
    onZoom: (delta: number) => void;
    /** 回到适应窗口（1x） */
    onFit: () => void;
  };
  onRotate: (deg: number) => void;
  slideshow: {
    active: boolean;
    onToggle: () => void;
    /** 当前间隔（秒） */
    interval: number;
    onSelectInterval: (seconds: number) => void;
    menuOpen: boolean;
    onToggleMenu: () => void;
    onCloseMenu: () => void;
    /** 间隔菜单容器：用于「点到外面即收起」 */
    menuRef: RefObject<HTMLDivElement | null>;
  };
  onReset: () => void;
}

/** 工具栏按钮的统一外壳：间距 / 命中区 / 按下反馈只有一份 */
const TOOL_BTN =
  'w-10 h-10 flex items-center justify-center rounded-xl transition-all active:scale-90';
/** 暗底上的次级动作：常态半透明白，悬停转实白 */
const TOOL_TONE = 'text-[rgba(255,255,255,0.8)] hover:text-white hover:bg-[rgba(255,255,255,0.1)]';
/** 选中态用强调色，未选中回到次级动作 */
const tint = (active: boolean, color: string) =>
  active ? `text-[var(--accent-${color})] bg-[rgba(var(--accent-${color}-rgb),0.15)]` : TOOL_TONE;

const Divider = () => <div className="w-px h-5 bg-[rgba(255,255,255,0.2)] mx-1" />;

/** 放大镜：`plus` 决定镜内是「+」还是「−」，两个按钮共用同一张镜 */
const MagnifierIcon = ({ plus }: { plus?: boolean }) => (
  <Glyph size={20}>
    <circle cx="11" cy="11" r="8" />
    <line x1="21" y1="21" x2="16.65" y2="16.65" />
    {plus ? (
      <>
        <line x1="11" y1="8" x2="11" y2="14" />
        <line x1="8" y1="11" x2="14" y2="11" />
      </>
    ) : (
      <line x1="8" y1="11" x2="14" y2="11" />
    )}
  </Glyph>
);

/**
 * QuickLook 底部工具栏（仅图片模式）。
 *
 * 视频自带的控制条已足够完整，这里只服务图片：收藏 / 缩放 / 旋转 / 幻灯片 / 重置。
 * 纯展示：所有状态与动作都由调用方给出，组件本身不持有时序。
 */
const QuickLookToolbar: React.FC<QuickLookToolbarProps> = ({
  showControls,
  isFavorite,
  onToggleFavorite,
  zoom,
  onRotate,
  slideshow,
  onReset,
}) => {
  return (
    <div
      className={`absolute bottom-8 left-0 right-0 flex justify-center z-30 pointer-events-none transition-all duration-500 transform ${showControls ? 'translate-y-0 opacity-100' : 'translate-y-8 opacity-0'}`}
      inert={!showControls}
      onClick={(e) => e.stopPropagation()}
    >
      <div className="bg-[var(--bg-elevated)] backdrop-blur-xl border border-[rgba(255,255,255,0.1)] rounded-2xl px-2 py-2 flex items-center gap-1 shadow-2xl pointer-events-auto">
        {onToggleFavorite && (
          <>
            <button
              onClick={onToggleFavorite}
              className={`${TOOL_BTN} ${
                isFavorite
                  ? 'text-[var(--accent-pink)] hover:bg-[rgba(var(--accent-pink-rgb),0.15)]'
                  : 'text-[rgba(255,255,255,0.8)] hover:text-[var(--accent-pink)] hover:bg-[rgba(var(--accent-pink-rgb),0.12)]'
              }`}
              title={isFavorite ? '取消收藏（F）' : '收藏（F）'}
            >
              <Glyph size={20} fill={isFavorite ? 'currentColor' : 'none'}>
                <path d="M4.318 6.318a4.5 4.5 0 000 6.364L12 20.364l7.682-7.682a4.5 4.5 0 00-6.364-6.364L12 7.636l-1.318-1.318a4.5 4.5 0 00-6.364 0z" />
              </Glyph>
            </button>
            <Divider />
          </>
        )}

        <div className="flex items-center">
          <button
            onClick={() => zoom.onZoom(-0.25)}
            className={`${TOOL_BTN} ${TOOL_TONE}`}
            title="缩小（-）"
          >
            <MagnifierIcon />
          </button>
          <button
            onClick={zoom.onFit}
            className={`px-2 h-10 flex items-center justify-center text-xs font-semibold tabular-nums rounded-xl transition-all active:scale-90 ${TOOL_TONE}`}
            title="适应窗口（0）"
          >
            {Math.round(zoom.scale * 100)}%
          </button>
          <button
            onClick={() => zoom.onZoom(0.25)}
            className={`${TOOL_BTN} ${TOOL_TONE}`}
            title="放大（+）"
          >
            <MagnifierIcon plus />
          </button>
        </div>

        <Divider />

        <div className="flex items-center">
          <button
            onClick={() => onRotate(-90)}
            className={`${TOOL_BTN} ${TOOL_TONE}`}
            title="向左旋转（⇧R）"
          >
            <Glyph size={20}>
              <path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8" />
              <path d="M3 3v5h5" />
            </Glyph>
          </button>
          <button
            onClick={() => onRotate(90)}
            className={`${TOOL_BTN} ${TOOL_TONE}`}
            title="向右旋转（R）"
          >
            <Glyph size={20}>
              <path d="M21 12a9 9 0 1 1-9-9 9.75 9.75 0 0 1 6.74 2.74L21 8" />
              <path d="M21 3v5h-5" />
            </Glyph>
          </button>
        </div>

        <Divider />

        <button
          onClick={slideshow.onToggle}
          className={`${TOOL_BTN} ${tint(slideshow.active, 'cyan')}`}
          title={slideshow.active ? '暂停幻灯片（空格）' : '幻灯片播放（空格）'}
        >
          <Glyph size={18} fill="currentColor" stroke="none" strokeWidth={0}>
            {slideshow.active ? (
              <>
                <rect x="6" y="4" width="4" height="16" rx="1" />
                <rect x="14" y="4" width="4" height="16" rx="1" />
              </>
            ) : (
              <polygon points="5 3 19 12 5 21 5 3" />
            )}
          </Glyph>
        </button>

        {/* 间隔：播放前后都能调，选中即记忆（顶栏会同步显示当前秒数） */}
        <div className="relative" ref={slideshow.menuRef}>
          <button
            onClick={slideshow.onToggleMenu}
            className={`h-10 min-w-[44px] px-2 flex items-center justify-center rounded-xl font-numeric text-xs font-semibold tabular-nums transition-all active:scale-90 ${
              slideshow.menuOpen
                ? 'text-white bg-[rgba(255,255,255,0.14)]'
                : 'text-[rgba(255,255,255,0.8)] hover:text-white hover:bg-[rgba(255,255,255,0.1)]'
            }`}
            title="幻灯片间隔"
            aria-haspopup="menu"
            aria-expanded={slideshow.menuOpen}
            aria-label={`幻灯片间隔，当前 ${slideshow.interval} 秒`}
          >
            {slideshow.interval}s
          </button>
          {slideshow.menuOpen && (
            <div
              role="menu"
              aria-label="幻灯片间隔"
              className="absolute bottom-12 left-1/2 -translate-x-1/2 w-[132px] p-1 rounded-2xl bg-[var(--bg-modal)] backdrop-blur-xl border border-[rgba(255,255,255,0.12)] shadow-2xl animate-scaleIn"
            >
              {SLIDESHOW_INTERVAL_OPTIONS.map((seconds) => {
                const active = slideshow.interval === seconds;
                return (
                  <button
                    key={seconds}
                    role="menuitemradio"
                    aria-checked={active}
                    onClick={() => {
                      slideshow.onSelectInterval(seconds);
                      slideshow.onCloseMenu();
                    }}
                    className={`w-full flex items-center justify-between h-8 px-3 rounded-xl text-xs transition-colors ${
                      active
                        ? 'text-[var(--accent-cyan)] bg-[rgba(var(--accent-cyan-rgb),0.14)]'
                        : 'text-[rgba(255,255,255,0.78)] hover:text-white hover:bg-[rgba(255,255,255,0.1)]'
                    }`}
                  >
                    <span className="font-numeric tabular-nums">{seconds} 秒</span>
                    {active && (
                      <Glyph size={12} strokeWidth={2.5}>
                        <polyline points="20 6 9 17 4 12" />
                      </Glyph>
                    )}
                  </button>
                );
              })}
            </div>
          )}
        </div>

        <Divider />

        <button
          onClick={onReset}
          className="px-4 h-10 text-xs font-semibold uppercase tracking-wider text-[rgba(255,255,255,0.8)] hover:text-white hover:bg-[rgba(255,255,255,0.1)] rounded-xl transition-all active:scale-90"
          title="重置缩放与旋转（0）"
        >
          重置
        </button>
      </div>
    </div>
  );
};

export default QuickLookToolbar;
