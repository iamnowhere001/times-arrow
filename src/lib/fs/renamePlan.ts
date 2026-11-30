/**
 * 重命名计划（v0.7.0 / F29–F32 的执行内核）。
 *
 * ## 为什么要有「计划」这一层
 *
 * 改造前预览与落盘各自生成一遍名字：`renamePreview.ts` 算一份给弹窗看，
 * `useFileOperations.handleBatchRename` 又算一份真去落盘。两套代码一旦分叉，
 * 就会出现「预览 照片_001 / 实际 照片_001-1」—— K11 修过一次，但根因还在：
 * **同一个决定被做了两次**。
 *
 * 现在只有一个 `buildRenamePlan()`：它把「每张照片最终叫什么、这张要不要跳过、
 * 为什么跳过」一次性算清。弹窗拿它渲染预览，执行链拿同一份对象逐条落盘，
 * 用户看到的就是会发生的事。磁盘同名这类只有主进程看得见的信息，
 * 通过 `applyRenameProbeToPlan()` 写回**同一份**计划，而不是另算一套。
 *
 * ## 冲突的三种语义（F31）
 *
 * | 情况 | 判定 | 默认处理 |
 * | --- | --- | --- |
 * | 磁盘已有同名文件（非自身） | 主进程只读探测 | 自动加 `-1`、`-2` |
 * | 批内两条目标重名（同目录） | `buildRenamePlan` | 自动加 `_1`、`_2` |
 * | 仅大小写变化 | 小写比较 + 同一 inode | 视为自身重命名，**不**加序号 |
 *
 * 后两种加序号用的是不同符号（`_1` / `-1`），这是刻意的：
 * 前者是「这批里重名」，后者是「磁盘上已经有了」，文案要能区分。
 */

import type {
  Photo,
  RenameConflictStrategy,
  RenameOptions,
  RenameSeqOrder,
  RenameTemplateOptions,
} from '@/types';
import { folderOfPath, joinPath, validateFilename } from '@/lib/fs/pathUtils';
import { formatDateForNaming } from '@/lib/format/format';
import { repairFileName } from '@/lib/media/filenameRepair';
import { photoTakenTime } from '@/lib/media/photoTime';
import {
  DEFAULT_TEMPLATE_OPTIONS,
  buildTemplateFileName,
  extOf,
  resolveRenameDate,
  stemOf,
  unknownTokens,
} from '@/lib/fs/renameTemplate';

/** 预览默认展示行数；探测始终覆盖全部条目 */
export const RENAME_PREVIEW_MAX_ROWS = 6;

/** 一条计划最终要做什么 */
export type RenameEntryAction = 'rename' | 'skip' | 'unchanged' | 'invalid';

/** 冲突来源：批内重名 / 磁盘同名 / 无 */
export type RenameEntryConflict = 'none' | 'batch' | 'disk';

export interface RenamePlanEntry {
  /** 会话内 id，用于把结果写回 Photos 列表 */
  photoId: string;
  oldPath: string;
  from: string;
  /** 最终文件名（suffix 策略下已含 `_N` / `-N`） */
  to: string;
  desiredPath: string;
  action: RenameEntryAction;
  conflict: RenameEntryConflict;
  /** invalid / skip 的人话原因 */
  reason?: string;
  /** 展示用补充说明（无拍摄时间、已加序号…） */
  note?: string;
}

export interface RenamePlanCounts {
  /** 全部条目 */
  total: number;
  /** 将执行改名的条目 */
  rename: number;
  /** 名称本来就符合规则 */
  unchanged: number;
  /** 因冲突或缺少磁盘路径被跳过 */
  skipped: number;
  /** 名称不合法，提交前拦截 */
  invalid: number;
  /** 存在冲突的条目（批内 + 磁盘） */
  conflicts: number;
}

export interface RenamePlan {
  entries: RenamePlanEntry[];
  counts: RenamePlanCounts;
  /** 规则级错误（模板不合法、正则写错、没启用任何修复规则…），有值时不可提交 */
  error?: string;
  /** `cancel` 策略下存在冲突：确认按钮必须禁用 */
  blocked: boolean;
  /** 本次计划采用的冲突策略，执行与文案都以此为准 */
  strategy: RenameConflictStrategy;
}

const EMPTY_COUNTS: RenamePlanCounts = {
  total: 0,
  rename: 0,
  unchanged: 0,
  skipped: 0,
  invalid: 0,
  conflicts: 0,
};

/** 在扩展名前插入 `_N`（批内重名）；与磁盘同名的 `-N` 是另一套语义 */
const withBatchSuffix = (name: string, counter: number): string => {
  const ext = name.lastIndexOf('.') > 0 ? name.slice(name.lastIndexOf('.')) : '';
  const stem = ext ? name.slice(0, name.length - ext.length) : name;
  return `${stem}_${counter}${ext}`;
};

/** 排序：模板模式下序号顺序可选；其余模式保持「按拍摄时间」的历史语义 */
const orderPhotos = (
  photos: Photo[],
  order: RenameSeqOrder,
  selectionOrder: readonly string[] | undefined
): Photo[] => {
  if (order === 'selection' && selectionOrder && selectionOrder.length > 0) {
    const rank = new Map(selectionOrder.map((id, index) => [id, index]));
    return [...photos].sort((a, b) => {
      const ra = rank.get(a.id) ?? Number.MAX_SAFE_INTEGER;
      const rb = rank.get(b.id) ?? Number.MAX_SAFE_INTEGER;
      if (ra !== rb) return ra - rb;
      return a.name.localeCompare(b.name, 'zh-CN');
    });
  }
  if (order === 'name') {
    return [...photos].sort((a, b) => a.name.localeCompare(b.name, 'zh-CN'));
  }
  if (order === 'size') {
    return [...photos].sort((a, b) => (a.size || 0) - (b.size || 0));
  }
  // taken（默认）：与网格分组 / 时间线共用同一个时间语义
  return [...photos].sort((a, b) => photoTakenTime(a) - photoTakenTime(b));
};

interface GeneratedName {
  name: string;
  note?: string;
}

/** 非模板模式的命名规则（保持 v0.6.x 行为，不在这里顺手改语义） */
const generateLegacyName = (
  photo: Photo,
  options: RenameOptions,
  index: number
): GeneratedName | { error: string } => {
  const ext = extOf(photo.name);

  if (options.mode === 'sequence') {
    const padding = options.numberPadding && options.numberPadding > 0 ? options.numberPadding : 3;
    const seq = String((options.startNumber ?? 1) + index).padStart(padding, '0');
    return { name: `${options.prefix ?? ''}${seq}${ext ? `.${ext}` : ''}` };
  }

  if (options.mode === 'replace') {
    let base = stemOf(photo.name);
    if (options.useRegex) {
      try {
        base = base.replace(new RegExp(options.findText, 'g'), options.replaceText);
      } catch {
        return { error: '无效的正则表达式' };
      }
    } else if (options.findText !== '') {
      base = base.split(options.findText).join(options.replaceText);
    }
    return { name: `${base}${ext ? `.${ext}` : ''}` };
  }

  if (options.mode === 'date') {
    const stamp = photoTakenTime(photo);
    // 无任何时间时不要再拿 Date.now()：那会让每次预览结果都不一样
    if (!stamp) return { name: '' };
    const dateStr = formatDateForNaming(new Date(stamp), options.dateFormat || 'yyyy-MM-dd_HHmmss');
    return { name: `${options.datePrefix ?? 'photo_'}${dateStr}${ext ? `.${ext}` : ''}` };
  }

  // repair
  const repair = options.repair ?? {
    fixMojibake: true,
    stripJunkPrefix: true,
    stripCopyMarks: true,
    fallbackToDate: true,
    dateFormat: options.dateFormat,
    datePrefix: options.datePrefix,
  };
  const repaired = repairFileName(photo.name, repair, photoTakenTime(photo));
  return {
    name: repaired.name,
    note: repaired.changed ? repaired.notes.join('、') || '已处理' : '无需修改',
  };
};

const templateOf = (options: RenameOptions): RenameTemplateOptions =>
  options.template ?? DEFAULT_TEMPLATE_OPTIONS;

/** 规则级校验：这些错误与具体照片无关，出现即整批不可提交 */
function planLevelError(options: RenameOptions): string | undefined {
  if (options.mode === 'replace') {
    if (!options.useRegex && options.findText === '') return '请输入要查找的文本';
    if (options.useRegex && options.findText !== '') {
      try {
        void new RegExp(options.findText);
      } catch {
        return '无效的正则表达式';
      }
    }
  }
  if (options.mode === 'repair') {
    const repair = options.repair;
    if (
      repair &&
      !repair.fixMojibake &&
      !repair.stripJunkPrefix &&
      !repair.stripCopyMarks &&
      !repair.fallbackToDate
    ) {
      return '请至少启用一条处理规则';
    }
  }
  if (options.mode === 'template') {
    const template = templateOf(options);
    if (!template.template.trim()) return '模板不能为空';
    const bad = unknownTokens(template.template);
    if (bad.length > 0) return `模板里有不认识的占位符：${bad.map((t) => `{${t}}`).join('、')}`;
  }
  return undefined;
}

/**
 * 生成重命名计划。
 *
 * `selectionOrder` 只在「序号顺序 = 当前选择顺序」时用到：Set 的插入序就是点选顺序，
 * 调用方传 `Array.from(selectedIds)` 即可。缺省时该顺序退化为图库顺序。
 */
export function buildRenamePlan(
  photos: readonly Photo[],
  options: RenameOptions,
  selectionOrder?: readonly string[]
): RenamePlan {
  const strategy: RenameConflictStrategy = options.conflict ?? 'suffix';
  const error = planLevelError(options);
  if (error) {
    return { entries: [], counts: EMPTY_COUNTS, error, blocked: false, strategy };
  }

  const template = templateOf(options);
  const ordered = orderPhotos(
    [...photos],
    options.mode === 'template' ? template.seqOrder : 'taken',
    selectionOrder
  );

  const entries: RenamePlanEntry[] = [];
  /** 已占用的目标名：key 用小写（macOS 默认大小写不敏感） */
  const used = new Set<string>();
  const usesTemplate = options.mode === 'template';
  let seq = usesTemplate ? template.seqStart : 0;

  for (let i = 0; i < ordered.length; i += 1) {
    const photo = ordered[i];
    let generated: GeneratedName | { error: string };

    if (usesTemplate) {
      const date = resolveRenameDate(photo, template.dateSource);
      const built = buildTemplateFileName(photo, template, seq, date);
      seq += 1;
      if (!built.name) {
        entries.push({
          photoId: photo.id,
          oldPath: photo.path ?? '',
          from: photo.name,
          to: '',
          desiredPath: '',
          action: 'invalid',
          conflict: 'none',
          reason: '模板生成的结果为空，请补充文字或占位符',
        });
        continue;
      }
      const notes: string[] = [];
      if (built.dateMissing) notes.push('无可用时间，日期占位符已留空');
      else if (built.dateFellBack) notes.push('缺少该来源时间，已按回退链取值');
      generated = { name: built.name, note: notes.length > 0 ? notes.join('；') : undefined };
    } else {
      generated = generateLegacyName(photo, options, i);
    }

    if ('error' in generated) {
      return {
        entries: [],
        counts: EMPTY_COUNTS,
        error: generated.error,
        blocked: false,
        strategy,
      };
    }

    const oldPath = photo.path ?? '';
    const dirKey = folderOfPath(oldPath).toLowerCase();
    const notes: string[] = [];
    if (generated.note) notes.push(generated.note);

    // 无时间可用的日期模式会生成空名 —— 直接给能看懂的原因，不要落成「文件名不能为空」
    if (!generated.name) {
      entries.push({
        photoId: photo.id,
        oldPath,
        from: photo.name,
        to: '',
        desiredPath: '',
        action: 'invalid',
        conflict: 'none',
        reason: '没有可用的时间，无法按日期命名',
      });
      continue;
    }

    // 缺少磁盘路径（拖放降级 / 尚未落盘）不进计划：改名需要真实路径
    if (!oldPath) {
      entries.push({
        photoId: photo.id,
        oldPath: '',
        from: photo.name,
        to: generated.name,
        desiredPath: '',
        action: 'skip',
        conflict: 'none',
        reason: '没有磁盘路径，未参与本次重命名',
        note: notes.length > 0 ? notes.join('；') : undefined,
      });
      continue;
    }

    const selfKey = `${dirKey}\u0000${photo.name.toLowerCase()}`;
    let to = generated.name;
    let conflict: RenameEntryConflict = 'none';
    let action: RenameEntryAction = 'rename';
    let reason: string | undefined;

    const collides = (name: string): boolean => {
      const key = `${dirKey}\u0000${name.toLowerCase()}`;
      // 与自己原名只差大小写：视为自身重命名，不算冲突
      if (key === selfKey) return false;
      return used.has(key);
    };

    if (to !== photo.name && collides(to)) {
      conflict = 'batch';
      if (strategy === 'skip') {
        action = 'skip';
        reason = '批内另一条目标同名，已跳过';
      } else if (strategy === 'cancel') {
        // 保持目标名不变，仅标记冲突；确认按钮由 plan.blocked 拦住
        notes.push('批内重名');
      } else {
        let counter = 1;
        let candidate = to;
        while (collides(candidate)) {
          candidate = withBatchSuffix(generated.name, counter);
          counter += 1;
          // 理论上 100 次内必然找到；找不到就退回原名交给校验层报错
          if (counter > 100) break;
        }
        to = candidate;
        notes.push('批内重名，已加序号');
      }
    }

    if (action === 'rename') {
      if (to === photo.name) {
        action = 'unchanged';
      } else {
        const verdict = validateFilename(to);
        if (!verdict.ok) {
          action = 'invalid';
          reason = `「${to}」${verdict.reason}`;
        }
      }
    }

    // 无论最终动作如何都要占位：后面同名的条目必须看到它
    if (to) used.add(`${dirKey}\u0000${to.toLowerCase()}`);

    entries.push({
      photoId: photo.id,
      oldPath,
      from: photo.name,
      to,
      desiredPath: action === 'invalid' ? '' : joinPath(folderOfPath(oldPath), to),
      action,
      conflict,
      reason,
      note: notes.length > 0 ? notes.join('；') : undefined,
    });
  }

  const counts = countEntries(entries);
  return {
    entries,
    counts,
    blocked: strategy === 'cancel' && counts.conflicts > 0,
    strategy,
  };
}

export function countEntries(entries: readonly RenamePlanEntry[]): RenamePlanCounts {
  const counts: RenamePlanCounts = { ...EMPTY_COUNTS, total: entries.length };
  for (const entry of entries) {
    if (entry.action === 'rename') counts.rename += 1;
    else if (entry.action === 'unchanged') counts.unchanged += 1;
    else if (entry.action === 'invalid') counts.invalid += 1;
    else counts.skipped += 1;
    if (entry.conflict !== 'none') counts.conflicts += 1;
  }
  return counts;
}

/** 需要向主进程探测的条目（有磁盘路径、且真要改名） */
export function probeTargetsOf(
  plan: RenamePlan
): Array<{ index: number; oldPath: string; desiredPath: string }> {
  const out: Array<{ index: number; oldPath: string; desiredPath: string }> = [];
  plan.entries.forEach((entry, index) => {
    if (entry.action === 'rename' && entry.oldPath && entry.desiredPath) {
      out.push({ index, oldPath: entry.oldPath, desiredPath: entry.desiredPath });
    }
  });
  return out;
}

export interface RenameProbeResult {
  finalName: string;
  conflicted: boolean;
}

/**
 * 把主进程的只读探测结果写回**同一份计划**。
 *
 * 结果条数与请求对不上时原样返回：宁可显示未经磁盘校准的预览，
 * 也不要按错位下标改名字 —— 那会让用户看到 A 的名字、实际改了 B。
 */
export function applyRenameProbeToPlan(
  plan: RenamePlan,
  results: readonly RenameProbeResult[]
): RenamePlan {
  const targets = probeTargetsOf(plan);
  if (results.length !== targets.length) return plan;

  const entries = [...plan.entries];

  targets.forEach((target, k) => {
    const entry = entries[target.index];
    const result = results[k];
    if (!entry || !result) return;

    if (!result.conflicted) {
      entries[target.index] = { ...entry, conflict: entry.conflict };
      return;
    }

    if (plan.strategy === 'skip') {
      entries[target.index] = {
        ...entry,
        action: 'skip',
        conflict: 'disk',
        desiredPath: '',
        reason: '磁盘上已有同名文件，已跳过',
      };
      return;
    }

    if (plan.strategy === 'cancel') {
      entries[target.index] = {
        ...entry,
        conflict: 'disk',
        note: [entry.note, '磁盘同名'].filter(Boolean).join('；'),
      };
      return;
    }

    // suffix：主进程按 reserveUniquePath 的同一套序列给出最终名
    entries[target.index] = {
      ...entry,
      to: result.finalName,
      desiredPath: joinPath(folderOfPath(entry.oldPath), result.finalName),
      conflict: entry.conflict === 'batch' ? 'batch' : 'disk',
      note: [entry.note, '磁盘同名，已预留序号'].filter(Boolean).join('；'),
    };
  });

  const counts = countEntries(entries);
  return {
    ...plan,
    entries,
    counts,
    blocked: plan.strategy === 'cancel' && counts.conflicts > 0,
  };
}

/** 提交时真正要执行的条目（顺序即落盘顺序，序号因此与预览一致） */
export const renameTargetsOf = (plan: RenamePlan): RenamePlanEntry[] =>
  plan.entries.filter((entry) => entry.action === 'rename' && entry.oldPath && entry.desiredPath);

/** 失败项重试：把这些条目重新包成一个计划，只重跑它们 */
export function planFromEntries(
  entries: readonly RenamePlanEntry[],
  strategy: RenameConflictStrategy
): RenamePlan {
  const restored = entries.map((entry) => ({ ...entry, action: 'rename' as RenameEntryAction }));
  const counts = countEntries(restored);
  return {
    entries: restored,
    counts,
    blocked: false,
    strategy,
  };
}
