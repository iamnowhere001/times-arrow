import { lazy, Suspense, useMemo, type ComponentProps, type ReactNode } from 'react';
import type { ManualAlbum, Photo, PhotoFilters, SmartAlbum } from '@/types';
import { isLivpName } from '@/lib/media/mediaTypes';
import { pmLivpVideoUrl } from '@/lib/fs/pathUtils';
import type { ContextMenuItem } from '@/types/contextMenu';
import type { ToastAction, ToastData, ToastType } from '@/types/toast';
import type { AppModals } from '@/hooks/useAppModals';
import type { RankedTag } from '@/lib/tags/tagOperations';
import type { TagAdminRequest } from '@/lib/tags/tagAdmin';
import ContextMenu from '@/components/common/ContextMenu';
import ToastStack from '@/components/layout/ToastStack';
import DeleteConfirmModal from '@/components/modal/DeleteConfirmModal';
import ClearListConfirmModal from '@/components/modal/ClearListConfirmModal';
import AlbumNameModal from '@/components/modal/AlbumNameModal';
import ConfirmModal from '@/components/modal/ConfirmModal';
import ShortcutsOverlay from '@/components/common/ShortcutsOverlay';
import type { DataAssetsTab } from '@/components/modal/DataAssetsModal';
import { computeAlbumDeleteImpact, describeAlbumDeleteImpact } from '@/lib/album/albumImpact';
import { buildAudioPlaylist } from '@/lib/media/audioPlaylist';

/**
 * 全部弹层与浮层。
 *
 * ## 为什么集中在一个文件
 *
 * 这些组件彼此没有依赖，共同点只有一个：**由某个布尔开关控制显隐**。
 * 散在 App 的 return 里时，加一个弹窗要在千行文件里找插入点，
 * 而且「哪个开关对应哪个弹层」只能靠读 JSX 反推。集中之后：
 * 加弹层是往这里加一段，App 只负责把状态传进来。
 *
 * ## 开关从哪来
 *
 * 十个本地开关走 `modals`（见 hooks/useAppModals），不再逐个作为 props 传递 ——
 * 它们没有业务含义，只有 open / close，传一个对象就够了。
 *
 * 一个例外刻意保留为独立 prop：关闭导出要顺带清空 `exportTargets`，带副作用。
 * 更新不再是弹层 —— 入口是常驻胶囊，内容在「设置 · 关于」页就地展示。
 *
 * ## 什么不该放在这里
 *
 * 带业务分支的流程（导出完成后的汇总判定）留在 App —— 它们是决策，
 * 不是「开关 → 渲染」的映射。这里只接收已决好的回调。
 */

/**
 * 重弹层按需加载。
 *
 * 重命名 / 数据与备份 / 导出 / 调整时间 / 相簿选择 / 标签管理 / AI 设置 / 全屏预览
 * 合计占渲染层代码近两成，但它们只在用户主动打开时才需要。放在入口包里意味着
 * 每次启动都要解析这批代码 —— 而大多数会话一次都不会打开其中任何一个。
 *
 * 确认类弹窗（删除 / 清空 / 相簿命名）刻意留在这里：它们只有几十行，
 * 拆成独立 chunk 的调度开销比省下的解析还大。
 */
const QuickLook = lazy(() => import('@/components/detail/QuickLook'));
const RenameModal = lazy(() => import('@/components/modal/RenameModal'));
const AiSettingsModal = lazy(() => import('@/components/modal/AiSettingsModal'));
const DataAssetsModal = lazy(() => import('@/components/modal/DataAssetsModal'));
const ExportModal = lazy(() => import('@/components/modal/ExportModal'));
const AdjustDateModal = lazy(() => import('@/components/modal/AdjustDateModal'));
const SaveAlbumModal = lazy(() => import('@/components/modal/SaveAlbumModal'));
const AddToAlbumModal = lazy(() => import('@/components/modal/AddToAlbumModal'));
const TagManagerModal = lazy(() => import('@/components/modal/TagManagerModal'));

/**
 * 懒加载弹层的等待壳：本地 chunk 通常一帧内就绪，不铺任何视觉。
 *
 * 每个弹层单独一层 Suspense —— 共用一层的话，后打开的那个弹层在加载时
 * 会把先打开的连人带表单状态一起卸载掉。
 */
const Deferred = ({ children }: { children: ReactNode }) => (
  <Suspense fallback={null}>{children}</Suspense>
);

type RenameConfirm = ComponentProps<typeof RenameModal>['onConfirm'];
type DeleteConfirm = ComponentProps<typeof DeleteConfirmModal>['onConfirm'];
type ClearListConfirm = ComponentProps<typeof ClearListConfirmModal>['onConfirm'];
type AdjustDateApply = ComponentProps<typeof AdjustDateModal>['onApply'];
type SaveAlbumSave = ComponentProps<typeof SaveAlbumModal>['onSave'];
type ExportFinish = ComponentProps<typeof ExportModal>['onFinish'];
type ToastDismiss = ComponentProps<typeof ToastStack>['onDismiss'];

export interface AppOverlaysProps {
  /** 十个本地开关（useAppModals） */
  modals: AppModals;
  /** 「数据与备份」打开时停在哪一页：来源不可用横幅会直接落到「路径重连」 */
  dataAssetsTab?: DataAssetsTab;

  // 右键菜单
  contextMenu: { x: number; y: number; photo?: Photo } | null;
  contextMenuActions: ContextMenuItem[];
  onCloseContextMenu: () => void;

  // Toast
  toasts: ToastData[];
  onDismissToast: ToastDismiss;

  // 重命名 / 删除 / 清空：都以「当前选中集」为作用对象
  onRenameConfirm: RenameConfirm;
  photos: Photo[];
  selectedIds: Set<string>;
  isFileOpBusy: boolean;
  onDeleteConfirm: DeleteConfirm;
  onClearListConfirm: ClearListConfirm;

  // 设置类共用的提示通道
  onNotify: (message: string, type?: ToastType, action?: ToastAction) => void;

  onSaveAlbum: SaveAlbumSave;
  filters: PhotoFilters;
  /** 当前筛选命中数：保存为智能相簿前先看到会有多少张 */
  matchCount: number;
  albums: SmartAlbum[];

  // 手动相簿与标签管理
  manualAlbums: ManualAlbum[];
  manualAlbumCounts: Record<string, number>;
  /** 手动 + 智能相簿的全部名字：两处共用一个命名空间查重 */
  existingAlbumNames: string[];
  onCreateManualAlbum: (name: string) => boolean;
  /** 从「加入相簿」转到新建：建完自动把已选照片放进去 */
  onCreateManualAlbumForAdd: () => void;
  /** 加入相簿弹窗的目标照片（打开时快照） */
  addToAlbumPhotos: Photo[];
  onAddToAlbumConfirm: (albumId: string) => void;
  rankedTags: RankedTag[];
  onApplyTagAdmin: (request: TagAdminRequest) => number;
  /** 待删除的相簿：非 null 即弹确认框 */
  pendingDeleteAlbum: { kind: 'manual' | 'smart'; name: string; count?: number } | null;
  onConfirmDeleteAlbum: () => void;
  onCancelDeleteAlbum: () => void;

  onApplyDateAdjustment: AdjustDateApply;
  selectedPhotos: Photo[];

  // 导出：关闭时要清空 exportTargets，副作用留在 App
  onCloseExport: () => void;
  exportTargets: Photo[];
  /** 目录来源根：导出时「保留目录结构」按它还原相对子目录 */
  exportSourceRoots?: string[];
  onExportFinish: ExportFinish;

  // 全屏预览
  quickLookPhoto: Photo | null;
  onCloseQuickLook: () => void;
  quickLookList: Photo[];
  quickLookIndex: number;
  quickLookPreloadSources: string[];
  /** 图片 id → 配对视频 id：全屏预览里就地播放实况视频 */
  liveVideoOfImage: Map<string, string>;
  onQuickLookNext: () => void;
  onQuickLookPrev: () => void;
  onQuickLookJump: (photo: Photo) => void;
  onToggleFavorite: (id: string) => void;
  /** 挑片模式：不传时 QuickLook 保持原样 */
  culling?: {
    marked: boolean;
    markedCount: number;
    markedPhotos: Photo[];
    startedAt: number;
    onMark: () => void;
    onMarkRange: () => void;
    onUnmark: () => void;
    onUnmarkPhoto: (id: string) => void;
    onCommit: () => void;
  };
  /** QuickLook 内打标签按内容指纹落盘（与详情面板同一入口） */
  onUpdatePhoto?: (id: string, data: Partial<Photo>) => void;
}

export default function AppOverlays({
  modals,
  dataAssetsTab,
  contextMenu,
  contextMenuActions,
  onCloseContextMenu,
  toasts,
  onDismissToast,
  onRenameConfirm,
  photos,
  selectedIds,
  isFileOpBusy,
  onDeleteConfirm,
  onClearListConfirm,
  onNotify,
  onSaveAlbum,
  filters,
  matchCount,
  albums,
  manualAlbums,
  manualAlbumCounts,
  existingAlbumNames,
  onCreateManualAlbum,
  onCreateManualAlbumForAdd,
  addToAlbumPhotos,
  onAddToAlbumConfirm,
  rankedTags,
  onApplyTagAdmin,
  pendingDeleteAlbum,
  onConfirmDeleteAlbum,
  onCancelDeleteAlbum,
  onApplyDateAdjustment,
  selectedPhotos,
  onCloseExport,
  exportTargets,
  exportSourceRoots,
  onExportFinish,
  quickLookPhoto,
  onCloseQuickLook,
  quickLookList,
  quickLookIndex,
  quickLookPreloadSources,
  liveVideoOfImage,
  onQuickLookNext,
  onQuickLookPrev,
  onQuickLookJump,
  onToggleFavorite,
  culling,
  onUpdatePhoto,
}: AppOverlaysProps) {
  /**
   * 这两个数组原先在 JSX 里每次渲染现算，引用每次都变。
   * RenameModal 的 basePlan 依赖它们做 useMemo，于是 App 任意一个 Toast 消失、
   * 一次文件监听同步都会让预览失效、重发 probe-rename-targets ——
   * 用户看到的是「已按磁盘校准 / 未核对磁盘」反复闪。
   */
  const renamePhotos = useMemo(
    () => photos.filter((photo) => selectedIds.has(photo.id)),
    [photos, selectedIds]
  );
  const renameOrder = useMemo(() => Array.from(selectedIds), [selectedIds]);

  /** 音频播放列表：只取当前曲目所在文件夹的音频，按文件名顺序播 */
  const audioPlaylist = useMemo(
    () => (quickLookPhoto ? buildAudioPlaylist(photos, quickLookPhoto) : []),
    [photos, quickLookPhoto]
  );

  /** 删除前先算清会影响哪些手动相簿：只提示，不阻断 */
  const deleteAlbumWarning = useMemo(() => {
    if (!modals.deleteConfirm.isOpen) return null;
    const selected = photos.filter((photo) => selectedIds.has(photo.id));
    return describeAlbumDeleteImpact(computeAlbumDeleteImpact(selected, manualAlbums));
  }, [manualAlbums, modals.deleteConfirm.isOpen, photos, selectedIds]);

  /**
   * 全屏预览里的实况视频来源。
   *
   * - 普通配对：视频已从展示集合里剔除，但仍在完整 `photos` 中，按 id 取回；
   * - `.livp`：主图与视频在同一个压缩包里，没有独立条目，这里构造一个只用于播放的
   *   临时 Photo（地址走 `pm://livp-video`，主进程按包内偏移流式返回）。
   */
  const quickLookLiveVideo = useMemo<Photo | undefined>(() => {
    if (!quickLookPhoto) return undefined;
    const pairedId = liveVideoOfImage.get(quickLookPhoto.id);
    const paired = pairedId ? photos.find((item) => item.id === pairedId) : undefined;
    if (paired) return paired;
    if (isLivpName(quickLookPhoto.name) && quickLookPhoto.path) {
      return {
        ...quickLookPhoto,
        id: `${quickLookPhoto.id}#livp-video`,
        // 包内视频没有独立文件名，用包名推导一个供提示文案使用
        name: quickLookPhoto.name.replace(/\.livp$/i, '.MOV'),
        kind: 'video',
        url: pmLivpVideoUrl(quickLookPhoto.path),
      };
    }
    return undefined;
  }, [liveVideoOfImage, photos, quickLookPhoto]);

  return (
    <>
      {contextMenu && (
        <ContextMenu
          x={contextMenu.x}
          y={contextMenu.y}
          onClose={onCloseContextMenu}
          actions={contextMenuActions}
        />
      )}

      {/* Toast 队列：底部居中堆叠，避免遮挡工具栏（渲染见 ToastStack） */}
      <ToastStack toasts={toasts} onDismiss={onDismissToast} />

      {modals.rename.isOpen && (
        <Deferred>
          <RenameModal
            isOpen={modals.rename.isOpen}
            onClose={modals.rename.close}
            onConfirm={onRenameConfirm}
            photos={renamePhotos}
            count={selectedIds.size}
            selectionOrder={renameOrder}
            isBusy={isFileOpBusy}
          />
        </Deferred>
      )}
      {modals.deleteConfirm.isOpen && (
        <DeleteConfirmModal
          isOpen={modals.deleteConfirm.isOpen}
          count={selectedIds.size}
          isDiskOperation={true}
          onClose={modals.deleteConfirm.close}
          onConfirm={onDeleteConfirm}
          isBusy={isFileOpBusy}
          warning={deleteAlbumWarning ? <span>{deleteAlbumWarning}</span> : undefined}
        />
      )}

      {/* 清空照片列表二次确认：侧栏底部入口与右键菜单都走这里 */}
      <ClearListConfirmModal
        isOpen={modals.clearList.isOpen}
        count={photos.length}
        onClose={modals.clearList.close}
        onConfirm={onClearListConfirm}
      />

      {/* AI 分析设置：应用内配置接口地址 / 模型 / API Key */}
      {modals.aiSettings.isOpen && (
        <Deferred>
          <AiSettingsModal
            isOpen={modals.aiSettings.isOpen}
            onClose={modals.aiSettings.close}
            onNotify={onNotify}
          />
        </Deferred>
      )}

      {/* 数据与备份：配置导出导入 / 路径重连 / 操作日志与撤销 / 增量备份 */}
      {modals.dataAssets.isOpen && (
        <Deferred>
          <DataAssetsModal
            isOpen={modals.dataAssets.isOpen}
            onClose={modals.dataAssets.close}
            onNotify={onNotify}
            initialTab={dataAssetsTab}
          />
        </Deferred>
      )}

      {modals.exportModal.isOpen && (
        <Deferred>
          <ExportModal
            isOpen={modals.exportModal.isOpen}
            photos={exportTargets}
            sourceRoots={exportSourceRoots}
            onClose={onCloseExport}
            onFinish={onExportFinish}
          />
        </Deferred>
      )}

      {modals.adjustDate.isOpen && (
        <Deferred>
          <AdjustDateModal
            isOpen={modals.adjustDate.isOpen}
            photos={selectedPhotos}
            onClose={modals.adjustDate.close}
            onApply={onApplyDateAdjustment}
          />
        </Deferred>
      )}

      {modals.saveAlbum.isOpen && (
        <Deferred>
          <SaveAlbumModal
            isOpen={modals.saveAlbum.isOpen}
            filters={filters}
            matchCount={matchCount}
            existingNames={albums.map((album) => album.name)}
            onClose={modals.saveAlbum.close}
            onSave={onSaveAlbum}
          />
        </Deferred>
      )}

      {/* 手动相簿：新建命名 / 选择目标相簿 */}
      <AlbumNameModal
        isOpen={modals.albumName.isOpen}
        mode="create"
        existingNames={existingAlbumNames}
        onClose={modals.albumName.close}
        onSubmit={onCreateManualAlbum}
      />

      {modals.addToAlbum.isOpen && (
        <Deferred>
          <AddToAlbumModal
            isOpen={modals.addToAlbum.isOpen}
            photos={addToAlbumPhotos}
            albums={manualAlbums}
            counts={manualAlbumCounts}
            onClose={modals.addToAlbum.close}
            onAdd={onAddToAlbumConfirm}
            onCreate={onCreateManualAlbumForAdd}
          />
        </Deferred>
      )}

      {/* 标签管理：重命名 / 合并 / 删除 */}
      {modals.tagManager.isOpen && (
        <Deferred>
          <TagManagerModal
            isOpen={modals.tagManager.isOpen}
            tags={rankedTags}
            onClose={modals.tagManager.close}
            onApply={onApplyTagAdmin}
          />
        </Deferred>
      )}

      {/* 删除相簿确认：手动 / 智能共用，文案按类型说清后果 */}
      <ConfirmModal
        isOpen={pendingDeleteAlbum !== null}
        title={
          pendingDeleteAlbum?.kind === 'manual'
            ? `删除相簿「${pendingDeleteAlbum.name}」？`
            : `删除智能相簿「${pendingDeleteAlbum?.name ?? ''}」？`
        }
        description={
          pendingDeleteAlbum?.kind === 'manual' ? (
            <>
              相簿里的 {pendingDeleteAlbum.count ?? 0} 项只是移出这本相簿，
              <strong className="text-[var(--text-primary)]">照片本身不会被删除</strong>
              ，仍留在图库与原处。删除后可在提示条上撤销。
            </>
          ) : (
            <>删除的只是这组筛选条件，照片本身不受影响。当前视图会停留在它留下的条件上。</>
          )
        }
        confirmLabel={pendingDeleteAlbum?.kind === 'manual' ? '删除相簿' : '删除智能相簿'}
        onClose={onCancelDeleteAlbum}
        onConfirm={onConfirmDeleteAlbum}
      />

      {modals.shortcuts.isOpen && <ShortcutsOverlay onClose={modals.shortcuts.close} />}

      {quickLookPhoto && (
        <Deferred>
          <QuickLook
            photo={quickLookPhoto}
            onClose={onCloseQuickLook}
            onNext={onQuickLookNext}
            onPrev={onQuickLookPrev}
            onFirst={quickLookList.length > 0 ? () => onQuickLookJump(quickLookList[0]) : undefined}
            hasNext={quickLookIndex >= 0 && quickLookIndex < quickLookList.length - 1}
            hasPrev={quickLookIndex > 0}
            currentIndex={quickLookIndex}
            totalCount={quickLookList.length}
            onToggleFavorite={onToggleFavorite}
            preloadSources={quickLookPreloadSources}
            liveVideo={quickLookLiveVideo}
            culling={culling}
            filmstrip={
              quickLookList.length > 0
                ? {
                    photos: quickLookList,
                    currentIndex: quickLookIndex,
                    onJump: onQuickLookJump,
                  }
                : undefined
            }
            previousPhoto={quickLookIndex > 0 ? quickLookList[quickLookIndex - 1] : undefined}
            audioPlaylist={audioPlaylist}
            onSelectPhoto={onQuickLookJump}
            rankedTags={rankedTags}
            onUpdatePhoto={onUpdatePhoto}
            onNotify={onNotify}
          />
        </Deferred>
      )}
    </>
  );
}
