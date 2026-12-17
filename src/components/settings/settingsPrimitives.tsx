import React from 'react';
import Glyph from '@/components/common/Glyph';

/**
 * 设置模块的共用原语（2026-12-14 拆分）。
 *
 * 拆分动机不是「文件太长」，而是**同一档视觉只该有一份实现**：行、动作按钮、
 * 状态徽标原先散在 1154 行的 SettingsView 里，缓存面板与关于页各自写了一套
 * 近似但有细微差别的按钮与间距。收敛到这里之后，「设置里的行长什么样」只有一个答案，
 * 改一次全部跟着变。
 *
 * 只放**设置内部**复用的东西。`SearchField` 与图标外壳这类跨模块的仍在原处
 * （`common/Glyph`），避免这里变成第二个通用组件库。
 */

/* ------------------------------------------------------------------ */
/* 版式常量                                                            */
/* ------------------------------------------------------------------ */

/** 页面留白：内容区高 640 - 46 顶栏，py-6 让最后一行不贴边 */
export const PAGE = 'mx-auto flex w-full max-w-[720px] flex-1 flex-col px-7 py-6';

/**
 * 分组卡。
 *
 * `--bg-card` 在浅色下是 72% 白、深色下是 4% 暖白：两种主题都靠「背景比卡片深一档」
 * 让行浮起来，因此描边只留最淡的一层，重量交给底色与极轻的投影。
 */
export const CARD =
  'overflow-hidden rounded-md border border-[var(--border-subtle)] bg-[var(--bg-card)] shadow-[var(--shadow-sm)]';

const ACTION_BASE =
  'inline-flex shrink-0 items-center gap-1.5 rounded-sm px-2.5 py-1.5 text-body font-medium transition-all duration-120 outline-hidden focus-visible:ring-2 focus-visible:ring-[rgba(var(--accent-blue-rgb),0.5)] active:scale-[0.98] disabled:pointer-events-none disabled:opacity-40';

/** 次级动作：设置里 90% 的按钮。悬停才给琥珀，静态保持中性，不与内容抢注意力 */
export const ACTION_SECONDARY = `${ACTION_BASE} border border-[var(--border-default)] bg-[var(--bg-glass)] text-[var(--text-secondary)] hover:border-[var(--border-hover)] hover:bg-[var(--bg-glass-hover)] hover:text-[var(--text-primary)]`;

/** 主动作：只给「还没配置、需要你处理」的那一项（未配置密钥的 AI 分析）。
 * 一旦配置完成就退回次级 —— 琥珀在设置里是「有事等你」，不是装饰。
 */
export const ACTION_PRIMARY = `${ACTION_BASE} bg-[var(--accent-blue)] text-[var(--accent-contrast)] hover:bg-[var(--accent-blue-hover)]`;

/**
 * 整行按钮里的动作视觉：不再是独立 `<button>`（整行已经是按钮，嵌套按钮非法），
 * 悬停由整行的 `group` 驱动，所以把 `hover:` 换成 `group-hover:`。
 */
const ROW_ACTION_BASE =
  'inline-flex shrink-0 items-center gap-1.5 rounded-sm px-2.5 py-1.5 text-body font-medium transition-all duration-120';
const ROW_ACTION_SECONDARY = `${ROW_ACTION_BASE} border border-[var(--border-default)] bg-[var(--bg-glass)] text-[var(--text-secondary)] group-hover:border-[var(--border-hover)] group-hover:bg-[var(--bg-glass-hover)] group-hover:text-[var(--text-primary)]`;
const ROW_ACTION_PRIMARY = `${ROW_ACTION_BASE} bg-[var(--accent-blue)] text-[var(--accent-contrast)] group-hover:bg-[var(--accent-blue-hover)]`;

/** 三级动作：缓存面板内部，只考文字与悬停底的层级。仍按 12px 起 —— 11px 的可点文字太轻 */
export const ACTION_QUIET =
  'inline-flex shrink-0 items-center gap-1 rounded-xs px-2 py-1 text-body font-medium text-[var(--text-tertiary)] transition-colors duration-120 outline-hidden hover:bg-[var(--bg-glass-hover)] hover:text-[var(--text-primary)] focus-visible:ring-2 focus-visible:ring-[rgba(var(--accent-blue-rgb),0.5)] disabled:pointer-events-none disabled:opacity-40';

/* ------------------------------------------------------------------ */
/* 分组标题与行                                                        */
/* ------------------------------------------------------------------ */

/**
 * 页面标题。
 *
 * 比面板顶栏面包屑大一档（20 vs 15）：进面板先看到「在哪」，再看到「这一页是什么」，
 * 两层标题不该同字号 —— 同字号时两个「通用」会读成重复，而不是层级。
 */
export const PageHeading: React.FC<{ title: string; desc: React.ReactNode }> = ({
  title,
  desc,
}) => (
  <div className="mb-5">
    <h1 className="text-heading font-semibold tracking-[-0.015em] text-[var(--text-primary)]">
      {title}
    </h1>
    <p className="mt-1 max-w-[56ch] text-body leading-relaxed text-[var(--text-secondary)]">
      {desc}
    </p>
  </div>
);

/** 分组标题：与详情面板 / 侧栏共用 `.section-label` 那一档，不另起字号 */
export const SectionLabel: React.FC<{ children: React.ReactNode; className?: string }> = ({
  children,
  className = '',
}) => <h2 className={`section-label mb-2 px-1 ${className}`}>{children}</h2>;

interface SettingsRowProps {
  icon: React.ReactNode;
  title: string;
  desc: React.ReactNode;
  /** 标题右侧的状态徽标 */
  badge?: React.ReactNode;
  /** 说明下方的一行本机事实（计数 / 占用 / 时间） */
  meta?: React.ReactNode;
  /** 右侧动作的文案（视觉上像按钮，实际由整行承担点击） */
  actionLabel?: string;
  actionTone?: 'secondary' | 'primary';
  /** 整行点击动作；不传则渲染为静态行 */
  onClick?: () => void;
  /** 展开 / 收起型行的无障碍状态 */
  ariaExpanded?: boolean;
  ariaControls?: string;
}

/**
 * 一行设置：图标 → 标题（+ 徽标）→ 说明 → 本机事实 → 右侧动作。
 *
 * 说明与事实分成两层而不是揉成一句：说明是「这一项能干什么」（不随状态变），
 * 事实是「你现在是什么样」（随磁盘变）。混在一起会让每次刷新都改写同一段文字，
 * 用户也难以区分哪句是承诺、哪句是现状。
 *
 * **整行是一个按钮**：上一版是「静态 div + 右侧小按钮」，但整行仍有 hover 高亮 ——
 * 看起来哪儿都能点，点标题与说明却没反应。现在整行承担点击、右侧只画动作外观，
 * 键盘 Tab 一次就能到，不再需要在行里找那个按钮。内部只用 phrasing 元素
 * （span / 块级 span），避免把 div / p 塞进 button 的不规范嵌套。
 */
export const SettingsRow: React.FC<SettingsRowProps> = ({
  icon,
  title,
  desc,
  badge,
  meta,
  actionLabel,
  actionTone = 'secondary',
  onClick,
  ariaExpanded,
  ariaControls,
}) => {
  const content = (
    <>
      <span
        aria-hidden="true"
        className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-sm border border-[rgba(var(--accent-blue-rgb),0.16)] bg-[rgba(var(--accent-blue-rgb),0.08)] text-[var(--accent-blue)]"
      >
        {icon}
      </span>
      <span className="min-w-0 flex-1">
        <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <span className="text-body font-semibold text-[var(--text-primary)]">{title}</span>
          {badge}
        </span>
        <span className="mt-0.5 block text-pretty text-body leading-relaxed text-[var(--text-secondary)]">
          {desc}
        </span>
        {meta && <span className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1">{meta}</span>}
      </span>
      {actionLabel && (
        <span
          className={`mt-0.5 ${actionTone === 'primary' ? ROW_ACTION_PRIMARY : ROW_ACTION_SECONDARY}`}
        >
          {actionLabel}
        </span>
      )}
    </>
  );

  if (!onClick) {
    return <div className="flex items-start gap-3 px-4 py-4">{content}</div>;
  }

  return (
    <button
      type="button"
      onClick={onClick}
      aria-expanded={ariaExpanded}
      aria-controls={ariaControls}
      className="group flex w-full items-start gap-3 px-4 py-4 text-left transition-colors duration-120 outline-hidden hover:bg-[var(--bg-glass-hover)] focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[rgba(var(--accent-blue-rgb),0.5)] active:bg-[var(--bg-glass-active)]"
    >
      {content}
    </button>
  );
};

/* ------------------------------------------------------------------ */
/* 状态徽标与事实                                                      */
/* ------------------------------------------------------------------ */

type Tone = 'neutral' | 'accent' | 'success' | 'warning' | 'danger';

const TONE_DOT: Record<Tone, string> = {
  neutral: 'bg-[var(--text-quaternary)]',
  accent: 'bg-[var(--accent-blue)]',
  success: 'bg-[var(--accent-green)]',
  warning: 'bg-[var(--accent-orange)]',
  danger: 'bg-[var(--accent-pink)]',
};

const TONE_TEXT: Record<Tone, string> = {
  neutral: 'text-[var(--text-tertiary)]',
  accent: 'text-[var(--accent-blue)]',
  success: 'text-[var(--accent-green)]',
  warning: 'text-[var(--accent-orange)]',
  danger: 'text-[var(--accent-pink)]',
};

/** 圆点 + 短词的徽标。用圆点而不是色块：设置页里颜色只该出现在「需要注意」的地方 */
export const StatusBadge: React.FC<{ tone?: Tone; children: React.ReactNode }> = ({
  tone = 'neutral',
  children,
}) => (
  <span
    className={`inline-flex items-center gap-1 rounded-full border border-[var(--border-subtle)] px-1.5 py-[1px] text-micro font-medium ${TONE_TEXT[tone]}`}
  >
    <span aria-hidden="true" className={`h-1 w-1 rounded-full ${TONE_DOT[tone]}`} />
    {children}
  </span>
);

/** 行内事实：不画胶囊，只用「值 + 单位」与中点分隔，密度换可读性 */
export const Fact: React.FC<{ children: React.ReactNode; tone?: Tone }> = ({
  children,
  tone = 'neutral',
}) => (
  <span className={`text-micro leading-relaxed ${TONE_TEXT[tone]} font-medium`}>{children}</span>
);

/** 事实之间的分隔点，避免每处手写 `·` 与间距 */
export const FactDot: React.FC = () => (
  <span aria-hidden="true" className="text-micro text-[var(--text-quaternary)]">
    ·
  </span>
);

/** 占用进度：ratio 0–1。超过 80% 转橙，满格转红 —— 修剪会删掉最久未访问的缩略图 */
export const Meter: React.FC<{ ratio: number; label?: string }> = ({ ratio, label }) => {
  const clamped = Math.max(0, Math.min(1, ratio));
  const fill =
    clamped >= 0.95
      ? 'bg-[var(--accent-pink)]'
      : clamped >= 0.8
        ? 'bg-[var(--accent-orange)]'
        : 'bg-[var(--accent-blue)]';
  return (
    <div
      role="progressbar"
      aria-valuenow={Math.round(clamped * 100)}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-label={label ?? '占用比例'}
      className="h-1 w-full overflow-hidden rounded-full bg-[var(--border-subtle)]"
    >
      <div
        className={`h-full rounded-full transition-[width] duration-240 ease-out ${fill}`}
        style={{ width: `${clamped * 100}%` }}
      />
    </div>
  );
};

/* ------------------------------------------------------------------ */
/* 图标                                                                */
/* ------------------------------------------------------------------ */

/** 关闭字形：sheet 形态的出口用 × 而不是返回箭头 —— 它不是「回到上一页」，是「收起」 */
export const CloseGlyph = () => (
  <Glyph size={15} strokeWidth={2}>
    <path d="M6 6l12 12M18 6L6 18" />
  </Glyph>
);

export const SearchIcon = () => (
  <Glyph size={14} strokeWidth={2}>
    <circle cx="11" cy="11" r="7" />
    <line x1="20" y1="20" x2="16.2" y2="16.2" />
  </Glyph>
);

export const DatabaseIcon = () => (
  <Glyph size={17}>
    <ellipse cx="12" cy="5.5" rx="7.5" ry="3" />
    <path d="M4.5 5.5v6c0 1.7 3.4 3 7.5 3s7.5-1.3 7.5-3v-6" />
    <path d="M4.5 11.5v6c0 1.7 3.4 3 7.5 3s7.5-1.3 7.5-3v-6" />
  </Glyph>
);

export const SparklesIcon = () => (
  <Glyph size={17}>
    <path d="M12 3.5l1.6 4.4L18 9.5l-4.4 1.6L12 15.5l-1.6-4.4L6 9.5l4.4-1.6L12 3.5z" />
    <path d="M18.5 15.5l.7 1.9 1.9.7-1.9.7-.7 1.9-.7-1.9-1.9-.7 1.9-.7.7-1.9z" />
  </Glyph>
);

/** 缓存管理：层叠的「可再生数据」，与数据库图标区分开 */
export const LayersIcon = () => (
  <Glyph size={17}>
    <path d="M12 3.5l8.5 4.5-8.5 4.5L3.5 8 12 3.5z" />
    <path d="M3.5 12.2L12 16.7l8.5-4.5" />
    <path d="M3.5 16.4L12 20.9l8.5-4.5" />
  </Glyph>
);

export const CheckIcon = () => (
  <Glyph size={11} strokeWidth={2.6}>
    <polyline points="4 12.5 9.5 18 20 6" />
  </Glyph>
);

export const ShieldIcon = () => (
  <Glyph size={15}>
    <path d="M12 3l7 3v5.5c0 4.3-2.9 7.6-7 9.5-4.1-1.9-7-5.2-7-9.5V6l7-3z" />
    <polyline points="8.8 12.2 11 14.4 15.4 9.8" />
  </Glyph>
);

/** 更新日志：回看的时钟，与「关于」的信息图标区分开 */
export const HistoryIcon = () => (
  <Glyph size={17}>
    <path d="M4 12a8 8 0 1 0 2.3-5.6" />
    <polyline points="4 4.5 4 8.5 8 8.5" />
    <polyline points="12 7.5 12 12 15 14" />
  </Glyph>
);

/* ------------------------------------------------------------------ */
/* 时间                                                                */
/* ------------------------------------------------------------------ */

/**
 * 相对时间：设置页里问的是「多久以前」，不是「哪一天几点」。
 *
 * 超过 30 天回落成绝对日期 —— 「427 天前」看不出是哪次改的，反而不如日期。
 * 缺失（0 / 非有限值）返回 null，由调用方决定整条事实要不要出现，
 * 不要在这里编一个「刚刚」。
 */
export const relativeTime = (timestamp: number | null | undefined): string | null => {
  if (!timestamp || !Number.isFinite(timestamp)) return null;
  const diff = Date.now() - timestamp;
  if (diff < 0) return '刚刚';
  const minute = 60_000;
  const hour = 60 * minute;
  const day = 24 * hour;
  if (diff < minute) return '刚刚';
  if (diff < hour) return `${Math.floor(diff / minute)} 分钟前`;
  if (diff < day) return `${Math.floor(diff / hour)} 小时前`;
  if (diff < 30 * day) return `${Math.floor(diff / day)} 天前`;
  return new Date(timestamp).toLocaleDateString(undefined, { year: 'numeric', month: 'short' });
};
