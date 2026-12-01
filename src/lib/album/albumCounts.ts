/**
 * 相簿命中计数的增量计算（R7-11）。
 *
 * 原先每次 `photos` 数组变化都对「每个相簿 × 每张照片」重跑一次 `matchesFilters`：
 * 导入期间 `photos` 2–3Hz 刷新，3 万张 × 10 个相簿就是每秒近百万次判定，
 * 和网格渲染挤在同一帧里。
 *
 * 实际上更新往往只动少数几张（元数据回填、重命名、收藏）：其余照片对象引用未变，
 * 它们对各相簿的命中结果可以直接复用。这里把「单张 × 相簿」的布尔表缓存下来，
 * 只重算真正变化的那几张。
 *
 * 抽取成纯函数是为了能直接单测 —— 这个缓存最危险的地方正是「该失效时没失效」。
 */
import { Photo, SmartAlbum } from '@/types';
import { matchesFilters } from '@/lib/filter/filters';

export interface AlbumCountCache {
  /** 命中表对应的相簿集合：引用变了就整表失效 */
  albums: SmartAlbum[];
  /** 实况照片集合：引用变了就整表失效 */
  livePhotoIds: ReadonlySet<string>;
  /** 上一次计算时的照片数组，用于按引用判断哪些条目没变 */
  photos: Photo[];
  /** photo.id → 每个相簿是否命中，顺序与 albums 一致 */
  matches: Map<string, boolean[]>;
}

export interface AlbumCountResult {
  counts: Record<string, number>;
  cache: AlbumCountCache;
}

/**
 * @param previous 上一次的缓存；首次调用传 null
 *
 * 约定：照片对象是不可变的（更新走 spread）。若调用方原地改字段，复用会读到旧值 ——
 * 这与项目其余派生数据（分组、搜索索引）的前提一致。
 */
export function computeAlbumCounts(
  photos: Photo[],
  albums: SmartAlbum[],
  livePhotoIds: ReadonlySet<string>,
  previous?: AlbumCountCache | null
): AlbumCountResult {
  const counts: Record<string, number> = {};
  for (const album of albums) counts[album.id] = 0;

  // 相簿集合或实况配对变化时，任何单张的判定都可能改变，不能复用
  const reusable =
    previous && previous.albums === albums && previous.livePhotoIds === livePhotoIds
      ? previous
      : null;
  const previousById = reusable ? new Map(reusable.photos.map((photo) => [photo.id, photo])) : null;

  const matches = new Map<string, boolean[]>();
  for (const photo of photos) {
    const prevPhoto = previousById?.get(photo.id);
    // 同一对象引用才复用；顺序与相簿数量不一致时必须重算
    let row = prevPhoto === photo ? reusable?.matches.get(photo.id) : undefined;
    if (!row || row.length !== albums.length) {
      row = albums.map((album) => matchesFilters(photo, album.filters, { livePhotoIds }));
    }

    matches.set(photo.id, row);
    for (let index = 0; index < row.length; index += 1) {
      if (row[index]) counts[albums[index].id] += 1;
    }
  }

  return { counts, cache: { albums, livePhotoIds, photos, matches } };
}
