import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import ModalShell from '@/components/common/ModalShell';
import { Photo, RenameConflictStrategy, RenameOptions, RenameTemplateOptions } from '@/types';
import {
  DEFAULT_TEMPLATE_OPTIONS,
  RENAME_TOKENS,
  type RenameTokenName,
} from '@/lib/fs/renameTemplate';
import {
  RENAME_PREVIEW_MAX_ROWS,
  applyRenameProbeToPlan,
  buildRenamePlan,
  probeTargetsOf,
  type RenamePlan,
  type RenameProbeResult,
} from '@/lib/fs/renamePlan';
import { probeRenameTargets } from '@/lib/fs/renameProbe';
import { builtinRenamePresets, createRenamePreset } from '@/lib/fs/renamePresets';
import { useRenamePresets } from '@/hooks/useRenamePresets';

interface RenameModalProps {
  isOpen: boolean;
  onClose: () => void;
  /** 提交的是**计划**而不是规则：预览里看到的每一行就是将要落盘的那一行 */
  onConfirm: (plan: RenamePlan) => void;
  /** 当前选中的待重命名文件（用于生成真实预览） */
  photos: Photo[];
  count: number;
  /** 选择顺序（Set 插入序），用于「按当前选择顺序」编号 */
  selectionOrder?: string[];
  /** 批量重命名进行中 —— 按钮置灰、Esc 不关闭，避免重复提交 */
  isBusy?: boolean;
}

const MODE_TABS: Array<{ value: RenameOptions['mode']; label: string }> = [
  { value: 'template', label: '模板' },
  { value: 'sequence', label: '序号' },
  { value: 'date', label: '日期' },
  { value: 'replace', label: '替换' },
  { value: 'repair', label: '修复' },
];

const INPUT_CLASS =
  'w-full px-4 py-2.5 bg-[var(--bg-input)] border border-[var(--border-default)] rounded-xl focus:ring-2 focus:ring-[rgba(var(--accent-blue-rgb),0.5)] focus:border-[var(--accent-blue)] outline-hidden transition-all text-body-lg text-[var(--text-primary)] placeholder-[var(--text-quaternary)]';

const LABEL_CLASS = 'block text-body-lg font-medium text-[var(--text-tertiary)] mb-2';

/** 分段选择器：同一条规则在多个模式间复用，避免每个开关各写一套样式 */
const Segmented: React.FC<{
  value: string;
  options: Array<{ value: string; label: string }>;
  onChange: (value: string) => void;
}> = ({ value, options, onChange }) => (
  <div className="flex gap-1 bg-[var(--bg-input)] p-1 rounded-xl">
    {options.map((option) => (
      <button
        key={option.value}
        type="button"
        onClick={() => onChange(option.value)}
        className={`flex-1 py-1.5 text-caption font-medium rounded-lg transition-all ${
          value === option.value
            ? 'bg-[var(--bg-elevated)] text-[var(--text-primary)] shadow-xs'
            : 'text-[var(--text-tertiary)] hover:text-[var(--text-secondary)]'
        }`}
      >
        {option.label}
      </button>
    ))}
  </div>
);

const RenameModal: React.FC<RenameModalProps> = ({
  isOpen,
  onClose,
  onConfirm,
  photos,
  count,
  selectionOrder,
  isBusy = false,
}) => {
  const [mode, setMode] = useState<RenameOptions['mode']>('template');
  const [conflict, setConflict] = useState<RenameConflictStrategy>('suffix');

  const [template, setTemplate] = useState<RenameTemplateOptions>(DEFAULT_TEMPLATE_OPTIONS);
  const [activePresetId, setActivePresetId] = useState<string | null>(null);
  const [presetNameDraft, setPresetNameDraft] = useState('');
  /** 预设名输入框的用途：新建保存 / 给当前自定义预设改名 */
  const [presetEditMode, setPresetEditMode] = useState<'save' | 'rename' | null>(null);
  const [presetHint, setPresetHint] = useState<string | null>(null);

  const [prefix, setPrefix] = useState('照片_');
  const [startNumber, setStartNumber] = useState(1);
  const [numberPadding, setNumberPadding] = useState(3);

  const [findText, setFindText] = useState('');
  const [replaceText, setReplaceText] = useState('');
  const [useRegex, setUseRegex] = useState(false);

  const [datePrefix, setDatePrefix] = useState('photo_');
  const [dateFormat, setDateFormat] = useState('yyyy-MM-dd_HHmmss');

  const [fixMojibake, setFixMojibake] = useState(true);
  const [stripJunkPrefix, setStripJunkPrefix] = useState(true);
  const [stripCopyMarks, setStripCopyMarks] = useState(true);
  const [fallbackToDate, setFallbackToDate] = useState(true);

  const templateInputRef = useRef<HTMLInputElement>(null);
  const {
    custom,
    save: savePreset,
    remove: removePreset,
    rename: renamePreset,
  } = useRenamePresets(isOpen);

  const builtin = useMemo(builtinRenamePresets, []);

  useEffect(() => {
    if (!isOpen) return;
    setMode('template');
    setConflict('suffix');
    setTemplate(DEFAULT_TEMPLATE_OPTIONS);
    setActivePresetId(null);
    setPresetEditMode(null);
    setPresetNameDraft('');
    setPresetHint(null);
    setPrefix('照片_');
    setStartNumber(1);
    setNumberPadding(3);
    setFindText('');
    setReplaceText('');
    setUseRegex(false);
    setDatePrefix('photo_');
    setDateFormat('yyyy-MM-dd_HHmmss');
    setFixMojibake(true);
    setStripJunkPrefix(true);
    setStripCopyMarks(true);
    setFallbackToDate(true);
  }, [isOpen]);

  /**
   * 预览与落盘共用同一份 options：真正的名字由 `buildRenamePlan` 算一次，
   * 提交时把这个计划原样交给执行链 —— 不再有第二套生成规则。
   */
  const options = useMemo<RenameOptions>(
    () => ({
      mode,
      prefix,
      startNumber,
      numberPadding,
      findText,
      replaceText,
      useRegex,
      dateFormat,
      datePrefix,
      repair: {
        fixMojibake,
        stripJunkPrefix,
        stripCopyMarks,
        fallbackToDate,
        dateFormat,
        datePrefix,
      },
      template,
      conflict,
    }),
    [
      mode,
      prefix,
      startNumber,
      numberPadding,
      findText,
      replaceText,
      useRegex,
      dateFormat,
      datePrefix,
      fixMojibake,
      stripJunkPrefix,
      stripCopyMarks,
      fallbackToDate,
      template,
      conflict,
    ]
  );

  /**
   * 计划只算一次：`photos` / `selectionOrder` 由父组件传入，弹窗内部的状态变化
   * 不会改变它们的引用（父组件不因本组件 setState 重渲染），所以这里可以放心
   * 把计划缓存住 —— 探测结果落地时不会反过来触发新一轮探测。
   */
  const basePlan = useMemo(
    () => buildRenamePlan(photos, options, selectionOrder),
    [photos, options, selectionOrder]
  );

  /**
   * 磁盘上未被选中的同名文件只有主进程看得到，渲染层不该拿到目录读权限。
   * 走只读 IPC 预演（不写盘、不创建占位文件），250ms 防抖避免逐字输入时刷 IPC。
   */
  const [probeResults, setProbeResults] = useState<RenameProbeResult[] | null>(null);
  const [isProbing, setIsProbing] = useState(false);

  useEffect(() => {
    // 参数一变就丢弃旧结果：否则旧探测会被套到新候选名上，反而制造新的不一致
    setProbeResults(null);
    if (!isOpen || basePlan.error) {
      setIsProbing(false);
      return;
    }
    const entries = probeTargetsOf(basePlan);
    if (entries.length === 0) {
      setIsProbing(false);
      return;
    }
    let cancelled = false;
    setIsProbing(true);
    const timer = window.setTimeout(() => {
      const payload = entries.map(({ oldPath, desiredPath }) => ({ oldPath, desiredPath }));
      // 封装内部吞掉失败并返回 null：预览降级为「未校准」，不阻塞重命名
      void probeRenameTargets(payload).then((results) => {
        if (cancelled) return;
        setProbeResults(results);
        setIsProbing(false);
      });
    }, 250);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [isOpen, basePlan]);

  const plan = useMemo(
    () => (probeResults ? applyRenameProbeToPlan(basePlan, probeResults) : basePlan),
    [basePlan, probeResults]
  );

  const canConfirm = !plan.error && !plan.blocked && plan.counts.rename > 0 && !isBusy;

  const handleConfirm = () => {
    if (!canConfirm) return;
    onConfirm(plan);
  };

  const patchTemplate = useCallback((patch: Partial<RenameTemplateOptions>) => {
    setTemplate((prev) => ({ ...prev, ...patch }));
    // 手改模板后不再算「正在用某个预设」，否则下拉里会一直亮着一个已经变形的预设
    setActivePresetId(null);
  }, []);

  const insertToken = (token: RenameTokenName) => {
    const input = templateInputRef.current;
    const snippet = `{${token}}`;
    const current = template.template;
    if (input && document.activeElement === input) {
      const start = input.selectionStart ?? current.length;
      const end = input.selectionEnd ?? current.length;
      const next = `${current.slice(0, start)}${snippet}${current.slice(end)}`;
      patchTemplate({ template: next });
      // 光标落到插入片段之后，连续插入多个 token 才不会反序
      window.requestAnimationFrame(() => {
        input.focus();
        input.setSelectionRange(start + snippet.length, start + snippet.length);
      });
      return;
    }
    patchTemplate({ template: current ? `${current}_${snippet}` : snippet });
  };

  const applyPreset = (presetId: string) => {
    const found = [...builtin, ...custom].find((item) => item.id === presetId);
    if (!found) return;
    setMode('template');
    setTemplate({ ...found.template });
    setConflict(found.conflict);
    setActivePresetId(found.id);
    setPresetEditMode(null);
    setPresetHint(null);
  };

  const handleSavePreset = () => {
    const name = presetNameDraft.trim();
    if (!name) return;
    if (name.length > 24) {
      setPresetHint('预设名请控制在 24 个字符以内');
      return;
    }
    if (presetEditMode === 'rename' && activePresetId) {
      renamePreset(activePresetId, name);
      setPresetEditMode(null);
      setPresetNameDraft('');
      setPresetHint(`已改名为「${name}」`);
      return;
    }
    const preset = createRenamePreset(name, template, conflict);
    // 达到上限时会替换最旧的一条：必须说出来，不能让用户以为旧预设还在
    const evicted = savePreset(preset);
    setActivePresetId(preset.id);
    setPresetEditMode(null);
    setPresetNameDraft('');
    setPresetHint(
      evicted ? `已保存「${name}」；预设已达上限，最旧的一条已被替换` : `已保存预设「${name}」`
    );
  };

  const activeCustomPreset = custom.find((preset) => preset.id === activePresetId);

  if (!isOpen) return null;

  const modeDescription: Record<RenameOptions['mode'], string> = {
    template: '用一条模板组合日期、相机与序号；每个占位符都会按每张照片的真实信息替换。',
    sequence: `按拍摄时间排序后，依次编号为 ${prefix}${String(startNumber).padStart(numberPadding, '0')} 起、步长 1 的序号。`,
    replace: useRegex
      ? '在原文件名中查找正则表达式并替换（支持 $1, $2… 引用捕获组），扩展名不受影响。'
      : '在原文件名中查找指定文本并替换，扩展名不受影响。',
    date: '用每张照片的拍摄时间（缺失时用文件时间）按指定格式生成名称。',
    repair: '清理乱码文件名与 IMG_2639、mmexport… 这类无意义名称，尽量还原成可读文件名。',
  };

  const statusBadge = (entry: RenamePlan['entries'][number]) => {
    if (entry.action === 'invalid') {
      return <span className="text-[var(--accent-pink)]">将失败</span>;
    }
    if (entry.action === 'skip') {
      return <span className="text-[var(--accent-orange)]">将跳过</span>;
    }
    if (entry.action === 'unchanged') {
      return <span className="text-[var(--text-quaternary)]">不变</span>;
    }
    if (entry.conflict === 'disk') {
      return <span className="text-[var(--accent-cyan)]">磁盘同名，已预留序号</span>;
    }
    if (entry.conflict === 'batch') {
      return <span className="text-[var(--accent-cyan)]">批内重名，已加序号</span>;
    }
    return null;
  };

  const summaryParts: string[] = [];
  if (plan.counts.rename > 0) summaryParts.push(`将重命名 ${plan.counts.rename} 项`);
  if (plan.counts.unchanged > 0) summaryParts.push(`${plan.counts.unchanged} 项不变`);
  if (plan.counts.skipped > 0) summaryParts.push(`${plan.counts.skipped} 项跳过`);
  if (plan.counts.invalid > 0) summaryParts.push(`${plan.counts.invalid} 项需先修正`);

  return (
    <ModalShell
      isOpen={isOpen}
      onClose={onClose}
      a11yDisabled={isBusy}
      ariaLabel="批量重命名"
      panelClassName="bg-[var(--bg-elevated)] backdrop-blur-xl rounded-2xl shadow-2xl w-[520px] max-w-[92vw] overflow-hidden border border-[var(--border-default)] animate-scaleIn flex flex-col max-h-[90vh]"
    >
      <div className="px-6 py-5 border-b border-[var(--border-subtle)]">
        <h3 className="text-lg font-semibold text-[var(--text-primary)]">批量重命名</h3>
        <p className="text-body-lg text-[var(--text-tertiary)] mt-1">
          将重命名 {count} 个项目（图片 / 视频），磁盘文件名会直接改写 ——
          绝不覆盖已有文件，可整批撤销。
        </p>
      </div>

      <div className="p-6 space-y-5 overflow-y-auto">
        <div className="grid grid-cols-3 gap-1 bg-[var(--bg-input)] p-1 rounded-xl">
          {MODE_TABS.map((tab) => (
            <button
              key={tab.value}
              onClick={() => setMode(tab.value)}
              className={`py-2 text-body-lg font-medium rounded-lg transition-all ${
                mode === tab.value
                  ? 'bg-[linear-gradient(135deg,var(--accent-blue),var(--accent-blue-hover))] text-[var(--accent-contrast)] shadow-xs'
                  : 'text-[var(--text-tertiary)] hover:text-[var(--text-secondary)] hover:bg-[var(--bg-glass)]'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        <p className="text-caption text-[var(--text-quaternary)] -mt-2">{modeDescription[mode]}</p>

        {mode === 'template' ? (
          <div className="space-y-4 animate-fadeIn">
            <div>
              <div className="flex items-center justify-between mb-2">
                <label className={LABEL_CLASS + ' mb-0'}>预设</label>
                <div className="flex items-center gap-3">
                  {activeCustomPreset && (
                    <button
                      type="button"
                      onClick={() => {
                        setPresetEditMode((prev) => (prev === 'rename' ? null : 'rename'));
                        setPresetNameDraft(activeCustomPreset.name);
                        setPresetHint(null);
                      }}
                      className="text-caption text-[var(--text-tertiary)] hover:text-[var(--accent-blue)] transition-colors"
                    >
                      {presetEditMode === 'rename' ? '取消改名' : '重命名预设'}
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      setPresetEditMode((prev) => (prev === 'save' ? null : 'save'));
                      setPresetNameDraft('');
                      setPresetHint(null);
                    }}
                    className="text-caption text-[var(--accent-blue)] hover:text-[var(--accent-blue-hover)] transition-colors"
                  >
                    {presetEditMode === 'save' ? '取消' : '保存为预设'}
                  </button>
                </div>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {[...builtin, ...custom].map((preset) => (
                  <span key={preset.id} className="inline-flex items-center">
                    <button
                      type="button"
                      onClick={() => applyPreset(preset.id)}
                      className={`px-2.5 py-1 text-caption rounded-lg border transition-all ${
                        activePresetId === preset.id
                          ? 'border-[var(--accent-blue)] bg-[rgba(var(--accent-blue-rgb),0.15)] text-[var(--accent-blue)]'
                          : 'border-[var(--border-subtle)] bg-[var(--bg-input)] text-[var(--text-tertiary)] hover:text-[var(--text-secondary)] hover:border-[var(--border-hover)]'
                      }`}
                      title={preset.template.template}
                    >
                      {preset.name}
                    </button>
                    {!preset.builtin && (
                      <button
                        type="button"
                        onClick={() => {
                          removePreset(preset.id);
                          if (activePresetId === preset.id) setActivePresetId(null);
                        }}
                        title="删除预设"
                        aria-label={`删除预设 ${preset.name}`}
                        className="ml-0.5 px-1 text-[var(--text-quaternary)] hover:text-[var(--accent-pink)] transition-colors"
                      >
                        ×
                      </button>
                    )}
                  </span>
                ))}
              </div>

              {presetEditMode && (
                <div className="flex gap-2 mt-2">
                  <input
                    type="text"
                    value={presetNameDraft}
                    onChange={(e) => setPresetNameDraft(e.target.value)}
                    // data-esc-local：Esc 只退出「命名预设」这一层，不关闭整个弹窗
                    data-esc-local
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') handleSavePreset();
                      if (e.key === 'Escape') {
                        e.stopPropagation();
                        setPresetEditMode(null);
                      }
                    }}
                    maxLength={24}
                    placeholder={
                      presetEditMode === 'rename' ? '新的预设名' : '预设名称，如「旅行整理」'
                    }
                    className={INPUT_CLASS}
                  />
                  <button
                    type="button"
                    onClick={handleSavePreset}
                    disabled={!presetNameDraft.trim()}
                    className="shrink-0 px-4 text-body-lg font-medium rounded-xl bg-[var(--bg-input)] border border-[var(--border-default)] text-[var(--text-secondary)] hover:border-[var(--accent-blue)] disabled:opacity-40 disabled:cursor-not-allowed transition-all"
                  >
                    {presetEditMode === 'rename' ? '改名' : '保存'}
                  </button>
                </div>
              )}
              {presetHint && (
                <p className="mt-1.5 text-caption text-[var(--text-quaternary)]">{presetHint}</p>
              )}
            </div>

            <div>
              <label className={LABEL_CLASS}>命名模板</label>
              <input
                ref={templateInputRef}
                type="text"
                value={template.template}
                onChange={(e) => patchTemplate({ template: e.target.value })}
                spellCheck={false}
                className={`${INPUT_CLASS} font-mono`}
                placeholder="{date}_{seq}"
              />
              <p className="mt-1.5 text-caption text-[var(--text-quaternary)]">
                扩展名自动保留；用 <code className="font-mono">{'{{'}</code> 可以输入字面量花括号。
              </p>
            </div>

            <div>
              <label className={LABEL_CLASS}>插入占位符</label>
              <div className="grid grid-cols-5 gap-1.5">
                {RENAME_TOKENS.map((item) => (
                  <button
                    key={item.token}
                    type="button"
                    onClick={() => insertToken(item.token)}
                    title={`${item.label}（如 ${item.sample}）`}
                    className="flex flex-col items-center px-1 py-1.5 bg-[var(--bg-input)] border border-[var(--border-subtle)] rounded-lg hover:border-[var(--accent-blue)] transition-all"
                  >
                    <span className="text-caption font-mono text-[var(--accent-cyan)]">
                      {`{${item.token}}`}
                    </span>
                    <span className="text-caption text-[var(--text-quaternary)] truncate max-w-full">
                      {item.label}
                    </span>
                  </button>
                ))}
              </div>
            </div>

            <div className="grid grid-cols-2 gap-4">
              <div>
                <label className={LABEL_CLASS}>日期来源</label>
                <Segmented
                  value={template.dateSource}
                  onChange={(value) =>
                    patchTemplate({ dateSource: value as RenameTemplateOptions['dateSource'] })
                  }
                  options={[
                    { value: 'taken', label: '拍摄' },
                    { value: 'created', label: '创建' },
                    { value: 'modified', label: '修改' },
                  ]}
                />
              </div>
              <div>
                <label className={LABEL_CLASS}>序号顺序</label>
                <Segmented
                  value={template.seqOrder}
                  onChange={(value) =>
                    patchTemplate({ seqOrder: value as RenameTemplateOptions['seqOrder'] })
                  }
                  options={[
                    { value: 'selection', label: '选择' },
                    { value: 'name', label: '名称' },
                    { value: 'taken', label: '时间' },
                    { value: 'size', label: '体积' },
                  ]}
                />
              </div>
            </div>

            <div className="grid grid-cols-2 gap-4">
              <div>
                <label className={LABEL_CLASS}>起始编号</label>
                <input
                  type="number"
                  value={template.seqStart}
                  min="0"
                  onChange={(e) => {
                    const next = parseInt(e.target.value, 10);
                    patchTemplate({ seqStart: Number.isFinite(next) && next >= 0 ? next : 0 });
                  }}
                  className={INPUT_CLASS}
                />
              </div>
              <div>
                <label className={LABEL_CLASS}>编号位数</label>
                <div className="flex gap-1.5">
                  {[2, 3, 4, 5].map((digits) => (
                    <button
                      key={digits}
                      onClick={() => patchTemplate({ seqPadding: digits })}
                      className={`flex-1 py-2 text-body-lg font-medium rounded-xl border transition-all ${
                        template.seqPadding === digits
                          ? 'bg-[rgba(var(--accent-blue-rgb),0.15)] border-[var(--accent-blue)] text-[var(--accent-blue)]'
                          : 'bg-[var(--bg-input)] border-[var(--border-default)] text-[var(--text-tertiary)] hover:text-[var(--text-secondary)]'
                      }`}
                    >
                      {digits}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
              <label className="flex items-center gap-2 text-body-lg text-[var(--text-secondary)] cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={template.keepOriginalName}
                  onChange={(e) => patchTemplate({ keepOriginalName: e.target.checked })}
                  className="rounded-sm border-[var(--border-input)] bg-[var(--bg-input)] accent-[var(--accent-blue)]"
                />
                保留原文件名
              </label>
              <label className="flex items-center gap-2 text-body-lg text-[var(--text-secondary)] cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={template.lowerExtension}
                  onChange={(e) => patchTemplate({ lowerExtension: e.target.checked })}
                  className="rounded-sm border-[var(--border-input)] bg-[var(--bg-input)] accent-[var(--accent-blue)]"
                />
                扩展名小写
              </label>
              <div className="flex items-center gap-2">
                <span className="text-body-lg text-[var(--text-secondary)]">空格</span>
                <Segmented
                  value={template.spaceReplacement}
                  onChange={(value) =>
                    patchTemplate({
                      spaceReplacement: value as RenameTemplateOptions['spaceReplacement'],
                    })
                  }
                  options={[
                    { value: 'keep', label: '保留' },
                    { value: '_', label: '下划线' },
                    { value: '-', label: '连字符' },
                  ]}
                />
              </div>
            </div>
          </div>
        ) : mode === 'sequence' ? (
          <div className="space-y-5 animate-fadeIn">
            <div className="grid grid-cols-2 gap-4">
              <div>
                <label className={LABEL_CLASS}>名称前缀</label>
                <input
                  type="text"
                  value={prefix}
                  onChange={(e) => setPrefix(e.target.value)}
                  className={INPUT_CLASS}
                  placeholder="照片_"
                />
              </div>
              <div>
                <label className={LABEL_CLASS}>起始编号</label>
                <input
                  type="number"
                  value={startNumber}
                  onChange={(e) => {
                    // 清空输入框时 parseInt('') 为 NaN，会让预览和文件名都变成 "NaN"
                    const next = parseInt(e.target.value, 10);
                    setStartNumber(Number.isFinite(next) && next >= 0 ? next : 0);
                  }}
                  className={INPUT_CLASS}
                  min="0"
                />
              </div>
            </div>

            <div>
              <label className={LABEL_CLASS}>编号位数</label>
              <div className="flex gap-2">
                {[1, 2, 3, 4, 5].map((digits) => (
                  <button
                    key={digits}
                    onClick={() => setNumberPadding(digits)}
                    className={`flex-1 py-2 text-body-lg font-medium rounded-xl border transition-all ${
                      numberPadding === digits
                        ? 'bg-[rgba(var(--accent-blue-rgb),0.15)] border-[var(--accent-blue)] text-[var(--accent-blue)]'
                        : 'bg-[var(--bg-input)] border-[var(--border-default)] text-[var(--text-tertiary)] hover:text-[var(--text-secondary)] hover:border-[var(--border-hover)]'
                    }`}
                  >
                    {digits} 位
                  </button>
                ))}
              </div>
            </div>
          </div>
        ) : mode === 'date' ? (
          <div className="space-y-5 animate-fadeIn">
            <div className="grid grid-cols-2 gap-4">
              <div>
                <label className={LABEL_CLASS}>名称前缀</label>
                <input
                  type="text"
                  value={datePrefix}
                  onChange={(e) => setDatePrefix(e.target.value)}
                  className={INPUT_CLASS}
                  placeholder="photo_（可留空）"
                />
              </div>
              <div>
                <label className={LABEL_CLASS}>日期格式</label>
                <input
                  type="text"
                  value={dateFormat}
                  onChange={(e) => setDateFormat(e.target.value)}
                  className={INPUT_CLASS}
                  placeholder="yyyy-MM-dd_HHmmss"
                />
              </div>
            </div>

            <div>
              <label className={LABEL_CLASS}>可用占位符</label>
              <div className="grid grid-cols-3 gap-2">
                {[
                  ['yyyy', '年份 (4位)'],
                  ['MM', '月份 (2位)'],
                  ['dd', '日期 (2位)'],
                  ['HH', '小时 (24制)'],
                  ['mm', '分钟 (2位)'],
                  ['ss', '秒 (2位)'],
                ].map(([token, desc]) => (
                  <button
                    key={token}
                    onClick={() =>
                      setDateFormat((f) =>
                        f.includes(token)
                          ? f
                          : f + (f.endsWith('_') || f === '' ? token : `_${token}`)
                      )
                    }
                    className="flex items-center gap-1.5 px-2 py-1.5 bg-[var(--bg-input)] border border-[var(--border-subtle)] rounded-lg hover:border-[var(--accent-blue)] transition-all text-left"
                    title={`点击插入 ${token}`}
                  >
                    <span className="px-1.5 py-0.5 bg-[rgba(var(--accent-blue-rgb),0.15)] text-[var(--accent-cyan)] rounded-md text-caption font-mono">
                      {token}
                    </span>
                    <span className="text-caption text-[var(--text-tertiary)] truncate">
                      {desc}
                    </span>
                  </button>
                ))}
              </div>
            </div>
          </div>
        ) : mode === 'repair' ? (
          <div className="space-y-5 animate-fadeIn">
            <div>
              <label className={LABEL_CLASS}>处理规则</label>
              <div className="space-y-2">
                {(
                  [
                    {
                      id: 'fixMojibake',
                      checked: fixMojibake,
                      onChange: setFixMojibake,
                      title: '修复乱码字符',
                      desc: '如「æµ·æ»¨」「º£±õ」还原为中文（编码被错误解码造成）',
                    },
                    {
                      id: 'stripJunkPrefix',
                      checked: stripJunkPrefix,
                      onChange: setStripJunkPrefix,
                      title: '去掉无意义前缀',
                      desc: '如 IMG_2639、DSC01234、mmexport1712… 这类自动命名',
                    },
                    {
                      id: 'stripCopyMarks',
                      checked: stripCopyMarks,
                      onChange: setStripCopyMarks,
                      title: '去掉重复标记',
                      desc: '如「照片 (1)」「照片 - 副本」「照片 copy 2」',
                    },
                    {
                      id: 'fallbackToDate',
                      checked: fallbackToDate,
                      onChange: setFallbackToDate,
                      title: '无意义时改用拍摄时间',
                      desc: '清理后只剩数字或符号的名称，按拍摄时间重新命名',
                    },
                  ] as const
                ).map((rule) => (
                  <label
                    key={rule.id}
                    htmlFor={rule.id}
                    className="flex items-start gap-3 p-3 bg-[var(--bg-input)] border border-[var(--border-subtle)] rounded-xl cursor-pointer hover:border-[var(--border-hover)] transition-all"
                  >
                    <input
                      type="checkbox"
                      id={rule.id}
                      checked={rule.checked}
                      onChange={(e) => rule.onChange(e.target.checked)}
                      className="mt-0.5 rounded-sm border-[var(--border-input)] bg-[var(--bg-input)] text-[var(--accent-blue)] focus:ring-[rgba(var(--accent-blue-rgb),0.5)] cursor-pointer accent-[var(--accent-blue)]"
                    />
                    <span className="min-w-0">
                      <span className="block text-body-lg text-[var(--text-secondary)]">
                        {rule.title}
                      </span>
                      <span className="block text-caption text-[var(--text-quaternary)] mt-0.5">
                        {rule.desc}
                      </span>
                    </span>
                  </label>
                ))}
              </div>
            </div>

            {fallbackToDate && (
              <div className="grid grid-cols-2 gap-4">
                <div>
                  <label className={LABEL_CLASS}>名称前缀</label>
                  <input
                    type="text"
                    value={datePrefix}
                    onChange={(e) => setDatePrefix(e.target.value)}
                    className={INPUT_CLASS}
                    placeholder="photo_（可留空）"
                  />
                </div>
                <div>
                  <label className={LABEL_CLASS}>日期格式</label>
                  <input
                    type="text"
                    value={dateFormat}
                    onChange={(e) => setDateFormat(e.target.value)}
                    className={INPUT_CLASS}
                    placeholder="yyyy-MM-dd_HHmmss"
                  />
                </div>
              </div>
            )}
          </div>
        ) : (
          <div className="space-y-5 animate-fadeIn">
            <div>
              <label className={LABEL_CLASS}>查找</label>
              <input
                type="text"
                value={findText}
                onChange={(e) => setFindText(e.target.value)}
                className={`${INPUT_CLASS} ${
                  plan.error && !useRegex
                    ? 'border-[rgba(var(--accent-pink-rgb),0.5)]'
                    : 'border-[var(--border-default)] focus:border-[var(--accent-blue)]'
                }`}
                placeholder={useRegex ? '正则表达式…' : '要查找的文本…'}
              />
            </div>

            <div>
              <label className={LABEL_CLASS}>替换为</label>
              <input
                type="text"
                value={replaceText}
                onChange={(e) => setReplaceText(e.target.value)}
                className={INPUT_CLASS}
                placeholder={useRegex ? '替换内容（支持 $1、$2…）' : '留空以移除'}
              />
            </div>

            <div className="flex items-center gap-3">
              <input
                type="checkbox"
                id="useRegex"
                checked={useRegex}
                onChange={(e) => setUseRegex(e.target.checked)}
                className="rounded-sm border-[var(--border-input)] bg-[var(--bg-input)] text-[var(--accent-blue)] focus:ring-[rgba(var(--accent-blue-rgb),0.5)] cursor-pointer accent-[var(--accent-blue)]"
              />
              <label
                htmlFor="useRegex"
                className="text-body-lg text-[var(--text-secondary)] select-none cursor-pointer"
              >
                使用正则表达式
              </label>
            </div>
          </div>
        )}

        {/* 冲突策略对所有模式生效：改名最怕的不是名字不好看，而是撞上已有文件 */}
        <div>
          <label className={LABEL_CLASS}>遇到同名文件</label>
          <Segmented
            value={conflict}
            onChange={(value) => setConflict(value as RenameConflictStrategy)}
            options={[
              { value: 'suffix', label: '自动加序号' },
              { value: 'skip', label: '跳过冲突项' },
              { value: 'cancel', label: '取消整批' },
            ]}
          />
        </div>

        {/* 真实预览：基于当前选中的文件 */}
        <div
          className={`border p-4 rounded-xl ${
            plan.error || plan.blocked
              ? 'bg-[rgba(var(--accent-pink-rgb),0.1)] border-[rgba(var(--accent-pink-rgb),0.25)]'
              : 'bg-[rgba(var(--accent-blue-rgb),0.08)] border-[rgba(var(--accent-blue-rgb),0.2)]'
          }`}
        >
          {plan.error ? (
            <p className="text-body-lg text-[var(--accent-pink)]">{plan.error}</p>
          ) : (
            <>
              <div className="flex items-center justify-between mb-2.5">
                <p className="text-caption font-medium text-[var(--accent-cyan)]">
                  预览{summaryParts.length > 0 ? `（${summaryParts.join('，')}）` : ''}
                </p>
                <p className="text-micro text-[var(--text-quaternary)]">
                  {isProbing ? '核对磁盘…' : probeResults ? '已按磁盘校准' : '未核对磁盘'}
                </p>
              </div>

              <div className="space-y-2">
                {plan.entries.slice(0, RENAME_PREVIEW_MAX_ROWS).map((entry) => (
                  <div key={entry.photoId} className="min-w-0">
                    <div className="flex items-center gap-2 text-caption font-mono min-w-0">
                      <span
                        className="text-[var(--text-tertiary)] truncate max-w-[34%]"
                        title={entry.from}
                      >
                        {entry.from}
                      </span>
                      <span className="text-[var(--text-quaternary)] shrink-0">→</span>
                      <span
                        className={`truncate ${
                          entry.action === 'unchanged'
                            ? 'text-[var(--text-quaternary)]'
                            : entry.action === 'invalid' || entry.action === 'skip'
                              ? 'text-[var(--text-tertiary)] line-through'
                              : 'text-[var(--text-primary)]'
                        }`}
                        title={entry.to || entry.from}
                      >
                        {entry.to || entry.from}
                      </span>
                      <span className="shrink-0 text-micro">{statusBadge(entry)}</span>
                    </div>
                    {(entry.note || entry.reason) && (
                      <p className="text-caption text-[var(--text-quaternary)] mt-0.5 truncate">
                        · {entry.reason ?? entry.note}
                      </p>
                    )}
                  </div>
                ))}
                {plan.entries.length > RENAME_PREVIEW_MAX_ROWS && (
                  <p className="text-caption text-[var(--text-quaternary)]">
                    …等共 {plan.entries.length} 项
                  </p>
                )}
              </div>

              {plan.blocked && (
                <p className="mt-2.5 text-caption text-[var(--accent-pink)]">
                  存在 {plan.counts.conflicts} 个同名冲突，按「取消整批」不会改动任何文件。
                  切换为「自动加序号」或「跳过冲突项」后可继续。
                </p>
              )}
              <p className="mt-2.5 text-micro leading-relaxed text-[var(--text-quaternary)]">
                预览已按当前磁盘状态校准；执行时若文件有变动，仍以实际落盘结果为准。
              </p>
            </>
          )}
        </div>
      </div>

      <div className="px-6 py-4 border-t border-[var(--border-subtle)] mt-auto">
        <div className="flex justify-end gap-3">
          <button
            onClick={onClose}
            disabled={isBusy}
            className="px-6 py-2.5 text-body-lg font-medium text-[var(--text-secondary)] hover:bg-[var(--bg-glass-hover)] hover:text-[var(--text-primary)] border border-[var(--border-default)] hover:border-[var(--border-hover)] rounded-xl transition-all duration-180 disabled:opacity-40 disabled:cursor-not-allowed"
          >
            取消
          </button>
          <button
            onClick={handleConfirm}
            disabled={!canConfirm}
            className={`px-6 py-2.5 text-body-lg font-semibold rounded-xl transition-all duration-180 ${
              canConfirm
                ? 'text-[var(--accent-contrast)] bg-[linear-gradient(135deg,var(--accent-blue),var(--accent-blue-hover))] hover:bg-[linear-gradient(135deg,var(--accent-blue-hover),var(--accent-blue))] shadow-lg shadow-[rgba(var(--accent-blue-rgb),0.3)] active:scale-[0.98]'
                : 'text-[var(--text-quaternary)] bg-[var(--bg-input)] border border-[var(--border-subtle)] cursor-not-allowed'
            }`}
          >
            {isBusy
              ? '重命名中…'
              : plan.counts.rename > 0
                ? `重命名 ${plan.counts.rename} 项`
                : plan.counts.invalid > 0
                  ? '先修正名称'
                  : '无需修改'}
          </button>
        </div>
      </div>
    </ModalShell>
  );
};

export default RenameModal;
