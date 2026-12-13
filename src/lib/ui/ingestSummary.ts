/**
 * 一次导入手势的结果汇总（唯一源）。
 *
 * ## 为什么需要这一层
 *
 * 拖放 / 对话框导入 / 点击来源都会同时走几条异步分支：媒体文件、文件夹、
 * 拿不到磁盘路径的降级预览。改造前每条分支各自弹一条 Toast —— 一次拖放
 * 能叠出三条互相打断的卡片，而它们说的其实是同一件事：「你拖进来的东西
 * 现在怎么样了」。把结果累加成一个计数对象、手势结束时只出一条，
 * 才是「一次手势一条提示」。
 *
 * ## 两条口径
 *
 * - **干净的成功不提示**：照片已经出现在网格里，那就是回执。只有出现
 *   「少了一些」的情况（跳过 / 读不了 / 只可预览）才需要解释。
 * - **一项都没加必须解释**：列表没变却什么都不说，看起来就是导入失败。
 *
 * 纯函数，不碰 React 也不碰 IPC：文案与计数可以单测，调用点只负责往
 * 累加器里加数。
 */
import type { ToastType } from '@/types/toast';

/** 一次导入手势的累加结果；所有字段都是「条目数」，不是布尔 */
export interface IngestOutcome {
  /** 真正进入列表的条目 */
  added: number;
  /** 命中路径去重，已在列表中 */
  already: number;
  /** 扩展名 / 类型不支持，已忽略 */
  unsupported: number;
  /** stat 或读盘失败（含拖放时读不到完整信息） */
  unreadable: number;
  /** 没有磁盘路径，只做了内存预览 */
  noPath: number;
  /** 算不出内容指纹，未入库 */
  identityMissing: number;
  /** 子目录 / 文件读不了，或目录过深未扫描（已跳过） */
  skippedEntries: number;
  /** 符号链接目录未跟随 */
  skippedLinks: number;
  /** 整个文件夹里没有图片或视频 */
  emptySources: number;
  /** 整个文件夹 / 来源不可读 */
  failedSources: number;
  /** 涉及的文件夹数：只用于判断「能不能在文案里点名」 */
  folders: number;
  /** 唯一涉及的文件夹名；涉及多个时留空 */
  subject: string;
}

export const EMPTY_INGEST_OUTCOME: IngestOutcome = {
  added: 0,
  already: 0,
  unsupported: 0,
  unreadable: 0,
  noPath: 0,
  identityMissing: 0,
  skippedEntries: 0,
  skippedLinks: 0,
  emptySources: 0,
  failedSources: 0,
  folders: 0,
  subject: '',
};

/** 计数字段：合并时直接相加，`subject` 取第一个非空值 */
const COUNT_KEYS = [
  'added',
  'already',
  'unsupported',
  'unreadable',
  'noPath',
  'identityMissing',
  'skippedEntries',
  'skippedLinks',
  'emptySources',
  'failedSources',
  'folders',
] as const satisfies ReadonlyArray<keyof IngestOutcome>;

/** 把一次分支的结果并进累加器；不修改入参 */
export function mergeIngestOutcome(
  base: IngestOutcome,
  next: Partial<IngestOutcome>
): IngestOutcome {
  const merged: IngestOutcome = { ...base };
  for (const key of COUNT_KEYS) {
    const value = next[key];
    if (typeof value === 'number' && Number.isFinite(value)) merged[key] += value;
  }
  if (!merged.subject && next.subject) merged.subject = next.subject;
  return merged;
}

export interface IngestSummary {
  message: string;
  type: ToastType;
}

/** 只有「真的出了问题」的条目才算 warning；「已存在 / 已忽略」只是信息 */
const SEVERE_KEYS = ['unreadable', 'identityMissing', 'skippedEntries', 'failedSources'] as const;

/**
 * 把累加结果压成一条提示；不需要打扰用户时返回 null。
 *
 * 返回 null 的两种情形：
 *   1. 什么都没发生（空手势）；
 *   2. 全部干净地加进了列表 —— 网格里多出来的照片就是回执。
 */
export function summarizeIngest(outcome: IngestOutcome): IngestSummary | null {
  const problems: string[] = [];

  /**
   * 「已在列表中」只在**一条都没加**时才有信息量 —— 它解释的是「为什么列表没变」。
   * 有新增时再念一遍「另有 300 项已在列表中」纯属噪音：给已有来源补几张新照片，
   * 每次都会命中这条，而用户关心的是那几张新的。
   */
  if (outcome.added === 0 && outcome.already > 0) {
    problems.push(`${outcome.already} 项已在列表中`);
  }
  if (outcome.unsupported > 0) problems.push(`${outcome.unsupported} 个不支持的文件已忽略`);
  if (outcome.unreadable > 0) problems.push(`${outcome.unreadable} 个文件无法读取`);
  if (outcome.identityMissing > 0) {
    problems.push(`${outcome.identityMissing} 个文件无法读取内容指纹，未加入`);
  }
  if (outcome.skippedEntries > 0) {
    problems.push(`${outcome.skippedEntries} 项无法读取或未扫描，已跳过`);
  }
  if (outcome.skippedLinks > 0) problems.push(`${outcome.skippedLinks} 个符号链接目录未跟随`);
  if (outcome.emptySources > 0) problems.push(`${outcome.emptySources} 个文件夹不含图片或视频`);
  if (outcome.failedSources > 0) problems.push(`${outcome.failedSources} 个文件夹无法读取`);
  if (outcome.noPath > 0) problems.push(`${outcome.noPath} 项无磁盘路径，仅可预览`);

  if (outcome.added === 0 && problems.length === 0) return null;

  const severe = SEVERE_KEYS.some((key) => outcome[key] > 0);
  /** 只涉及一个文件夹时点名，多个时用「文件夹」泛指 —— 点错名字比不点名更糟 */
  const named = outcome.folders === 1 && outcome.subject ? `「${outcome.subject}」` : '';

  if (outcome.added > 0) {
    if (problems.length === 0) return null;
    return {
      message: `已加入 ${outcome.added} 项${named ? `到${named}` : ''}；${problems.join('，')}`,
      type: severe ? 'warning' : 'info',
    };
  }

  return {
    message: `${named ? `${named}：` : ''}${problems.join('，')}，本次没有新增`,
    type: severe ? 'warning' : 'info',
  };
}
