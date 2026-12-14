/**
 * 音频标签与封面读取（**零依赖**，纯 Node）。
 *
 * 为什么手写而不是引 SDK：
 * - 这台应用的红线是「纯本地、不加不必要的依赖」。真正需要从文件里取的东西只有三样：
 *   曲名 / 艺术家 / 专辑、封面、时长；其余（码率、编码器、声道）对整理工作台没有用。
 * - 主流音乐库的封面九成落在三处：MP3 的 ID3v2 `APIC`、M4A 的 `moov/udta/meta/ilst/covr`、
 *   FLAC 的 `PICTURE` 块。把这三处读对，剩下一成退化成图标即可。
 * - 时长优先由渲染层的 `<audio>` 读；这里的估算是为了让**网格卡片**在没有播放器的情况下
 *   也能显示时长，算不出来就留空（不猜一个假数值）。
 *
 * 读取一律按「跳到偏移只读需要的那一段」进行：一首 200 MB 的 ALAC 不该为了几个标签
 * 被整体读进内存。`moov` 在文件尾部（非 faststart）的 M4A 同样能处理。
 *
 * 支持的容器：ID3v2（MP3 / AIFF 里可能内嵌）、MP4 家族（m4a / m4b / aac-mp4）、FLAC。
 * 不支持：Ogg / Opus（需要重组 page，收益极小，直接回退图标）、WMA / APE / AMR。
 */

/* eslint-disable no-await-in-loop -- 本文件的读循环是「按 size 跳到下一个原子 / 块」的链式读：
   下一次读取的偏移取决于上一次读到的长度，天然无法并行，改成 Promise.all 会读错位置。 */
const fs = require('node:fs/promises');

/** 单个标签区最多读这么多（ID3v2 里塞整本画册的样本确实存在） */
const MAX_TAG_BYTES = 24 * 1024 * 1024;
/** 超过这个体积的封面一律不要：写进缩略图缓存只会把预算吃光 */
const MAX_COVER_BYTES = 12 * 1024 * 1024;

/** 打开文件并提供一个「按偏移读」的小封装；调用方必须 close() */
async function openReader(filePath) {
  const handle = await fs.open(filePath, 'r');
  const { size } = await handle.stat();
  return {
    size,
    /** 读 offset 起 length 字节；越界自动截断，返回可能短于 length */
    async read(offset, length) {
      if (offset < 0 || offset >= size || length <= 0) return Buffer.alloc(0);
      const len = Math.min(length, size - offset);
      const buf = Buffer.alloc(len);
      const { bytesRead } = await handle.read(buf, 0, len, offset);
      return buf.subarray(0, bytesRead);
    },
    close: () => handle.close(),
  };
}

/** ID3v2 的 syncsafe 整数：每字节只用低 7 位 */
function syncSafeAt(buf, offset) {
  if (offset + 4 > buf.length) return 0;
  return (
    ((buf[offset] & 0x7f) << 21) |
    ((buf[offset + 1] & 0x7f) << 14) |
    ((buf[offset + 2] & 0x7f) << 7) |
    (buf[offset + 3] & 0x7f)
  );
}

/** 按 ID3 声明的编码解一段文本；结尾的 \0 一律去掉 */
function decodeText(buf, encoding) {
  let text;
  try {
    switch (encoding) {
      case 0:
        text = buf.toString('latin1');
        break;
      case 1: {
        // 带 BOM 的 UTF-16（LE / BE 都可能出现）
        if (buf.length >= 2 && buf[0] === 0xfe && buf[1] === 0xff) {
          text = Buffer.from(buf.subarray(2)).swap16().toString('utf16le');
        } else {
          const body =
            buf.length >= 2 && buf[0] === 0xff && buf[1] === 0xfe ? buf.subarray(2) : buf;
          text = body.toString('utf16le');
        }
        break;
      }
      case 2:
        text = Buffer.from(buf).swap16().toString('utf16le');
        break;
      default:
        text = buf.toString('utf8');
    }
  } catch {
    return '';
  }
  // 去掉 NUL（ID3 的定长字段常用 NUL 补齐）与首尾空白
  return (text ?? '').replaceAll(String.fromCharCode(0), '').trim();
}

/** 在 UTF-16 文本里跳过以 0x00 0x00 结尾的字段（APIC 的描述字段） */
function skipUtf16Field(buf, from) {
  let p = from;
  while (p + 1 < buf.length) {
    if (buf[p] === 0 && buf[p + 1] === 0) return p + 2;
    p += 2;
  }
  return buf.length;
}

/** ID3v2 里的 APIC（封面）帧 */
function parseApic(payload) {
  if (payload.length < 4) return undefined;
  const encoding = payload[0];
  const mimeEnd = payload.indexOf(0, 1);
  if (mimeEnd < 0 || mimeEnd > 64) return undefined;
  const mime = payload.toString('latin1', 1, mimeEnd) || 'image/jpeg';
  let p = mimeEnd + 1;
  p += 1; // 图片类型（front cover 等），不关心
  p = encoding === 1 || encoding === 2 ? skipUtf16Field(payload, p) : payload.indexOf(0, p) + 1;
  if (p <= 0 || p >= payload.length) return undefined;
  const data = payload.subarray(p);
  if (data.length === 0 || data.length > MAX_COVER_BYTES) return undefined;
  return { data, mime };
}

/** ID3v2 标签：顺带取 TLEN（毫秒），作为时长的第一候选 */
async function readId3v2(reader, tagOffset) {
  const header = await reader.read(tagOffset, 10);
  if (header.length < 10) return {};
  const major = header[3];
  const flags = header[5];
  const declared = syncSafeAt(header, 6);
  if (declared <= 0) return {};

  let body = await reader.read(tagOffset + 10, Math.min(declared, MAX_TAG_BYTES));
  // 标签级 unsynchronisation：0xFF 0x00 还原成 0xFF
  if (flags & 0x80) {
    const out = Buffer.alloc(body.length);
    let n = 0;
    for (let i = 0; i < body.length; i += 1) {
      out[n] = body[i];
      n += 1;
      if (body[i] === 0xff && body[i + 1] === 0x00) i += 1;
    }
    body = out.subarray(0, n);
  }

  let p = 0;
  // 扩展头：跳过
  if (flags & 0x40 && body.length > 4) {
    const extSize = major >= 4 ? syncSafeAt(body, 0) : body.readUInt32BE(0) + 4;
    p = Math.min(body.length, extSize);
  }

  const tags = {};
  while (p + 10 <= body.length) {
    const id = body.toString('latin1', p, p + 4);
    if (!/^[A-Z0-9]{4}$/.test(id)) break; // 进入 padding 区
    const size = major >= 4 ? syncSafeAt(body, p + 4) : body.readUInt32BE(p + 4);
    if (size <= 0 || p + 10 + size > body.length) break;
    const payload = body.subarray(p + 10, p + 10 + size);

    if (id === 'TIT2') tags.title = decodeText(payload.subarray(1), payload[0]);
    else if (id === 'TPE1') tags.artist = decodeText(payload.subarray(1), payload[0]);
    else if (id === 'TALB') tags.album = decodeText(payload.subarray(1), payload[0]);
    else if (id === 'TLEN')
      tags.duration = Number(decodeText(payload.subarray(1), payload[0])) / 1000;
    else if (id === 'APIC') tags.cover = parseApic(payload);

    p += 10 + size;
    if (tags.title && tags.artist && tags.album && tags.cover && tags.duration) break;
  }

  if (Number.isFinite(tags.duration) === false) delete tags.duration;
  return tags;
}

/** MPEG 音频帧头 → 码率 / 采样率 / 每帧样本数（只覆盖 layer III，够 mp3 用） */
const MPEG_BITRATES_V1_L3 = [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320];
const MPEG_BITRATES_V2_L3 = [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160];
const MPEG_SAMPLE_RATES = [44100, 48000, 32000];

/**
 * 从 ID3 之后找第一个 MPEG 帧，估算时长。
 *
 * 有 Xing/Info 头就按帧数算（VBR 也准）；没有就按首帧码率当 CBR 估（VBR 会略偏，
 * 但卡片上的时长只是提示，点开播放时以 `<audio>` 报的为准）。
 */
async function estimateMp3Duration(reader, audioOffset) {
  const window = await reader.read(audioOffset, 64 * 1024);
  if (window.length < 4) return undefined;

  let found = -1;
  for (let i = 0; i + 4 < window.length; i += 1) {
    if (window[i] !== 0xff || (window[i + 1] & 0xe0) !== 0xe0) continue;
    found = i;
    break;
  }
  if (found < 0) return undefined;

  const b1 = window[found + 1];
  const b2 = window[found + 2];
  const versionBits = (b1 >> 3) & 0x03; // 3=MPEG1, 2=MPEG2, 0=MPEG2.5
  const layerBits = (b1 >> 1) & 0x03; // 1=layer III
  if (layerBits !== 1) return undefined;

  const bitrateIndex = (b2 >> 4) & 0x0f;
  const rateIndex = (b2 >> 2) & 0x03;
  if (bitrateIndex === 0 || bitrateIndex === 15 || rateIndex === 3) return undefined;

  const isV1 = versionBits === 3;
  const bitrate = (isV1 ? MPEG_BITRATES_V1_L3 : MPEG_BITRATES_V2_L3)[bitrateIndex] * 1000;
  const sampleRate = MPEG_SAMPLE_RATES[rateIndex] / (isV1 ? 1 : versionBits === 2 ? 2 : 4);
  if (!bitrate || !sampleRate) return undefined;

  // Xing / Info 头：位于首帧的 side info 之后，用关键字定位比算偏移更省事
  const side = window.subarray(found, Math.min(window.length, found + 512)).toString('latin1');
  const xingAt = side.indexOf('Xing');
  const infoAt = side.indexOf('Info');
  const tagAt = xingAt >= 0 ? xingAt : infoAt;
  if (tagAt >= 0) {
    const flagsAt = found + tagAt + 4;
    const flags = window.readUInt32BE(flagsAt);
    if (flags & 0x01) {
      const frames = window.readUInt32BE(flagsAt + 4);
      const samplesPerFrame = isV1 ? 1152 : 576;
      const duration = (frames * samplesPerFrame) / sampleRate;
      if (Number.isFinite(duration) && duration > 0) return duration;
    }
  }

  const audioBytes = reader.size - audioOffset;
  const duration = (audioBytes * 8) / bitrate;
  return Number.isFinite(duration) && duration > 0 ? duration : undefined;
}

/** MP4 家族：在 ilst 里找 ©nam / ©ART / ©alb / covr，顺带从 mvhd 取时长 */
async function readMp4(reader) {
  const tags = {};
  const DATA_ATOMS = { '©nam': 'title', '©ART': 'artist', '©alb': 'album' };

  const readData = async (start, end) => {
    // 一个 ilst 条目里只有一个 data 子原子：version/flags(4) type(4) locale(4) payload
    const head = await reader.read(start, 16);
    if (head.length < 16 || head.toString('latin1', 4, 8) !== 'data') return undefined;
    const size = head.readUInt32BE(0);
    const type = head.readUInt32BE(8) & 0xffffff;
    const payload = await reader.read(start + 16, Math.max(0, Math.min(size, end - start) - 16));
    if (payload.length === 0) return undefined;
    if (type === 13) return { data: payload, mime: 'image/jpeg' };
    if (type === 14) return { data: payload, mime: 'image/png' };
    return decodeText(payload, type === 2 ? 1 : 3);
  };

  const walk = async (start, end, depth) => {
    let offset = start;
    while (offset + 8 <= end && depth < 12) {
      const head = await reader.read(offset, 16);
      if (head.length < 8) return;
      let size = head.readUInt32BE(0);
      const type = head.toString('latin1', 4, 8);
      let headerSize = 8;
      if (size === 1) {
        if (head.length < 16) return;
        size = Number(head.readBigUInt64BE(8));
        headerSize = 16;
      } else if (size === 0) {
        size = end - offset;
      }
      if (size < headerSize) return;
      const bodyStart = offset + headerSize;
      const bodyEnd = Math.min(offset + size, end);

      if (
        type === 'moov' ||
        type === 'udta' ||
        type === 'ilst' ||
        type === 'trak' ||
        type === 'mdia'
      ) {
        await walk(bodyStart, bodyEnd, depth + 1);
      } else if (type === 'meta') {
        await walk(bodyStart + 4, bodyEnd, depth + 1); // meta 是 full box，先跳 4 字节
      } else if (type === 'mvhd') {
        const body = await reader.read(bodyStart, 32);
        if (body.length >= 20) {
          const version = body[0];
          const timescale = version === 1 ? body.readUInt32BE(20) : body.readUInt32BE(12);
          const duration = version === 1 ? Number(body.readBigUInt64BE(24)) : body.readUInt32BE(16);
          if (timescale > 0 && duration > 0) tags.duration = duration / timescale;
        }
      } else if (DATA_ATOMS[type]) {
        const value = await readData(bodyStart, bodyEnd);
        if (typeof value === 'string' && value) tags[DATA_ATOMS[type]] = value;
      } else if (type === 'covr') {
        const value = await readData(bodyStart, bodyEnd);
        if (value && typeof value === 'object' && value.data.length <= MAX_COVER_BYTES) {
          tags.cover = value;
        }
      }
      offset += size;
    }
  };

  await walk(0, reader.size, 0);
  return tags;
}

/** FLAC 的 Vorbis comment：长度都是小端 */
function parseVorbisComment(buf) {
  const tags = {};
  try {
    let p = 0;
    const vendorLength = buf.readUInt32LE(p);
    p += 4 + vendorLength;
    const count = buf.readUInt32LE(p);
    p += 4;
    for (let i = 0; i < count && p + 4 <= buf.length; i += 1) {
      const length = buf.readUInt32LE(p);
      p += 4;
      if (length <= 0 || p + length > buf.length) break;
      const entry = buf.toString('utf8', p, p + length);
      p += length;
      const eq = entry.indexOf('=');
      if (eq <= 0) continue;
      const key = entry.slice(0, eq).toUpperCase();
      const value = entry.slice(eq + 1).trim();
      if (!value) continue;
      if (key === 'TITLE') tags.title = value;
      else if (key === 'ARTIST') tags.artist = value;
      else if (key === 'ALBUM') tags.album = value;
    }
  } catch {
    /* 结构异常就当没有标签 */
  }
  return tags;
}

/** FLAC 的 PICTURE 块 */
function parseFlacPicture(buf) {
  try {
    let p = 4; // 图片类型
    const mimeLength = buf.readUInt32BE(p);
    p += 4;
    const mime = buf.toString('latin1', p, p + mimeLength) || 'image/jpeg';
    p += mimeLength;
    const descLength = buf.readUInt32BE(p);
    p += 4 + descLength + 16; // 描述 + 宽高深色数
    const dataLength = buf.readUInt32BE(p);
    p += 4;
    if (dataLength <= 0 || dataLength > MAX_COVER_BYTES || p + dataLength > buf.length)
      return undefined;
    return { data: buf.subarray(p, p + dataLength), mime };
  } catch {
    return undefined;
  }
}

/** FLAC：STREAMINFO 里就有总采样数与采样率，时长是精确值 */
function flacStreamInfo(buf) {
  if (buf.length < 18) return undefined;
  const packed = buf.readBigUInt64BE(10);
  const sampleRate = Number(packed >> 44n);
  const totalSamples = Number(packed & 0xfffffffffn);
  if (!sampleRate || !totalSamples) return undefined;
  return totalSamples / sampleRate;
}

async function readFlac(reader) {
  const tags = {};
  let offset = 4; // 'fLaC'
  for (let guard = 0; guard < 64; guard += 1) {
    const head = await reader.read(offset, 4);
    if (head.length < 4) break;
    const last = (head[0] & 0x80) !== 0;
    const type = head[0] & 0x7f;
    const length = (head[1] << 16) | (head[2] << 8) | head[3];
    if (length <= 0) break;
    const body = await reader.read(offset + 4, Math.min(length, MAX_TAG_BYTES));
    if (type === 0 && body.length >= 18) tags.duration = flacStreamInfo(body);
    else if (type === 4) Object.assign(tags, parseVorbisComment(body));
    else if (type === 6) tags.cover = tags.cover ?? parseFlacPicture(body);
    offset += 4 + length;
    if (last) break;
  }
  return tags;
}

/** 读一个音频文件的标签。任何解析失败都退化成空对象 —— 取不到标签不该阻止文件被整理 */
async function readAudioTags(filePath) {
  let reader;
  try {
    reader = await openReader(filePath);
    if (reader.size < 12) return {};

    const head = await reader.read(0, 12);
    const magic = head.toString('latin1', 0, 4);

    if (magic === 'fLaC') return await readFlac(reader);
    // Ogg / Opus 需要重组 page 才能拿到 comment，收益太小：直接回退图标
    if (magic === 'OggS') return {};
    if (head[0] === 0x49 && head[1] === 0x44 && head[2] === 0x33) {
      const tags = await readId3v2(reader, 0);
      const tagSize = syncSafeAt(head, 6) + 10;
      if (!tags.duration) {
        const estimated = await estimateMp3Duration(reader, tagSize);
        if (estimated) tags.duration = estimated;
      }
      return tags;
    }
    if (head.toString('latin1', 4, 8) === 'ftyp') return await readMp4(reader);

    // 没有 ID3 的裸 MP3（老工具、录音笔常见）：只估算时长，标签交给上层回退
    if (head[0] === 0xff && (head[1] & 0xe0) === 0xe0) {
      const duration = await estimateMp3Duration(reader, 0);
      return duration ? { duration } : {};
    }

    // 裸 AAC / AMR / WMA / APE 等：没有通用标签结构，交给上层回退
    return {};
  } catch {
    return {};
  } finally {
    if (reader) await reader.close().catch(() => {});
  }
}

module.exports = { readAudioTags };
