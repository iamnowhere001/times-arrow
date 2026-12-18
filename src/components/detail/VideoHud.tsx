import React from 'react';
import { VolumeIcon } from './VideoControlParts';
import Glyph from '@/components/common/Glyph';

/**
 * 中央操作反馈浮层（快进 / 快退 / 逐帧 / 倍速 / 音量 / 静音 / 续播）。
 *
 * 只负责画出来：显示什么、何时消失由 VideoPlayer 的定时器决定，
 * 这里不持有状态，也不自己播放动画（重放动画靠 `key={hud.id}` 触发）。
 */

/** 中央操作反馈的类型：方向键快进 / 快退、音量增减、静音、倍速与续播 */
export type HudKind = 'forward' | 'back' | 'volume' | 'muted' | 'speed' | 'frame' | 'resume';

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
  if (kind === 'speed') {
    return (
      <Glyph size={18} strokeWidth={2}>
        <path d="M4 17a8 8 0 1 1 16 0" />
        <path d="M12 13l4-4" />
        <path d="M4 20h16" />
      </Glyph>
    );
  }
  if (kind === 'frame') {
    return (
      <Glyph size={18} strokeWidth={2}>
        <path d="M7 5v14" />
        <path d="M18 6l-7 6 7 6z" />
      </Glyph>
    );
  }
  if (kind === 'resume') {
    return (
      <Glyph size={18} strokeWidth={2}>
        <circle cx="12" cy="12" r="9" />
        <path d="M12 7v5l3 2" />
      </Glyph>
    );
  }
  return (
    <Glyph size={18} strokeWidth={2.2}>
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
    </Glyph>
  );
};

export const VideoHud: React.FC<{ hud: VideoHudState }> = ({ hud }) => (
  <div className="absolute inset-0 z-10 flex items-center justify-center pointer-events-none">
    <div
      key={hud.id}
      className="glass-surface flex items-center gap-2 px-4 py-2.5 rounded-full text-[rgba(255,255,255,0.95)] animate-scaleIn"
    >
      <HudGlyph kind={hud.kind} />
      <span className="text-body-lg font-semibold tabular-nums">{hud.text}</span>
    </div>
  </div>
);
