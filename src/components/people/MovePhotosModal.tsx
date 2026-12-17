import React, { useEffect, useMemo, useState } from 'react';
import ModalShell from '@/components/common/ModalShell';
import type { FacePerson } from '@/types';
import { displayPersonName } from '@/lib/people/peopleList';

interface MovePhotosModalProps {
  isOpen: boolean;
  /** 目标候选：已排除当前人物 */
  people: FacePerson[];
  /** 本次要移动的照片张数 */
  count: number;
  busy: boolean;
  onClose: () => void;
  onMove: (target: FacePerson) => void;
}

/**
 * 把选中的照片移到另一位人物。
 *
 * 一次点击即确认：移动只改人物归属，不移动磁盘文件，误操作可以再移回来，
 * 所以不做二次确认；搜索框用于人物多时按姓名快速定位。
 */
const MovePhotosModal: React.FC<MovePhotosModalProps> = ({
  isOpen,
  people,
  count,
  busy,
  onClose,
  onMove,
}) => {
  const [query, setQuery] = useState('');

  // 每次打开都回到空搜索，避免上次筛选条件残留让目标人物「不见了」
  useEffect(() => {
    if (isOpen) setQuery('');
  }, [isOpen]);

  const filtered = useMemo(() => {
    const keyword = query.trim().toLowerCase();
    if (!keyword) return people;
    return people.filter((person) => displayPersonName(person).toLowerCase().includes(keyword));
  }, [people, query]);

  return (
    <ModalShell
      isOpen={isOpen}
      onClose={onClose}
      zIndex={70}
      a11yDisabled={busy}
      ariaLabel="移动照片到其他人物"
      panelClassName="flex max-h-[80vh] w-[460px] max-w-[92vw] flex-col overflow-hidden rounded-2xl border border-[var(--border-default)] bg-[var(--bg-elevated)] shadow-2xl animate-scaleIn"
    >
      <div className="border-b border-[var(--border-subtle)] px-6 py-5">
        <h3 className="text-lg font-semibold text-[var(--text-primary)]">把 {count} 张照片移到…</h3>
        <p className="mt-1 text-body-lg text-[var(--text-tertiary)]">
          只调整人物归属，不移动磁盘文件，也不影响其他人物。
        </p>
        <input
          type="search"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder="搜索姓名"
          aria-label="搜索目标人物"
          className="mt-3 h-8 w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-input)] px-2.5 text-body text-[var(--text-primary)] outline-none placeholder:text-[var(--text-quaternary)] focus:border-[var(--accent-blue)] focus:ring-2 focus:ring-[rgba(var(--accent-blue-rgb),0.2)]"
        />
      </div>

      <div className="flex-1 overflow-y-auto p-2">
        {filtered.length === 0 ? (
          <p className="px-3 py-10 text-center text-body text-[var(--text-tertiary)]">
            {people.length === 0 ? '还没有其他人物可以接收照片' : '没有匹配的人物'}
          </p>
        ) : (
          <ul className="space-y-0.5">
            {filtered.map((person) => (
              <li key={person.id}>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => onMove(person)}
                  title={`移动到「${displayPersonName(person)}」`}
                  className="flex w-full items-center gap-3 rounded-lg px-3 py-2 text-left transition-colors duration-120 hover:bg-[var(--bg-glass-hover)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[rgba(var(--accent-blue-rgb),0.45)] disabled:opacity-50"
                >
                  <span className="h-9 w-9 shrink-0 overflow-hidden rounded-full bg-[var(--bg-card)]">
                    {person.coverUrl ? (
                      <img
                        src={person.coverUrl}
                        alt=""
                        draggable={false}
                        className="h-full w-full object-cover"
                      />
                    ) : (
                      <span className="flex h-full w-full items-center justify-center text-micro text-[var(--text-tertiary)]">
                        人
                      </span>
                    )}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-body font-medium text-[var(--text-primary)]">
                      {displayPersonName(person)}
                    </span>
                    <span className="block text-micro text-[var(--text-tertiary)]">
                      {person.photoCount} 张照片
                      {person.faceCount > person.photoCount ? ` · ${person.faceCount} 张人脸` : ''}
                    </span>
                  </span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>

      <div className="flex items-center justify-end border-t border-[var(--border-subtle)] px-6 py-4">
        <button
          type="button"
          onClick={onClose}
          className="rounded-lg px-4 py-1.5 text-body font-medium text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-glass-hover)]"
        >
          取消
        </button>
      </div>
    </ModalShell>
  );
};

export default MovePhotosModal;
