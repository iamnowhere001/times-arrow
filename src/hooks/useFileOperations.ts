/**
 * 批量文件操作 Hook（从 App 抽出）。
 *
 * 重命名（单个 / 批量）/ 删除（回收站）/ 移动（跨目录）三条链路的唯一入口：
 *   - 提交锁 fileOpLockRef 防连点（异步执行期间确认按钮仍可点击）；
 *   - 操作前后登记 touchedPaths 过滤 watcher 回环，锁释放后合并应用暂存事件；
 *   - 磁盘成功后同步条目状态（路径 / 名称 / pm:// 地址）与「按路径存储」的用户数据；
 *   - 失败项按「文件已消失」与「可重试失败」分流：前者剔除条目，后者给 Toast 重试入口；
 *   - K19：beginFileOp / reportFileOp / endFileOp 统一进度反馈。
 */

import { type Dispatch, type RefObject, type SetStateAction } from 'react';
import { Photo } from '@/types';
import { pmFileUrl } from '@/utils';
import { logger } from '@/lib/logger';
import {
  humanizeFsError,
  isFileGoneError,
  movePhotosToTrash,
  type TrashResult,
} from '@/lib/fs/fileOperations';
import { folderOfPath, joinPath, validateRenameTarget } from '@/lib/fs/pathUtils';
import {
  planFromEntries,
  renameTargetsOf,
  type RenamePlan,
  type RenamePlanEntry,
} from '@/lib/fs/renamePlan';
import type { FsErrorReporter } from '@/lib/fs/ipcGuard';
import { ToastAction, type ToastType } from '@/types/toast';
import { markTrashExplained, shouldExplainTrash } from '@/lib/fs/trashNotice';

export interface UseFileOperationsParams {
  photos: Photo[];
  selectedIds: Set<string>;
  setSelectedIds: Dispatch<SetStateAction<Set<string>>>;
  setPhotos: Dispatch<SetStateAction<Photo[]>>;
  /** 弹层开关的显式 setter：只用于「操作成功后关闭对应弹窗」，与 useState setter 同义 */
  setIsRenameModalOpen: (open: boolean) => void;
  setIsDeleteModalOpen: (open: boolean) => void;
  showToast: (message: string, type?: ToastType, action?: ToastAction) => void;
  /** 文件操作提交锁：防止确认按钮被连点导致同一批文件提交两次 */
  fileOpLockRef: RefObject<boolean>;
  /** 操作发起前登记涉及的路径（回环防护），由 watcher 域提供 */
  markPathsTouched: (paths: Array<string | undefined>) => void;
  /** 操作锁释放后应用暂存的 watcher 事件 */
  flushPendingWatcherEvents: () => void;
  fsGuard: FsErrorReporter;
  // K19 批量操作反馈
  beginFileOp: (title: string, total: number) => void;
  reportFileOp: (done: number, file: string) => void;
  endFileOp: () => void;
  // 列表与选中集的收敛
  removeWithCollapse: (ids: Set<string>) => void;
  pruneDuplicateGroups: (ids: Set<string>) => void;
  // 按路径存储的数据迁移 / 清理
  rekeyImportedPaths: (from: string, to: string) => void;
  forgetImportedPaths: (paths: Iterable<string>) => void;
  /**
   * 目标目录是否仍在图库来源范围内。
   *
   * 决定「移动后条目去哪」：库内移动只改路径（文件仍会被扫描到）；
   * 移到库外则文件已离开图库，条目必须从列表移除 —— 否则用户会对着
   * 一个点开就 404 的条目继续操作。
   *
   * 这个判断不能靠 watcher：移动前源路径已被 `markPathsTouched` 登记（回环防护），
   * 源目录的 removed 事件会被主动吃掉，指望监听来兜底是等不到的。
   */
  isTargetInLibrary: (dir: string) => boolean;
  /** 成功 Toast 的「撤销」按钮；批量场景由调用方传 label 说明只撤 1 项 */
  makeUndoAction: (label?: string) => ToastAction;
}

export interface FileOperationsResult {
  /** 单个重命名（详情面板 / 右键菜单）；名称不合法时只报错、不改名 */
  handleRenamePhoto: (id: string, newName: string) => Promise<void>;
  /** 批量重命名：执行弹窗产出的计划（预览里看到的就是这里执行的） */
  handleBatchRename: (plan: RenamePlan) => Promise<void>;
  /** 删除确认框的提交（移至回收站） */
  handleConfirmDelete: () => Promise<void>;
  /** 挑片模式：删除指定的整组照片，复用删除确认同一条回收站链路 */
  handleDeleteTargets: (targets: Photo[]) => Promise<TrashResult>;
  /** 批量移动入口：先选目标文件夹（macOS 面板里可直接新建文件夹），再执行移动 */
  handleMoveSelected: (targets?: Photo[]) => void;
  /**
   * 目标已知的移动（拖到侧栏树节点）。
   * 与 `handleMoveSelected` 的区别只在于「不用再问一次目标目录」，
   * 落盘、状态迁移、Toast 全部复用同一条路径。
   */
  handleMoveToFolder: (targets: Photo[], targetDir: string) => Promise<void>;
}

/** 没有任何条目被处理时的空结果；挑片模式用它判断「这一批什么都没发生」 */
const EMPTY_TRASH_RESULT: TrashResult = {
  deletedIds: new Set(),
  failedPhotos: [],
  errors: [],
  gonePhotos: [],
  pathlessRemoved: 0,
};

export function useFileOperations({
  photos,
  selectedIds,
  setSelectedIds,
  setPhotos,
  setIsRenameModalOpen,
  setIsDeleteModalOpen,
  showToast,
  fileOpLockRef,
  markPathsTouched,
  flushPendingWatcherEvents,
  fsGuard,
  beginFileOp,
  reportFileOp,
  endFileOp,
  removeWithCollapse,
  pruneDuplicateGroups,
  rekeyImportedPaths,
  forgetImportedPaths,
  isTargetInLibrary,
  makeUndoAction,
}: UseFileOperationsParams): FileOperationsResult {
  // Handle single photo rename
  const handleRenamePhoto = async (id: string, newName: string) => {
    // 提交锁：确认按钮在异步执行期间仍可点击，连点会把同一批文件提交两次
    //（第二轮拿到的还是闭包里的旧路径，必然整批 ENOENT）
    if (fileOpLockRef.current) return;
    fileOpLockRef.current = true;
    try {
      // Check if we're in Electron environment
      if (!window.electronAPI) {
        logger.error('Electron API not available');
        showToast('电子API不可用，无法执行重命名操作', 'error');
        return;
      }

      const photo = photos.find((p) => p.id === id);
      if (!photo) {
        showToast('找不到要重命名的照片', 'error');
        return;
      }

      if (!photo.path) {
        showToast('照片没有有效的文件路径，无法重命名', 'error');
        return;
      }

      // 先校验再落盘：非法字符 / 保留名 / 超长 / 只有扩展名一律拒绝并说明原因。
      // 改造前这里是「静默 sanitize」—— 用户输入 `报告:终稿` 会变成 `报告-终稿`，
      // 界面上完全看不出发生过什么（F32）。
      const verdict = validateRenameTarget(newName, photo.name);
      if (!verdict.ok) {
        showToast(`无法重命名：${verdict.reason}`, 'error');
        return;
      }
      const finalName = verdict.name;

      // Rename the file using Electron API
      const oldPath = photo.path;
      logger.debug(`Attempting to rename single photo: ${oldPath} to ${finalName}`);

      const dirPath = folderOfPath(oldPath);
      const newPath = joinPath(dirPath, finalName);
      logger.debug(`Generated new path for single rename: ${newPath}`);

      // Skip if new name is the same as old name
      if (newPath === oldPath) {
        logger.debug(`Skipping single rename for ${oldPath} - same name`);
        showToast('新名称与原名称相同，无需重命名', 'info');
        setIsRenameModalOpen(false);
        return;
      }

      // 回环防护：改名涉及的新旧路径登记进 touchedPathsRef（主进程 watcher 会立刻看到这次改名）
      markPathsTouched([oldPath, newPath]);

      let finalPath = newPath;
      let conflicted = false;
      try {
        const result = await window.electronAPI.renameFile(oldPath, newPath);
        logger.debug(`Single rename result:`, result);

        if (!result.ok) {
          logger.error('Failed to rename file:', result.error);
          // 文件已被外部删除 / 移动：自动从列表剔除，不再弹常规失败提示
          if (!fsGuard.handleGone([photo], result.error)) {
            showToast(`重命名「${photo.name}」失败：${humanizeFsError(result.error)}`, 'error');
          }
          return;
        }
        // 主进程在重名时可能自动追加了序号，一律以返回的最终路径为准
        finalPath = result.data.path || newPath;
        markPathsTouched([finalPath]);
        conflicted = Boolean(result.data.conflicted);
      } catch (electronError) {
        logger.error('Electron rename error:', electronError);
        const message = (electronError as Error).message;
        if (!fsGuard.handleGone([photo], message)) {
          showToast(`重命名「${photo.name}」失败：${humanizeFsError(message)}`, 'error');
        }
        return;
      }

      const actualName = finalPath.split(/[\\/]/).pop() || finalName;

      // 更新条目：pm:// 原图地址要跟着新路径走，缩略图按新路径重新生成
      setPhotos((prev) =>
        prev.map((p) => {
          if (p.id === id) {
            return {
              ...p,
              name: actualName,
              path: finalPath,
              url: pmFileUrl(finalPath),
              thumbnail: undefined,
            };
          }
          return p;
        })
      );

      // 标注资产按内容指纹关联，改名后自动跟随；只需同步会话级去重集合
      rekeyImportedPaths(oldPath, finalPath);

      if (conflicted) {
        showToast(
          `「${finalName}」已存在，已自动重命名为「${actualName}」`,
          'warning',
          makeUndoAction()
        );
      } else {
        showToast(`照片已重命名为 ${actualName}`, 'success', makeUndoAction());
      }
      setIsRenameModalOpen(false);
    } catch (err) {
      logger.error('Error renaming photo:', err);
      showToast(`重命名照片失败：${(err as Error).message}`, 'error');
    } finally {
      fileOpLockRef.current = false;
      // 操作期间抵达的外部变动事件此刻才应用（重命名的新路径已被去重，天然幂等）
      flushPendingWatcherEvents();
    }
  };

  /** 批量标识：日志据此把一次批量重命名聚成一组，撤销时按组回滚 */
  const newBatchId = (): string =>
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID()
      : `b-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;

  /** 把「撤销本次改名」的结果写回列表：路径、文件名与 pm:// 地址一起换回 */
  const applyRenameUndo = (restored: Array<{ from: string; to: string }>) => {
    if (restored.length === 0) return;
    const backByPath = new Map(restored.map((item) => [item.to, item.from]));
    setPhotos((prev) =>
      prev.map((p) => {
        const back = p.path ? backByPath.get(p.path) : undefined;
        if (!back) return p;
        return {
          ...p,
          path: back,
          name: back.split(/[\\/]/).pop() || p.name,
          url: pmFileUrl(back),
          thumbnail: undefined,
        };
      })
    );
    for (const item of restored) rekeyImportedPaths(item.to, item.from);
  };

  /**
   * 撤销一批重命名（F33）。
   *
   * 与「撤销最近一次」的差别是粒度：这里的单位是**这一批**。日志里每条 rename 都带
   * batch 标识，主进程按逆序改回；原位置被占用时明确报错，不覆盖。
   */
  const undoRenameBatch = async (batchId: string) => {
    const api = window.electronAPI;
    if (!api?.undoRenameBatch) {
      showToast('当前版本不支持整批撤销，可在数据与备份中逐条撤销', 'warning');
      return;
    }
    let result: Awaited<ReturnType<typeof api.undoRenameBatch>>;
    try {
      result = await api.undoRenameBatch(batchId);
    } catch (error) {
      showToast(`撤销失败：${(error as Error).message}`, 'error');
      return;
    }
    if (!result.ok) {
      showToast(`撤销失败：${result.error}`, 'error');
      return;
    }
    const { restored, failed } = result.data;
    applyRenameUndo(restored);
    if (failed.length === 0) {
      showToast(`已撤销本次重命名（${restored.length} 项）`, 'success');
    } else {
      showToast(
        `已撤销 ${restored.length} 项，${failed.length} 项未能改回（${failed[0].reason}）`,
        'warning'
      );
    }
  };

  /**
   * 按计划执行重命名。
   *
   * 逐条串行：前一条落盘后它的旧路径才腾空，序号与预览一致靠的就是这个顺序。
   * 失败项留在 `failed` 里，由 Toast 的「重试」只重跑它们 —— 不重跑已经成功的。
   */
  const runRenameEntries = async (entries: RenamePlanEntry[], plan: RenamePlan) => {
    const api = window.electronAPI;
    if (!api) {
      showToast('电子API不可用，无法执行重命名操作', 'error');
      return;
    }

    const batchId = newBatchId();
    /**
     * 一次批量重命名里这两处查找都是 O(n×m)：
     * 循环内 `photos.find` 取失效条目、收尾时 `updates.find` 套在 `photos.map` 里。
     * 500 张 × 3 万张库就是上千万次比较 —— 不是「优化」，是目标规模下的卡顿。
     * 各建一次索引，整体降到 O(n+m)。
     */
    const photosById = new Map(photos.map((photo) => [photo.id, photo]));
    const updates: Array<{ id: string; oldPath: string; newPath: string; name: string }> = [];
    const gonePhotos: Photo[] = [];
    const failed: RenamePlanEntry[] = [];
    let conflictCount = 0;
    let firstError: string | null = null;

    beginFileOp('正在重命名', entries.length);
    try {
      for (let i = 0; i < entries.length; i += 1) {
        const entry = entries[i];
        reportFileOp(i, entry.from);
        if (!entry.oldPath || !entry.desiredPath) continue;

        // 回环防护：登记本次改名的新旧路径
        markPathsTouched([entry.oldPath, entry.desiredPath]);

        try {
          const result = await api.renameFile(entry.oldPath, entry.desiredPath, batchId);
          if (!result.ok) {
            if (isFileGoneError(result.error)) {
              const photo = photosById.get(entry.photoId);
              if (photo) gonePhotos.push(photo);
            } else {
              failed.push(entry);
              firstError ??= `「${entry.from}」${humanizeFsError(result.error)}`;
            }
            continue;
          }
          const finalPath = result.data.path || entry.desiredPath;
          markPathsTouched([finalPath]);
          if (result.data.conflicted) conflictCount += 1;
          updates.push({
            id: entry.photoId,
            oldPath: entry.oldPath,
            newPath: finalPath,
            name: finalPath.split(/[\\/]/).pop() || entry.to,
          });
        } catch (error) {
          const message = (error as Error).message;
          if (isFileGoneError(message)) {
            const photo = photos.find((p) => p.id === entry.photoId);
            if (photo) gonePhotos.push(photo);
          } else {
            failed.push(entry);
            firstError ??= `「${entry.from}」${humanizeFsError(message)}`;
          }
        }
      }
    } finally {
      endFileOp();
    }

    if (updates.length > 0) {
      const updatesById = new Map(updates.map((update) => [update.id, update]));
      setPhotos((prev) =>
        prev.map((p) => {
          const update = updatesById.get(p.id);
          if (!update) return p;
          return {
            ...p,
            name: update.name,
            path: update.newPath,
            url: pmFileUrl(update.newPath),
            thumbnail: undefined,
          };
        })
      );
      // 标注资产按内容指纹关联，改名后自动跟随；只需同步会话级去重集合
      for (const update of updates) rekeyImportedPaths(update.oldPath, update.newPath);
    }

    // 文件已不在原位的条目：统一剔除（塌陷动画 + 收敛选中 + 收藏标签保留）
    if (gonePhotos.length > 0) fsGuard.reportGone(gonePhotos);

    const notes: string[] = [];
    if (plan.counts.skipped > 0) notes.push(`${plan.counts.skipped} 项按冲突策略跳过`);
    if (plan.counts.unchanged > 0) notes.push(`${plan.counts.unchanged} 项无需修改`);
    if (conflictCount > 0) notes.push(`${conflictCount} 项因磁盘同名追加了序号`);
    if (firstError) notes.push(`失败原因：${firstError}`);
    const noteText = notes.length > 0 ? `（${notes.join('，')}）` : '';

    if (failed.length > 0) {
      // 重试只重跑失败项：用它们重新组一个计划，计数与文案才不会沿用上一轮的「已跳过」数字
      showToast(`已重命名 ${updates.length} 项，${failed.length} 项失败${noteText}`, 'warning', {
        label: '重试',
        onClick: () => {
          const retryPlan = planFromEntries(failed, plan.strategy);
          void runRenameEntries(renameTargetsOf(retryPlan), retryPlan);
        },
      });
    } else if (updates.length === 0) {
      // reportGone 已经说明了「文件不见了」，不再补一条误导性的「没有需要修改的名称」
      if (gonePhotos.length === 0) {
        showToast(notes.length > 0 ? notes.join('，') : '没有需要修改的名称', 'info');
      }
    } else {
      showToast(`已重命名 ${updates.length} 项${noteText}`, 'success', {
        label: '撤销本次改名',
        onClick: () => {
          void undoRenameBatch(batchId);
        },
      });
    }
  };

  /**
   * 批量重命名的提交入口。
   *
   * 参数是弹窗算好的**计划**（已经过磁盘探测校准）：不再在这里第二次生成名字 ——
   * 那正是「预览 照片_001 / 实际 照片_001-1」的根因。
   */
  const handleBatchRename = async (plan: RenamePlan) => {
    if (fileOpLockRef.current) return;
    if (plan.error) {
      showToast(plan.error, 'error');
      return;
    }
    if (plan.blocked) {
      showToast('存在同名冲突，按「取消整批」未改动任何文件', 'warning');
      return;
    }
    if (!window.electronAPI) {
      logger.error('Electron API not available');
      showToast('电子API不可用，无法执行重命名操作', 'error');
      return;
    }

    const targets = renameTargetsOf(plan);
    if (targets.length === 0) {
      showToast(
        plan.counts.invalid > 0 ? '所有名称都需要先修正，未执行重命名' : '没有需要修改的名称',
        'info'
      );
      return;
    }

    fileOpLockRef.current = true;
    try {
      await runRenameEntries(targets, plan);
      setIsRenameModalOpen(false);
    } catch (err) {
      logger.error('Error batch renaming photos:', err);
      showToast(`批量重命名失败：${(err as Error).message}`, 'error');
    } finally {
      fileOpLockRef.current = false;
      // 操作期间抵达的外部变动事件此刻才应用（重命名的新路径已被去重，天然幂等）
      flushPendingWatcherEvents();
    }
  };

  /** 执行删除并反馈结果；失败项可在 Toast 上点「重试」再删一次 */
  const runDelete = async (targets: Photo[]): Promise<TrashResult> => {
    if (targets.length === 0) return EMPTY_TRASH_RESULT;
    if (!window.electronAPI) {
      showToast('电子 API 不可用，无法执行删除操作', 'error');
      return EMPTY_TRASH_RESULT;
    }

    // 回环防护：删除会让 watcher 看到一波 removed，登记后由双保险过滤掉
    markPathsTouched(targets.map((p) => p.path));

    // K19：逐项回收站操作有真实进度可报，大库批量删除不再像卡死
    beginFileOp('正在移至回收站', targets.length);
    let trash: TrashResult;
    try {
      trash = await movePhotosToTrash(targets, (done) => reportFileOp(done, ''));
    } finally {
      endFileOp();
    }
    const { deletedIds, failedPhotos, errors, gonePhotos, pathlessRemoved } = trash;

    // 同步收敛状态：列表、选中项、重复检测结果
    if (deletedIds.size > 0) {
      // 只摘会话级去重集合：标注资产按内容指纹保留，文件重新导入时会自动续上
      forgetImportedPaths(
        targets.filter((p) => deletedIds.has(p.id) && p.path).map((p) => p.path as string)
      );

      // 卡片先淡出再摘除：磁盘上的文件已经没了，但界面上要让人看见它离开
      removeWithCollapse(deletedIds);
      setSelectedIds(new Set());
      // 重复检测分组同步收敛（实现见 hooks/useDuplicateDetection）
      pruneDuplicateGroups(deletedIds);
    }

    // 无磁盘路径的条目（拖放降级预览）不会进回收站，必须说明，否则会给人「还能找回」的错觉
    const pathlessNote =
      pathlessRemoved > 0 ? `，另有 ${pathlessRemoved} 项无磁盘文件，仅从列表移除` : '';

    // ENOENT 的失败项说明文件早已不在磁盘（外部删除 / 移动）：剔除条目，
    // 不进「重试」（重试只会再失败一次）；其余失败项维持原有重试入口。
    // 分流在 movePhotosToTrash 内部完成 —— 那里的错误信息尚未被转译，还带着原始错误码。
    if (gonePhotos.length > 0) fsGuard.reportGone(gonePhotos);
    const retryPhotos = failedPhotos;
    const retryErrors = errors;

    if (retryPhotos.length === 0) {
      // 全部条目都已失效：reportGone 的提示已经说明，不再补一条误导性的「已删除 0 张」
      if (deletedIds.size === 0) return trash;
      // 首次删除补齐一句「去了哪里、怎么找回」；之后只保留简短结果
      const explain = shouldExplainTrash();
      if (explain) markTrashExplained();
      const message = `已将 ${deletedIds.size - pathlessRemoved} 张照片移至回收站${pathlessNote}`;
      showToast(
        explain ? `${message}，可在「编辑 → 撤销」找回` : message,
        'success',
        makeUndoAction(deletedIds.size > 1 ? '撤销 1 项' : '撤销')
      );
      return trash;
    }

    retryErrors.forEach((error) => logger.error('删除失败：', error));
    const detail = retryErrors[0] + (retryErrors.length > 1 ? ` 等 ${retryErrors.length} 项` : '');
    const retryAction = {
      label: '重试',
      onClick: () => {
        void runDelete(retryPhotos);
      },
    };

    if (deletedIds.size > 0) {
      showToast(
        `已删除 ${deletedIds.size - pathlessRemoved} 张，${retryPhotos.length} 张失败${pathlessNote}：${detail}`,
        'warning',
        retryAction
      );
    } else {
      showToast(`删除失败：${detail}`, 'error', retryAction);
    }
    return trash;
  };

  /**
   * 挑片模式的删除入口：目标由调用方给定（标记集合），不再读 selectedIds。
   * 与删除确认框共用同一个 runDelete，回收站、失败分流、进度与撤销 Toast 完全一致。
   */
  const handleDeleteTargets = async (targets: Photo[]): Promise<TrashResult> => {
    if (targets.length === 0) return EMPTY_TRASH_RESULT;
    if (fileOpLockRef.current) return EMPTY_TRASH_RESULT;
    fileOpLockRef.current = true;
    try {
      return await runDelete(targets);
    } finally {
      fileOpLockRef.current = false;
      flushPendingWatcherEvents();
    }
  };

  // Handle delete photo
  const handleConfirmDelete = async () => {
    if (!window.electronAPI) {
      logger.error('Electron API not available');
      showToast('电子API不可用，无法执行删除操作', 'error');
      return;
    }

    const targets = Array.from(selectedIds)
      .map((id) => photos.find((p) => p.id === id))
      .filter((p): p is Photo => Boolean(p));
    if (targets.length === 0) {
      showToast('没有选择要删除的照片', 'info');
      return;
    }

    // 连点「移至回收站」会让第二轮拿着已删除的路径重试，整批失败并刷屏
    if (fileOpLockRef.current) return;
    fileOpLockRef.current = true;
    try {
      await runDelete(targets);
      setIsDeleteModalOpen(false);
    } finally {
      fileOpLockRef.current = false;
      flushPendingWatcherEvents();
    }
  };

  /**
   * 批量移动到指定文件夹。
   * 磁盘移动成功后，条目状态（路径 / 文件名 / pm:// 地址）与所有「按路径存储」
   * 的用户数据（收藏 / 标签 / 日期修正 / 视频元数据 / AI 缓存）
   * 都要一起迁移，否则移动后这些标记会凭空消失。
   */
  const doRunMove = async (
    targets: Photo[],
    targetDir: string,
    /** K2 幂等重试：源路径 → 上次跨卷移动已落盘的副本路径（只补删源，不重复复制） */
    priorTargets?: Record<string, string>
  ) => {
    if (!window.electronAPI) {
      showToast('电子 API 不可用，无法执行移动操作', 'error');
      return;
    }

    // 拖放导入、尚未落盘的条目没有磁盘路径，无法参与文件移动
    const movable = targets.filter((p): p is Photo => Boolean(p.path));
    const pathlessCount = targets.length - movable.length;
    if (movable.length === 0) {
      showToast('所选项目没有磁盘路径，无法移动', 'warning');
      return;
    }

    // 回环防护：源路径的移出会被 watcher 看到，先登记（目标路径在拿到结果后登记）
    markPathsTouched(movable.map((p) => p.path));

    const response = await window.electronAPI.moveFiles(
      movable.map((p) => p.path as string),
      targetDir,
      priorTargets
    );
    if (!response.ok) {
      showToast(`移动失败：${response.error}`, 'error');
      return;
    }

    const result = response.data;
    const moved = result.results.filter((r) => r.success && r.to);
    const skipped = result.results.filter((r) => r.skipped);
    // K2 中间态：副本已落盘但源文件删除失败 —— 源仍在原位，列表条目保持不动，
    // 单独汇总并允许「重试」只补删源（回传 priorTargets，绝不重复复制）
    const partialPhotos: Photo[] = [];
    const partialRetryTargets: Record<string, string> = {};
    for (const r of result.results) {
      if (!r.partial) continue;
      const photo = movable.find((p) => p.path === r.from);
      if (photo && r.to) {
        partialPhotos.push(photo);
        partialRetryTargets[r.from] = r.to;
      }
    }
    // 文件已被外部删除 / 移动：剔除条目，不进重试
    const gonePhotos: Photo[] = [];
    const failedResults: MoveFileResult[] = [];
    for (const r of result.results) {
      if (r.success || r.skipped || r.partial) continue;
      const photo = movable.find((p) => p.path === r.from);
      if (isFileGoneError(r.error) && photo) {
        gonePhotos.push(photo);
      } else {
        failedResults.push(r);
      }
    }
    if (gonePhotos.length > 0) fsGuard.reportGone(gonePhotos);
    // 目标路径也登记：跨卷复制落盘同样会被 watcher 看到
    markPathsTouched([...moved.map((r) => r.to), ...Object.values(partialRetryTargets)]);
    let conflictCount = 0;

    // 目标是否仍在图库范围内：决定条目跟随还是移出列表，也决定 Toast 措辞。
    // 只算一次：这一批的移动目标只有一个。
    const staysInLibrary = isTargetInLibrary(targetDir);

    if (moved.length > 0) {
      // 旧路径 → 新路径；条目 id → 新路径与新文件名
      const pathMap = new Map<string, string>();
      const updates = new Map<string, { path: string; name: string }>();
      for (const r of moved) {
        if (!r.to) continue;
        pathMap.set(r.from, r.to);
        if (r.conflicted) conflictCount += 1;
        const photo = movable.find((p) => p.path === r.from);
        if (photo) {
          updates.set(photo.id, {
            path: r.to,
            name: r.to.split(/[\\/]/).pop() || photo.name,
          });
        }
      }

      // 移动完成的条目 id：后续无论是「跟随新路径」还是「移出列表」，
      // 都不该继续保持选中 —— 选中态描述的是「我现在能对这个条目做什么」，
      // 条目已经换了位置或离开图库，这个前提就不成立了。
      const movedIds = new Set(updates.keys());

      if (staysInLibrary) {
        // 1) 库内移动：列表条目跟随到新路径。pm:// 原图地址同步替换，
        //    缩略图按新路径重新生成（旧缓存按路径分键，留着会读不到）。
        setPhotos((prev) =>
          prev.map((p) => {
            const next = updates.get(p.id);
            return next
              ? {
                  ...p,
                  path: next.path,
                  name: next.name,
                  url: pmFileUrl(next.path),
                  thumbnail: undefined,
                }
              : p;
          })
        );

        // 2) 标注资产按内容指纹关联，移动后自动跟随；只需同步会话级去重集合
        for (const [from, to] of pathMap) {
          rekeyImportedPaths(from, to);
        }
      } else {
        // 移到图库之外：文件已经不会被任何来源扫描到，继续留在列表里就是死条目。
        // 与删除走同一套收敛：摘会话级路径映射 → 淡出移除 → 同步重复分组。
        // 标注资产（收藏 / 标签 / 时间修正 / AI 结果）按 fileId 保留，
        // 文件哪天被重新导入，标注会自动续上。
        forgetImportedPaths(moved.map((r) => r.from));
        removeWithCollapse(movedIds);
        pruneDuplicateGroups(movedIds);
      }

      // 3) 收窄选中集（只摘被移动的那些，保留用户其他选择）
      setSelectedIds((prev) => {
        let changed = false;
        const next = new Set(prev);
        for (const id of movedIds) {
          if (next.delete(id)) changed = true;
        }
        return changed ? next : prev;
      });
    }

    // 失败项映射回条目，供 Toast「重试」继续移动到同一目标
    const failedPhotos: Photo[] = failedResults
      .map((r) => movable.find((p) => p.path === r.from))
      .filter((p): p is Photo => Boolean(p));
    failedResults.forEach((r) => logger.error('移动失败：', r.from, r.error));

    const dirName = targetDir.split(/[\\/]/).filter(Boolean).pop() || targetDir;
    const notes: string[] = [];
    if (conflictCount > 0) notes.push(`${conflictCount} 项重名已自动加序号`);
    if (skipped.length > 0) notes.push(`${skipped.length} 项已在该文件夹中`);
    if (pathlessCount > 0) notes.push(`${pathlessCount} 项无磁盘路径已跳过`);
    // 移到图库之外时条目会被摘掉，必须说清楚「为什么照片不见了」，
    // 否则用户以为照片被删了 —— 这个提示比移动成功本身更重要。
    if (moved.length > 0 && !staysInLibrary) notes.push('已移出图库');
    const noteText = notes.length > 0 ? `（${notes.join('，')}）` : '';

    // 重试集合 = 普通失败（正常重走移动）+ partial（回传 priorTargets 只补删源）；
    // 同一批里两类并存时，priorTargets 只作用于 partial 项，互不干扰
    const retryPhotos = [...failedPhotos, ...partialPhotos];
    const retryPriors = partialPhotos.length > 0 ? partialRetryTargets : undefined;
    const retryAction =
      retryPhotos.length > 0
        ? {
            label: '重试',
            onClick: () => {
              void runMove(retryPhotos, targetDir, retryPriors);
            },
          }
        : undefined;

    if (moved.length > 0 && retryPhotos.length === 0) {
      showToast(`已移动 ${moved.length} 项到「${dirName}」${noteText}`, 'success');
    } else if (moved.length > 0 || partialPhotos.length > 0) {
      const head =
        moved.length > 0
          ? `已移动 ${moved.length} 项到「${dirName}」`
          : `已复制 ${partialPhotos.length} 项到「${dirName}」`;
      const partialText =
        moved.length > 0 && partialPhotos.length > 0
          ? `，另有 ${partialPhotos.length} 项已复制到目标位置，但原文件删除失败`
          : '';
      const failText =
        failedPhotos.length > 0
          ? `，${failedPhotos.length} 项失败：${humanizeFsError(failedResults[0]?.error)}`
          : '';
      showToast(`${head}${failText}${partialText}${noteText}`, 'warning', retryAction);
    } else if (skipped.length > 0 && retryPhotos.length === 0) {
      showToast(`所选项目都已在「${dirName}」中，无需移动`, 'info');
    } else if (retryPhotos.length > 0) {
      const detail = humanizeFsError(failedResults[0]?.error);
      showToast(`移动失败：${detail}`, 'error', retryAction);
    }
    // else：全部条目已按「文件不在原位」剔除 —— reportGone 的提示已覆盖，不再补报错
  };

  /** 移动的提交锁包装：连点防护 + 操作期间抵达的 watcher 事件在锁释放后统一应用 */
  const runMove = async (
    targets: Photo[],
    targetDir: string,
    priorTargets?: Record<string, string>
  ) => {
    if (fileOpLockRef.current) return;
    fileOpLockRef.current = true;
    // K19：移动由主进程一次性完成，无法回报逐项进度，用不确定态说明「在处理 N 项」
    beginFileOp('正在移动文件', 0);
    try {
      await doRunMove(targets, targetDir, priorTargets);
    } finally {
      endFileOp();
      fileOpLockRef.current = false;
      flushPendingWatcherEvents();
    }
  };

  /** 批量移动入口：先选目标文件夹（macOS 面板里可直接新建文件夹），再执行移动 */
  const handleMoveSelected = (targets?: Photo[]) => {
    if (!window.electronAPI) {
      showToast('电子 API 不可用，无法执行移动操作', 'error');
      return;
    }
    const chosen =
      targets ??
      Array.from(selectedIds)
        .map((id) => photos.find((p) => p.id === id))
        .filter((p): p is Photo => Boolean(p));
    if (chosen.length === 0) {
      showToast('没有选择要移动的照片', 'info');
      return;
    }
    void (async () => {
      const dirRes = await window.electronAPI.chooseDirectory({ allowCreate: true });
      // 用户在文件夹面板里点了取消：ok(true) + data=null，属正常结果
      if (!dirRes.ok) {
        showToast(`无法打开文件夹面板：${dirRes.error}`, 'error');
        return;
      }
      if (!dirRes.data) return;
      await runMove(chosen, dirRes.data);
    })();
  };

  /**
   * 拖到侧栏树节点的移动：目标目录由落点决定，不再弹文件夹面板。
   *
   * 这里刻意不做「目标是否在图库内」的预判 —— `doRunMove` 已经算过一次，
   * 两处判断一旦分叉，条目会既不移出列表也不跟随新路径，变成点不开的死条目。
   */
  const handleMoveToFolder = async (targets: Photo[], targetDir: string) => {
    if (targets.length === 0) return;
    await runMove(targets, targetDir);
  };

  return {
    handleRenamePhoto,
    handleBatchRename,
    handleConfirmDelete,
    handleDeleteTargets,
    handleMoveSelected,
    handleMoveToFolder,
  };
}
