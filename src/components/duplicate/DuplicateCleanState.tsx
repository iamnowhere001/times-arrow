interface DuplicateCleanStateProps {
  onRecheck: () => void;
  /** 已标记为「不是重复」的组数：主区不该只字不提，否则用户以为记录丢了 */
  ignoredCount?: number;
  /** 直接把「放宽阈值 / 换范围 / 取消只看完全重复」做成可点建议，空状态不再是死路 */
  suggestions?: { label: string; onClick: () => void }[];
}

/** 已检测过、无重复：绿色结论 + 放宽阈值的建议 */
export default function DuplicateCleanState({
  onRecheck,
  ignoredCount = 0,
  suggestions = [],
}: DuplicateCleanStateProps) {
  return (
    <div className="h-full flex items-center justify-center p-8 text-center">
      <div className="max-w-sm animate-fadeInUp">
        <div className="w-20 h-20 mx-auto mb-5 rounded-full bg-[rgba(var(--accent-green-rgb),0.1)] flex items-center justify-center">
          <svg
            className="w-10 h-10 text-[var(--accent-green)]"
            fill="none"
            stroke="currentColor"
            viewBox="0 0 24 24"
          >
            <path
              strokeLinecap="round"
              strokeLinejoin="round"
              strokeWidth={1.5}
              d="M9 12l2 2 4-4m6 2a9 9 0 11-18 0 9 9 0 0118 0z"
            />
          </svg>
        </div>
        <h3 className="text-lg font-semibold text-[var(--text-primary)] mb-2">未检测到重复照片</h3>
        <p className="text-body-lg text-[var(--text-secondary)] mb-6">
          当前图库里既没有完全相同的副本，也没有足够相似的照片。放宽检测参数中的相似度阈值，可以找出更细微的重复。
        </p>
        {ignoredCount > 0 && (
          <p className="mb-5 text-micro leading-relaxed text-[var(--text-quaternary)]">
            另有 {ignoredCount}{' '}
            组已被你标记为「不是重复」，没有算在结果里；可在右侧「已忽略」中恢复。
          </p>
        )}
        <div className="flex flex-wrap items-center justify-center gap-2">
          {suggestions.map((suggestion, index) => (
            <button
              key={suggestion.label}
              onClick={suggestion.onClick}
              className={
                index === 0
                  ? 'px-5 py-2 text-body-lg font-semibold text-[var(--accent-contrast)] bg-[linear-gradient(135deg,var(--accent-blue),var(--accent-blue-hover))] rounded-xl shadow-lg shadow-[rgba(var(--accent-blue-rgb),0.25)] hover:brightness-110 transition-all duration-200 active:scale-[0.98]'
                  : 'px-5 py-2 text-body-lg font-medium text-[var(--text-secondary)] border border-[var(--border-default)] bg-[var(--bg-glass)] rounded-xl hover:text-[var(--text-primary)] hover:bg-[var(--bg-glass-hover)] transition-all duration-200 active:scale-[0.98]'
              }
            >
              {suggestion.label}
            </button>
          ))}
          <button
            onClick={onRecheck}
            className="px-5 py-2 text-body-lg font-medium text-[var(--text-secondary)] border border-[var(--border-default)] bg-[var(--bg-glass)] rounded-xl hover:text-[var(--text-primary)] hover:bg-[var(--bg-glass-hover)] transition-all duration-200 active:scale-[0.98]"
          >
            重新检测
          </button>
        </div>
      </div>
    </div>
  );
}
