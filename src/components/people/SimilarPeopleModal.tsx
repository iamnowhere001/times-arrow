import React, { useMemo, useState } from 'react';
import ModalShell from '@/components/common/ModalShell';
import type { FacePerson, FaceSimilarPair } from '@/types';
import { displayPersonName } from '@/lib/people/peopleList';

interface SimilarPeopleModalProps {
  isOpen: boolean;
  people: FacePerson[];
  pairs: FaceSimilarPair[];
  /** 实际参与比较的人物数 */
  checked: number;
  /** 人物过多时只比较了照片最多的一部分 */
  truncated: boolean;
  loading: boolean;
  busy: boolean;
  onClose: () => void;
  onMerge: (a: FacePerson, b: FacePerson) => void;
  onRefresh: () => void;
}

const pairKey = (pair: FaceSimilarPair) =>
  pair.aId < pair.bId ? `${pair.aId}|${pair.bId}` : `${pair.bId}|${pair.aId}`;

const Cover: React.FC<{ person: FacePerson }> = ({ person }) => (
  <span className="h-11 w-11 shrink-0 overflow-hidden rounded-full bg-[var(--bg-card)]">
    {person.coverUrl ? (
      <img src={person.coverUrl} alt="" draggable={false} className="h-full w-full object-cover" />
    ) : (
      <span className="flex h-full w-full items-center justify-center text-micro text-[var(--text-tertiary)]">
        人
      </span>
    )}
  </span>
);

/**
 * 相似人物建议面板。
 *
 * 编辑距离与聚类阈值的取舍决定了「同一个人被分成多组」是常态，合并入口不能
 * 只藏在「多选 + 合并」后面：用户得先猜哪几组可能是同一人。这里直接把
 * 质心相似的组合列出来，逐对确认，避免整批误合并。
 */
const SimilarPeopleModal: React.FC<SimilarPeopleModalProps> = ({
  isOpen,
  people,
  pairs,
  checked,
  truncated,
  loading,
  busy,
  onClose,
  onMerge,
  onRefresh,
}) => {
  const [dismissed, setDismissed] = useState<Set<string>>(() => new Set());

  const byId = useMemo(() => new Map(people.map((person) => [person.id, person])), [people]);

  const visible = useMemo(
    () =>
      pairs
        .filter((pair) => !dismissed.has(pairKey(pair)))
        .flatMap((pair) => {
          const a = byId.get(pair.aId);
          const b = byId.get(pair.bId);
          return a && b ? [{ pair, a, b }] : [];
        }),
    [pairs, dismissed, byId]
  );

  const dismiss = (pair: FaceSimilarPair) =>
    setDismissed((prev) => new Set(prev).add(pairKey(pair)));

  return (
    <ModalShell
      isOpen={isOpen}
      onClose={onClose}
      zIndex={70}
      a11yDisabled={busy}
      ariaLabel="相似人物"
      panelClassName="flex max-h-[80vh] w-[520px] max-w-[92vw] flex-col overflow-hidden rounded-2xl border border-[var(--border-default)] bg-[var(--bg-elevated)] shadow-2xl animate-scaleIn"
    >
      <div className="border-b border-[var(--border-subtle)] px-6 py-5">
        <h3 className="text-lg font-semibold text-[var(--text-primary)]">相似人物</h3>
        <p className="mt-1 text-body-lg text-[var(--text-tertiary)]">
          按面孔特征找出可能是同一个人的分组。合并只调整归属，不修改照片；之后可用「重新识别」重建分组。
        </p>
        {checked > 0 && (
          <p className="mt-1 text-micro text-[var(--text-quaternary)]">
            已比较 {checked} 位人物
            {pairs.length > 0 ? ` · 找到 ${pairs.length} 组相似建议` : ''}
            {truncated ? '（人物较多，仅检查人脸最多的一部分）' : ''}
          </p>
        )}
      </div>

      <div className="flex-1 overflow-y-auto p-2">
        {loading ? (
          <div
            role="status"
            aria-live="polite"
            className="flex items-center justify-center gap-2 px-3 py-12 text-body text-[var(--text-tertiary)]"
          >
            <span className="h-4 w-4 animate-spin rounded-full border-2 border-[var(--border-default)] border-t-[var(--accent-blue)]" />
            正在比较人物特征…
          </div>
        ) : visible.length === 0 ? (
          <p className="px-3 py-12 text-center text-body text-[var(--text-tertiary)]">
            {pairs.length === 0 ? '没有发现明显相似的人物' : '建议已全部忽略，重新查找可恢复'}
          </p>
        ) : (
          <ul className="space-y-0.5">
            {visible.map(({ pair, a, b }) => (
              <li
                key={pairKey(pair)}
                className="flex items-center gap-3 rounded-lg px-3 py-2.5 transition-colors hover:bg-[var(--bg-glass-hover)]"
              >
                <Cover person={a} />
                <Cover person={b} />
                <div className="min-w-0 flex-1">
                  <p className="truncate text-body font-medium text-[var(--text-primary)]">
                    {displayPersonName(a)} · {displayPersonName(b)}
                  </p>
                  <p className="text-micro text-[var(--text-tertiary)]">
                    {a.photoCount} 张 / {b.photoCount} 张照片 · 相似度{' '}
                    <span className="font-numeric tabular-nums">
                      {Math.round(pair.similarity * 100)}%
                    </span>
                  </p>
                </div>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => onMerge(a, b)}
                  className="shrink-0 rounded-lg bg-[var(--accent-blue)] px-3 py-1.5 text-micro font-medium text-[var(--accent-contrast)] transition-opacity hover:opacity-90 disabled:opacity-40"
                >
                  合并
                </button>
                <button
                  type="button"
                  onClick={() => dismiss(pair)}
                  title="忽略这组建议（本次会话）"
                  aria-label={`忽略 ${displayPersonName(a)} 与 ${displayPersonName(b)} 的合并建议`}
                  className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-[var(--text-tertiary)] transition-colors hover:text-[var(--text-primary)]"
                >
                  ×
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>

      <div className="flex items-center justify-between border-t border-[var(--border-subtle)] px-6 py-4">
        <button
          type="button"
          onClick={() => {
            // 「重新查找」同时恢复被忽略的建议，与空态里「重新查找可恢复」的承诺保持一致
            setDismissed(new Set());
            onRefresh();
          }}
          disabled={loading || busy}
          className="rounded-lg px-2.5 py-1.5 text-body font-medium text-[var(--accent-blue)] transition-colors hover:bg-[rgba(var(--accent-blue-rgb),0.14)] disabled:opacity-40"
        >
          重新查找
        </button>
        <button
          type="button"
          onClick={onClose}
          className="rounded-lg px-4 py-1.5 text-body font-medium text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-glass-hover)]"
        >
          完成
        </button>
      </div>
    </ModalShell>
  );
};

export default SimilarPeopleModal;
