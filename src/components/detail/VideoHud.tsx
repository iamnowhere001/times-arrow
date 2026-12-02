import React from 'react';
import { VolumeIcon } from './VideoControlParts';

/**
 * 中央操作反馈浮层（快进 / 快退 / 音量 / 静音）。
 *
 * 只负责画出来：显示什么、何时消失由 VideoPlayer 的定时器决定，
 * 这里不持有状态，也不自己播放动画（重放动画靠 `key={hud.id}` 触发）。
 */

/** 中央操作反馈的类型：方向键快进 / 快退、音量增减、静音 */
export type HudKind = 'forward' | 'back' | 'volume' | 'muted';

export interface VideoHudState {
  /** 递增序号：仅用于强制重放淡入动画，避免连续按键时提示不刷新 */
  id: number;
  kind: HudKind;
  text: string;
}

/** 中央反馈图标：快进 / 快退用双箭头，音量复用音量图标 */
const HudGlyph: React.FC<{ kind: HudKind }> = ({ kind }) => {
  if (kind === 'volume') return <VolumeIcon level={0.8} />;
  if (kind === 'muted') return <VolumeIcon level={0} />;
  return (
    <svg
      width="18"
      height="18"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2.2"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      {kind === 'forward' ? (
        <>
          <path d="M5 5l7 7-7 7" />
          <path d="M13 5l7 7-7 7" />
        </>
      ) : (
        <>
          <path d="M19 5l-7 7 7 7" />
          <path d="M11 5l-7 7 7 7" />
        </>
      )}
    </svg>
  );
};

export const VideoHud: React.FC<{ hud: VideoHudState }> = ({ hud }) => (
  <div className="absolute inset-0 z-10 flex items-center justify-center pointer-events-none">
    <div
      key={hud.id}
      className="flex items-center gap-2 px-4 py-2.5 rounded-full bg-[rgba(20,18,16,0.64)] backdrop-blur-md border border-[rgba(255,255,255,0.14)] shadow-2xl text-[rgba(255,255,255,0.95)] animate-scaleIn"
    >
      <HudGlyph kind={hud.kind} />
      <span className="text-sm font-semibold tabular-nums">{hud.text}</span>
    </div>
  </div>
);
