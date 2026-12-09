import React from 'react';
import ConfirmModal from './ConfirmModal';

interface DeleteConfirmModalProps {
  isOpen: boolean;
  count: number;
  isDiskOperation: boolean;
  onClose: () => void;
  onConfirm: () => void;
  /** K19：删除进行中 —— 按钮置灰、Enter / Esc 不响应，避免重复提交 */
  isBusy?: boolean;
  /**
   * 待删清单（可选）。重复检测页一次可能清掉上百张，
   * 只给一个数字不够 —— 用户需要在按下去之前看到**具体动了哪些文件**。
   */
  items?: { name: string; size: number }[];
  /**
   * 清单上方的额外警示（可选）。重复检测页用它说明「有 2 组将一张不剩」
   * 这类比张数更该被看见的风险。
   */
  warning?: React.ReactNode;
  /**
   * 计量单位。图库可能混有视频，默认「个项目」；重复检测页只处理图片，
   * 传「张照片」比「个项目」更像在说人话。
   */
  itemLabel?: string;
}

/**
 * 删除确认：把「删哪些 / 删到哪 / 能不能找回」说清楚。
 *
 * 外壳、焦点与清单渲染都在 ConfirmModal，这里只负责文件语义的措辞：
 * 移至回收站可找回，移除只是从列表摘掉，两者不能共用一句话。
 */
const DeleteConfirmModal: React.FC<DeleteConfirmModalProps> = ({
  isOpen,
  count,
  isDiskOperation,
  onClose,
  onConfirm,
  isBusy = false,
  items,
  warning,
  itemLabel = '个项目',
}) => (
  <ConfirmModal
    isOpen={isOpen}
    onClose={onClose}
    onConfirm={onConfirm}
    isBusy={isBusy}
    title={isDiskOperation ? '移至回收站' : '移除'}
    confirmLabel={isDiskOperation ? '移至回收站' : '移除'}
    description={
      isDiskOperation
        ? `将 ${count} ${itemLabel}移至系统回收站，之后仍可从回收站找回，不会立刻永久删除。列表中无磁盘文件的预览项除外——它们只会从列表移除。`
        : `将从列表中移除 ${count} ${itemLabel}，磁盘上的原文件不会被改动。`
    }
    warning={warning}
    items={items}
  />
);

export default DeleteConfirmModal;
