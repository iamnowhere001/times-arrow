import { describe, expect, it } from 'vitest';
import {
  MAX_CUSTOM_PRESETS,
  builtinRenamePresets,
  createRenamePreset,
  normalizeRenamePreset,
  normalizeTemplateOptions,
  readRenamePresets,
  removeRenamePreset,
  renameRenamePreset,
  saveRenamePreset,
} from '@/lib/fs/renamePresets';
import { DEFAULT_TEMPLATE_OPTIONS } from '@/lib/fs/renameTemplate';

/**
 * 预设的读写与规范化。
 *
 * config.json 是用户可手改的文件，坏字段不能让重命名弹窗一起崩 ——
 * 因此「非法输入收拢成默认值 / 直接丢弃」是这里最主要的不变式。
 */

describe('内置预设', () => {
  it('提供 4 套且都带合法模板', () => {
    const presets = builtinRenamePresets();
    expect(presets).toHaveLength(4);
    expect(presets.every((preset) => preset.builtin === true)).toBe(true);
    expect(presets.map((preset) => preset.name)).toEqual([
      '按拍摄日期',
      '原名 + 序号',
      '日期 + 相机 + 序号',
      '截图整理',
    ]);
    expect(presets.every((preset) => preset.template.template.length > 0)).toBe(true);
  });

  it('返回副本：修改不会污染下一次读取', () => {
    const first = builtinRenamePresets();
    first[0].template.template = '被改坏了';
    expect(builtinRenamePresets()[0].template.template).toBe('{date}_{seq}');
  });
});

describe('模板选项规范化', () => {
  it('坏字段回落默认值，不抛错', () => {
    const normalized = normalizeTemplateOptions({
      template: '{seq}',
      dateSource: 'nope',
      seqOrder: 'nope',
      seqStart: -5,
      seqPadding: 99,
      spaceReplacement: '?',
    });
    expect(normalized.dateSource).toBe('taken');
    expect(normalized.seqOrder).toBe('taken');
    expect(normalized.seqStart).toBe(0);
    expect(normalized.seqPadding).toBe(8);
    expect(normalized.spaceReplacement).toBe('keep');
    expect(normalized.keepOriginalName).toBe(false);
  });

  it('非对象输入得到一份可用的默认选项', () => {
    expect(normalizeTemplateOptions(null).template).toBe('');
    expect(normalizeTemplateOptions('x').seqStart).toBe(DEFAULT_TEMPLATE_OPTIONS.seqStart);
  });
});

describe('自定义预设校验', () => {
  it('缺名字 / 空模板 / 未知占位符的预设被丢弃', () => {
    expect(normalizeRenamePreset({ name: '', template: { template: '{seq}' } })).toBeNull();
    expect(normalizeRenamePreset({ name: '空模板', template: { template: ' ' } })).toBeNull();
    expect(
      normalizeRenamePreset({ name: '未知', template: { template: '{wat}_{seq}' } })
    ).toBeNull();
  });

  it('合法预设补齐缺省字段并强制 builtin=false', () => {
    const preset = normalizeRenamePreset({
      id: 'p1',
      name: '  旅行  ',
      builtin: true,
      template: { template: '{date}_{seq}' },
    });
    expect(preset).not.toBeNull();
    expect(preset?.name).toBe('旅行');
    expect(preset?.builtin).toBe(false);
    expect(preset?.conflict).toBe('suffix');
    expect(preset?.template.dateSource).toBe('taken');
  });
});

describe('从配置读取', () => {
  it('内置在前、自定义在后，并过滤掉与内置同 id 的条目', () => {
    const { builtin, custom } = readRenamePresets({
      renamePresets: [
        { id: 'builtin-date', name: '假的', template: { template: '{seq}' } },
        { id: 'custom-1', name: '我的', template: { template: '{name}' } },
        { id: 'bad', name: '坏的', template: { template: '{nope}' } },
      ],
    });
    expect(builtin).toHaveLength(4);
    expect(custom.map((preset) => preset.name)).toEqual(['我的']);
  });

  it('配置缺失 / 不是数组时只返回内置预设', () => {
    expect(readRenamePresets(undefined).custom).toHaveLength(0);
    expect(readRenamePresets({ renamePresets: 'oops' }).custom).toHaveLength(0);
  });

  it('同名自定义预设取最后一条，不出现两行一样的名字', () => {
    const { custom } = readRenamePresets({
      renamePresets: [
        { id: 'a', name: '同名', template: { template: '{seq}' } },
        { id: 'b', name: '同名', template: { template: '{date}' } },
      ],
    });
    expect(custom).toHaveLength(1);
    expect(custom[0].id).toBe('b');
  });
});

describe('增删改', () => {
  it('同名保存是覆盖，不追加', () => {
    const first = createRenamePreset('旅行', { ...DEFAULT_TEMPLATE_OPTIONS }, 'suffix');
    const saved = saveRenamePreset([], first).list;
    const second = createRenamePreset(
      '旅行',
      { ...DEFAULT_TEMPLATE_OPTIONS, seqPadding: 5 },
      'skip'
    );
    const after = saveRenamePreset(saved, second).list;
    expect(after).toHaveLength(1);
    expect(after[0].template.seqPadding).toBe(5);
    expect(after[0].conflict).toBe('skip');
  });

  it('超过上限时淘汰最旧的一条', () => {
    let list: ReturnType<typeof builtinRenamePresets> = [];
    for (let i = 0; i < MAX_CUSTOM_PRESETS; i += 1) {
      list = saveRenamePreset(
        list,
        createRenamePreset(`预设 ${i}`, DEFAULT_TEMPLATE_OPTIONS, 'suffix')
      ).list;
    }
    expect(list).toHaveLength(MAX_CUSTOM_PRESETS);

    const result = saveRenamePreset(
      list,
      createRenamePreset('新的', DEFAULT_TEMPLATE_OPTIONS, 'suffix')
    );
    expect(result.evicted).toBe(true);
    expect(result.list).toHaveLength(MAX_CUSTOM_PRESETS);
    expect(result.list.some((preset) => preset.name === '预设 0')).toBe(false);
    expect(result.list.at(-1)?.name).toBe('新的');
  });

  it('删除按 id 生效', () => {
    const a = createRenamePreset('甲', DEFAULT_TEMPLATE_OPTIONS, 'suffix');
    const b = createRenamePreset('乙', DEFAULT_TEMPLATE_OPTIONS, 'suffix');
    expect(removeRenamePreset([a, b], a.id).map((preset) => preset.name)).toEqual(['乙']);
  });

  it('改名：空名 / 与已有重名时原样返回', () => {
    const a = createRenamePreset('甲', DEFAULT_TEMPLATE_OPTIONS, 'suffix');
    const b = createRenamePreset('乙', DEFAULT_TEMPLATE_OPTIONS, 'suffix');
    const list = [a, b];
    expect(renameRenamePreset(list, a.id, '   ')).toBe(list);
    expect(renameRenamePreset(list, a.id, '乙')).toBe(list);
    expect(renameRenamePreset(list, a.id, '丙').map((preset) => preset.name)).toEqual(['丙', '乙']);
  });
});
