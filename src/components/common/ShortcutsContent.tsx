import React from 'react';
import { filterShortcutGroups } from '@/lib/settings/shortcuts';

/**
 * 快捷键分组内容：弹层（ShortcutsOverlay）与「设置 · 快捷键」页共用同一份数据与渲染。
 * 纯展示层，不接管任何逻辑；数据在 `lib/settings/shortcuts`（README「快捷键」一节保持一致）。
 */

/** 单个键位徽标，沿用全局 .kbd 样式，同一组合键内的键用 + 连接 */
const Key = ({ children }: { children: React.ReactNode }) => <kbd className="kbd">{children}</kbd>;

/**
 * 设置页里可带一段说明；弹层沿用原来的紧凑排版。
 * `query` 只给设置页的筛选框用：按说明文字或键位匹配（含符号键位的英文别名），
 * 空字符串时保持原有完整列表。
 */
const ShortcutsContent: React.FC<{ compact?: boolean; query?: string }> = ({
  compact = false,
  query = '',
}) => {
  const groups = filterShortcutGroups(query);

  if (groups.length === 0) {
    return (
      <p className="py-10 text-center text-caption leading-relaxed text-[var(--text-tertiary)]">
        没有匹配「{query.trim()}」的快捷键
      </p>
    );
  }

  return (
    <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-8 gap-y-4">
      {groups.map((g) => (
        <section key={g.title} className="min-w-0">
          <h3 className="text-micro font-semibold uppercase tracking-wider text-[var(--text-tertiary)] mb-1.5">
            {g.title}
          </h3>
          <div>
            {g.rows.map((r, i) => (
              <div
                key={i}
                className={`flex items-center justify-between gap-6 border-b border-[var(--border-subtle)] last:border-0 ${
                  compact ? 'py-2.5' : 'py-2'
                }`}
              >
                <span className="text-body text-[var(--text-secondary)]">{r.desc}</span>
                <span className="flex items-center gap-1 shrink-0">
                  {r.keys.map((combo, c) => (
                    <React.Fragment key={c}>
                      {/* 备选写法之间用 /：`← / H / PgUp` 才是「任选一个」 */}
                      {c > 0 && <span className="text-[var(--text-quaternary)]">/</span>}
                      {combo.map((k, n) => (
                        <React.Fragment key={n}>
                          {n > 0 && <span className="text-[var(--text-quaternary)]">+</span>}
                          <Key>{k}</Key>
                        </React.Fragment>
                      ))}
                    </React.Fragment>
                  ))}
                </span>
              </div>
            ))}
          </div>
        </section>
      ))}
    </div>
  );
};

export default ShortcutsContent;
