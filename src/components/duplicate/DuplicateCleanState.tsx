interface DuplicateCleanStateProps {
  onRecheck: () => void;
}

/** 已检测过、无重复：绿色结论 + 放宽阈值的建议 */
export default function DuplicateCleanState({ onRecheck }: DuplicateCleanStateProps) {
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
        <p className="text-sm text-[var(--text-secondary)] mb-6">
          当前图库里既没有完全相同的副本，也没有足够相似的照片。放宽检测参数中的相似度阈值，可以找出更细微的重复。
        </p>
        <button
          onClick={onRecheck}
          className="px-5 py-2 text-sm font-medium text-[var(--text-secondary)] border border-[var(--border-default)] bg-[var(--bg-glass)] rounded-xl hover:text-[var(--text-primary)] hover:bg-[var(--bg-glass-hover)] transition-all duration-200 active:scale-[0.98]"
        >
          重新检测
        </button>
      </div>
    </div>
  );
}
