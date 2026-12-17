import { useMemo, useState } from 'react';
import type { Photo } from '@/types';
import type { GeoPoint } from '@/lib/geo/mapMath';
import { ThumbImage } from '@/components/grid/ThumbnailImage';

export interface PlaceListItem {
  key: string;
  label: string;
  longitude: number;
  latitude: number;
  /** 已按「谁更原始」排好序的地点照片 */
  photos: Photo[];
  /** 该地点的原始点位（用于把相机取景到这一片） */
  points: GeoPoint[];
  cover: Photo | null;
}

interface PlaceListPanelProps {
  items: PlaceListItem[];
  /** 当前选中的地点（与地图上的地点照片条联动） */
  activeKey: string | null;
  /** 底部照片条打开时让出的高度，避免列表最后几行被盖住 */
  bottomInset: number;
  onSelect: (item: PlaceListItem) => void;
}

/** 第一屏渲染的行数：几十条时无感，上千个地点时也不会一次挂载上千张封面 */
const ROW_BATCH = 60;

/**
 * 拍摄地点列表：把「按地点」从只能靠地图上找光点，补成可读、可搜索、可跳转的目录。
 *
 * 列表数据与地图标题里的地点数同源（`groupGeoLocations`），点一行就把相机飞到
 * 那片区域并拉出地点照片条；收起后只剩标题行，不长期占用地图视野。
 */
export default function PlaceListPanel({
  items,
  activeKey,
  bottomInset,
  onSelect,
}: PlaceListPanelProps) {
  const [collapsed, setCollapsed] = useState(false);
  const [keyword, setKeyword] = useState('');
  const [renderLimit, setRenderLimit] = useState(ROW_BATCH);

  const showSearch = items.length > 5;
  const filtered = useMemo(() => {
    const query = keyword.trim().toLowerCase();
    if (!query) return items;
    return items.filter((item) => item.label.toLowerCase().includes(query));
  }, [items, keyword]);
  const visibleItems = filtered.slice(0, renderLimit);
  const hasMore = renderLimit < filtered.length;

  return (
    <aside
      data-map-overlay
      aria-label="拍摄地点列表"
      className="glass-surface glass-surface--strong app-no-drag absolute left-4 top-4 z-20 flex w-56 max-w-[calc(100%-2rem)] flex-col overflow-hidden rounded-xl"
      style={{ maxHeight: `calc(100% - ${bottomInset}px)` }}
    >
      <div className="flex shrink-0 items-center gap-2 border-b border-[var(--border-subtle)] px-3 py-2">
        <span className="text-micro font-medium text-[var(--text-secondary)]">拍摄地点</span>
        <span className="ml-auto font-numeric text-micro tabular-nums text-[var(--text-tertiary)]">
          {items.length}
        </span>
        <button
          type="button"
          onClick={() => setCollapsed((value) => !value)}
          aria-expanded={!collapsed}
          aria-label={collapsed ? '展开拍摄地点列表' : '收起拍摄地点列表'}
          title={collapsed ? '展开地点列表' : '收起地点列表'}
          className="flex h-5 w-5 items-center justify-center rounded-md text-[var(--text-tertiary)] transition-colors hover:bg-[var(--bg-glass-hover)] hover:text-[var(--text-primary)]"
        >
          <svg
            width="12"
            height="12"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
            className={`transition-transform duration-180 ${collapsed ? '-rotate-90' : ''}`}
          >
            <polyline points="6 9 12 15 18 9"></polyline>
          </svg>
        </button>
      </div>

      {!collapsed && (
        <>
          {showSearch && (
            <div className="shrink-0 border-b border-[var(--border-subtle)] p-2">
              <input
                type="search"
                value={keyword}
                onChange={(e) => {
                  setKeyword(e.target.value);
                  setRenderLimit(ROW_BATCH);
                }}
                placeholder="筛选地点…"
                aria-label="筛选拍摄地点"
                className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-glass)] px-2 py-1 text-caption text-[var(--text-primary)] outline-none transition-colors placeholder:text-[var(--text-quaternary)] focus:border-[rgba(var(--accent-blue-rgb),0.55)]"
              />
            </div>
          )}

          {filtered.length === 0 ? (
            <p className="px-3 py-4 text-center text-caption text-[var(--text-tertiary)]">
              没有匹配的地点
            </p>
          ) : (
            <div className="custom-scrollbar min-h-0 flex-1 overflow-y-auto p-1.5">
              <ul className="space-y-0.5">
                {visibleItems.map((item) => {
                  const active = item.key === activeKey;
                  return (
                    <li key={item.key}>
                      <button
                        type="button"
                        onClick={() => onSelect(item)}
                        title={`${item.label} · ${item.photos.length} 张`}
                        aria-current={active ? 'true' : undefined}
                        className={`flex w-full items-center gap-2 rounded-lg px-1.5 py-1 text-left transition-colors ${
                          active
                            ? 'bg-[rgba(var(--accent-blue-rgb),0.12)]'
                            : 'hover:bg-[var(--bg-glass-hover)]'
                        }`}
                      >
                        <span className="h-8 w-8 shrink-0 overflow-hidden rounded-md border border-[var(--border-subtle)] bg-[var(--bg-card)]">
                          {item.cover && (
                            <ThumbImage
                              photo={item.cover}
                              size={64}
                              className="h-full w-full object-cover"
                              alt={item.cover.name}
                            />
                          )}
                        </span>
                        <span className="min-w-0 flex-1">
                          <span
                            className={`block truncate text-caption font-medium ${
                              active ? 'text-[var(--accent-blue)]' : 'text-[var(--text-secondary)]'
                            }`}
                          >
                            {item.label}
                          </span>
                          <span className="block font-numeric text-micro tabular-nums text-[var(--text-tertiary)]">
                            {item.photos.length} 张
                          </span>
                        </span>
                      </button>
                    </li>
                  );
                })}
              </ul>
              {hasMore && (
                <button
                  type="button"
                  onClick={() => setRenderLimit((value) => value + ROW_BATCH)}
                  className="mt-1 w-full rounded-lg px-2 py-1.5 text-center text-caption text-[var(--text-tertiary)] transition-colors hover:bg-[var(--bg-glass-hover)] hover:text-[var(--text-primary)]"
                >
                  显示更多地点
                </button>
              )}
            </div>
          )}
        </>
      )}
    </aside>
  );
}
