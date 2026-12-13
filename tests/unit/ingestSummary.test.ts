import { describe, expect, it } from 'vitest';
import { EMPTY_INGEST_OUTCOME, mergeIngestOutcome, summarizeIngest } from '@/lib/ui/ingestSummary';

/**
 * 「一次手势一条提示」的口径：
 *   - 干净的成功不打扰（网格里出现的照片就是回执）；
 *   - 少了东西必须解释，且解释压成一条；
 *   - 一项都没加时，不能静默 —— 列表没变看起来就是失败。
 */

const outcome = (partial: Parameters<typeof mergeIngestOutcome>[1]) =>
  mergeIngestOutcome(EMPTY_INGEST_OUTCOME, partial);

describe('导入结果汇总', () => {
  it('全部干净地加进列表时不打扰', () => {
    expect(summarizeIngest(outcome({ added: 12 }))).toBeNull();
  });

  it('什么都没发生时也不打扰', () => {
    expect(summarizeIngest(EMPTY_INGEST_OUTCOME)).toBeNull();
  });

  it('有跳过项时压成一条，并标明新增数量', () => {
    const summary = summarizeIngest(
      outcome({ added: 8, unsupported: 2, unreadable: 1, folders: 1, subject: '旅行' })
    );
    expect(summary).not.toBeNull();
    expect(summary?.type).toBe('warning');
    expect(summary?.message).toBe(
      '已加入 8 项到「旅行」；2 个不支持的文件已忽略，1 个文件无法读取'
    );
  });

  it('一项都没加时必须解释原因，而不是静默', () => {
    const summary = summarizeIngest(outcome({ already: 5 }));
    expect(summary?.message).toBe('5 项已在列表中，本次没有新增');
    expect(summary?.type).toBe('info');
  });

  it('有新增时不再念「已在列表中」：给已有来源补几张新照片不该刷一长串', () => {
    const summary = summarizeIngest(
      outcome({ added: 2, already: 300, folders: 1, subject: '旅行' })
    );
    expect(summary).toBeNull();
  });

  it('涉及多个文件夹时不点名（点错名字比不点名更糟）', () => {
    const summary = summarizeIngest(outcome({ folders: 2, subject: '旅行', emptySources: 2 }));
    expect(summary?.message).toBe('2 个文件夹不含图片或视频，本次没有新增');
  });

  it('只有「已存在 / 已忽略」这类信息时降级为 info，读不了才算 warning', () => {
    expect(summarizeIngest(outcome({ added: 3, unsupported: 1 }))?.type).toBe('info');
    expect(summarizeIngest(outcome({ added: 3, identityMissing: 1 }))?.type).toBe('warning');
  });
});

describe('结果累加', () => {
  it('计数字段逐项相加，subject 取第一个非空值', () => {
    const merged = mergeIngestOutcome(
      mergeIngestOutcome(EMPTY_INGEST_OUTCOME, { added: 2, folders: 1, subject: 'A' }),
      { added: 3, unreadable: 1, folders: 1, subject: 'B' }
    );
    expect(merged.added).toBe(5);
    expect(merged.unreadable).toBe(1);
    expect(merged.folders).toBe(2);
    expect(merged.subject).toBe('A');
  });

  it('不修改入参', () => {
    const base = outcome({ added: 1 });
    mergeIngestOutcome(base, { added: 10 });
    expect(base.added).toBe(1);
  });
});
