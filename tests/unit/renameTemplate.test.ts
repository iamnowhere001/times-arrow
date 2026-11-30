import { describe, expect, it } from 'vitest';
import type { RenameTemplateOptions } from '@/types';
import {
  DEFAULT_TEMPLATE_OPTIONS,
  buildTemplateFileName,
  normalizeRenderedStem,
  renderRenameTemplate,
  resolveRenameDate,
  tokensInTemplate,
  unknownTokens,
} from '@/lib/fs/renameTemplate';
import { makePhoto, localTime } from './fixtures';

/**
 * 模板引擎的纯函数测试。
 *
 * 重点钉住三件事：
 *   1. token 的取值与「缺失时留空 + 回退提示」，绝不能拿当前时间冒充；
 *   2. 未知占位符必须被识别出来（否则用户以为规则生效了，实际少了半段）；
 *   3. 「保留原文件名」不会和 `{name}` 重复追加成 `IMG_1_IMG`。
 */

const opts = (patch: Partial<RenameTemplateOptions> = {}): RenameTemplateOptions => ({
  ...DEFAULT_TEMPLATE_OPTIONS,
  ...patch,
});

const photo = (overrides: Parameters<typeof makePhoto>[0]) => makePhoto(overrides);

const shot = photo({
  id: 'a',
  name: 'IMG_2639.JPG',
  dateTaken: localTime(2026, 1, 5, 14, 30, 0),
  exif: { make: 'SONY', model: 'ILCE-7M4' },
});

describe('占位符解析', () => {
  it('列出模板里用到的 token，忽略转义花括号', () => {
    expect(tokensInTemplate('{name}_{seq}')).toEqual(['name', 'seq']);
    expect(tokensInTemplate('{{name}}')).toEqual([]);
  });

  it('未知占位符单独列出（去重、保序）', () => {
    expect(unknownTokens('{date}_{foo}_{foo}_{bar}')).toEqual(['foo', 'bar']);
    expect(unknownTokens('{date}_{seq}')).toEqual([]);
  });
});

describe('日期来源与回退', () => {
  it('拍摄时间优先，缺失时回退修改时间并标记 fellBack', () => {
    const withExif = resolveRenameDate(shot, 'taken');
    expect(withExif.timestamp).toBe(shot.dateTaken);
    expect(withExif.fellBack).toBe(false);

    const noExif = photo({ id: 'b', name: 'b.jpg', lastModified: localTime(2026, 3, 9) });
    const taken = resolveRenameDate(noExif, 'taken');
    expect(taken.timestamp).toBe(noExif.lastModified);
    expect(taken.fellBack).toBe(true);
    expect(taken.missing).toBe(false);
  });

  it('创建时间缺失时依次回退到拍摄、修改时间', () => {
    const onlyModified = photo({ id: 'c', name: 'c.jpg', lastModified: 1000 });
    expect(resolveRenameDate(onlyModified, 'created').fellBack).toBe(true);
    expect(resolveRenameDate(onlyModified, 'created').timestamp).toBe(1000);

    const withBoth = photo({ id: 'd', name: 'd.jpg', dateTaken: 2000, lastModified: 3000 });
    expect(resolveRenameDate(withBoth, 'created').timestamp).toBe(2000);
  });

  it('完全没有时间时 missing 为真，日期 token 渲染为空串', () => {
    const none = photo({ id: 'e', name: 'e.jpg' });
    const date = resolveRenameDate(none, 'modified');
    expect(date.missing).toBe(true);
    const rendered = renderRenameTemplate('{date}_{seq}', {
      photo: none,
      date,
      seq: 1,
      seqPadding: 3,
    });
    // 空日期留下的前导分隔符由 normalizeRenderedStem 收尾，这里先看原始渲染
    expect(rendered.text).toBe('_001');
    expect(rendered.dateMissing).toBe(true);
  });
});

describe('渲染', () => {
  it('各 token 取值正确，日期与时间按文件名安全格式输出', () => {
    const date = resolveRenameDate(shot, 'taken');
    const rendered = renderRenameTemplate(
      '{date}_{time}_{year}-{month}-{day}_{camera}_{model}_{seq}',
      { photo: shot, date, seq: 7, seqPadding: 3 }
    );
    expect(rendered.text).toBe('2026-01-05_143000_2026-01-05_SONY_ILCE-7M4_007');
    expect(rendered.dateMissing).toBe(false);
  });

  it('{ext} 不带点号，{name} 不含扩展名', () => {
    const date = resolveRenameDate(shot, 'taken');
    const rendered = renderRenameTemplate('{name}.{ext}', {
      photo: shot,
      date,
      seq: 1,
      seqPadding: 3,
    });
    expect(rendered.text).toBe('IMG_2639.JPG');
  });

  it('未知占位符原样保留，不静默吞掉', () => {
    const date = resolveRenameDate(shot, 'taken');
    const rendered = renderRenameTemplate('{foo}_{seq}', {
      photo: shot,
      date,
      seq: 1,
      seqPadding: 3,
    });
    expect(rendered.text).toBe('{foo}_001');
  });

  it('双花括号是字面量', () => {
    const date = resolveRenameDate(shot, 'taken');
    const rendered = renderRenameTemplate('x{{seq}}y{seq}', {
      photo: shot,
      date,
      seq: 2,
      seqPadding: 2,
    });
    expect(rendered.text).toBe('x{seq}y02');
  });

  it('EXIF 里的非法字符被替换，不会带进文件名', () => {
    const messy = photo({
      id: 'f',
      name: 'f.jpg',
      dateTaken: 1,
      exif: { make: 'NIKON/COOLPIX', model: 'D:850' },
    });
    const date = resolveRenameDate(messy, 'taken');
    const rendered = renderRenameTemplate('{camera}_{model}', {
      photo: messy,
      date,
      seq: 1,
      seqPadding: 3,
    });
    expect(rendered.text).toBe('NIKON COOLPIX_D 850');
  });
});

describe('结果整理与选项', () => {
  it('缺失 token 留下的连续分隔符被折叠、首尾分隔符被去掉', () => {
    expect(normalizeRenderedStem('2026-01-05__001', opts())).toBe('2026-01-05_001');
    expect(normalizeRenderedStem('2026-01-05_-_001', opts())).toBe('2026-01-05_001');
    expect(normalizeRenderedStem('-001-', opts())).toBe('001');
    expect(normalizeRenderedStem('_2026-01-05', opts())).toBe('2026-01-05');
  });

  it('空格按选择替换，默认保留', () => {
    expect(normalizeRenderedStem('我的 照片', opts())).toBe('我的 照片');
    expect(normalizeRenderedStem('我的 照片', opts({ spaceReplacement: '_' }))).toBe('我的_照片');
    expect(normalizeRenderedStem('我的 照片', opts({ spaceReplacement: '-' }))).toBe('我的-照片');
  });

  it('扩展名小写是可选项，默认保留原样', () => {
    const date = resolveRenameDate(shot, 'taken');
    const keep = buildTemplateFileName(shot, opts({ template: '{seq}' }), 1, date);
    expect(keep.name).toBe('001.JPG');

    const lower = buildTemplateFileName(
      shot,
      opts({ template: '{seq}', lowerExtension: true }),
      1,
      date
    );
    expect(lower.name).toBe('001.jpg');
  });

  it('保留原文件名：模板没有 {name} 时追加在末尾', () => {
    const date = resolveRenameDate(shot, 'taken');
    const result = buildTemplateFileName(
      shot,
      opts({ template: '{seq}', keepOriginalName: true }),
      3,
      date
    );
    expect(result.name).toBe('003_IMG_2639.JPG');
  });

  it('保留原文件名：模板已经含 {name} 时不重复追加', () => {
    const date = resolveRenameDate(shot, 'taken');
    const result = buildTemplateFileName(
      shot,
      opts({ template: '{name}_{seq}', keepOriginalName: true }),
      3,
      date
    );
    expect(result.name).toBe('IMG_2639_003.JPG');
  });

  it('渲染为空时返回空串，交给上层判定为非法而不是拼出一个孤儿扩展名', () => {
    const date = resolveRenameDate(shot, 'taken');
    const result = buildTemplateFileName(shot, opts({ template: '___' }), 1, date);
    expect(result.name).toBe('');
  });
});
