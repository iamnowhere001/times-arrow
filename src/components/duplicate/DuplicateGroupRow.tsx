import { Photo } from '@/types';
import { photoOriginalTime } from '@/utils';
import { groupDisplayNameOf } from '@/lib/duplicate/groupTitle';
import DuplicatePhotoCard from './DuplicatePhotoCard';
import { ChevronIcon } from './duplicateIcons';
import { type GroupMeta, formatDateTime, groupKeyOf } from './duplicateModel';

interface DuplicateGroupRowProps {
  group: Photo[];
  index: number;
  totalGroups: number;
  expanded: boolean;
  /** 是否渲染卡片：展开过（含当前展开）才挂载，避免打开页面就请求全部缩略图 */
  renderCards: boolean;
  markedIds: Set<string>;
  markedCount: number;
  meta?: GroupMeta;
  onToggleGroup: (key: string) => void;
  onKeepOriginal: (group: Photo[]) => void;
  onSelectAll: (photos: Photo[], mark: boolean) => void;
  onIgnore: (group: Photo[]) => void;
  onTogglePhoto: (photo: Photo) => void;
  onQuickLook: (photo: Photo) => void;
}

/**
 * 一组相似照片：可折叠的组头 + 仅在展开过之后才挂载的卡片网格。
 */
export default function DuplicateGroupRow({
  group,
  index,
  totalGroups,
  expanded,
  renderCards,
  markedIds,
  markedCount,
  meta,
  onToggleGroup,
  onKeepOriginal,
  onSelectAll,
  onIgnore,
  onTogglePhoto,
  onQuickLook,
}: DuplicateGroupRowProps) {
  const groupKey = groupKeyOf(group);
  const allMarked = markedCount === group.length;
  // 组内已按时间升序排列，第一张即最早的原始照片
  const original = meta?.original ?? group[0];
  const groupAvgSim = meta?.avgSim ?? null;
  // 组头用原图文件名做身份：位置编号会随删除与重分组漂移，文件名不会
  const groupName = groupDisplayNameOf(group);

  return (
    // content-visibility：上百组常驻 DOM 时，跳过屏外组的布局与绘制，滚动更跟手。
    // 入场动画按组序错峰（封顶前 12 组），时间线自挂载起算，滚到屏外组时动画早已落位。
    <div
      style={{ animationDelay: `${Math.min(index, 11) * 28}ms` }}
      className="group/row rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-glass)] overflow-hidden animate-fadeInUp [content-visibility:auto] [contain-intrinsic-size:auto_46px]"
    >
      {/* Group header：整行可点，悬停整体染色提示可折叠 */}
      <div className="w-full flex items-center justify-between px-3 py-2.5 gap-2 transition-colors duration-150 hover:bg-[var(--bg-glass-hover)]">
        <button
          onClick={() => onToggleGroup(groupKey)}
          aria-expanded={expanded}
          aria-controls={`duplicate-group-panel-${index}`}
          title={expanded ? '收起本组' : '展开本组'}
          aria-label={`第 ${index + 1} 组，共 ${totalGroups} 组：${groupName} 等 ${group.length} 张，${expanded ? '收起' : '展开'}`}
          className="flex items-center gap-2.5 min-w-0 flex-1 text-left select-none"
        >
          {/* 箭头专属热区：折叠时弱化、悬停 / 展开时提亮 */}
          <span
            className={`w-6 h-6 shrink-0 rounded-md flex items-center justify-center transition-colors duration-150 ${
              expanded
                ? 'bg-[var(--bg-glass-active)] text-[var(--text-secondary)]'
                : 'text-[var(--text-tertiary)] group-hover/row:bg-[var(--bg-glass-active)] group-hover/row:text-[var(--text-secondary)]'
            }`}
          >
            <ChevronIcon expanded={expanded} />
          </span>
          <span
            className="text-sm font-medium text-[var(--text-primary)] min-w-0 truncate"
            title={groupName}
          >
            {groupName}
          </span>
          {/* 完全相同时并进同一颗胶囊，避免两个中性 chip 并排；只有 <100% 才另起一颗 */}
          <span
            className="text-xs text-[var(--text-tertiary)] bg-[var(--bg-glass-hover)] px-2 py-0.5 rounded-full shrink-0 tabular-nums"
            title={groupAvgSim === 100 ? '哈希完全一致：这些是同一张图的完全副本' : undefined}
          >
            1 原图 · {group.length - 1} 张拷贝
            {groupAvgSim === 100 ? ' · 完全相同' : ''}
          </span>
          {groupAvgSim !== null && groupAvgSim !== 100 && (
            <span
              className="text-xs text-[var(--accent-cyan)] bg-[rgba(var(--accent-cyan-rgb),0.12)] px-2 py-0.5 rounded-full shrink-0 tabular-nums"
              title="各拷贝相对保留项的平均相似度"
            >
              平均相似 {groupAvgSim}%
            </span>
          )}
          {markedCount > 0 && (
            <span
              className={`text-xs px-2 py-0.5 rounded-full shrink-0 tabular-nums ${
                allMarked
                  ? 'bg-[rgba(var(--accent-pink-rgb),0.15)] text-[var(--accent-pink)]'
                  : 'bg-[rgba(var(--accent-blue-rgb),0.15)] text-[var(--accent-blue)]'
              }`}
            >
              {allMarked ? '整组移入回收站' : `已选 ${markedCount} 张`}
            </span>
          )}
          <span className="hidden md:inline text-xs text-[var(--text-tertiary)] shrink-0 truncate tabular-nums">
            原图 {formatDateTime(photoOriginalTime(original))}
          </span>
        </button>
        {/* 行内操作：折叠时只在悬停 / 键盘聚焦时浮现，展开时才补上「全选本组」，
            避免 14 行 × 2 个文字按钮在同屏里堆成一片 */}
        <div
          className={`flex items-center gap-2 shrink-0 transition-opacity duration-200 ${
            expanded
              ? 'opacity-100'
              : 'opacity-0 group-hover/row:opacity-100 group-focus-within/row:opacity-100'
          }`}
        >
          <button
            onClick={() => onKeepOriginal(group)}
            className="text-xs text-[var(--accent-green)] hover:opacity-80 transition-opacity px-2 py-1 rounded-lg hover:bg-[var(--bg-glass-active)]"
            title="保留本组最早的原图，其余拷贝标记为待删除"
          >
            只留最早
          </button>
          {expanded && (
            <button
              onClick={() => onSelectAll(group, !allMarked)}
              className="text-xs text-[var(--text-secondary)] hover:text-[var(--text-primary)] transition-colors px-2 py-1 rounded-lg hover:bg-[var(--bg-glass-active)]"
              title="连原图一起选中本组全部照片"
            >
              {allMarked ? '取消全选' : '全选本组'}
            </button>
          )}
          <button
            onClick={() => onIgnore(group)}
            className="text-xs text-[var(--text-tertiary)] hover:text-[var(--text-primary)] transition-colors px-2 py-1 rounded-lg hover:bg-[var(--bg-glass-active)]"
            title="标记为不是重复，按内容指纹记住；组成员变化后会重新出现"
          >
            忽略此组
          </button>
        </div>
      </div>

      {/* Group content：用 grid-template-rows 0fr → 1fr 做展开过渡。
          仅在「已展开过」时才挂载卡片：未展开的组完全不产生 DOM 与缩略图请求，
          这是打开大重复库时最主要的性能与内存收益。 */}
      <div
        id={`duplicate-group-panel-${index}`}
        className={`grid transition-[grid-template-rows] duration-300 ease-entrance ${expanded ? 'grid-rows-[1fr]' : 'grid-rows-[0fr]'}`}
        aria-hidden={!expanded}
      >
        <div className="overflow-hidden min-h-0">
          {renderCards && (
            <div className="border-t border-[var(--border-subtle)] p-3">
              {/* 自适应列宽：卡片永远不小于 150px，避免「1 原图 + 1 拷贝」的小组里
                  日期被截断 —— 而时间恰好是判断哪张是原图的关键信息 */}
              <div className="grid grid-cols-[repeat(auto-fill,minmax(150px,1fr))] gap-2.5">
                {group.map((photo) => (
                  <DuplicatePhotoCard
                    key={photo.id}
                    photo={photo}
                    marked={markedIds.has(photo.id)}
                    similarity={photo.id === original.id ? 100 : (meta?.sims.get(photo.id) ?? null)}
                    onToggle={onTogglePhoto}
                    onQuickLook={onQuickLook}
                  />
                ))}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
