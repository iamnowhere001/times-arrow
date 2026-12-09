import { describe, expect, it } from 'vitest';
import { hevcCodecString, isHeicPath, parseHeicContainer } from '@/lib/heic/heicContainer';

/* ------------------------------------------------------------------ *
 * 手搓一个最小 HEIC 容器：只包含解析器关心的 box
 * ------------------------------------------------------------------ */

const ascii = (text: string): Uint8Array => {
  const bytes = new Uint8Array(text.length);
  for (let i = 0; i < text.length; i += 1) bytes[i] = text.charCodeAt(i);
  return bytes;
};

const concat = (...parts: Uint8Array[]): Uint8Array => {
  const total = parts.reduce((sum, part) => sum + part.length, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
};

const box = (type: string, payload: Uint8Array): Uint8Array => {
  const out = new Uint8Array(8 + payload.length);
  new DataView(out.buffer).setUint32(0, out.length);
  out.set(ascii(type), 4);
  out.set(payload, 8);
  return out;
};

const fullBox = (type: string, version: number, payload: Uint8Array): Uint8Array =>
  box(type, concat(new Uint8Array([version, 0, 0, 0]), payload));

const u16 = (value: number): Uint8Array => new Uint8Array([value >> 8, value & 0xff]);
const u32 = (value: number): Uint8Array => {
  const out = new Uint8Array(4);
  new DataView(out.buffer).setUint32(0, value);
  return out;
};

/** hvcC：Main profile / level 93 / constraint B0，长度前缀 4 字节，无参数集数组 */
const buildHvcC = (): Uint8Array => {
  const out = new Uint8Array(23);
  out[0] = 1;
  out[1] = 0x01; // profile_space=0, tier=0, profile_idc=1
  new DataView(out.buffer).setUint32(2, 0x60000000); // compatibility flags
  out[6] = 0xb0; // constraint flags 的首字节
  out[12] = 93; // level_idc
  out[13] = 0xf0; // min_spatial_segmentation_idc
  out[15] = 0xfc; // parallelismType
  out[16] = 0xfd; // chromaFormat = 1
  out[17] = 0xf8; // bitDepthLumaMinus8 = 0
  out[18] = 0xf8; // bitDepthChromaMinus8 = 0
  out[21] = 0x0b; // lengthSizeMinusOne=3
  out[22] = 0; // numOfArrays
  return out;
};

const ispe = (width: number, height: number): Uint8Array =>
  fullBox('ispe', 0, concat(u32(width), u32(height)));
const infe = (id: number, type: string): Uint8Array =>
  fullBox('infe', 2, concat(u16(id), u16(0), ascii(type), new Uint8Array([0])));
const pitm = (id: number): Uint8Array => fullBox('pitm', 0, u16(id));

const reference = (type: string, from: number, to: number[]): Uint8Array =>
  box(type, concat(u16(from), u16(to.length), ...to.map((id) => u16(id))));

const ilocEntry = (id: number, construction: number, offset: number, length: number) =>
  concat(
    u16(id),
    u16(construction),
    u16(0),
    new Uint8Array([]), // base_offset_size = 0
    u16(1), // extent_count
    u32(offset),
    u32(length)
  );

interface SyntheticOptions {
  grid: boolean;
}

/**
 * 固定布局：
 * - item 1..4：2×2 网格的 hvc1 分片（512×512）
 * - item 5：内嵌缩略图 hvc1（320×240，irot=3）
 * - item 6：主图（grid → 1000×600，irot=1 + imir=1；或 hvc1 单图）
 */
function buildSyntheticHeic(options: SyntheticOptions): Uint8Array {
  const hvcC = buildHvcC();
  const properties = concat(
    ispe(512, 512), // 1
    box('hvcC', hvcC), // 2
    ispe(320, 240), // 3
    ispe(1000, 600), // 4
    box('irot', new Uint8Array([1])), // 5
    box('imir', new Uint8Array([1])), // 6
    box('irot', new Uint8Array([3])) // 7
  );

  // ipma：item 1..4 → 512 ispe + hvcC；item 5 → 320×240 + hvcC + irot(3)；item 6 → 1000×600 + irot(1) + imir(1)
  const ipma = fullBox(
    'ipma',
    0,
    concat(
      u32(6),
      concat(u16(1), new Uint8Array([2, 1, 2])),
      concat(u16(2), new Uint8Array([2, 1, 2])),
      concat(u16(3), new Uint8Array([2, 1, 2])),
      concat(u16(4), new Uint8Array([2, 1, 2])),
      concat(u16(5), new Uint8Array([3, 3, 2, 7])),
      concat(u16(6), new Uint8Array(options.grid ? [3, 4, 5, 6] : [4, 4, 2, 5, 6]))
    )
  );

  const mdatParts: Uint8Array[] = [];
  let mdatLocalOffset = 0;
  const tileOffsets: number[] = [];
  for (let i = 0; i < 4; i += 1) {
    const data = new Uint8Array([i + 1, i + 1, i + 1, i + 1]);
    tileOffsets.push(mdatLocalOffset);
    mdatParts.push(data);
    mdatLocalOffset += data.length;
  }
  const thumbLocalOffset = mdatLocalOffset;
  mdatParts.push(new Uint8Array([9, 9, 9, 9]));
  mdatLocalOffset += 4;
  const primaryLocalOffset = mdatLocalOffset;
  mdatParts.push(new Uint8Array([7, 7, 7, 7]));

  const gridData = new Uint8Array([0, 0, 1, 1, 0x03, 0xe8, 0x02, 0x58]);
  const infes = [
    infe(1, 'hvc1'),
    infe(2, 'hvc1'),
    infe(3, 'hvc1'),
    infe(4, 'hvc1'),
    infe(5, 'hvc1'),
    infe(6, options.grid ? 'grid' : 'hvc1'),
  ];
  const iinf = fullBox('iinf', 0, concat(u16(infes.length), ...infes));

  const references = [
    reference('dimg', 6, [1, 2, 3, 4]),
    reference('thmb', 5, [6]),
    reference('cdsc', 1, [6]),
  ];
  const iref = fullBox('iref', 0, concat(...references));

  const ftyp = box('ftyp', concat(ascii('heic'), u32(0), ascii('mif1heic')));
  const mdatPayload = concat(...mdatParts);

  /** iloc 的 extent 是文件绝对偏移，先按 mdat 内容起点构建 meta */
  const buildMeta = (mdatContentStart: number): Uint8Array => {
    const ilocEntries: Uint8Array[] = [];
    for (let i = 0; i < 4; i += 1) {
      ilocEntries.push(ilocEntry(i + 1, 0, mdatContentStart + tileOffsets[i], 4));
    }
    ilocEntries.push(ilocEntry(5, 0, mdatContentStart + thumbLocalOffset, 4));
    ilocEntries.push(
      options.grid
        ? ilocEntry(6, 1, 0, gridData.length)
        : ilocEntry(6, 0, mdatContentStart + primaryLocalOffset, 4)
    );

    const iloc = fullBox(
      'iloc',
      1, // construction_method 需要 version 1（idat 内数据）
      concat(
        new Uint8Array([0x44, 0x00]), // offset_size=4 / length_size=4；base_offset_size=0
        u16(ilocEntries.length),
        ...ilocEntries
      )
    );

    return fullBox(
      'meta',
      0,
      concat(
        box('hdlr', new Uint8Array(24)),
        pitm(6),
        iinf,
        iref,
        box('iprp', concat(box('ipco', properties), ipma)),
        box('idat', gridData),
        iloc
      )
    );
  };

  // 偏移只改数值不改 box 尺寸，因此可以先量一次 meta 的长度
  const metaSize = buildMeta(0).length;
  const mdatContentStart = ftyp.length + metaSize + 8;
  return concat(ftyp, buildMeta(mdatContentStart), box('mdat', mdatPayload));
}

/* ------------------------------------------------------------------ */

describe('parseHeicContainer', () => {
  it('解析网格主图、内嵌缩略图、方向与分片引用', () => {
    const container = parseHeicContainer(buildSyntheticHeic({ grid: true }));

    expect(container.primaryId).toBe(6);
    expect(container.primary.type).toBe('grid');
    expect(container.rotation).toBe(1);
    expect(container.mirror).toBe(1);

    expect(container.grid).toEqual({
      rows: 2,
      columns: 2,
      outputWidth: 1000,
      outputHeight: 600,
      tileIds: [1, 2, 3, 4],
    });

    const tile = container.itemById(1);
    expect(tile?.type).toBe('hvc1');
    expect(tile?.width).toBe(512);
    expect(tile?.height).toBe(512);
    expect(tile?.codec).toBe('hvc1.1.6.L93.B0');
    expect(tile?.hvcC?.byteLength).toBe(23);

    expect(container.thumbnail?.id).toBe(5);
    expect(container.thumbnail?.width).toBe(320);
    expect(container.thumbnail?.height).toBe(240);
    // 缩略图自己带 irot，不能直接套主图方向
    expect(container.thumbnail?.rotation).toBe(3);

    // 网格 item 的数据在 idat 内
    expect(Array.from(container.itemData(container.primary))).toEqual([
      0, 0, 1, 1, 0x03, 0xe8, 0x02, 0x58,
    ]);
    // 分片数据在 mdat 内
    if (!tile) throw new Error('缺少分片 item');
    expect(Array.from(container.itemData(tile))).toEqual([1, 1, 1, 1]);
  });

  it('支持单张 hvc1 主图（非网格）', () => {
    const container = parseHeicContainer(buildSyntheticHeic({ grid: false }));
    expect(container.grid).toBeNull();
    expect(container.primary.type).toBe('hvc1');
    expect(container.primary.width).toBe(1000);
    expect(container.primary.codec).toBe('hvc1.1.6.L93.B0');
  });

  it('非 HEIC 数据明确抛错，交给调用方回退', () => {
    expect(() => parseHeicContainer(new Uint8Array(64))).toThrow();
    expect(() => parseHeicContainer(new Uint8Array(4))).toThrow();
  });
});

describe('hevcCodecString', () => {
  it('兼容位按 RFC 6381 反转，并去掉末尾的 0 约束位', () => {
    expect(hevcCodecString(0, 1, 0x60000000, 0, 93, new Uint8Array([0xb0, 0, 0, 0, 0, 0]))).toBe(
      'hvc1.1.6.L93.B0'
    );
  });

  it('保留全部非零约束位', () => {
    expect(hevcCodecString(0, 3, 0x60000000, 1, 90, new Uint8Array([0xb0, 0x40, 0, 0, 0, 0]))).toBe(
      'hvc1.3.6.H90.B0.40'
    );
  });
});

describe('isHeicPath', () => {
  it('大小写不敏感，只认 heic / heif 扩展名', () => {
    expect(isHeicPath('/a/b/IMG_0001.HEIC')).toBe(true);
    expect(isHeicPath('/a/b/IMG_0001.heif')).toBe(true);
    // .livp 是压缩包，但主进程 pm://raw 返回的是包内主图，仍走硬解链路
    expect(isHeicPath('/a/b/IMG_0001.livp')).toBe(true);
    expect(isHeicPath('/a/b/IMG_0001.jpg')).toBe(false);
    expect(isHeicPath('/a/b/heic')).toBe(false);
    expect(isHeicPath('')).toBe(false);
  });
});
