/**
 * 应用启动与配置持久化 Hook（从 App 抽出）。
 *
 * 三件事围绕同一份 config.json：
 *   1) 启动加载：读取配置并把「导入可能早于配置读取完成」的条目对齐到配置
 *      （收藏 / 标签 / 时间修正 / 视频元数据 / AI 结果 / 相簿 / 视图偏好），
 *      同时消费「存储损坏已备份」通知并提示用户；
 *   2) 视频元数据回写：播放器上报时长 / 分辨率后写回条目，延迟合并落盘；
 *   3) 视图偏好落盘：主题 / 排序 / 缩放 / 面板开合等变更延迟合并写盘。
 *
 * 配置读取完成前不写偏好（isConfigLoaded 守卫），避免用默认值覆盖已存配置。
 */

import { useEffect, useRef, type Dispatch, type RefObject, type SetStateAction } from 'react';
import {
  AiCacheEntry,
  DuplicateKeepRule,
  DuplicateScope,
  LastLocationSnapshot,
  LibraryLocation,
  LibrarySource,
  ManualAlbum,
  Photo,
  PhotoFilters,
  SmartAlbum,
  SortConfig,
  ViewMode,
} from '@/types';
import { normalizeFilters } from '@/lib/filter/filters';
import { normalizeLastLocationSnapshot, toLastLocationSnapshot } from '@/lib/session/lastLocation';
import {
  loadPersistedConfig,
  savePersistedConfig,
  setPersistenceErrorHandler,
} from '@/lib/persistence/persistence';
import { readSourcesFromConfig } from '@/lib/persistence/sources';
import { loadAiCache } from '@/lib/persistence/aiCache';
import { hydrateUserReduceTransparency } from '@/lib/ui/appearance';
import { annotationPatch } from '@/lib/media/photoAnnotations';
import {
  seedVideoMeta,
  snapshotVideoMeta,
  subscribeVideoMeta,
  videoMetaKeyOf,
} from '@/lib/media/videoMeta';
import { DUPLICATE_SIMILARITY_MAX, DUPLICATE_SIMILARITY_MIN } from '@/lib/duplicate/constants';
import { normalizeKeepRule } from '@/lib/duplicate/keepRule';
import { ToastAction, type ToastType } from '@/types/toast';
import type { Theme } from '@/hooks/useThemeMode';

export interface UseAppConfigParams {
  photos: Photo[];
  setPhotos: Dispatch<SetStateAction<Photo[]>>;
  /** 照片列表镜像：配置加载完成后再对齐（导入可能更早） */
  photosRef: RefObject<Photo[]>;
  showToast: (message: string, type?: ToastType, action?: ToastAction) => void;
  updateFilters: (patch: Partial<PhotoFilters>) => void;
  refreshSourceAvailability: (list: LibrarySource[]) => Promise<void>;
  // 按内容指纹持久化的数据 refs
  favoritesRef: RefObject<Set<string>>;
  tagsRef: RefObject<Map<string, string[]>>;
  dateOverridesRef: RefObject<Map<string, number>>;
  aiCacheRef: RefObject<Map<string, AiCacheEntry>>;
  // 配置回填的 setter
  setSources: Dispatch<SetStateAction<LibrarySource[]>>;
  /** 来源 ref 也要同步：readSourcesFromConfig 的结果是后续增删的基准 */
  sourcesRef: RefObject<LibrarySource[]>;
  setAlbums: Dispatch<SetStateAction<SmartAlbum[]>>;
  /** 手动相簿回填；成员是内容指纹，直接取自配置，不需要迁移 */
  setManualAlbums: Dispatch<SetStateAction<ManualAlbum[]>>;
  setTheme: Dispatch<SetStateAction<Theme>>;
  setViewMode: Dispatch<SetStateAction<ViewMode>>;
  setSortConfig: Dispatch<SetStateAction<SortConfig>>;
  setScale: Dispatch<SetStateAction<number>>;
  setIsLeftPaneOpen: (open: boolean) => void;
  setIsDetailsPaneOpen: (open: boolean) => void;
  setSidebarWidth: (width: number) => void;
  setDetailsPaneWidth: (width: number) => void;
  setDuplicateSimilarity: Dispatch<SetStateAction<number>>;
  setDuplicateScope: Dispatch<SetStateAction<DuplicateScope>>;
  setDuplicateKeepRule: Dispatch<SetStateAction<DuplicateKeepRule>>;
  /** 配置是否已读取完成：完成前不写偏好，避免用默认值覆盖已存配置 */
  isConfigLoaded: boolean;
  setIsConfigLoaded: Dispatch<SetStateAction<boolean>>;
  /**
   * 首启向导是否已完成。
   *
   * 由配置读取完成后回调一次：向导要等 `photos` 与配置都落定才能判断
   * 「这是不是一个空库首启」，提前弹会在数据回来时闪一下。
   */
  onOnboardingState?: (done: boolean) => void;
  /**
   * 配置读取完成后回调一次：上次停留的位置（已校验，可能为 null）。
   * 只在启动时给一次 —— 之后的位置变化由本 Hook 直接写盘，不需要再回灌界面。
   */
  onLastLocation?: (snapshot: LastLocationSnapshot | null) => void;
  // 偏好落盘的输入
  theme: Theme;
  viewMode: ViewMode;
  sortConfig: SortConfig;
  scale: number;
  /** 只记媒体类型这一项（日期 / 标签等高级条件不跨启动保留） */
  mediaFilter: PhotoFilters['mediaFilter'];
  /** 当前所在位置：随偏好记成「上次停在哪」，只在有位置时覆盖旧值 */
  location: LibraryLocation;
  isLeftPaneOpen: boolean;
  isDetailsPaneOpen: boolean;
  sidebarWidth: number;
  detailsPaneWidth: number;
}

export function useAppConfig({
  photos,
  setPhotos,
  photosRef,
  showToast,
  updateFilters,
  refreshSourceAvailability,
  favoritesRef,
  tagsRef,
  dateOverridesRef,
  aiCacheRef,
  setSources,
  sourcesRef,
  setAlbums,
  setManualAlbums,
  setTheme,
  setViewMode,
  setSortConfig,
  setScale,
  setIsLeftPaneOpen,
  setIsDetailsPaneOpen,
  setSidebarWidth,
  setDetailsPaneWidth,
  setDuplicateSimilarity,
  setDuplicateScope,
  setDuplicateKeepRule,
  isConfigLoaded,
  setIsConfigLoaded,
  onOnboardingState,
  onLastLocation,
  theme,
  viewMode,
  sortConfig,
  scale,
  mediaFilter,
  location,
  isLeftPaneOpen,
  isDetailsPaneOpen,
  sidebarWidth,
  detailsPaneWidth,
}: UseAppConfigParams): void {
  // 配置 / AI 缓存落盘失败时统一提示：这类失败在界面上没有任何征兆，
  // 不提示的话用户只会在下次启动时发现「收藏、相簿、标签全没了」
  useEffect(() => {
    setPersistenceErrorHandler((message) => showToast(message, 'error'));
    return () => setPersistenceErrorHandler(null);
  }, [showToast]);

  // 照片列表镜像：事件回调里读取最新值，避免把 photos 塞进每个 useCallback 的依赖
  useEffect(() => {
    photosRef.current = photos;
  }, [photos, photosRef]);

  // 启动时读取本地配置，并把已加载的条目对齐到配置（导入可能早于配置读取完成）
  useEffect(() => {
    let cancelled = false;

    (async () => {
      const config = await loadPersistedConfig();
      if (cancelled) return;

      // 配置损坏时主进程已把原文件备份并改为空配置继续启动。
      // 必须让用户知道 —— 否则他只会发现「相簿/收藏凭空消失」，既不知道原因，
      // 也不知道磁盘上有一份备份可以捞回来。
      void (async () => {
        const notices = await window.electronAPI?.storageNotices?.();
        if (cancelled || !notices?.ok || notices.data.length === 0) return;
        const first = notices.data[0];
        const more = notices.data.length > 1 ? ` 等 ${notices.data.length} 个文件` : '';
        showToast(
          `配置文件「${first.file}」${more}已损坏，已重置为默认设置；原文件备份在 ${first.backupPath}`,
          'warning'
        );
      })();

      // 上次运行崩溃 / 迁移失败也要可见。只打日志等于「悄悄坏了」：
      // 用户没有终端，唯一能知道出过事的入口就是这里。
      void (async () => {
        const crashes = await window.electronAPI?.crashNotices?.();
        if (cancelled || !crashes?.ok || crashes.data.length === 0) return;
        const latest = crashes.data[crashes.data.length - 1];
        const count = crashes.data.length > 1 ? `（共 ${crashes.data.length} 次）` : '';
        const reason = latest?.message ? `：${latest.message.slice(0, 80)}` : '';
        showToast(`上次运行记录了异常${count}${reason}`, 'warning', {
          label: '打开日志',
          onClick: () => {
            void window.electronAPI?.openCrashLog?.().then((res) => {
              if (res && !res.ok) showToast(res.error, 'error');
            });
          },
        });
      })();

      // v2 起这些 key 是内容指纹（不再是磁盘路径），变量名沿用只为少改一行
      (config.favorites ?? []).forEach((path) => favoritesRef.current.add(path));
      Object.entries(config.tags ?? {}).forEach(([path, tags]) => {
        if (Array.isArray(tags) && tags.length > 0) tagsRef.current.set(path, tags);
      });
      Object.entries(config.dateOverrides ?? {}).forEach(([path, ts]) => {
        if (typeof ts === 'number' && Number.isFinite(ts)) dateOverridesRef.current.set(path, ts);
      });
      // 视频元数据预热：命中缓存的视频无需再次探测即可显示时长
      seedVideoMeta(config.videoMeta);

      // 外观降级：用户手动开的「降低透明度」在顶层（不放 preferences，
      // 那里是整体替换写入）。系统偏好由主进程单独推，两者在这里合并成一条 CSS 事实。
      hydrateUserReduceTransparency(config.reduceTransparency === true);

      // 常驻来源：旧配置没有 sources 时由「最近打开」升级而来（见 sources.ts）。
      // 可用性探测放到后台：启动不被磁盘 stat 拖慢，结果到了侧栏自然更新。
      const storedSources = readSourcesFromConfig(config);
      sourcesRef.current = storedSources;
      setSources(storedSources);
      void refreshSourceAvailability(storedSources);
      // 迁移结果立刻落盘：否则每次启动都要从旧字段重新推导（且清空过来源的配置会复活）
      if (!Array.isArray(config.sources) && storedSources.length > 0) {
        void savePersistedConfig({ sources: storedSources });
      }

      setAlbums(
        Array.isArray(config.albums)
          ? config.albums
              .filter(
                (album) => album && typeof album.name === 'string' && album.name.trim().length > 0
              )
              .map((album) => ({ ...album, filters: normalizeFilters(album.filters) }))
          : []
      );

      // 手动相簿：只保留结构完整的条目；成员按内容指纹，无需迁移
      setManualAlbums(
        Array.isArray(config.manualAlbums)
          ? config.manualAlbums
              .filter(
                (album) =>
                  album &&
                  typeof album.id === 'string' &&
                  album.id.length > 0 &&
                  typeof album.name === 'string' &&
                  album.name.trim().length > 0
              )
              .map((album) => ({
                id: album.id,
                name: album.name.trim(),
                itemKeys: Array.isArray(album.itemKeys)
                  ? album.itemKeys.filter((key): key is string => typeof key === 'string' && !!key)
                  : [],
                createdAt:
                  typeof album.createdAt === 'number' && Number.isFinite(album.createdAt)
                    ? album.createdAt
                    : Date.now(),
              }))
          : []
      );

      // 视图偏好：决定「重启后打开看到什么样」
      const prefs = config.preferences;
      if (prefs) {
        if (prefs.theme === 'light' || prefs.theme === 'dark' || prefs.theme === 'system')
          setTheme(prefs.theme);
        if (prefs.viewMode === 'grid' || prefs.viewMode === 'list') setViewMode(prefs.viewMode);
        if (prefs.sortKey) {
          setSortConfig({
            key: prefs.sortKey,
            direction: prefs.sortDirection === 'asc' ? 'asc' : 'desc',
          });
        }
        if (typeof prefs.scale === 'number' && Number.isFinite(prefs.scale)) {
          setScale(Math.min(2, Math.max(0.5, prefs.scale)));
        }
        if (prefs.mediaFilter) updateFilters({ mediaFilter: prefs.mediaFilter });
        if (typeof prefs.leftPaneOpen === 'boolean') setIsLeftPaneOpen(prefs.leftPaneOpen);
        if (typeof prefs.detailsPaneOpen === 'boolean') setIsDetailsPaneOpen(prefs.detailsPaneOpen);
        if (typeof prefs.sidebarWidth === 'number' && Number.isFinite(prefs.sidebarWidth)) {
          setSidebarWidth(Math.min(300, Math.max(220, prefs.sidebarWidth)));
        }
        if (typeof prefs.detailsPaneWidth === 'number' && Number.isFinite(prefs.detailsPaneWidth)) {
          setDetailsPaneWidth(Math.min(480, Math.max(320, prefs.detailsPaneWidth)));
        }
        // 「继续上次」的锚点：只交给界面去提示，不在这里自动跳位置 ——
        // 启动就落进某个文件夹，等于替用户决定这次要做什么（ADR-034）。
        onLastLocation?.(normalizeLastLocationSnapshot(prefs.lastLocation));
      }

      const duplicate = config.duplicate;
      if (duplicate) {
        if (typeof duplicate.similarity === 'number' && Number.isFinite(duplicate.similarity)) {
          setDuplicateSimilarity(
            Math.min(
              DUPLICATE_SIMILARITY_MAX,
              Math.max(DUPLICATE_SIMILARITY_MIN, duplicate.similarity)
            )
          );
        }
        // 'selected' 是一次性的会话意图：跨启动恢复一个空选中集只会让人困惑，
        // 因此读取时忽略它，回落到默认的 'all'。
        if (duplicate.scope === 'all' || duplicate.scope === 'sameFolder') {
          setDuplicateScope(duplicate.scope);
        }
        if (duplicate.keepRule !== undefined) {
          setDuplicateKeepRule(normalizeKeepRule(duplicate.keepRule));
        }
      }

      // AI 结果缓存在独立文件里，单独读取（可能较大，不阻塞其它配置）
      const aiCache = await loadAiCache();
      if (cancelled) return;
      aiCacheRef.current = aiCache;

      setPhotos((prev) => {
        if (prev.length === 0) return prev;
        return prev.map((photo) => ({
          ...photo,
          ...annotationPatch(photo, {
            favorites: favoritesRef.current,
            tags: tagsRef.current,
            dateOverrides: dateOverridesRef.current,
            aiCache: aiCacheRef.current,
          }),
        }));
      });

      // 首启向导标记：顶层字段，不塞进 preferences —— 它是一次性事件标记，
      // 不是设置项；写 preferences 会连带覆盖主题 / 视图偏好等既有值。
      onOnboardingState?.(config.onboardingDone === true);

      setIsConfigLoaded(true);
    })();

    return () => {
      cancelled = true;
    };
    // oxlint-disable-next-line react-hooks/exhaustive-deps — sourcesRef 是稳定 ref，只读取 .current，不参与触发条件
  }, [
    aiCacheRef,
    dateOverridesRef,
    favoritesRef,
    onOnboardingState,
    onLastLocation,
    photosRef,
    refreshSourceAvailability,
    setAlbums,
    setDuplicateScope,
    setDuplicateSimilarity,
    setIsConfigLoaded,
    setIsDetailsPaneOpen,
    setIsLeftPaneOpen,
    setPhotos,
    setScale,
    setSortConfig,
    setSources,
    setTheme,
    setViewMode,
    showToast,
    tagsRef,
    updateFilters,
  ]);

  // 视频元数据上报：回写到对应条目（时长 / 分辨率）。
  // 写入延迟合并，避免同时加载多个视频时反复落盘。
  const videoMetaSaveTimerRef = useRef<number | null>(null);
  useEffect(() => {
    const persistVideoMeta = () => {
      videoMetaSaveTimerRef.current = null;
      void savePersistedConfig({ videoMeta: snapshotVideoMeta() });
    };
    /**
     * 退出 / 切到后台时立刻落盘。
     * 1500ms 的防抖窗口足以让「播完就退出」丢掉刚测到的时长与分辨率 ——
     * cleanup 只 clearTimeout 不 flush，等于把最后一次修改直接扔掉。
     */
    const flushVideoMeta = () => {
      if (videoMetaSaveTimerRef.current === null) return;
      window.clearTimeout(videoMetaSaveTimerRef.current);
      persistVideoMeta();
    };
    const onVisibilityChange = () => {
      if (document.visibilityState === 'hidden') flushVideoMeta();
    };
    window.addEventListener('pagehide', flushVideoMeta);
    document.addEventListener('visibilitychange', onVisibilityChange);

    const unsubscribe = subscribeVideoMeta((key, meta) => {
      setPhotos((prev) => {
        let changed = false;
        const next = prev.map((photo) => {
          if (videoMetaKeyOf(photo) !== key) return photo;
          if (
            photo.duration === meta.duration &&
            photo.dimensions?.width === meta.width &&
            photo.dimensions?.height === meta.height
          ) {
            return photo;
          }
          changed = true;
          return {
            ...photo,
            duration: meta.duration,
            dimensions: { width: meta.width, height: meta.height },
          };
        });
        return changed ? next : prev;
      });

      if (videoMetaSaveTimerRef.current === null) {
        videoMetaSaveTimerRef.current = window.setTimeout(persistVideoMeta, 1500);
      }
    });

    return () => {
      unsubscribe();
      window.removeEventListener('pagehide', flushVideoMeta);
      document.removeEventListener('visibilitychange', onVisibilityChange);
      if (videoMetaSaveTimerRef.current !== null) {
        window.clearTimeout(videoMetaSaveTimerRef.current);
        videoMetaSaveTimerRef.current = null;
      }
    };
  }, [setPhotos]);

  // 视图偏好变更 → 延迟合并写盘（缩放滑块 / 面板开合会连续触发）
  const prefsSaveTimerRef = useRef<number | null>(null);

  /**
   * 「上次停在哪」的写盘口径：只在真的身处某个位置时覆盖。
   *
   * 不能无条件写 `toLastLocationSnapshot(location)`：启动时位置必然为空，
   * 600ms 后的第一次偏好写盘就会把上次的位置清掉，「继续上次」便永远出不来。
   * 用 ref 保留最后一次真实位置，清除位置时也不主动抹掉 —— 那只是「这次不看它了」。
   */
  const lastLocationRef = useRef<LastLocationSnapshot | null>(null);
  useEffect(() => {
    const snapshot = toLastLocationSnapshot(location);
    if (snapshot) lastLocationRef.current = snapshot;
  }, [location]);

  useEffect(() => {
    if (!isConfigLoaded) return;

    const persistPreferences = () => {
      prefsSaveTimerRef.current = null;
      void savePersistedConfig({
        preferences: {
          theme,
          viewMode,
          sortKey: sortConfig.key,
          sortDirection: sortConfig.direction,
          scale,
          mediaFilter,
          leftPaneOpen: isLeftPaneOpen,
          detailsPaneOpen: isDetailsPaneOpen,
          sidebarWidth,
          detailsPaneWidth,
          lastLocation: lastLocationRef.current,
        },
      });
    };
    /** 600ms 防抖窗口内退出时，把最后一次修改补上 */
    const flushPreferences = () => {
      if (prefsSaveTimerRef.current === null) return;
      window.clearTimeout(prefsSaveTimerRef.current);
      persistPreferences();
    };
    const onVisibilityChange = () => {
      if (document.visibilityState === 'hidden') flushPreferences();
    };
    window.addEventListener('pagehide', flushPreferences);
    document.addEventListener('visibilitychange', onVisibilityChange);

    if (prefsSaveTimerRef.current !== null) window.clearTimeout(prefsSaveTimerRef.current);
    prefsSaveTimerRef.current = window.setTimeout(persistPreferences, 600);

    return () => {
      window.removeEventListener('pagehide', flushPreferences);
      document.removeEventListener('visibilitychange', onVisibilityChange);
      if (prefsSaveTimerRef.current !== null) {
        window.clearTimeout(prefsSaveTimerRef.current);
        prefsSaveTimerRef.current = null;
      }
    };
  }, [
    isConfigLoaded,
    theme,
    viewMode,
    sortConfig,
    scale,
    mediaFilter,
    isLeftPaneOpen,
    isDetailsPaneOpen,
    sidebarWidth,
    detailsPaneWidth,
    location,
  ]);
}
