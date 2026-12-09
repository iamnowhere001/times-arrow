/**
 * HEIC / HEIF 容器解析（ISO/IEC 23008-12 的 ISO BMFF 子集）。
 *
 * ## 为什么需要自己拆
 *
 * macOS 上 Chromium 的 WebCodecs（`VideoDecoder`）能直接调用 VideoToolbox 硬解
 * HEVC 码流，但它不会替我们从 HEIC 里把「主图 item + hvcC 参数集 + 网格分片 +
 * irot/imir」拆出来。libheif（WASM）走的是纯软件解码，一张 12MP 的 HEIC 要
 * 数百毫秒到数秒；这里只做容器装箱（微秒级），解码交给硬解。
 *
 * ## 只解析显示需要的部分
 *
 * - 主图 item：`hvc1`（单张）或 `grid`（网格分片，iPhone 12MP 常见 48 块 512×512）；
 * - 内嵌缩略图：`thmb` 引用指向的小图（通常 320×240，几毫秒就能解出来）；
 * - 方向：`irot` / `imir`（iPhone 竖拍照片的真实方向在这里，不在 EXIF）。
 *
 * auxl（人像蒙版 / 景深）、Exif、mime 等附属 item 不参与显示，直接忽略。
 */

import { isHeicName, isLivpName } from '@/lib/media/mediaTypes';

export interface HeicExtent {
  offset: number;
  length: number;
}

export interface HeicItem {
  id: number;
  /** infe 里的 item_type；老文件缺失时为空串 */
  type: string;
  /** 0 = 文件偏移；1 = idat 内部偏移 */
  constructionMethod: number;
  baseOffset: number;
  extents: HeicExtent[];
  /** ispe 的显示尺寸；缺失时为 null */
  width: number | null;
  height: number | null;
  /** 逆时针旋转，单位 90°（0~3） */
  rotation: number;
  /** -1 = 无镜像；0 = 左右翻转（垂直轴）；1 = 上下翻转（水平轴） */
  mirror: number;
  /** hvcC 内容（不含 box header），可直接作为 WebCodecs 的 description */
  hvcC: Uint8Array | null;
  /** 由 hvcC 推导出的 RFC 6381 编码串；缺失时为 null */
  codec: string | null;
}

export interface HeicGrid {
  rows: number;
  columns: number;
  outputWidth: number;
  outputHeight: number;
  tileIds: number[];
}

export interface HeicContainer {
  primaryId: number;
  primary: HeicItem;
  thumbnail: HeicItem | null;
  grid: HeicGrid | null;
  /** 主图方向（网格分片自身通常没有 irot，方向挂在 grid item 上） */
  rotation: number;
  mirror: number;
  items: HeicItem[];
  itemById: (id: number) => HeicItem | undefined;
  /** 按 iloc 的 extent 拼接某个 item 的编码数据（保持原有的 NAL 长度前缀） */
  itemData: (item: HeicItem) => Uint8Array;
}

interface Box {
  type: string;
  /** box 起始（含 size / type 字段） */
  start: number;
  /** 内容起始（跳过 size / type / largesize） */
  contentStart: number;
  end: number;
}

interface Location {
  constructionMethod: number;
  baseOffset: number;
  extents: HeicExtent[];
}

const HEVC_PROFILE_SPACE = ['', 'A', 'B', 'C'];

/**
 * 需要走「取出主图 → WebCodecs 硬解」链路的文件判定。
 *
 * `.livp` 也算：`pm://raw` 会返回包内的 HEIC 条目，而不是整个 ZIP。
 */
export function isHeicPath(filePath: string): boolean {
  return isHeicName(filePath) || isLivpName(filePath);
}

const fourCCAt = (bytes: Uint8Array, offset: number): string =>
  String.fromCharCode(bytes[offset], bytes[offset + 1], bytes[offset + 2], bytes[offset + 3]);

const toView = (bytes: Uint8Array): DataView =>
  new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

function readBoxes(bytes: Uint8Array, view: DataView, start: number, end: number): Box[] {
  const boxes: Box[] = [];
  let offset = start;
  while (offset + 8 <= end) {
    let size = view.getUint32(offset);
    const type = fourCCAt(bytes, offset + 4);
    let headerSize = 8;
    if (size === 1) {
      if (offset + 16 > end) break;
      // 64 位 boxes 极罕见，但仍按规范读取，避免遇到就整张图失败
      size = view.getUint32(offset + 8) * 0x100000000 + view.getUint32(offset + 12);
      headerSize = 16;
    } else if (size === 0) {
      size = end - offset;
    }
    if (size < headerSize || offset + size > end) break;
    boxes.push({ type, start: offset, contentStart: offset + headerSize, end: offset + size });
    offset += size;
  }
  return boxes;
}

function readUint(view: DataView, offset: number, size: number): number {
  switch (size) {
    case 0:
      return 0;
    case 2:
      return view.getUint16(offset);
    case 4:
      return view.getUint32(offset);
    case 8:
      return view.getUint32(offset) * 0x100000000 + view.getUint32(offset + 4);
    default: {
      let value = 0;
      for (let i = 0; i < size; i += 1) value = value * 256 + view.getUint8(offset + i);
      return value;
    }
  }
}

function reverseBits32(value: number): number {
  let result = 0;
  for (let i = 0; i < 32; i += 1) result = ((result << 1) | ((value >>> i) & 1)) >>> 0;
  return result;
}

/**
 * hvcC → RFC 6381 编码串（如 `hvc1.1.6.L93.B0`）。
 *
 * 兼容位在字节里是「bit0 = Profile 1」，而编码串要求反过来写，
 * 因此必须先做 32 位反转，否则 Chromium 会以「不支持的 codec」拒绝配置。
 */
export function hevcCodecString(
  profileSpace: number,
  profileIdc: number,
  compatibilityFlags: number,
  tierFlag: number,
  levelIdc: number,
  constraintFlags: Uint8Array
): string {
  const space = HEVC_PROFILE_SPACE[profileSpace] ?? '';
  const compatibility = reverseBits32(compatibilityFlags).toString(16).toUpperCase();
  let lastConstraint = -1;
  for (let i = 0; i < constraintFlags.length; i += 1) {
    if (constraintFlags[i] !== 0) lastConstraint = i;
  }
  let constraints = '';
  for (let i = 0; i <= lastConstraint; i += 1) {
    constraints += `.${constraintFlags[i].toString(16).toUpperCase().padStart(2, '0')}`;
  }
  return `hvc1.${space}${profileIdc}.${compatibility}.${tierFlag ? 'H' : 'L'}${levelIdc}${constraints}`;
}

interface ParsedHvcC {
  raw: Uint8Array;
  codec: string;
}

/** hvcC 是普通 box（非 FullBox）：第 0 字节是 configurationVersion */
function parseHvcC(bytes: Uint8Array, box: Box): ParsedHvcC | null {
  const size = box.end - box.contentStart;
  if (size < 23) return null;
  const view = toView(bytes);
  const base = box.contentStart;
  const raw = bytes.slice(base, box.end);
  const profileSpace = view.getUint8(base + 1) >> 6;
  const tierFlag = (view.getUint8(base + 1) >> 5) & 1;
  const profileIdc = view.getUint8(base + 1) & 0x1f;
  const compatibilityFlags = view.getUint32(base + 2);
  const constraintFlags = raw.subarray(6, 12);
  const levelIdc = view.getUint8(base + 12);
  return {
    raw,
    codec: hevcCodecString(
      profileSpace,
      profileIdc,
      compatibilityFlags,
      tierFlag,
      levelIdc,
      constraintFlags
    ),
  };
}

function parseItemType(view: DataView, box: Box): number {
  const version = view.getUint8(box.contentStart);
  return version === 2
    ? view.getUint16(box.contentStart + 4)
    : view.getUint32(box.contentStart + 4);
}

interface InfeEntry {
  id: number;
  type: string;
}

function parseInfe(bytes: Uint8Array, view: DataView, box: Box): InfeEntry | null {
  const version = view.getUint8(box.contentStart);
  // infe v0/v1 没有 item_type 字段（早期 HEIF），拿不到类型时按空串处理
  if (version < 2 || box.contentStart + 12 > box.end) return null;
  const id = parseItemType(view, box);
  return { id, type: fourCCAt(bytes, box.contentStart + 8) };
}

function parseIinf(bytes: Uint8Array, view: DataView, box: Box): InfeEntry[] {
  const version = view.getUint8(box.contentStart);
  const entriesStart = box.contentStart + 4 + (version === 0 ? 2 : 4);
  return readBoxes(bytes, view, entriesStart, box.end)
    .filter((child) => child.type === 'infe')
    .map((child) => parseInfe(bytes, view, child))
    .filter((entry): entry is InfeEntry => entry !== null);
}

function parseIloc(view: DataView, box: Box): Map<number, Location> {
  const locations = new Map<number, Location>();
  const version = view.getUint8(box.contentStart);
  const offsetLengthField = view.getUint8(box.contentStart + 4);
  const baseLengthField = view.getUint8(box.contentStart + 5);
  const offsetSize = offsetLengthField >> 4;
  const lengthSize = offsetLengthField & 0x0f;
  const baseOffsetSize = baseLengthField >> 4;
  const indexSize = version >= 1 ? baseLengthField & 0x0f : 0;
  let cursor = box.contentStart + 6;
  const count = version < 2 ? view.getUint16(cursor) : view.getUint32(cursor);
  cursor += version < 2 ? 2 : 4;

  for (let i = 0; i < count; i += 1) {
    if (cursor > box.end) break;
    const id = version < 2 ? view.getUint16(cursor) : view.getUint32(cursor);
    cursor += version < 2 ? 2 : 4;
    let constructionMethod = 0;
    if (version === 1 || version === 2) {
      constructionMethod = view.getUint16(cursor) & 0x0f;
      cursor += 2;
    }
    cursor += 2; // data_reference_index
    const baseOffset = readUint(view, cursor, baseOffsetSize);
    cursor += baseOffsetSize;
    const extentCount = view.getUint16(cursor);
    cursor += 2;
    const extents: HeicExtent[] = [];
    for (let e = 0; e < extentCount; e += 1) {
      if (version >= 1 && indexSize > 0) cursor += indexSize;
      const offset = readUint(view, cursor, offsetSize);
      cursor += offsetSize;
      const length = readUint(view, cursor, lengthSize);
      cursor += lengthSize;
      extents.push({ offset, length });
    }
    locations.set(id, { constructionMethod, baseOffset, extents });
  }
  return locations;
}

interface ItemReference {
  type: string;
  from: number;
  to: number[];
}

/**
 * ItemReferenceBox 是 **无 entry_count** 的：version/flags 之后直接跟若干
 * SingleItemTypeReferenceBox，一直到 box 结束（ISO/IEC 14496-12 现行版本）。
 * 网上不少代码按「先读 u16 数量」解析，在 iPhone 拍的文件上会得到 0 条引用。
 */
function parseIref(bytes: Uint8Array, view: DataView, box: Box): ItemReference[] {
  const version = view.getUint8(box.contentStart);
  const idSize = version === 0 ? 2 : 4;
  return readBoxes(bytes, view, box.contentStart + 4, box.end).map((child) => {
    const readId = (offset: number) =>
      idSize === 2 ? view.getUint16(offset) : view.getUint32(offset);
    const from = readId(child.contentStart);
    const count = view.getUint16(child.contentStart + idSize);
    const to: number[] = [];
    let cursor = child.contentStart + idSize + 2;
    for (let i = 0; i < count; i += 1) {
      to.push(readId(cursor));
      cursor += idSize;
    }
    return { type: child.type, from, to };
  });
}

function parseIpma(view: DataView, box: Box): Map<number, number[]> {
  const associations = new Map<number, number[]>();
  const version = view.getUint8(box.contentStart);
  const count = view.getUint32(box.contentStart + 4);
  let cursor = box.contentStart + 8;
  for (let i = 0; i < count; i += 1) {
    if (cursor >= box.end) break;
    const id = version < 1 ? view.getUint16(cursor) : view.getUint32(cursor);
    cursor += version < 1 ? 2 : 4;
    const associationCount = view.getUint8(cursor);
    cursor += 1;
    const indexes: number[] = [];
    for (let a = 0; a < associationCount; a += 1) {
      if (version < 1) {
        indexes.push(view.getUint8(cursor) & 0x7f);
        cursor += 1;
      } else {
        indexes.push(view.getUint16(cursor) & 0x7fff);
        cursor += 2;
      }
    }
    associations.set(id, indexes);
  }
  return associations;
}

function parseIspe(view: DataView, box: Box): { width: number; height: number } {
  return {
    width: view.getUint32(box.contentStart + 4),
    height: view.getUint32(box.contentStart + 8),
  };
}

interface GridHeader {
  rows: number;
  columns: number;
  outputWidth: number;
  outputHeight: number;
}

function parseGridHeader(data: Uint8Array): GridHeader {
  if (data.byteLength < 8) throw new Error('HEIC：grid item 数据过短');
  const flags = data[1];
  const rows = data[2] + 1;
  const columns = data[3] + 1;
  const wide = (flags & 1) === 1;
  const readSize = (offset: number): number =>
    wide
      ? (data[offset] << 24) | (data[offset + 1] << 16) | (data[offset + 2] << 8) | data[offset + 3]
      : (data[offset] << 8) | data[offset + 1];
  return {
    rows,
    columns,
    outputWidth: readSize(4) >>> 0,
    outputHeight: readSize(wide ? 8 : 6) >>> 0,
  };
}

/**
 * 解析 HEIC 容器。失败一律抛错，由调用方回退到主进程转码，
 * 不要把「解析不了」伪装成「空图片」。
 */
export function parseHeicContainer(bytes: Uint8Array): HeicContainer {
  if (bytes.byteLength < 32) throw new Error('HEIC：文件过短');
  const view = toView(bytes);
  const top = readBoxes(bytes, view, 0, bytes.byteLength);
  const meta = top.find((box) => box.type === 'meta');
  if (!meta) throw new Error('HEIC：缺少 meta box');
  const metaChildren = readBoxes(bytes, view, meta.contentStart + 4, meta.end);

  const pitm = metaChildren.find((box) => box.type === 'pitm');
  if (!pitm) throw new Error('HEIC：缺少 pitm');
  const pitmVersion = view.getUint8(pitm.contentStart);
  const primaryId =
    pitmVersion === 0
      ? view.getUint16(pitm.contentStart + 4)
      : view.getUint32(pitm.contentStart + 4);

  const iinf = metaChildren.find((box) => box.type === 'iinf');
  const itemTypes = new Map<number, string>();
  if (iinf) {
    for (const entry of parseIinf(bytes, view, iinf)) itemTypes.set(entry.id, entry.type);
  }

  const iloc = metaChildren.find((box) => box.type === 'iloc');
  if (!iloc) throw new Error('HEIC：缺少 iloc');
  const locations = parseIloc(view, iloc);

  const iref = metaChildren.find((box) => box.type === 'iref');
  const references = iref ? parseIref(bytes, view, iref) : [];

  const iprp = metaChildren.find((box) => box.type === 'iprp');
  const properties: Box[] = [];
  const associations = new Map<number, number[]>();
  if (iprp) {
    const iprpChildren = readBoxes(bytes, view, iprp.contentStart, iprp.end);
    const ipco = iprpChildren.find((box) => box.type === 'ipco');
    if (ipco) properties.push(...readBoxes(bytes, view, ipco.contentStart, ipco.end));
    const ipma = iprpChildren.find((box) => box.type === 'ipma');
    if (ipma) {
      for (const [id, indexes] of parseIpma(view, ipma)) associations.set(id, indexes);
    }
  }

  const idat = metaChildren.find((box) => box.type === 'idat');
  const idatStart = idat ? idat.contentStart : 0;

  const itemData = (item: HeicItem): Uint8Array => {
    const base = item.constructionMethod === 1 ? idatStart : 0;
    const parts: Uint8Array[] = [];
    for (const extent of item.extents) {
      const start = base + item.baseOffset + extent.offset;
      if (start < 0 || start + extent.length > bytes.byteLength) {
        throw new Error('HEIC：item 数据越界');
      }
      parts.push(bytes.subarray(start, start + extent.length));
    }
    if (parts.length === 0) throw new Error('HEIC：item 没有数据');
    if (parts.length === 1) return parts[0];
    const total = parts.reduce((sum, part) => sum + part.length, 0);
    const merged = new Uint8Array(total);
    let offset = 0;
    for (const part of parts) {
      merged.set(part, offset);
      offset += part.length;
    }
    return merged;
  };

  const items: HeicItem[] = [];
  const itemById = new Map<number, HeicItem>();
  const ids = new Set<number>([...locations.keys(), ...itemTypes.keys()]);
  for (const id of ids) {
    const location = locations.get(id);
    const props = (associations.get(id) ?? [])
      .map((index) => properties[index - 1])
      .filter((box): box is Box => Boolean(box));
    const ispeBox = props.find((box) => box.type === 'ispe');
    const ispe = ispeBox ? parseIspe(view, ispeBox) : null;
    const hvcCBox = props.find((box) => box.type === 'hvcC');
    const hvcC = hvcCBox ? parseHvcC(bytes, hvcCBox) : null;
    const rotationBox = props.find((box) => box.type === 'irot');
    const mirrorBox = props.find((box) => box.type === 'imir');
    const item: HeicItem = {
      id,
      type: itemTypes.get(id) ?? '',
      constructionMethod: location?.constructionMethod ?? 0,
      baseOffset: location?.baseOffset ?? 0,
      extents: location?.extents ?? [],
      width: ispe?.width ?? null,
      height: ispe?.height ?? null,
      rotation: rotationBox ? view.getUint8(rotationBox.contentStart) & 3 : 0,
      mirror: mirrorBox ? view.getUint8(mirrorBox.contentStart) & 1 : -1,
      hvcC: hvcC?.raw ?? null,
      codec: hvcC?.codec ?? null,
    };
    items.push(item);
    itemById.set(id, item);
  }

  const primary = itemById.get(primaryId);
  if (!primary) throw new Error('HEIC：找不到主图 item');

  let grid: HeicGrid | null = null;
  if (primary.type === 'grid') {
    const header = parseGridHeader(itemData(primary));
    const tileRef = references.find((ref) => ref.type === 'dimg' && ref.from === primaryId);
    const tileIds = (tileRef?.to ?? []).slice(0, header.rows * header.columns);
    if (tileIds.length === 0) throw new Error('HEIC：grid 缺少分片引用');
    grid = { ...header, tileIds };
  }

  const thumbRef = references.find((ref) => ref.type === 'thmb' && ref.to.includes(primaryId));
  const thumbnail = thumbRef ? (itemById.get(thumbRef.from) ?? null) : null;

  return {
    primaryId,
    primary,
    thumbnail,
    grid,
    rotation: primary.rotation,
    mirror: primary.mirror,
    items,
    itemById: (id: number) => itemById.get(id),
    itemData,
  };
}
