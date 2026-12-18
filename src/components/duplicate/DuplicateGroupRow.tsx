import { memo, useCallback, useEffect, useRef, useState } from 'react';
import { Photo, type DuplicateGroup } from '@/types';
import { photoOriginalTime } from '@/utils';
import { groupDisplayNameOf } from '@/lib/duplicate/groupTitle';
import DuplicatePhotoCard, { DuplicateCardSkeleton } from './DuplicatePhotoCard';
import { CheckIcon, ChevronIcon, WarningIcon } from './duplicateIcons';
import {
  type GroupMeta,
  formatDateTime,
  groupConfidenceOf,
  groupKeyOf,
  groupKindLabel,
  previewAspectOf,
} from './duplicateModel';

/** 单个大组默认先显示多少张：100 张副本一组时不必一次挂载全部卡片 */
const CARDS_PAGE_SIZE = 24;

/**
 * 组内列数与单卡宽度上限：
 * 旧版固定 150px 小卡片、2 张组右侧大片空白；但直接铺满整行又会把 2 张图拉到
 * 四五百像素，竖图高度过高。这里按张数给出「约 230px 宽」的网格上限并居中，
 * 小屏自动收列，大屏也不会继续放大到费眼。
 */
const GRID_CLASSES = {
  one: 'grid-cols-1 max-w-[280px]',
  two: 'grid-cols-1 sm:grid-cols-2 max-w-[480px]',
  three: 'grid-cols-2 sm:grid-cols-3 max-w-[720px]',
  four: 'grid-cols-2 max-w-[480px]',
  medium: 'grid-cols-2 sm:grid-cols-3 2xl:grid-cols-4 max-w-[720px] 2xl:max-w-[960px]',
  dense: 'grid-cols-[repeat(auto-fill,minmax(170px,1fr))] max-w-[760px]',
} as const;

const gridClassOf = (count: number): string => {
  if (count <= 1) return GRID_CLASSES.one;
  if (count === 2) return GRID_CLASSES.two;
  if (count === 3) return GRID_CLASSES.three;
  if (count === 4) return GRID_CLASSES.four;
  if (count <= 8) return GRID_CLASSES.medium;
  return GRID_CLASSES.dense;
};

interface DuplicateGroupRowProps {
  group: DuplicateGroup;
  index: number;
  totalGroups: number;
  expanded: boolean;
  /** 键盘当前所在的组：给整行一个可见的高亮，J/K 移动时知道自己在哪 */
  active: boolean;
  /** 是否渲染卡片：展开过（含当前展开）才挂载，避免打开页面就请求全部缩略图 */
  renderCards: boolean;
  markedIds: Set<string>;
  markedCount: number;
  /** 本组是否已经做过决定（选过保留项或标记了待删） */
  decided: boolean;
  /** 本组当前的保留项 id（用户显式选择优先，其次默认推荐项）；整组待删时为空 */
  keepId: string;
  /** 保留项是否来自用户显式选择 */
  keepDecided: boolean;
  meta?: GroupMeta;
  onToggleGroup: (key: string) => void;
  onKeepOriginal: (group: DuplicateGroup) => void;
  onKeepGroup: (group: DuplicateGroup) => void;
  onKeepPhoto: (group: DuplicateGroup, photo: Photo) => void;
  onCompare: (group: DuplicateGroup) => void;
  onSelectAll: (photos: Photo[], mark: boolean) => void;
  onIgnore: (photos: Photo[]) => void;
  onTogglePhoto: (photo: Photo) => void;
  onQuickLook: (photo: Photo) => void;
}

/**
 * 一组相似照片：可折叠的组头 + 仅在展开过之后才挂载的卡片网格。
 *
 * 组头三件事必须同源、可信（v0.8.0）：
 *   - 组类型（内容指纹一致 / 哈希一致 / 阈值相似）；
 *   - 组内**最低**相似度 —— 不再是「相对保留项的平均值」，那会把 A–C 不达标的组说成达标；
 *   - 推荐保留项的理由可点开并排对比核实。
 *
 * v0.8.x 起组头再承担两件「队列」语义：
 *   - 已处理 / 待处理的可见状态（对勾），让用户回看时知道哪些组已经做过决定；
 *   - 推荐项的风险提示（有更大副本），避免「更早但更糊」的那张被一键留下。
 *
 * ## 组头只有一行
 *
 * 身份（组名 / 张数 / 类型 / 风险 / 原图时间）与操作（留这张 / 并排对比 /
 * 全选本组 / 忽略此组）同处一行：展开时操作常驻，折叠时只在悬停 / 键盘聚焦时浮现。
 *
 * 早先展开时把操作下沉到第二行，是为了 960–1100 宽下不挤掉组名；2026-12-09
 * 按产品要求收成一行 —— 组名允许省略（title 仍可看全名），一行放不下时
 * 让整组操作换行，而不是把按钮压扁或裁掉。
 */
function DuplicateGroupRow({
  group,
  index,
  totalGroups,
  expanded,
  active,
  renderCards,
  markedIds,
  markedCount,
  decided,
  keepId,
  keepDecided,
  meta,
  onToggleGroup,
  onKeepOriginal,
  onKeepGroup,
  onKeepPhoto,
  onCompare,
  onSelectAll,
  onIgnore,
  onTogglePhoto,
  onQuickLook,
}: DuplicateGroupRowProps) {
  const groupKey = groupKeyOf(group);
  /**
   * 视口邻域：只有滚动到附近的展开组才挂载真实卡片；离屏后换成等高骨架。
   * 50 个默认展开组 / 批量「展开全部」因此不会一次性创建上千张图片与缩略图请求，
   * 骨架与卡片同高，滚动条长度和回滚位置不漂移。
   */
  const rowRef = useRef<HTMLDivElement>(null);
  const [nearViewport, setNearViewport] = useState(index < 4);
  /** 大组渐进展开：先展示前 24 张，再用「再显示 / 显示全部」继续 */
  const [cardLimit, setCardLimit] = useState(CARDS_PAGE_SIZE);

  useEffect(() => {
    setCardLimit(CARDS_PAGE_SIZE);
  }, [groupKey]);

  useEffect(() => {
    if (!renderCards) {
      setNearViewport(false);
      return;
    }
    const el = rowRef.current;
    if (!el) return;
    if (typeof IntersectionObserver === 'undefined') {
      setNearViewport(true);
      return;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        const entry = entries[entries.length - 1];
        if (entry) setNearViewport(entry.isIntersecting);
      },
      { rootMargin: '360px 0px', threshold: 0 }
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, [renderCards]);

  const aspect = previewAspectOf(group);
  const displayedPhotos =
    group.photos.length > cardLimit ? group.photos.slice(0, cardLimit) : group.photos;
  const hasMoreCards = group.photos.length > cardLimit;
  const gridClass = gridClassOf(group.photos.length);

  const handleKeep = useCallback(
    (target: Photo) => onKeepPhoto(group, target),
    [group, onKeepPhoto]
  );
  const allMarked = markedCount === group.photos.length;
  // 组内已按时间升序排列，第一张即最早的原始照片
  const original = meta?.original ?? group.photos[0];
  const groupName = groupDisplayNameOf(group.photos);
  const confidence = groupConfidenceOf(group);
  const isSimilar = group.kind === 'similar';
  const caveat = meta?.caveat ?? null;
  /** 推荐项已经被标记为待删：风险提示不再成立，用户显然已经改留别的了 */
  const recommendedMarked = Boolean(meta?.original && markedIds.has(meta.original.id));
  const showCaveat = Boolean(caveat && !recommendedMarked);
  const copyCount = Math.max(0, group.photos.length - 1);

  const actions = (
    <>
      <button
        onClick={() => onKeepOriginal(group)}
        className="text-caption text-[var(--accent-green)] hover:opacity-80 transition-opacity px-2 py-1 rounded-lg hover:bg-[var(--bg-glass-active)] whitespace-nowrap"
        title={`保留按当前规则推荐的那张，其余 ${copyCount} 张标记为待删除`}
      >
        留这张
      </button>
      <button
        onClick={() => onCompare(group)}
        className="text-caption text-[var(--text-secondary)] hover:text-[var(--text-primary)] transition-colors px-2 py-1 rounded-lg hover:bg-[var(--bg-glass-active)] whitespace-nowrap"
        title="并排对比这一组，核实推荐理由"
      >
        并排对比
      </button>
      {decided ? (
        <button
          onClick={() => onKeepGroup(group)}
          className="text-caption text-[var(--text-secondary)] hover:text-[var(--text-primary)] transition-colors px-2 py-1 rounded-lg hover:bg-[var(--bg-glass-active)] whitespace-nowrap"
          title="取消本组的保留选择与待删标记，整组都保留，回到待处理"
        >
          整组保留
        </button>
      ) : expanded ? (
        <button
          onClick={() => onSelectAll(group.photos, !allMarked)}
          className="text-caption text-[var(--text-secondary)] hover:text-[var(--text-primary)] transition-colors px-2 py-1 rounded-lg hover:bg-[var(--bg-glass-active)] whitespace-nowrap"
          title="连保留项一起选中本组全部照片"
        >
          {allMarked ? '取消全选' : '全选本组'}
        </button>
      ) : null}
      <button
        onClick={() => onIgnore(group.photos)}
        className="text-caption text-[var(--text-tertiary)] hover:text-[var(--text-primary)] transition-colors px-2 py-1 rounded-lg hover:bg-[var(--bg-glass-active)] whitespace-nowrap"
        title="标记为不是重复，按内容指纹记住；组成员变化后会重新出现"
      >
        忽略此组
      </button>
    </>
  );

  return (
    // content-visibility：上百组常驻 DOM 时，跳过屏外组的布局与绘制，滚动更跟手。
    // 入场动画按组序错峰（封顶前 12 组），时间线自挂载起算，滚到屏外组时动画早已落位。
    <div
      ref={rowRef}
      data-group-key={groupKey || undefined}
      style={{ animationDelay: `${Math.min(index, 11) * 28}ms` }}
      className={`group/row rounded-xl border bg-[var(--bg-glass)] overflow-hidden animate-fadeInUp [content-visibility:auto] [contain-intrinsic-size:auto_46px] ${
        active
          ? 'border-[rgba(var(--accent-blue-rgb),0.55)] shadow-[0_0_0_1px_rgba(var(--accent-blue-rgb),0.22)]'
          : 'border-[var(--border-subtle)]'
      }`}
    >
      {/* Group header：身份、状态与操作同处一行；一行放不下时整组操作换行 */}
      <div className="w-full transition-colors duration-120 hover:bg-[var(--bg-glass-hover)]">
        <div
          className={`flex items-center gap-x-2 px-3 py-2.5 ${expanded ? 'flex-wrap gap-y-1' : ''}`}
        >
          <button
            onClick={() => onToggleGroup(groupKey)}
            aria-expanded={expanded}
            aria-controls={`duplicate-group-panel-${index}`}
            title={expanded ? '收起本组' : '展开本组'}
            aria-label={`第 ${index + 1} 组，共 ${totalGroups} 组：${groupName} 等 ${group.photos.length} 张，${confidence}${showCaveat && caveat ? `，${caveat.label}` : ''}，${decided ? '已处理' : '待处理'}，${expanded ? '收起' : '展开'}`}
            className={`flex items-center gap-2.5 flex-1 overflow-hidden text-left select-none ${
              // 展开时给身份区一个下限：窄窗下先让整组操作换行，而不是把胶囊压到按钮外面
              expanded ? 'min-w-[300px]' : 'min-w-0'
            }`}
          >
            {/* 箭头专属热区：折叠时弱化、悬停 / 展开时提亮 */}
            <span
              className={`w-6 h-6 shrink-0 rounded-md flex items-center justify-center transition-colors duration-120 ${
                expanded
                  ? 'bg-[var(--bg-glass-active)] text-[var(--text-secondary)]'
                  : 'text-[var(--text-tertiary)] group-hover/row:bg-[var(--bg-glass-active)] group-hover/row:text-[var(--text-secondary)]'
              }`}
            >
              <ChevronIcon expanded={expanded} />
            </span>
            <span
              className="text-body-lg font-medium text-[var(--text-primary)] min-w-0 truncate"
              title={groupName}
            >
              {groupName}
            </span>
            {/* 已处理对勾：只做状态显示。整组待删时也显示 —— 它表示「决定过了」，不是「留了」 */}
            {decided && (
              <span
                className="shrink-0 text-[var(--accent-green)]"
                title="已处理：已选择保留项或标记了待删除"
                aria-label="已处理"
              >
                <CheckIcon />
              </span>
            )}
            {/* 一个胶囊同时回答「这组几张」与「已经决定了什么」：
                未处理 = N 张 · 留 1；有标记 = N 张 · 删 M（粉色）；整组标记 = 整组待删。
                这样不再需要「1 保留 · N 张拷贝」+「待删 M 张」两个胶囊，窄窗才放得下。 */}
            {allMarked ? (
              <span
                className="text-caption text-[var(--accent-pink)] bg-[rgba(var(--accent-pink-rgb),0.15)] px-2 py-0.5 rounded-full shrink-0 tabular-nums"
                title="本组每一张都在待删列表中，删除后一张不剩"
              >
                整组待删
              </span>
            ) : (
              <span
                className={`text-caption px-2 py-0.5 rounded-full shrink-0 tabular-nums ${
                  markedCount > 0
                    ? 'text-[var(--accent-pink)] bg-[rgba(var(--accent-pink-rgb),0.15)]'
                    : 'text-[var(--text-tertiary)] bg-[var(--bg-glass-hover)]'
                }`}
                title={
                  markedCount > 0
                    ? `本组 ${group.photos.length} 张，其中 ${markedCount} 张已标记为待删除`
                    : `组内 ${group.photos.length} 张，一张是保留项，其余是同源拷贝`
                }
              >
                {group.photos.length} 张 · {markedCount > 0 ? `删 ${markedCount}` : '留 1'}
              </span>
            )}
            {/* 组类型 + 最低相似度：三种类型各有说法，绝不把「几乎相同」说成「完全相同」，
                「指纹一致」也不假装已经逐字节核对过（那一步在删除前做） */}
            <span
              className={`text-caption px-2 py-0.5 rounded-full shrink-0 tabular-nums ${
                isSimilar
                  ? 'text-[var(--accent-cyan)] bg-[rgba(var(--accent-cyan-rgb),0.12)]'
                  : 'text-[var(--accent-green)] bg-[rgba(var(--accent-green-rgb),0.12)]'
              }`}
              title={confidence}
            >
              {groupKindLabel(group.kind)}
              {isSimilar ? ` · 最低 ${group.minSimilarity}%` : ''}
            </span>
            {/* 推荐项风险：更早的那张不是分辨率 / 体积最高的那张 */}
            {showCaveat && caveat && (
              <span
                className="flex items-center gap-1 text-caption px-2 py-0.5 rounded-full shrink-0 text-[var(--accent-orange)] bg-[rgba(var(--accent-orange-rgb),0.12)]"
                title={`${caveat.detail}；点「并排对比」核实后再决定`}
              >
                <WarningIcon size={11} />
                {caveat.label}
              </span>
            )}
            {/* 展开时操作与状态同一行，日期一直留着；折叠时右侧要放悬停操作，
                窗口窄于 1100 就先让位 —— 组名比「哪张更早」更不能被省略。
                极窄时日期自己先截断，别把胶囊挤到操作按钮上。 */}
            <span
              className={`${expanded ? 'inline' : 'hidden min-[1100px]:inline'} text-caption text-[var(--text-tertiary)] min-w-0 truncate tabular-nums`}
            >
              保留 {formatDateTime(photoOriginalTime(original))}
            </span>
          </button>
          {/* 操作与状态同一行：展开时常驻，折叠时只在悬停 / 键盘聚焦时浮现。
              折叠时保留占位，鼠标移上去不会整行重新排版。 */}
          <div
            className={`ml-auto flex items-center gap-2 shrink-0 transition-opacity duration-180 ${
              expanded
                ? ''
                : 'opacity-0 group-hover/row:opacity-100 group-focus-within/row:opacity-100'
            }`}
          >
            {actions}
          </div>
        </div>
      </div>

      {/* Group content：用 grid-template-rows 0fr → 1fr 做展开过渡。
          仅在「已展开过」时才挂载卡片：未展开的组完全不产生 DOM 与缩略图请求，
          这是打开大重复库时最主要的性能与内存收益。 */}
      <div
        id={`duplicate-group-panel-${index}`}
        className={`grid transition-[grid-template-rows] duration-240 ease-entrance ${expanded ? 'grid-rows-[1fr]' : 'grid-rows-[0fr]'}`}
        aria-hidden={!expanded}
      >
        <div className="overflow-hidden min-h-0">
          {renderCards && (
            // 上下内边距比左右小：这里每一像素都让给照片，横向仍与组头文字对齐
            <div className="border-t border-[var(--border-subtle)] px-3 py-2">
              <div className={`mx-auto grid w-full gap-3 ${gridClass}`}>
                {nearViewport
                  ? displayedPhotos.map((photo) => (
                      <DuplicatePhotoCard
                        key={photo.id}
                        photo={photo}
                        aspect={aspect}
                        marked={markedIds.has(photo.id)}
                        keep={photo.id === keepId}
                        keepDecided={keepDecided}
                        kind={group.kind}
                        caveat={caveat}
                        similarity={
                          photo.id === keepId
                            ? 100
                            : (meta?.sims.get(photo.id) ??
                              // 完全相同 / 几乎相同的组没有哈希也照样是 100%，不该因此丢掉角标
                              (group.kind === 'similar' ? null : 100))
                        }
                        onToggle={onTogglePhoto}
                        onKeep={handleKeep}
                        onQuickLook={onQuickLook}
                      />
                    ))
                  : displayedPhotos.map((photo) => (
                      <DuplicateCardSkeleton key={photo.id} photo={photo} aspect={aspect} />
                    ))}
              </div>
              {hasMoreCards && (
                <div className="mt-3 flex flex-wrap items-center justify-center gap-2">
                  <button
                    type="button"
                    onClick={() =>
                      setCardLimit((value) =>
                        Math.min(group.photos.length, value + CARDS_PAGE_SIZE)
                      )
                    }
                    className="rounded-lg border border-[var(--border-default)] px-3 py-1.5 text-caption font-medium text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-glass-hover)] hover:text-[var(--text-primary)]"
                  >
                    再显示 {Math.min(CARDS_PAGE_SIZE, group.photos.length - cardLimit)} 张
                  </button>
                  <button
                    type="button"
                    onClick={() => setCardLimit(group.photos.length)}
                    className="rounded-lg px-3 py-1.5 text-caption text-[var(--text-tertiary)] transition-colors hover:bg-[var(--bg-glass-hover)] hover:text-[var(--text-primary)]"
                  >
                    显示全部 {group.photos.length} 张
                  </button>
                  <span className="text-micro tabular-nums text-[var(--text-quaternary)]">
                    当前显示 {displayedPhotos.length} / {group.photos.length} 张
                  </span>
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

/**
 * 组行 memo：一次点选只重渲染真正变化的那一组与那一张卡片。
 * 不直接比较 `markedIds` 的引用（每次点选都是新 Set），而是只比较本组照片的
 * 标记归属 —— 其余组的标记变化与这一行无关。
 */
export default memo(DuplicateGroupRow, (prev, next) => {
  if (
    prev.group !== next.group ||
    prev.index !== next.index ||
    prev.totalGroups !== next.totalGroups ||
    prev.expanded !== next.expanded ||
    prev.active !== next.active ||
    prev.renderCards !== next.renderCards ||
    prev.markedCount !== next.markedCount ||
    prev.decided !== next.decided ||
    prev.keepId !== next.keepId ||
    prev.keepDecided !== next.keepDecided ||
    prev.meta !== next.meta ||
    prev.onToggleGroup !== next.onToggleGroup ||
    prev.onKeepOriginal !== next.onKeepOriginal ||
    prev.onKeepGroup !== next.onKeepGroup ||
    prev.onKeepPhoto !== next.onKeepPhoto ||
    prev.onCompare !== next.onCompare ||
    prev.onSelectAll !== next.onSelectAll ||
    prev.onIgnore !== next.onIgnore ||
    prev.onTogglePhoto !== next.onTogglePhoto ||
    prev.onQuickLook !== next.onQuickLook
  ) {
    return false;
  }
  for (const photo of next.group.photos) {
    if (prev.markedIds.has(photo.id) !== next.markedIds.has(photo.id)) return false;
  }
  return true;
});
