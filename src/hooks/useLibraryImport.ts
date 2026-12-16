/**
 * 高层导入编排 Hook（从 App 抽出）。
 *
 * 把「用户发起的导入」统一收口到一条链路：对话框 / 拖放 / 菜单 / 点击来源
 * 最终都落到 loadDirectory（递归扫描）或 importFilePaths（按路径 stat + 入库），
 * 两者共用 useIngestPipeline 的入库管线与取消链路。
 *
 * 同时承载「恢复上次的图库」（按来源逐项重扫 / 补 stat）与来源交互
 * （点来源 = 重新扫描 / 补进列表；不可用时给出说明与移除入口）。
 */

import { useCallback, type Dispatch, type RefObject, type SetStateAction } from 'react';
import { LibrarySource, type Photo } from '@/types';
import { logger } from '@/lib/logger';
import { humanizeFsError } from '@/lib/fs/fileOperations';
import { basenameOfPath } from '@/lib/persistence/sources';
import type { IngestOutcome } from '@/lib/ui/ingestSummary';
import { ToastAction, type ToastType } from '@/types/toast';

export interface UseLibraryImportParams {
  // ---- 低层导入管线（useIngestPipeline）----
  ingestFiles: (
    infos: FileInfo[],
    onProgress?: (done: number, total: number) => void,
    onIngested?: (photos: Photo[]) => void,
    options?: { countAsImport?: boolean }
  ) => Promise<number>;
  activeScanIdRef: RefObject<string | null>;
  /** 登记并发扫描 id，返回释放函数（取消时主进程会把每个都停掉） */
  trackScan: (scanId: string) => () => void;
  cancelRequestedRef: RefObject<boolean>;
  showLoadingSoon: () => void;
  cancelShowLoading: () => void;
  clearLoading: () => void;
  setLoadingTotal: Dispatch<SetStateAction<number>>;
  setLoadingProgress: Dispatch<SetStateAction<number>>;
  setLoadingCurrentFile: Dispatch<SetStateAction<string>>;
  setLoadingKind: Dispatch<SetStateAction<'import' | 'restore'>>;
  /** 手势边界：一次导入（可能含多个文件夹）共用遮罩与**一条**汇总提示 */
  beginDropWork: () => void;
  endDropWork: () => void;
  /** 把某条分支的结果并进本次手势的累加器（见 lib/ui/ingestSummary） */
  reportIngest: (partial: Partial<IngestOutcome>) => void;
  // ---- 来源（useLibrarySources）----
  sourcesRef: RefObject<LibrarySource[]>;
  unavailableSourcePaths: Set<string>;
  rememberSources: (incoming: Array<Pick<LibrarySource, 'path' | 'kind'>>) => void;
  removeSources: (removed: LibrarySource[]) => void;
  refreshSourceAvailability: (list: LibrarySource[]) => Promise<void>;
  // ---- 目录监听（useWatcherSync）----
  watchCurrentDir: (dirPath: string) => Promise<void>;
  showToast: (message: string, type?: ToastType, action?: ToastAction) => void;
  /**
   * 一次用户发起的导入真正入库后回调（恢复图库不触发）。
   * 用来建立「刚导入的这批」这个会话锚点 —— 不需要调用方比对导入前后的数组。
   */
  onIngested?: (photos: Photo[]) => void;
}

export interface LibraryImportResult {
  /** 打开目录：主进程递归扫描（可取消）→ 统一导入管线（同样可取消） */
  loadDirectory: (dirPath: string) => Promise<void>;
  /** 恢复上次的图库（N8）：按来源逐项重扫 / 补 stat，走统一导入管线 */
  restoreLibrary: (targets: LibrarySource[]) => Promise<void>;
  /** 按文件路径导入：stat 补齐元数据后走统一入库管线 */
  importFilePaths: (files: string[], ignored: number) => Promise<void>;
  /** 统一导入：一个对话框可同时多选图片 / 视频文件与文件夹（可混合） */
  importPickedPaths: (picked: PickedPaths) => Promise<void>;
  /** 工具栏 / 空状态 / 右键菜单统一入口 */
  handleImport: () => Promise<void>;
  // ---- 来源交互 ----
  /** 点单个来源：不可用时给出说明与「移除来源」入口，可用时走原导入管线 */
  handleSelectSource: (source: LibrarySource) => void;
  handleSelectDirectorySource: (path: string) => void;
  handleRemoveDirectorySource: (path: string) => void;
  handleSelectFileSources: () => void;
  handleRemoveFileSources: () => void;
}

export function useLibraryImport({
  ingestFiles,
  activeScanIdRef,
  trackScan,
  cancelRequestedRef,
  showLoadingSoon,
  cancelShowLoading,
  clearLoading,
  setLoadingTotal,
  setLoadingProgress,
  setLoadingCurrentFile,
  setLoadingKind,
  beginDropWork,
  endDropWork,
  reportIngest,
  sourcesRef,
  unavailableSourcePaths,
  rememberSources,
  removeSources,
  refreshSourceAvailability,
  watchCurrentDir,
  showToast,
  onIngested,
}: UseLibraryImportParams): LibraryImportResult {
  // 打开目录：主进程递归扫描（可取消）→ 统一导入管线（同样可取消）
  const loadDirectory = useCallback(
    async (dirPath: string) => {
      if (!window.electronAPI) return;
      if (cancelRequestedRef.current) return;

      const dirName = dirPath.split('/').pop() || 'Unknown Folder';
      const scanId = `scan-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
      activeScanIdRef.current = scanId;

      // 打开一个目录也是一次手势：遮罩与汇总提示都在 endDropWork 收口。
      // 上层（对话框一次选了多个文件夹）会再套一层，多个目录因此只出一条提示。
      beginDropWork();

      try {
        // 返回结果区分「为空 / 根目录不可访问 / 部分内容失败」，不再一律冒充空数组
        const scanRes = await window.electronAPI.scanDirectory(dirPath, scanId);

        // 被取消：丢弃扫描结果，不写入列表
        if (activeScanIdRef.current !== scanId || cancelRequestedRef.current) return;

        // 根目录级错误（不存在 / 无权限 / 不是文件夹）：与「空目录」明确区分。
        // 失败带原因与重试，不并入汇总 —— 汇总只说得清数量，说不清原因。
        if (!scanRes.ok) {
          logger.error('Scan directory failed:', scanRes.error);
          showToast(`无法读取目录「${dirName}」：${humanizeFsError(scanRes.error)}`, 'error', {
            label: '重试',
            onClick: () => {
              void loadDirectory(dirPath);
            },
          });
          return;
        }

        const scan = scanRes.data;
        if (scan.cancelled) return;

        const infos = scan.files;
        if (infos.length === 0) {
          // 空文件夹不是失败，但必须解释「为什么列表没变」
          reportIngest({ emptySources: 1, folders: 1, subject: dirName });
          return;
        }

        // 扫描阶段 loadingTotal 为 0（不确定态），这里换成真实总数让进度条能走完
        setLoadingTotal(infos.length);
        // 总数与进度已由卡片右侧的计数说明，这里只留一句状态，不重复数字
        setLoadingCurrentFile('正在加入图库');
        // 记下这次是「哪个文件夹」：一项都没加时，文案里点名比泛指「文件夹」有用
        reportIngest({ folders: 1, subject: dirName });
        await ingestFiles(
          infos,
          (done, total) => {
            if (total > 0) setLoadingProgress(Math.min(done, total));
          },
          onIngested
        );

        if (activeScanIdRef.current !== scanId || cancelRequestedRef.current) return;

        // N8：目录打开成功即记入常驻来源（已在列表也记 —— 来源记的是「你整理哪些目录」）
        rememberSources([{ path: dirPath, kind: 'directory' }]);

        // 入库结果（新增 / 已在列表）由 ingestFiles 报进累加器，这里不再补成功回执：
        // 照片已经出现在网格里，那就是回执（ADR-026）。

        // 部分子目录 / 文件读取失败（无权限 / 瞬时占用）——给一条可重试的提示。
        // 重试重跑整次扫描：importedPathsRef 按路径去重，只会补进此前漏掉的项。
        // 这类失败保留独立提示（带原因与重试），不与汇总合并：汇总给不出重试入口。
        const failedDirs = scan.failedDirs ?? 0;
        const failedFiles = scan.failedFiles ?? 0;
        const skippedDeepDirs = scan.skippedDeepDirs ?? 0;
        // 符号链接目录不是「读取失败」，重试也没用 —— 单独说明，且不给重试按钮
        const skippedSymlinkDirs = scan.skippedSymlinkDirs ?? 0;
        const symlinkDetail =
          skippedSymlinkDirs > 0
            ? `${skippedSymlinkDirs} 个符号链接目录未跟随（如需扫描请直接添加目标目录）`
            : '';
        if (failedDirs > 0 || failedFiles > 0 || skippedDeepDirs > 0) {
          const deepNote = skippedDeepDirs > 0 ? `，${skippedDeepDirs} 个过深目录未扫描` : '';
          const symlinkNote = symlinkDetail ? `，${symlinkDetail}` : '';
          showToast(
            `「${dirName}」有 ${failedDirs} 个子目录 / ${failedFiles} 个文件无法读取${deepNote}，已跳过${symlinkNote}`,
            'warning',
            {
              label: '重试',
              onClick: () => {
                void loadDirectory(dirPath);
              },
            }
          );
        } else if (symlinkDetail) {
          // 只有符号链接目录：照片「少了」但功能正常，说明清楚即可
          showToast(`「${dirName}」有 ${symlinkDetail}`, 'info');
        }

        // N5：目录就绪后开始监听外部增删（切换目录时主进程自动替换旧 watcher）
        void watchCurrentDir(dirPath);
      } catch (err) {
        logger.error('Error loading directory contents:', err);
        showToast(`无法加载目录「${dirName}」`, 'error', {
          label: '重试',
          onClick: () => {
            void loadDirectory(dirPath);
          },
        });
      } finally {
        if (activeScanIdRef.current === scanId) activeScanIdRef.current = null;
        // 计数必须成对归还：被新一轮扫描接管时也要还，否则手势永远不闭合、
        // 汇总提示永远不会发出。
        endDropWork();
      }
    },
    [
      activeScanIdRef,
      beginDropWork,
      cancelRequestedRef,
      endDropWork,
      ingestFiles,
      onIngested,
      rememberSources,
      reportIngest,
      setLoadingCurrentFile,
      setLoadingProgress,
      setLoadingTotal,
      showToast,
      watchCurrentDir,
    ]
  );

  /**
   * 恢复上次的图库（N8）：按来源逐项重扫 / 补 stat，走统一导入管线。
   * 复用现有的进度浮层与取消链路：目录逐个扫描（浮层显示当前目录与序号），
   * 单独文件一次 stat 后整批入库；失败的来源标记为「不可用」，不静默丢弃。
   */
  const restoreLibrary = useCallback(
    async (targets: LibrarySource[]) => {
      const api = window.electronAPI;
      if (!api || targets.length === 0) return;

      cancelRequestedRef.current = false;
      const dirs = targets.filter((source) => source.kind === 'directory');
      const files = targets.filter((source) => source.kind === 'file');
      const totalSteps = dirs.length + (files.length > 0 ? 1 : 0);
      const failedPaths = new Set<string>();
      let addedTotal = 0;
      let step = 0;

      setLoadingKind('restore');
      showLoadingSoon();
      setLoadingTotal(0); // 0 = 扫描阶段（不确定态）
      setLoadingCurrentFile('正在准备恢复…');

      /** 并发扫描上限：共享主进程 statLimiter（16 并发），这里只压请求数量与进度噪声 */
      const SCAN_CONCURRENCY = 2;
      let nextDirIndex = 0;
      /** 入库仍串行：setPhotos / 进度回调与「先扫完的目录先上屏」保持确定性 */
      let ingestChain: Promise<void> = Promise.resolve();

      try {
        /**
         * 来源扫描并发化：旧实现逐目录 await scanDirectory + ingestFiles，
         * 多个来源时第一次上屏要等前面目录全部入库完成。现在目录扫描按 2 路并发
         * （每个扫描自己共享主进程 statLimiter，不会放大磁盘队列），扫描结果按完成顺序
         * 进入同一条入库链 —— 首个目录扫完即可开始入库，其余目录的 stat 与之并行。
         */
        const scanWorker = async () => {
          while (!cancelRequestedRef.current) {
            const index = nextDirIndex;
            nextDirIndex += 1;
            if (index >= dirs.length) return;
            const source = dirs[index];
            const name = basenameOfPath(source.path);
            const scanId = `restore-${Date.now()}-${index}-${Math.random().toString(36).slice(2, 8)}`;
            const release = trackScan(scanId);
            setLoadingCurrentFile(`正在扫描「${name}」（${index + 1}/${totalSteps}）…`);
            try {
              const scanRes = await api.scanDirectory(source.path, scanId);
              if (cancelRequestedRef.current) return;
              if (!scanRes.ok) {
                // 目录不存在 / 卷未挂载：标注不可用，但来源本身保留
                logger.warn(`恢复来源失败「${source.path}」:`, scanRes.error);
                failedPaths.add(source.path);
                continue;
              }
              const scan = scanRes.data;
              if (scan.cancelled) continue;
              if (scan.files.length > 0) {
                step += 1;
                const seq = step;
                ingestChain = ingestChain
                  .then(async () => {
                    if (cancelRequestedRef.current) return;
                    setLoadingTotal(scan.files.length);
                    setLoadingProgress(0);
                    setLoadingCurrentFile(`正在恢复「${name}」（${seq}/${totalSteps}）…`);
                    addedTotal += await ingestFiles(
                      scan.files,
                      (done, total) => {
                        if (total > 0) setLoadingProgress(Math.min(done, total));
                      },
                      undefined,
                      // 恢复不是一次新的导入：不回执「已加入 N 项」
                      { countAsImport: false }
                    );
                  })
                  // 单个目录入库异常不应卡死后续目录的恢复
                  .catch((error) => {
                    logger.warn(`恢复来源入库失败「${source.path}」:`, error);
                    failedPaths.add(source.path);
                  });
              }
            } catch (error) {
              logger.warn(`恢复来源失败「${source.path}」:`, error);
              failedPaths.add(source.path);
            } finally {
              release();
            }
          }
        };

        await Promise.all(
          Array.from({ length: Math.min(SCAN_CONCURRENCY, dirs.length) }, () => scanWorker())
        );
        await ingestChain;

        // 单独添加的文件：一次 stat 补齐后走同一入库管线
        if (files.length > 0 && !cancelRequestedRef.current) {
          step += 1;
          setLoadingTotal(0);
          setLoadingProgress(0);
          setLoadingCurrentFile(
            `正在恢复 ${files.length} 个单独添加的文件（${step}/${totalSteps}）…`
          );
          const paths = files.map((source) => source.path);
          try {
            // 文件来源不经过 scanDirectory（那条链路自己会授权），必须在这里显式授权。
            // check-paths 只做存在性探测，不再顺带把路径塞进白名单 —— 授权只发生在
            // 「用户确认恢复」这一个动作上，可审计。
            await api.authorizePaths(paths);
            const statRes = await api.statFiles(paths);
            if (!statRes.ok) {
              logger.warn('恢复单独添加的文件失败:', statRes.error);
              paths.forEach((path) => failedPaths.add(path));
            } else {
              const stat = statRes.data;
              stat.failedPaths.forEach((path) => failedPaths.add(path));
              if (!cancelRequestedRef.current && stat.infos.length > 0) {
                setLoadingTotal(stat.infos.length);
                addedTotal += await ingestFiles(
                  stat.infos,
                  (done, total) => {
                    if (total > 0) setLoadingProgress(Math.min(done, total));
                  },
                  undefined,
                  // 同上：恢复单独添加的文件也不回执
                  { countAsImport: false }
                );
              }
            }
          } catch (error) {
            logger.warn('恢复单独添加的文件失败:', error);
            paths.forEach((path) => failedPaths.add(path));
          }
        }

        // 重新探测一次可用性：目录挪回来 / 磁盘重新挂载要能自动脱掉「不可用」
        void refreshSourceAvailability(sourcesRef.current);

        // 恢复出的第一个可用目录接管监听：外部增删照常感知
        const primaryDir = dirs.find((source) => !failedPaths.has(source.path));
        if (primaryDir && !cancelRequestedRef.current) void watchCurrentDir(primaryDir.path);

        // 恢复成功的提示不弹：这条链路的两个入口（启动自动恢复 / 手动恢复）
        // 都以「网格里出现照片」为最直接的反馈，每次启动再报一遍数量只是噪音。
        // 用户主动取消同样静默 —— 是他自己点的。只有「来源不可用」需要解释。
        if (!cancelRequestedRef.current && failedPaths.size > 0) {
          showToast(
            addedTotal > 0
              ? `已恢复 ${addedTotal} 个项目；${failedPaths.size} 个来源不可用（已移动或未挂载），可在侧栏「文件夹」中移除`
              : `${failedPaths.size} 个来源不可用（已移动或未挂载），可在侧栏「文件夹」中移除`,
            'warning'
          );
        } else if (!cancelRequestedRef.current && addedTotal === 0) {
          showToast('来源内容已在列表中，无需重复恢复', 'info');
        }
      } finally {
        cancelShowLoading();
        clearLoading();
        setLoadingKind('import');
      }
    },
    [
      cancelRequestedRef,
      cancelShowLoading,
      clearLoading,
      ingestFiles,
      refreshSourceAvailability,
      setLoadingCurrentFile,
      setLoadingKind,
      setLoadingProgress,
      setLoadingTotal,
      showLoadingSoon,
      showToast,
      sourcesRef,
      trackScan,
      watchCurrentDir,
    ]
  );

  /**
   * 按文件路径导入：stat 补齐元数据后走统一入库管线。
   * stat 失败的路径显式回传（failedPaths），不再静默过滤成空结果；
   * 部分失败时单独给一条可重试提示 —— 重试只对 failedPaths 再 stat + 入库，天然只补漏。
   */
  const importFilePaths = useCallback(
    async (files: string[], ignored: number) => {
      if (!window.electronAPI || files.length === 0) return;
      beginDropWork();
      try {
        const statRes = await window.electronAPI.statFiles(files);
        // 整体性失败（IPC 层就没成功）：带原因与重试，与「部分失败」区分开
        if (!statRes.ok) {
          showToast(`无法读取所选文件：${humanizeFsError(statRes.error)}`, 'error', {
            label: '重试',
            onClick: () => {
              void importFilePaths(files, ignored);
            },
          });
          return;
        }
        const stat = statRes.data;
        const infos = stat.infos;

        // 一个都没读到：整体性错误（不再冒充「空」），带原因与重试
        if (infos.length === 0) {
          showToast('无法读取所选文件，可能已被移动或删除', 'error', {
            label: '重试',
            onClick: () => {
              void importFilePaths(files, ignored);
            },
          });
          return;
        }

        setLoadingTotal(infos.length);
        const added = await ingestFiles(
          infos,
          (done, total) => {
            if (total > 0) setLoadingProgress(Math.min(done, total));
          },
          onIngested
        );

        // N8：成功读到的文件记为常驻来源，下次启动可原地补回
        if (added > 0) {
          rememberSources(infos.map((info) => ({ path: info.path, kind: 'file' as const })));
        }

        // 不支持的文件类型只报数量，与新增 / 重复一起压成一条（见 ingestSummary）
        if (ignored > 0) reportIngest({ unsupported: ignored });

        // 部分失败：保留独立提示（带原因与重试）。汇总说得出数量，说不出原因，
        // 也给不出「只重跑这几张」的入口 —— 失败是坏消息，不因降噪被合并掉。
        if (stat.failedPaths.length > 0) {
          showToast(`${stat.failedPaths.length} 个文件无法读取，可能已被移动或删除`, 'warning', {
            label: '重试',
            onClick: () => {
              void importFilePaths(stat.failedPaths, 0);
            },
          });
        }
      } catch (error) {
        logger.error('Error importing files:', error);
        showToast('导入文件失败', 'error');
      } finally {
        endDropWork();
      }
    },
    [
      beginDropWork,
      endDropWork,
      ingestFiles,
      onIngested,
      rememberSources,
      reportIngest,
      setLoadingProgress,
      setLoadingTotal,
      showToast,
    ]
  );

  /**
   * 统一导入：一个对话框可同时多选图片 / 视频文件与文件夹（可混合）。
   * 文件走 stat + ingestFiles；文件夹复用递归扫描管线（可取消）。
   * 分流方式与拖放导入保持一致。
   *
   * 整次选择包在**一个手势**里：文件与多个文件夹的结果最后合成一条提示，
   * 不再「每个文件夹各报一条」。
   */
  const importPickedPaths = useCallback(
    async (picked: PickedPaths) => {
      if (!window.electronAPI) return;
      cancelRequestedRef.current = false;

      beginDropWork();
      try {
        if (picked.files.length > 0) {
          await importFilePaths(picked.files, picked.ignored);
        } else if (picked.ignored > 0 && picked.directories.length === 0) {
          reportIngest({ unsupported: picked.ignored });
        }

        for (const dirPath of picked.directories) {
          if (cancelRequestedRef.current) break;
          await loadDirectory(dirPath);
        }
      } finally {
        endDropWork();
      }
    },
    [beginDropWork, cancelRequestedRef, endDropWork, importFilePaths, loadDirectory, reportIngest]
  );

  const handleImport = useCallback(async () => {
    if (!window.electronAPI) return;
    try {
      const pickedRes = await window.electronAPI.selectPaths();
      // 用户在对话框里点了取消：ok(true) + data=null，不是错误，静默返回
      if (!pickedRes.ok) {
        showToast(`导入失败：${pickedRes.error}`, 'error');
        return;
      }
      const picked = pickedRes.data;
      if (!picked) return;
      if (picked.files.length > 0 || picked.directories.length > 0) {
        await importPickedPaths(picked);
      } else if (picked.ignored > 0) {
        reportIngest({ unsupported: picked.ignored });
      }
    } catch (error) {
      logger.error('Error importing:', error);
      showToast('导入失败', 'error');
    }
  }, [importPickedPaths, reportIngest, showToast]);

  // ---------------------------------------------------------------------------
  // 库来源交互（N8）：点来源 = 重新扫描 / 补进列表；移除来源 = 只摘记录、不动磁盘
  // ---------------------------------------------------------------------------

  const handleSelectSource = useCallback(
    (source: LibrarySource) => {
      if (unavailableSourcePaths.has(source.path)) {
        const name = basenameOfPath(source.path);
        showToast(
          source.kind === 'directory'
            ? `「${name}」不可用：文件夹不存在或所在磁盘未挂载`
            : `「${name}」不可用：文件已被移动或删除`,
          'warning',
          { label: '移除来源', onClick: () => removeSources([source]) }
        );
        return;
      }
      cancelRequestedRef.current = false;
      if (source.kind === 'directory') void loadDirectory(source.path);
      else void importFilePaths([source.path], 0);
    },
    [
      cancelRequestedRef,
      importFilePaths,
      loadDirectory,
      removeSources,
      showToast,
      unavailableSourcePaths,
    ]
  );

  const handleSelectDirectorySource = useCallback(
    (path: string) => {
      const source = sourcesRef.current.find((item) => item.path === path);
      if (source) handleSelectSource(source);
    },
    [handleSelectSource, sourcesRef]
  );

  const handleRemoveDirectorySource = useCallback(
    (path: string) => {
      removeSources(sourcesRef.current.filter((item) => item.path === path));
    },
    [removeSources, sourcesRef]
  );

  const handleSelectFileSources = useCallback(() => {
    const files = sourcesRef.current.filter((item) => item.kind === 'file');
    if (files.length === 0) return;
    // 全部不可用：给出与单个来源一致的说明与移除入口，不再走注定失败的导入
    if (files.every((item) => unavailableSourcePaths.has(item.path))) {
      showToast(`${files.length} 个单独添加的文件都不可用（已被移动或删除）`, 'warning', {
        label: '移除来源',
        onClick: () => removeSources(files),
      });
      return;
    }
    cancelRequestedRef.current = false;
    // 部分缺失由 importFilePaths 的失败提示逐条说明，不会静默少几个
    void importFilePaths(
      files.map((item) => item.path),
      0
    );
  }, [
    cancelRequestedRef,
    importFilePaths,
    removeSources,
    showToast,
    sourcesRef,
    unavailableSourcePaths,
  ]);

  const handleRemoveFileSources = useCallback(() => {
    removeSources(sourcesRef.current.filter((item) => item.kind === 'file'));
  }, [removeSources, sourcesRef]);

  return {
    loadDirectory,
    restoreLibrary,
    importFilePaths,
    importPickedPaths,
    handleImport,
    handleSelectSource,
    handleSelectDirectorySource,
    handleRemoveDirectorySource,
    handleSelectFileSources,
    handleRemoveFileSources,
  };
}
