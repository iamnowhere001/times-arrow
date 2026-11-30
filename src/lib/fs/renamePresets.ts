/**
 * 重命名预设（F30）。
 *
 * 预设只保存**规则**，不保存某一次的选择集：应用预设之后仍然要走一遍预览，
 * 因此这里刻意不记录任何 fileId / 路径 —— 记录选择集会让「上次用的预设」
 * 变成「上次那批文件」，那是另一种东西，不该混在预设里。
 *
 * 内置预设写在代码里，不落盘；只有用户自己保存的才进 `config.json`。
 * 读取时一律经过 `normalizeRenamePreset`：config.json 是外部可编辑文件，
 * 坏字段不能把重命名弹窗一起带崩。
 */

import type { RenameConflictStrategy, RenamePreset, RenameTemplateOptions } from '@/types';
import { DEFAULT_TEMPLATE_OPTIONS, unknownTokens } from '@/lib/fs/renameTemplate';

/** 自定义预设上限：超过这个数量说明是在「用预设当历史记录」，不是本功能的用法 */
export const MAX_CUSTOM_PRESETS = 20;
/** 预设名长度上限：只用于界面展示与下拉，不需要长文本 */
const MAX_PRESET_NAME = 24;
/** 模板长度上限：再长基本是粘贴事故，也超出文件名预算 */
const MAX_TEMPLATE_LENGTH = 160;

const PADDING_MIN = 1;
const PADDING_MAX = 8;

const BUILTIN_PRESETS: RenamePreset[] = [
  {
    id: 'builtin-date',
    name: '按拍摄日期',
    builtin: true,
    conflict: 'suffix',
    template: {
      ...DEFAULT_TEMPLATE_OPTIONS,
      template: '{date}_{seq}',
      dateSource: 'taken',
      seqOrder: 'taken',
    },
  },
  {
    id: 'builtin-name-seq',
    name: '原名 + 序号',
    builtin: true,
    conflict: 'suffix',
    template: {
      ...DEFAULT_TEMPLATE_OPTIONS,
      template: '{name}_{seq}',
      dateSource: 'taken',
      seqOrder: 'selection',
      keepOriginalName: false,
    },
  },
  {
    id: 'builtin-date-camera-seq',
    name: '日期 + 相机 + 序号',
    builtin: true,
    conflict: 'suffix',
    template: {
      ...DEFAULT_TEMPLATE_OPTIONS,
      template: '{date}_{camera}_{seq}',
      dateSource: 'taken',
      seqOrder: 'taken',
    },
  },
  {
    id: 'builtin-screenshot',
    name: '截图整理',
    builtin: true,
    conflict: 'suffix',
    template: {
      ...DEFAULT_TEMPLATE_OPTIONS,
      template: '截图_{date}_{time}',
      // 截图基本没有 EXIF，按文件修改时间排序才是「什么时候截的」
      dateSource: 'modified',
      seqOrder: 'taken',
      seqPadding: 3,
    },
  },
];

/** 内置预设的副本：调用方可以随意改，不会污染模块级常量 */
export const builtinRenamePresets = (): RenamePreset[] => BUILTIN_PRESETS.map(clonePreset);

function clonePreset(preset: RenamePreset): RenamePreset {
  return { ...preset, template: { ...preset.template } };
}

const clampInt = (value: unknown, min: number, max: number, fallback: number): number => {
  const num = typeof value === 'number' ? Math.trunc(value) : Number.NaN;
  if (!Number.isFinite(num)) return fallback;
  return Math.min(max, Math.max(min, num));
};

const isConflictStrategy = (value: unknown): value is RenameConflictStrategy =>
  value === 'suffix' || value === 'skip' || value === 'cancel';

const isSpaceReplacement = (value: unknown): value is 'keep' | '_' | '-' =>
  value === 'keep' || value === '_' || value === '-';

/** 把任意输入收拢成合法的模板选项；坏字段一律回落到默认值而不是抛错 */
export function normalizeTemplateOptions(input: unknown): RenameTemplateOptions {
  const raw = (input ?? {}) as Partial<RenameTemplateOptions>;
  const template =
    typeof raw.template === 'string' ? raw.template.slice(0, MAX_TEMPLATE_LENGTH) : '';

  return {
    template,
    dateSource:
      raw.dateSource === 'created' || raw.dateSource === 'modified' ? raw.dateSource : 'taken',
    seqOrder:
      raw.seqOrder === 'selection' || raw.seqOrder === 'name' || raw.seqOrder === 'size'
        ? raw.seqOrder
        : 'taken',
    seqStart: clampInt(raw.seqStart, 0, 999999, DEFAULT_TEMPLATE_OPTIONS.seqStart),
    seqPadding: clampInt(
      raw.seqPadding,
      PADDING_MIN,
      PADDING_MAX,
      DEFAULT_TEMPLATE_OPTIONS.seqPadding
    ),
    keepOriginalName: raw.keepOriginalName === true,
    lowerExtension: raw.lowerExtension === true,
    spaceReplacement: isSpaceReplacement(raw.spaceReplacement) ? raw.spaceReplacement : 'keep',
  };
}

/** 规范化一个预设；缺名字或模板为空 / 含未知占位符时返回 null（丢弃而不是半残保留） */
export function normalizeRenamePreset(input: unknown): RenamePreset | null {
  const raw = (input ?? {}) as Partial<RenamePreset>;
  const name = typeof raw.name === 'string' ? raw.name.trim().slice(0, MAX_PRESET_NAME) : '';
  const template = normalizeTemplateOptions(raw.template);
  if (!name || !template.template.trim()) return null;
  if (unknownTokens(template.template).length > 0) return null;

  return {
    id: typeof raw.id === 'string' && raw.id ? raw.id : `preset-${Date.now()}`,
    name,
    template,
    conflict: isConflictStrategy(raw.conflict) ? raw.conflict : 'suffix',
    builtin: false,
  };
}

/**
 * 从配置里读出可用预设：内置在前，自定义在后。
 * 内置 id 与自定义 id 撞车时以自定义为准 —— 但 `normalizeRenamePreset` 会把 builtin 抹成 false，
 * 所以这里显式剔除与内置 id 同名的条目，避免出现「两个按拍摄日期」。
 */
export function readRenamePresets(config: { renamePresets?: unknown } | null | undefined): {
  builtin: RenamePreset[];
  custom: RenamePreset[];
} {
  const builtin = builtinRenamePresets();
  const builtinIds = new Set(builtin.map((preset) => preset.id));
  const rawList = Array.isArray(config?.renamePresets) ? config?.renamePresets : [];

  const custom: RenamePreset[] = [];
  for (const item of rawList) {
    if (custom.length >= MAX_CUSTOM_PRESETS) break;
    const preset = normalizeRenamePreset(item);
    if (!preset || builtinIds.has(preset.id)) continue;
    // 同名堆叠会让下拉里出现两行一模一样的东西，同名视为用户的另一次保存意图，取最新
    const sameName = custom.findIndex((existing) => existing.name === preset.name);
    if (sameName >= 0) custom[sameName] = preset;
    else custom.push(preset);
  }
  return { builtin, custom };
}

let presetSeq = 0;

/** 用当前模板新建一个自定义预设 */
export function createRenamePreset(
  name: string,
  template: RenameTemplateOptions,
  conflict: RenameConflictStrategy
): RenamePreset {
  presetSeq += 1;
  return {
    id: `preset-${Date.now().toString(36)}-${presetSeq}`,
    name: name.trim().slice(0, MAX_PRESET_NAME),
    template: { ...template },
    conflict,
    builtin: false,
  };
}

/** 保存（同名覆盖 / 追加）；超过上限时丢弃最旧的一条并返回是否发生了淘汰 */
export function saveRenamePreset(
  list: RenamePreset[],
  preset: RenamePreset
): { list: RenamePreset[]; evicted: boolean } {
  const next = [...list];
  const byName = next.findIndex((item) => item.name === preset.name);
  if (byName >= 0) {
    next[byName] = preset;
    return { list: next, evicted: false };
  }
  next.push(preset);
  if (next.length <= MAX_CUSTOM_PRESETS) return { list: next, evicted: false };
  next.shift();
  return { list: next, evicted: true };
}

export const removeRenamePreset = (list: RenamePreset[], id: string): RenamePreset[] =>
  list.filter((preset) => preset.id !== id);

/** 改名：空名 / 重名一律返回原列表（由 UI 给行内提示，不静默接受错名字） */
export function renameRenamePreset(list: RenamePreset[], id: string, name: string): RenamePreset[] {
  const next = name.trim().slice(0, MAX_PRESET_NAME);
  if (!next) return list;
  if (list.some((preset) => preset.id !== id && preset.name === next)) return list;
  return list.map((preset) => (preset.id === id ? { ...preset, name: next } : preset));
}
