import { useState, useEffect, useRef, type RefObject, type KeyboardEvent } from 'react';
import type { Photo } from '@/types';
import { validateRenameTarget } from '@/lib/fs/pathUtils';

export interface UsePhotoRenameOptions {
  photo: Photo;
  isMulti: boolean;
  onRenamePhoto?: (id: string, newName: string) => void;
}

export interface PhotoRename {
  isEditingName: boolean;
  tempName: string;
  nameError: string | null;
  nameInputRef: RefObject<HTMLInputElement | null>;
  startEditing: () => void;
  /** 输入即清掉上一次的行内校验错误 */
  handleNameChange: (value: string) => void;
  handleRenameSubmit: (keepFocus?: boolean) => void;
  handleNameKeyDown: (e: KeyboardEvent) => void;
}

/**
 * 详情面板里的「点文件名就地重命名」（v0.7.x 从 DetailsPane 抽出）。
 *
 * 切图时只退出编辑态，不清空 tempName —— 与原先的复位行为一致：
 * tempName 总在下次 `startEditing` 时按当前照片重填。
 */
export function usePhotoRename({
  photo,
  isMulti,
  onRenamePhoto,
}: UsePhotoRenameOptions): PhotoRename {
  const [isEditingName, setIsEditingName] = useState(false);
  const [tempName, setTempName] = useState('');
  /** 行内校验错误：非法字符 / 保留名 / 超长等，就地说明而不是静默改名字 */
  const [nameError, setNameError] = useState<string | null>(null);
  const nameInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    setIsEditingName(false);
  }, [photo?.id]);

  useEffect(() => {
    if (isEditingName && nameInputRef.current) {
      nameInputRef.current.focus();
      const lastDot = tempName.lastIndexOf('.');
      if (lastDot > 0) {
        nameInputRef.current.setSelectionRange(0, lastDot);
      } else {
        nameInputRef.current.select();
      }
    }
    // oxlint-disable-next-line react-hooks/exhaustive-deps — 只在开始编辑时聚焦并选中文件名；tempName 随输入变化，加入依赖会在每次击键后重跑
  }, [isEditingName]);

  const startEditing = () => {
    if (isMulti) return;
    setTempName(photo.name);
    setNameError(null);
    setIsEditingName(true);
  };

  const handleNameChange = (value: string) => {
    setTempName(value);
    if (nameError) setNameError(null);
  };

  /**
   * 提交前先校验（F32）。
   *
   * 与落盘侧共用 `validateRenameTarget`：补全扩展名、拦截非法字符 / 保留名 / 只有扩展名。
   * 失败时就地给出原因、保持编辑态 —— 改造前是「静默 sanitize 后改名」，
   * 用户既不知道名字被改过，也没有机会改主意。
   */
  const handleRenameSubmit = (keepFocus = true) => {
    if (tempName === photo.name) {
      setNameError(null);
      setIsEditingName(false);
      return;
    }
    const verdict = validateRenameTarget(tempName, photo.name);
    if (!verdict.ok) {
      setNameError(verdict.reason);
      // 回车提交时把焦点留在输入框，方便直接改；失焦提交（点了别处）不再抢回焦点
      if (keepFocus) nameInputRef.current?.focus();
      return;
    }
    setNameError(null);
    if (onRenamePhoto) {
      onRenamePhoto(photo.id, verdict.name);
    }
    setIsEditingName(false);
  };

  const handleNameKeyDown = (e: KeyboardEvent) => {
    if (e.key === 'Enter') {
      handleRenameSubmit();
    } else if (e.key === 'Escape') {
      setIsEditingName(false);
      setTempName(photo.name);
      setNameError(null);
    }
  };

  return {
    isEditingName,
    tempName,
    nameError,
    nameInputRef,
    startEditing,
    handleNameChange,
    handleRenameSubmit,
    handleNameKeyDown,
  };
}
