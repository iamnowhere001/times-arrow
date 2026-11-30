import { describe, expect, it } from 'vitest';
import type { RenameOptions, RenameTemplateOptions } from '@/types';
import {
  RENAME_PREVIEW_MAX_ROWS,
  applyRenameProbeToPlan,
  buildRenamePlan,
  planFromEntries,
  probeTargetsOf,
  renameTargetsOf,
} from '@/lib/fs/renamePlan';
import { DEFAULT_TEMPLATE_OPTIONS } from '@/lib/fs/renameTemplate';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { makePhoto, localTime } from './fixtures';

/**
 * 重命名计划的回归测试（替代旧的 renamePreview 测试）。
 *
 * 这组用例守住「预览即落盘」的根：弹窗与执行链消费的是**同一份**计划对象，
 * 因此这里断言的就是用户最终会看到的文件名与动作。
 */

const template = (patch: Partial<RenameTemplateOptions> = {}): RenameTemplateOptions => ({
  ...DEFAULT_TEMPLATE_OPTIONS,
  ...patch,
});

const baseOptions = (patch: Partial<RenameOptions> = {}): RenameOptions => ({
  mode: 'template',
  prefix: '照片_',
  startNumber: 1,
  numberPadding: 3,
  findText: '',
  replaceText: '',
  useRegex: false,
  dateFormat: 'yyyy-MM-dd_HHmmss',
  datePrefix: 'photo_',
  template: template(),
  conflict: 'suffix',
  ...patch,
});

const photo = (id: string, name: string, taken: number, dir = '/库/2026') =>
  makePhoto({ id, name, path: `${dir}/${name}`, dateTaken: taken });

const shots = [
  photo('a', 'IMG_0001.JPG', localTime(2026, 1, 1)),
  photo('b', 'IMG_0002.JPG', localTime(2026, 1, 2)),
];

describe('模板模式', () => {
  it('按拍摄时间排序、日期 + 序号命名，保留原扩展名', () => {
    const plan = buildRenamePlan(shots, baseOptions());
    expect(plan.entries.map((entry) => entry.to)).toEqual([
      '2026-01-01_001.JPG',
      '2026-01-02_002.JPG',
    ]);
    expect(plan.counts.rename).toBe(2);
    expect(plan.error).toBeUndefined();
  });

  it('模板为空 / 含未知占位符时整批不可提交', () => {
    expect(
      buildRenamePlan(shots, baseOptions({ template: template({ template: '  ' }) })).error
    ).toContain('模板不能为空');
    const unknown = buildRenamePlan(
      shots,
      baseOptions({ template: template({ template: '{foo}_{seq}' }) })
    );
    expect(unknown.error).toContain('{foo}');
    expect(unknown.entries).toHaveLength(0);
  });

  it('序号顺序：选择顺序 / 文件名 / 体积', () => {
    const bySelection = buildRenamePlan(
      shots,
      baseOptions({ template: template({ seqOrder: 'selection' }) }),
      ['b', 'a']
    );
    expect(bySelection.entries.map((entry) => entry.photoId)).toEqual(['b', 'a']);

    const byName = buildRenamePlan(
      shots,
      baseOptions({ template: template({ seqOrder: 'name' }) })
    );
    expect(byName.entries.map((entry) => entry.from)).toEqual(['IMG_0001.JPG', 'IMG_0002.JPG']);

    const big = makePhoto({
      id: 'big',
      name: 'big.jpg',
      path: '/库/2026/big.jpg',
      size: 9000,
      dateTaken: localTime(2026, 2, 1),
    });
    const small = makePhoto({
      id: 'small',
      name: 'small.jpg',
      path: '/库/2026/small.jpg',
      size: 10,
      dateTaken: localTime(2026, 2, 2),
    });
    const bySize = buildRenamePlan(
      [big, small],
      baseOptions({ template: template({ seqOrder: 'size' }) })
    );
    expect(bySize.entries.map((entry) => entry.photoId)).toEqual(['small', 'big']);
  });

  it('无时间时日期留空并在行内标注，而不是拿当前时间冒充', () => {
    const timeless = makePhoto({ id: 't', name: 't.jpg', path: '/库/t.jpg' });
    const plan = buildRenamePlan([timeless], baseOptions());
    expect(plan.entries[0].to).toBe('001.jpg');
    expect(plan.entries[0].note).toContain('无可用时间');
  });
});

describe('冲突处理（F31）', () => {
  it('批内重名按 _1 加序号，不同目录互不影响', () => {
    const sameDay = [
      photo('a', 'a.JPG', localTime(2026, 1, 1)),
      photo('b', 'b.JPG', localTime(2026, 1, 1)),
    ];
    const plan = buildRenamePlan(
      sameDay,
      baseOptions({ template: template({ template: '{date}' }) })
    );
    expect(plan.entries.map((entry) => entry.to)).toEqual(['2026-01-01.JPG', '2026-01-01_1.JPG']);
    expect(plan.entries[0].conflict).toBe('none');
    expect(plan.entries[1].conflict).toBe('batch');

    const otherDir = [
      photo('a', 'a.JPG', localTime(2026, 1, 1), '/库/甲'),
      photo('b', 'b.JPG', localTime(2026, 1, 1), '/库/乙'),
    ];
    const spread = buildRenamePlan(
      otherDir,
      baseOptions({ template: template({ template: '{date}' }) })
    );
    expect(spread.entries.map((entry) => entry.to)).toEqual(['2026-01-01.JPG', '2026-01-01.JPG']);
    expect(spread.counts.conflicts).toBe(0);
  });

  it('「跳过冲突项」把重名的那条标成跳过，其余照常改名', () => {
    const sameDay = [
      photo('a', 'a.JPG', localTime(2026, 1, 1)),
      photo('b', 'b.JPG', localTime(2026, 1, 1)),
    ];
    const plan = buildRenamePlan(
      sameDay,
      baseOptions({ template: template({ template: '{date}' }), conflict: 'skip' })
    );
    expect(plan.entries[0].action).toBe('rename');
    expect(plan.entries[1].action).toBe('skip');
    expect(plan.entries[1].reason).toContain('批内');
    expect(plan.blocked).toBe(false);
  });

  it('「取消整批」在存在批内冲突时阻塞提交', () => {
    const sameDay = [
      photo('a', 'a.JPG', localTime(2026, 1, 1)),
      photo('b', 'b.JPG', localTime(2026, 1, 1)),
    ];
    const plan = buildRenamePlan(
      sameDay,
      baseOptions({ template: template({ template: '{date}' }), conflict: 'cancel' })
    );
    expect(plan.blocked).toBe(true);
    expect(plan.counts.conflicts).toBe(1);
    // 阻塞时仍保留目标名，预览要能显示「它撞上了谁」
    expect(plan.entries[1].to).toBe('2026-01-01.JPG');
  });

  it('仅大小写变化不算冲突，不加序号', () => {
    const upper = photo('a', 'IMG_0001.JPG', localTime(2026, 1, 1));
    const plan = buildRenamePlan(
      [upper],
      baseOptions({ template: template({ template: '{name}', lowerExtension: true }) })
    );
    expect(plan.entries[0].to).toBe('IMG_0001.jpg');
    expect(plan.entries[0].conflict).toBe('none');
    expect(plan.entries[0].action).toBe('rename');
  });

  it('名称与原名相同时标为不变，且仍占用该名字', () => {
    const plan = buildRenamePlan(
      [shots[0]],
      baseOptions({ template: template({ template: '{name}' }) })
    );
    expect(plan.entries[0].action).toBe('unchanged');
    expect(plan.counts.unchanged).toBe(1);
  });
});

describe('非法名称与缺少路径（F32）', () => {
  it('非法字符逐行报错，不拖垮其余可改名的条目', () => {
    const plan = buildRenamePlan(
      shots,
      baseOptions({ template: template({ template: '{name}_a:b' }) })
    );
    expect(plan.entries.every((entry) => entry.action === 'invalid')).toBe(true);
    expect(plan.entries[0].reason).toContain('不允许的字符');
    expect(plan.counts.invalid).toBe(2);
    expect(renameTargetsOf(plan)).toHaveLength(0);
  });

  it('保留名（CON）被拦下', () => {
    const plan = buildRenamePlan(
      [shots[0]],
      baseOptions({ template: template({ template: 'CON' }) })
    );
    expect(plan.entries[0].action).toBe('invalid');
    expect(plan.entries[0].reason).toContain('保留名称');
  });

  it('没有磁盘路径的条目跳过并说明原因，不参与探测', () => {
    const dragged = makePhoto({ id: 'drag', name: '拖入.jpg', dateTaken: 1 });
    const plan = buildRenamePlan([dragged], baseOptions());
    expect(plan.entries[0].action).toBe('skip');
    expect(plan.entries[0].reason).toContain('没有磁盘路径');
    expect(probeTargetsOf(plan)).toHaveLength(0);
  });

  it('超长名字在预览阶段就被拦下，而不是等落盘失败', () => {
    const long = '很长的名字'.repeat(30);
    const plan = buildRenamePlan(
      [shots[0]],
      baseOptions({ template: template({ template: long }) })
    );
    expect(plan.entries[0].action).toBe('invalid');
    expect(plan.entries[0].reason).toContain('过长');
  });
});

describe('磁盘同名探测写回', () => {
  it('默认策略把 -1 写回目标名并标记磁盘冲突', () => {
    const plan = buildRenamePlan(shots, baseOptions());
    const targets = probeTargetsOf(plan);
    expect(targets).toHaveLength(2);
    const probed = applyRenameProbeToPlan(plan, [
      { finalName: '2026-01-01_001-1.JPG', conflicted: true },
      { finalName: '2026-01-02_002.JPG', conflicted: false },
    ]);
    expect(probed.entries[0].to).toBe('2026-01-01_001-1.JPG');
    expect(probed.entries[0].conflict).toBe('disk');
    expect(probed.entries[0].desiredPath).toContain('2026-01-01_001-1.JPG');
    expect(probed.entries[1].conflict).toBe('none');
    // 原计划对象不被就地修改（React 依赖引用变化重渲染）
    expect(plan.entries[0].to).toBe('2026-01-01_001.JPG');
  });

  it('「跳过冲突项」把磁盘同名的条目改成跳过', () => {
    const plan = buildRenamePlan(shots, baseOptions({ conflict: 'skip' }));
    const probed = applyRenameProbeToPlan(plan, [
      { finalName: '2026-01-01_001-1.JPG', conflicted: true },
      { finalName: '2026-01-02_002.JPG', conflicted: false },
    ]);
    expect(probed.entries[0].action).toBe('skip');
    expect(probed.entries[0].reason).toContain('磁盘');
    expect(renameTargetsOf(probed)).toHaveLength(1);
    expect(probed.counts.skipped).toBe(1);
  });

  it('「取消整批」在磁盘冲突时阻塞提交', () => {
    const plan = buildRenamePlan(shots, baseOptions({ conflict: 'cancel' }));
    const probed = applyRenameProbeToPlan(plan, [
      { finalName: '2026-01-01_001-1.JPG', conflicted: true },
      { finalName: '2026-01-02_002.JPG', conflicted: false },
    ]);
    expect(probed.blocked).toBe(true);
  });

  it('结果条数与请求对不上时原样返回，绝不按错位下标改名字', () => {
    const plan = buildRenamePlan(shots, baseOptions());
    const unchanged = applyRenameProbeToPlan(plan, [
      { finalName: '不相干.jpg', conflicted: false },
    ]);
    expect(unchanged).toBe(plan);
  });
});

describe('旧模式保持原有语义', () => {
  it('序号模式：前缀 + 起始号 + 位数', () => {
    const plan = buildRenamePlan(
      shots,
      baseOptions({ mode: 'sequence', prefix: '照片_', startNumber: 5, numberPadding: 4 })
    );
    expect(plan.entries.map((entry) => entry.to)).toEqual(['照片_0005.JPG', '照片_0006.JPG']);
  });

  it('替换模式：支持正则与捕获组，扩展名不变', () => {
    const plan = buildRenamePlan(
      shots,
      baseOptions({
        mode: 'replace',
        useRegex: true,
        findText: 'IMG_(\\d+)',
        replaceText: '照片_$1',
      })
    );
    expect(plan.entries.map((entry) => entry.to)).toEqual(['照片_0001.JPG', '照片_0002.JPG']);
  });

  it('替换模式：查找为空 / 正则非法时整批不可提交', () => {
    expect(
      buildRenamePlan(shots, baseOptions({ mode: 'replace', findText: '' })).error
    ).toBeDefined();
    expect(
      buildRenamePlan(shots, baseOptions({ mode: 'replace', useRegex: true, findText: '(' })).error
    ).toContain('正则');
  });

  it('日期模式：按拍摄时间生成名称', () => {
    const plan = buildRenamePlan(
      shots,
      baseOptions({ mode: 'date', dateFormat: 'yyyyMMdd', datePrefix: 'p_' })
    );
    expect(plan.entries.map((entry) => entry.to)).toEqual(['p_20260101.JPG', 'p_20260102.JPG']);
  });

  it('修复模式：至少启用一条规则，否则整批不可提交', () => {
    const disabled = buildRenamePlan(
      shots,
      baseOptions({
        mode: 'repair',
        repair: {
          fixMojibake: false,
          stripJunkPrefix: false,
          stripCopyMarks: false,
          fallbackToDate: false,
        },
      })
    );
    expect(disabled.error).toContain('至少启用一条');
  });
});

describe('提交与重试', () => {
  it('只把 rename 动作交给执行链，跳过 / 不变 / 非法都不落盘', () => {
    const sameDay = [
      photo('a', 'a.JPG', localTime(2026, 1, 1)),
      photo('b', 'b.JPG', localTime(2026, 1, 1)),
      makePhoto({ id: 'drag', name: '拖入.jpg', dateTaken: localTime(2026, 1, 1) }),
    ];
    const plan = buildRenamePlan(
      sameDay,
      baseOptions({ template: template({ template: '{date}' }), conflict: 'skip' })
    );
    const targets = renameTargetsOf(plan);
    expect(targets.map((entry) => entry.photoId)).toEqual(['a']);
  });

  it('失败项重试计划只包含失败条目，且全部标为 rename', () => {
    const plan = buildRenamePlan(shots, baseOptions());
    const retry = planFromEntries([plan.entries[0]], 'suffix');
    expect(retry.entries).toHaveLength(1);
    expect(retry.entries[0].action).toBe('rename');
    expect(retry.counts.rename).toBe(1);
  });

  it('预览展示上限常量为 6，与弹窗截断一致', () => {
    expect(RENAME_PREVIEW_MAX_ROWS).toBe(6);
  });
});

describe('单一命名来源（静态断言）', () => {
  const read = (relative: string) => readFileSync(resolve(process.cwd(), relative), 'utf8');

  it('执行链不再自己生成名字，只消费计划', () => {
    const hook = read('src/hooks/useFileOperations.ts');
    // 这两个是旧实现里「第二套生成规则」的标志；它们只应出现在 renamePlan / renameTemplate
    expect(hook).not.toContain('repairFileName');
    expect(hook).not.toContain('formatDateForNaming');
    expect(hook).toContain('renameTargetsOf(plan)');
    expect(hook).toContain('renameFile(entry.oldPath, entry.desiredPath, batchId)');
  });

  it('弹窗提交的是计划本身，不是规则', () => {
    const modal = read('src/components/modal/RenameModal.tsx');
    expect(modal).toContain('buildRenamePlan(photos, options, selectionOrder)');
    expect(modal).toContain('onConfirm(plan)');
  });
});
