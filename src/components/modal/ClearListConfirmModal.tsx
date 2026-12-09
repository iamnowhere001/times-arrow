import React from 'react';
import ConfirmModal from './ConfirmModal';

interface ClearListConfirmModalProps {
  isOpen: boolean;
  /** 将被清空的条目数，让「清空」这件事有具体规模，而不是抽象按钮 */
  count: number;
  onClose: () => void;
  onConfirm: () => void;
}

/**
 * 清空照片列表确认框。
 *
 * 名字直说后果：清空的是列表，磁盘文件不动。此前的入口写作「重置」，
 * 既没说是清空照片、也没说清空的是哪一层，且是无确认的直接执行 ——
 * 与「移至回收站」的谨慎程度不对等。这里统一收口：
 * 入口可以做得更轻（侧栏底部次级按钮），但执行前必须把代价说清楚。
 */
const ClearListConfirmModal: React.FC<ClearListConfirmModalProps> = ({
  isOpen,
  count,
  onClose,
  onConfirm,
}) => (
  <ConfirmModal
    isOpen={isOpen}
    onClose={onClose}
    onConfirm={onConfirm}
    title="清空照片列表"
    confirmLabel="清空列表"
    description={
      <>
        当前的 {count} 个照片将从列表中全部移除，筛选、搜索与缩略图缓存一并重置，
        记录的来源也会清空（下次启动不再自动恢复）。磁盘上的原文件不会被删除，
        之后重新打开文件夹或添加文件即可恢复。
      </>
    }
  />
);

export default ClearListConfirmModal;
