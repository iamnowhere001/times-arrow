/**
 * 导出流程 Hook（从 App 抽出）。
 *
 * 把「选中 → 打开导出弹层 → 结束后汇总」这条链路收在一处：
 * - handleExportSelected 决定哪些条目真正进入导出（视频不参与重编码，直接排除）；
 * - handleExportFinish 决定文件消失的条目怎么剔除、哪些失败可重试、Toast 怎么写。
 *
 * 这段判定是**决策**（哪些算可重试失败、重试集合怎么构造），不是「开关 → 渲染」的映射，
 * 所以留在编排层而不是 AppOverlays —— 弹层只负责渲染并回传结果。
 */

import { useCallback, useState } from 'react';
import type { ExportSummary, Photo } from '@/types';
import type { ToastAction, ToastType } from '@/types/toast';
import { isVideoPhoto } from '@/utils';
import type { ModalHandle } from '@/hooks/useAppModals';

export interface UseExportFlowParams {
  /** 当前选中项（导出默认作用于它们） */
  selectedPhotos: Photo[];
  showToast: (message: string, type?: ToastType, action?: ToastAction) => void;
  /** IPC 失败上报：导出时发现源文件已消失，要把它们从列表剔除 */
  fsGuard: { reportGone: (photos: Photo[]) => void };
  /** 导出弹层开关（开关本身由 useAppModals 拥有） */
  exportModal: ModalHandle;
}

export interface ExportFlowResult {
  /** 实际进入导出流程的条目（视频不走重编码导出，会被排除） */
  exportTargets: Photo[];
  /** 打开导出弹层（默认导出当前选中项；视频不参与重编码导出） */
  handleExportSelected: () => void;
  /** 导出结束：剔除已消失条目、构造重试按钮并汇总提示 */
  handleExportFinish: (summary: ExportSummary) => void;
  /** 关闭导出弹层：清空本次目标，避免下次打开带着旧集合 */
  handleCloseExport: () => void;
}

export function useExportFlow({
  selectedPhotos,
  showToast,
  fsGuard,
  exportModal,
}: UseExportFlowParams): ExportFlowResult {
  const [exportTargets, setExportTargets] = useState<Photo[]>([]);

  const handleExportSelected = useCallback(() => {
    if (selectedPhotos.length === 0) {
      showToast('请先选择要导出的项目', 'info');
      return;
    }
    const targets = selectedPhotos.filter((p) => !isVideoPhoto(p));
    // 视频不参与导出的原因要说成「不转码」，而不是含糊的「不支持」——
    // 用户的真实目的是备份，那就告诉他备份该怎么做。
    if (targets.length === 0) {
      showToast('视频不做转码导出；备份视频请在访达中直接复制原文件', 'info');
      return;
    }
    if (targets.length < selectedPhotos.length) {
      showToast(
        `已跳过 ${selectedPhotos.length - targets.length} 个视频（视频不做转码导出，可在访达中直接复制）`,
        'info'
      );
    }
    setExportTargets(targets);
    exportModal.open();
  }, [selectedPhotos, showToast, exportModal]);

  /**
   * 导出完成后的汇总判定与 Toast。
   *
   * 这段留在编排层而不是塞进 AppOverlays：它是**决策**（哪些算可重试失败、
   * 文件消失怎么分流、重试集合怎么构造），不是「开关 → 渲染」的映射。
   * AppOverlays 只接收决好的结果。
   */
  const handleExportFinish = useCallback(
    ({
      succeeded,
      failed,
      cancelled,
      firstError,
      targetDir,
      gonePhotos,
      exifNote,
    }: ExportSummary) => {
      exportModal.close();
      // 源文件已被外部删除 / 移动的条目：剔除出列表，且不进「重新导出」集合
      const gone = gonePhotos ?? [];
      if (gone.length > 0) fsGuard.reportGone(gone);
      // 重试必须带着目标重新打开弹层：只开弹层会得到一个空的「已选择 0 张照片」
      const goneIds = new Set(gone.map((p) => p.id));
      const retryTargets = exportTargets.filter((p) => !goneIds.has(p.id));
      setExportTargets([]);
      const retryExport = {
        label: '重新导出',
        onClick: () => {
          setExportTargets(retryTargets);
          exportModal.open();
        },
      };
      // 失败原因不再一律归咎于重名：实际原因（解码失败 / 无权限 / 磁盘满）由弹层回传
      const reason = firstError ? `：${firstError}` : '';
      const dirName = targetDir.split(/[\\/]/).filter(Boolean).pop() ?? '';
      const where = dirName ? `到「${dirName}」` : '';
      // 汇总里的「失败」只算真正可重试的：文件消失的条目已单独提示并剔除
      const retriableFailed = failed - gone.length;
      // 转换格式时把「拍摄信息是否保留」一并说清楚，不静默
      const note = exifNote ? `；${exifNote}` : '';
      if (cancelled) {
        // 一张都没导出就被取消：用户自己点的，弹层关掉就是结果，不必再弹一条。
        // 已经有文件落到外部目录时才需要说明 —— 那部分结果在应用里看不见。
        if (succeeded > 0 || retriableFailed > 0) {
          showToast(
            `导出已取消：完成 ${succeeded} 张${retriableFailed > 0 ? `，失败 ${retriableFailed} 张${reason}` : ''}${succeeded > 0 ? note : ''}`,
            'warning'
          );
        }
      } else if (retriableFailed === 0) {
        showToast(`已导出 ${succeeded} 张${where}${note}`, 'success');
      } else if (succeeded > 0) {
        showToast(
          `已导出 ${succeeded} 张，${retriableFailed} 张失败${reason}`,
          'warning',
          retryExport
        );
      } else {
        showToast(`导出失败：${retriableFailed} 张照片均未成功${reason}`, 'error', retryExport);
      }
    },
    [exportTargets, fsGuard, showToast, exportModal]
  );

  const handleCloseExport = useCallback(() => {
    exportModal.close();
    setExportTargets([]);
  }, [exportModal]);

  return { exportTargets, handleExportSelected, handleExportFinish, handleCloseExport };
}
