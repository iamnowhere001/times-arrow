import React, { useState } from 'react';
import { Stat } from '@/components/common/Stat';
// 种类定义与判定都在 lib 里（见 libraryViewState.ts），组件只负责按种类挑图形与语气
import type { EmptyKind } from '@/lib/filter/libraryViewState';

export type { EmptyKind };

/**
 * 图库的六种空状态（K27）。
 *
 * 此前六种共用一个模板，只是换了文案：第一印象（完全为空的首屏）与
 * 「搜不到」「筛不到」这类过程态长着同一张脸。而首屏是这块界面里唯一
 * 一整屏、且尚未被任何内容占据的画布 —— 它值得被单独设计一次。
 *
 * 于是这里分成两种：
 *   - `WelcomeEmptyState`：首屏。主视觉是一叠照片，下面是一个真正可投放的区域，
 *     再跟三条信任要点 —— 它回答「我该做什么」，而不是「我的照片在哪」；
 *   - `QuietEmptyState`：其余五种。保持克制（一个小图形 + 一行结论 + 一个出口），
 *     但按 `kind` 区分语气 —— 搜索与筛选是「没找到」，隐藏与收藏是「这里还空着」，
 *     两者不该用同一种颜色说话。
 *
 * 点阵地图（K30）留给「按地点」视图：在首屏用掉之后，那个视图的辨识度就弱了一半。
 */

/** 语气色：图形的底色与描边。冷 = 没找到；暖 = 还没开始；粉 = 与收藏有关 */
type Tone = 'cold' | 'neutral' | 'warm' | 'heart';

const TONE_CLASS: Record<Tone, string> = {
  cold: 'bg-[rgba(var(--accent-blue-rgb),0.07)] text-[var(--text-tertiary)] border-[rgba(var(--accent-blue-rgb),0.14)]',
  neutral: 'bg-[var(--bg-glass)] text-[var(--text-tertiary)] border-[var(--border-subtle)]',
  warm: 'bg-[rgba(var(--accent-blue-rgb),0.12)] text-[var(--accent-blue)] border-[rgba(var(--accent-blue-rgb),0.28)]',
  heart:
    'bg-[rgba(var(--accent-pink-rgb),0.12)] text-[var(--accent-pink)] border-[rgba(var(--accent-pink-rgb),0.28)]',
};

/** 每种空状态一个图形：不用同一张「空照片」，否则六种状态又变回一张脸 */
const Glyph: React.FC<{ kind: Exclude<EmptyKind, 'library'> }> = ({ kind }) => {
  const common = {
    width: 26,
    height: 26,
    viewBox: '0 0 24 24',
    fill: 'none',
    stroke: 'currentColor',
    strokeWidth: 1.6,
    strokeLinecap: 'round' as const,
    strokeLinejoin: 'round' as const,
  };
  switch (kind) {
    case 'search':
      return (
        <svg {...common}>
          <circle cx="11" cy="11" r="7" />
          <line x1="16.5" y1="16.5" x2="21" y2="21" />
        </svg>
      );
    case 'filter':
      return (
        <svg {...common}>
          <line x1="3" y1="6" x2="21" y2="6" />
          <line x1="6" y1="12" x2="18" y2="12" />
          <line x1="10" y1="18" x2="14" y2="18" />
        </svg>
      );
    case 'media':
      return (
        <svg {...common}>
          <rect x="3" y="4" width="18" height="16" rx="2.5" />
          <circle cx="9" cy="10" r="1.6" />
          <polyline points="21 15.5 16 10.5 5 19" />
        </svg>
      );
    case 'folder':
      // 文件夹轮廓 + 一条斜线：说的是「这个文件夹里没有」，不是「整个库没有」
      return (
        <svg {...common}>
          <path d="M3 7a2 2 0 0 1 2-2h3.5l2 2H19a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7z" />
          <line x1="4" y1="19" x2="20" y2="5" />
        </svg>
      );
    case 'favorites':
      return (
        <svg {...common}>
          <path d="M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 0 0-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 0 0 0-7.78z" />
        </svg>
      );
    case 'album':
      // 相簿轮廓：说的是「这本还没装东西」，与「图库空」区分开
      return (
        <svg {...common}>
          <rect x="3" y="5" width="18" height="14" rx="2.5" />
          <path d="M3 9h18" />
          <circle cx="8.5" cy="14" r="1.6" />
        </svg>
      );
  }
};

const KIND_TONE: Record<Exclude<EmptyKind, 'library'>, Tone> = {
  search: 'cold',
  filter: 'cold',
  media: 'neutral',
  // 空文件夹不是「没找到」，是「这里本来就没放东西」—— 语气偏中性，不用冷色报错
  folder: 'neutral',
  favorites: 'heart',
  // 空相簿同理：刚建好还没放东西，是正常状态
  album: 'neutral',
};

/* ------------------------------------------------------------------ */
/* 首屏：唯一一整屏的空白，按封面设计                                    */
/* ------------------------------------------------------------------ */

interface WelcomeEmptyStateProps {
  title: string;
  description: string;
  onImport?: () => void;
}

/** 三条信任要点的小图标：图形固定 12px，颜色交给所在行 */
const TrustGlyph: React.FC<{ kind: 'shield' | 'trash' | 'lock' }> = ({ kind }) => {
  const common = {
    width: 12,
    height: 12,
    viewBox: '0 0 24 24',
    fill: 'none',
    stroke: 'currentColor',
    strokeWidth: 1.9,
    strokeLinecap: 'round' as const,
    strokeLinejoin: 'round' as const,
    'aria-hidden': true,
  };
  switch (kind) {
    case 'shield':
      return (
        <svg {...common}>
          <path d="M12 3l7 3v5c0 4.5-3 7.5-7 9-4-1.5-7-4.5-7-9V6l7-3z" />
          <path d="M9.5 12l1.8 1.8 3.4-3.6" />
        </svg>
      );
    case 'trash':
      return (
        <svg {...common}>
          <path d="M4 7h16" />
          <path d="M9 7V4h6v3" />
          <path d="M6 7l1 13h10l1-13" />
        </svg>
      );
    case 'lock':
      return (
        <svg {...common}>
          <rect x="5" y="10" width="14" height="10" rx="2" />
          <path d="M8 10V7a4 4 0 018 0v3" />
        </svg>
      );
  }
};

/**
 * 一叠照片：首屏的回答是「你可以开始整理」，不是「你的照片在地图哪里」。
 * 三层错位相纸 + 极淡的琥珀画面，保持暗房色板，不引入新的饱和度。
 */
const PhotoStack: React.FC = () => (
  <div aria-hidden="true" className="relative mb-8 h-[128px] w-[196px] animate-fadeInUp">
    <div className="absolute left-1 top-5 h-[92px] w-[128px] -rotate-6 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-card)] shadow-[var(--shadow-photo)]" />
    <div className="absolute right-1 top-3 h-[92px] w-[128px] rotate-6 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-card)] shadow-[var(--shadow-photo)]" />
    <div className="absolute left-1/2 top-5 h-[104px] w-[146px] -translate-x-1/2 rounded-lg border border-[var(--border-default)] bg-[var(--bg-glass)] p-1.5 shadow-[var(--shadow-photo-hover)]">
      <div className="relative h-full w-full overflow-hidden rounded-sm bg-[linear-gradient(140deg,rgba(var(--accent-blue-rgb),0.26),rgba(var(--accent-blue-rgb),0.05))]">
        <span className="absolute right-2 top-2 h-3 w-3 rounded-full bg-[rgba(var(--accent-blue-rgb),0.55)]" />
        <span className="absolute -bottom-3 -left-2 h-12 w-16 rotate-12 rounded-[40%] bg-[rgba(var(--accent-blue-rgb),0.18)]" />
        <span className="absolute -bottom-4 left-8 h-12 w-20 -rotate-6 rounded-[40%] bg-[rgba(var(--accent-blue-rgb),0.12)]" />
      </div>
    </div>
    <div className="absolute inset-x-8 bottom-0 h-3 rounded-full bg-[rgba(0,0,0,0.18)] blur-md" />
  </div>
);

/**
 * 首屏空状态（P1-5 · 2026-12-02）。
 *
 * 三件事按顺序回答第一次打开应用时的三个念头：
 *   1. 我能做什么 —— 一叠照片 + 一个虚线投放区；
 *   2. 拖进来会怎样 —— 投放区本身就是落点，拖拽经过时整块亮起；
 *   3. 它会不会动我的文件 —— 底部三条信任要点，用 11px 横排，不占额外高度。
 */
export const WelcomeEmptyState: React.FC<WelcomeEmptyStateProps> = ({
  title,
  description,
  onImport,
}) => {
  const [isDragOver, setIsDragOver] = useState(false);

  return (
    <div className="flex flex-col items-center text-center">
      <PhotoStack />

      <h1
        className="mb-2.5 text-display font-semibold tracking-[-0.01em] text-[var(--text-primary)] animate-fadeInUp"
        style={{ animationDelay: '60ms' }}
      >
        {title}
      </h1>
      <p
        className="mb-7 max-w-[420px] text-body leading-relaxed text-[var(--text-secondary)] animate-fadeInUp"
        style={{ animationDelay: '120ms' }}
      >
        {description}
      </p>

      {onImport && (
        <div
          className="flex w-full max-w-[420px] flex-col items-center animate-fadeInUp"
          style={{ animationDelay: '180ms' }}
        >
          <div
            onDragOver={(event) => {
              event.preventDefault();
              setIsDragOver(true);
            }}
            onDragLeave={(event) => {
              if (event.currentTarget.contains(event.relatedTarget as Node)) return;
              setIsDragOver(false);
            }}
            onDrop={() => setIsDragOver(false)}
            className={`flex w-full flex-col items-center rounded-lg border border-dashed px-6 py-5 transition-colors duration-200 ${
              isDragOver
                ? 'border-[var(--accent-blue)] bg-[rgba(var(--accent-blue-rgb),0.1)]'
                : 'border-[var(--border-default)] bg-[var(--bg-glass)]'
            }`}
          >
            <p className="text-body font-medium text-[var(--text-secondary)]">
              {isDragOver ? '松开即可导入' : '把照片或文件夹拖到这里'}
            </p>
            <button
              type="button"
              onClick={onImport}
              className="mt-3 rounded-md bg-[linear-gradient(135deg,var(--accent-blue),var(--accent-blue-hover))] px-6 py-2.5 text-body font-semibold text-[var(--accent-contrast)] shadow-lg shadow-[rgba(var(--accent-blue-rgb),0.25)] transition-all duration-200 hover:brightness-110 active:scale-[0.98]"
            >
              导入照片或文件夹
            </button>
          </div>

          <ul className="mt-4 flex flex-wrap items-center justify-center gap-x-5 gap-y-2 text-micro text-[var(--text-secondary)]">
            <li className="flex items-center gap-1.5">
              <TrustGlyph kind="shield" />
              <span>不改动原文件</span>
            </li>
            <li className="flex items-center gap-1.5">
              <TrustGlyph kind="trash" />
              <span>删除进系统回收站</span>
            </li>
            <li className="flex items-center gap-1.5">
              <TrustGlyph kind="lock" />
              <span>全部本地，不上传</span>
            </li>
          </ul>
        </div>
      )}
    </div>
  );
};

/* ------------------------------------------------------------------ */
/* 其余五种：克制，但区分语气                                            */
/* ------------------------------------------------------------------ */

interface QuietEmptyStateProps {
  kind: Exclude<EmptyKind, 'library'>;
  title: string;
  description: string;
  /** 主出口（如「前往所有照片」） */
  onShowAll?: () => void;
  showAllLabel?: string;
  /** 次出口（如「清除搜索」） */
  onClearSearch?: () => void;
  /** 右上角的可选读数（如「库中 1,204 张」），帮用户判断是不是条件太窄 */
  hint?: React.ReactNode;
}

/**
 * 过程态空状态：一个图形 + 一句结论 + 一个出口。
 * `kind` 决定图形与语气色，六种状态因此不再共用一张脸。
 */
export const QuietEmptyState: React.FC<QuietEmptyStateProps> = ({
  kind,
  title,
  description,
  onShowAll,
  showAllLabel,
  onClearSearch,
  hint,
}) => {
  const tone = KIND_TONE[kind];
  return (
    <div className="flex flex-col items-center text-center">
      <div
        className={`mb-6 flex h-16 w-16 items-center justify-center rounded-lg border animate-fadeInUp ${TONE_CLASS[tone]}`}
      >
        {/* 静态插画在整屏空白里会显得「页面卡住了」，给它 3px / 6s 的呼吸；
            减小动态效果的偏好由全局降级兜住 */}
        <span className="animate-float flex">
          <Glyph kind={kind} />
        </span>
      </div>

      <p
        className="mb-2.5 text-title font-semibold text-[var(--text-primary)] animate-fadeInUp"
        style={{ animationDelay: '60ms' }}
      >
        {title}
      </p>
      <p
        className="mb-6 max-w-[400px] text-body leading-relaxed text-[var(--text-secondary)] animate-fadeInUp"
        style={{ animationDelay: '120ms' }}
      >
        {description}
      </p>

      {hint && (
        <div className="mb-5 animate-fadeInUp" style={{ animationDelay: '150ms' }}>
          {hint}
        </div>
      )}

      {(onShowAll || onClearSearch) && (
        <div
          className="flex items-center gap-3 animate-fadeInUp"
          style={{ animationDelay: '180ms' }}
        >
          {onShowAll && (
            <button
              type="button"
              onClick={onShowAll}
              className="rounded-md border border-[var(--border-default)] bg-[var(--bg-glass)] px-5 py-2.5 text-sm font-medium text-[var(--text-primary)] transition-all duration-200 hover:bg-[var(--bg-glass-hover)] active:scale-[0.98]"
            >
              {showAllLabel}
            </button>
          )}
          {onClearSearch && (
            <button
              type="button"
              onClick={onClearSearch}
              className="rounded-md border border-[var(--border-default)] bg-[var(--bg-glass)] px-5 py-2.5 text-sm font-medium text-[var(--text-primary)] transition-all duration-200 hover:bg-[var(--bg-glass-hover)] active:scale-[0.98]"
            >
              清除搜索
            </button>
          )}
        </div>
      )}
    </div>
  );
};

/** 空状态里最常见的旁注数字：让「是不是条件太窄」有个参照 */
export const EmptyStateHint: React.FC<{ value: React.ReactNode; unit: string }> = ({
  value,
  unit,
}) => <Stat value={value} unit={unit} label="库中" emphasis="micro" />;

export default WelcomeEmptyState;
