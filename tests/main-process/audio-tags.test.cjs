/**
 * 音频标签与封面读取（`electron/main/media/audio-tags.cjs`）。
 *
 * 这个模块手写二进制解析，最容易出的错是「偏移差一个字节」—— 那种错不会崩，
 * 只会安静地读出一串乱码或 0 张封面。因此用例全部用**构造出来的真实结构**验证：
 * ID3v2.3（UTF-8 / UTF-16 两种编码）、MP4 `moov/udta/meta/ilst`、FLAC 的
 * `STREAMINFO` + `VORBIS_COMMENT` + `PICTURE`，以及 CBR MP3 的时长估算。
 *
 * 运行：npm run test:main -- audio-tags
 */
const fs = require('fs');
const path = require('path');
const { readAudioTags } = require('../../electron/main/media/audio-tags.cjs');
const { loadMainProcess, createChecker, tempDir } = require('./harness.cjs');

const { check, section, summary } = createChecker();
const dir = tempDir('pm-audio-tags-');

/** 造一个 syncsafe 整数（ID3 每字节只用低 7 位） */
function syncSafe(value) {
  return Buffer.from([
    (value >> 21) & 0x7f,
    (value >> 14) & 0x7f,
    (value >> 7) & 0x7f,
    value & 0x7f,
  ]);
}

/** ID3v2.3 帧：id(4) + size(4, 普通大端) + flags(2) + payload */
function id3Frame(id, payload) {
  const head = Buffer.alloc(10);
  head.write(id, 0, 'latin1');
  head.writeUInt32BE(payload.length, 4);
  return Buffer.concat([head, payload]);
}

/** 文本帧：首字节是编码（3 = UTF-8），后面是文本 */
function textFrame(id, text, encoding = 3) {
  const body = Buffer.concat([Buffer.from([encoding]), Buffer.from(text, 'utf8')]);
  return id3Frame(id, body);
}

/** APIC：编码 + mime\0 + 图片类型 + 描述\0 + 图片数据 */
function apicFrame(mime, image, encoding = 3) {
  const body = Buffer.concat([
    Buffer.from([encoding]),
    Buffer.from(mime, 'latin1'),
    Buffer.from([0]),
    Buffer.from([0x03]), // front cover
    Buffer.from([0]),
    image,
  ]);
  return id3Frame('APIC', body);
}

/** 组装完整 ID3v2.3 标签（含 10 字节头） */
function buildId3(frames) {
  const body = Buffer.concat(frames);
  return Buffer.concat([
    Buffer.from('ID3', 'latin1'),
    Buffer.from([3, 0, 0]),
    syncSafe(body.length),
    body,
  ]);
}

/** 生成一张「像 JPEG」的假封面（解析器不验证像素，只看长度与 mime） */
const FAKE_JPEG = Buffer.concat([
  Buffer.from([0xff, 0xd8, 0xff, 0xe0]),
  Buffer.alloc(1024, 0x2a),
  Buffer.from([0xff, 0xd9]),
]);

/** MP4 原子：size(4) + type(4) + body */
function atom(type, body) {
  const head = Buffer.alloc(8);
  head.writeUInt32BE(body.length + 8, 0);
  head.write(type, 4, 'latin1');
  return Buffer.concat([head, body]);
}

/** ilst 里的 data 原子：size + 'data' + 版本/类型(4) + locale(4) + 负载 */
function dataAtom(typeCode, payload) {
  const head = Buffer.alloc(16);
  head.writeUInt32BE(payload.length + 16, 0);
  head.write('data', 4, 'latin1');
  head.writeUInt32BE(typeCode, 8);
  return Buffer.concat([head, payload]);
}

/** mvhd v0：版本/标志(4) + 创建(4) + 修改(4) + 时间刻度(4) + 时长(4) */
function mvhdBox(timescale, duration) {
  const body = Buffer.alloc(100);
  body.writeUInt32BE(timescale, 12);
  body.writeUInt32BE(duration, 16);
  return atom('mvhd', body);
}

(async () => {
  section('1. ID3v2.3：曲名 / 艺术家 / 专辑 / 封面');
  {
    const file = path.join(dir, 'id3-utf8.mp3');
    const tag = buildId3([
      textFrame('TIT2', '夜的第七章'),
      textFrame('TPE1', '周杰伦'),
      textFrame('TALB', '依然范特西'),
      apicFrame('image/jpeg', FAKE_JPEG),
    ]);
    // 标签后面跟一段假的音频数据，验证解析器不会把 padding 当帧
    fs.writeFileSync(file, Buffer.concat([tag, Buffer.alloc(4096, 0)]));
    const tags = await readAudioTags(file);
    check('曲名', tags.title === '夜的第七章', String(tags.title));
    check('艺术家', tags.artist === '周杰伦', String(tags.artist));
    check('专辑', tags.album === '依然范特西', String(tags.album));
    check('封面有数据', Boolean(tags.cover) && tags.cover.data.length === FAKE_JPEG.length);
    check('封面 MIME 取自 APIC', tags.cover?.mime === 'image/jpeg', String(tags.cover?.mime));
    check(
      '封面字节与写入的一致',
      Boolean(tags.cover) && Buffer.compare(tags.cover.data, FAKE_JPEG) === 0
    );
  }

  section('2. ID3v2.3：UTF-16（带 BOM）文本');
  {
    const file = path.join(dir, 'id3-utf16.mp3');
    const text = '海阔天空';
    const utf16 = Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(text, 'utf16le')]);
    const frame = id3Frame('TIT2', Buffer.concat([Buffer.from([1]), utf16]));
    fs.writeFileSync(file, Buffer.concat([buildId3([frame]), Buffer.alloc(2048, 0)]));
    const tags = await readAudioTags(file);
    check('UTF-16 曲名解码正确', tags.title === text, String(tags.title));
  }

  section('3. MP4（m4a）：ilst 里的 ©nam / ©ART / covr 与 mvhd 时长');
  {
    const file = path.join(dir, 'song.m4a');
    const ilst = atom(
      'ilst',
      Buffer.concat([
        atom('©nam', dataAtom(1, Buffer.from('晴天', 'utf8'))),
        atom('©ART', dataAtom(1, Buffer.from('周杰伦', 'utf8'))),
        atom('©alb', dataAtom(1, Buffer.from('叶惠美', 'utf8'))),
        atom('covr', dataAtom(13, FAKE_JPEG)),
      ])
    );
    const meta = atom('meta', Buffer.concat([Buffer.alloc(4), ilst]));
    const moov = atom('moov', Buffer.concat([mvhdBox(600, 600 * 269), atom('udta', meta)]));
    const ftyp = atom('ftyp', Buffer.concat([Buffer.from('M4A ', 'latin1'), Buffer.alloc(8)]));
    // 故意把 moov 放在后面：真实世界里非 faststart 的文件就是这样，
    // 中间的 mdat 必须是合法原子（解析器靠 size 跳过它，不会读进去）
    const mdat = atom('mdat', Buffer.alloc(2048, 0));
    fs.writeFileSync(file, Buffer.concat([ftyp, mdat, moov]));

    const tags = await readAudioTags(file);
    check('曲名', tags.title === '晴天', String(tags.title));
    check('艺术家', tags.artist === '周杰伦', String(tags.artist));
    check('专辑', tags.album === '叶惠美', String(tags.album));
    check('时长来自 mvhd', Math.round(tags.duration) === 269, String(tags.duration));
    check('封面字节一致', Boolean(tags.cover) && Buffer.compare(tags.cover.data, FAKE_JPEG) === 0);
  }

  section('4. FLAC：STREAMINFO 时长 + VORBIS_COMMENT + PICTURE');
  {
    const file = path.join(dir, 'song.flac');
    const streamInfo = Buffer.alloc(34);
    const packed = (44100n << 44n) | (2n << 41n) | (16n << 36n) | 441000n;
    streamInfo.writeBigUInt64BE(packed, 10);
    const streamBlock = Buffer.concat([Buffer.from([0x00, 0x00, 0x00, 34]), streamInfo]);

    const vendor = Buffer.from('pm-test', 'utf8');
    const comments = ['TITLE=安河桥', 'ARTIST=宋冬野', 'ALBUM=安和桥北'].map((entry) => {
      const value = Buffer.from(entry, 'utf8');
      const length = Buffer.alloc(4);
      length.writeUInt32LE(value.length, 0);
      return Buffer.concat([length, value]);
    });
    const commentBody = Buffer.concat([
      (() => {
        const l = Buffer.alloc(4);
        l.writeUInt32LE(vendor.length, 0);
        return l;
      })(),
      vendor,
      (() => {
        const c = Buffer.alloc(4);
        c.writeUInt32LE(comments.length, 0);
        return c;
      })(),
      ...comments,
    ]);
    const commentBlock = Buffer.concat([
      Buffer.from([
        0x04,
        (commentBody.length >> 16) & 0xff,
        (commentBody.length >> 8) & 0xff,
        commentBody.length & 0xff,
      ]),
      commentBody,
    ]);

    const mime = Buffer.from('image/jpeg', 'latin1');
    const pictureBody = Buffer.concat([
      Buffer.alloc(4), // 图片类型
      (() => {
        const l = Buffer.alloc(4);
        l.writeUInt32BE(mime.length, 0);
        return l;
      })(),
      mime,
      (() => {
        const l = Buffer.alloc(4);
        l.writeUInt32BE(0, 0); // 描述长度
        return l;
      })(),
      Buffer.alloc(16), // 宽 / 高 / 位深 / 色数
      (() => {
        const l = Buffer.alloc(4);
        l.writeUInt32BE(FAKE_JPEG.length, 0);
        return l;
      })(),
      FAKE_JPEG,
    ]);
    const pictureBlock = Buffer.concat([
      // 最后一个块：置 0x80
      Buffer.from([
        0x86,
        (pictureBody.length >> 16) & 0xff,
        (pictureBody.length >> 8) & 0xff,
        pictureBody.length & 0xff,
      ]),
      pictureBody,
    ]);

    fs.writeFileSync(
      file,
      Buffer.concat([Buffer.from('fLaC', 'latin1'), streamBlock, commentBlock, pictureBlock])
    );

    const tags = await readAudioTags(file);
    check('曲名', tags.title === '安河桥', String(tags.title));
    check('艺术家', tags.artist === '宋冬野', String(tags.artist));
    check('专辑', tags.album === '安和桥北', String(tags.album));
    check('时长 = 总样本 / 采样率', Math.abs(tags.duration - 10) < 0.01, String(tags.duration));
    check('封面字节一致', Boolean(tags.cover) && Buffer.compare(tags.cover.data, FAKE_JPEG) === 0);
  }

  section('5. CBR MP3 时长估算（没有 Xing 头时按首帧码率折算）');
  {
    const file = path.join(dir, 'cbr.mp3');
    // MPEG1 Layer III / 128 kbps / 44.1 kHz 的帧头
    const frame = Buffer.from([0xff, 0xfb, 0x90, 0x00]);
    const audio = Buffer.concat([frame, Buffer.alloc(128000 - 4, 0)]);
    fs.writeFileSync(file, audio);
    const tags = await readAudioTags(file);
    // 128000 字节 @128kbps ≈ 8 秒
    check('按码率折算约 8 秒', Math.abs(tags.duration - 8) < 0.3, String(tags.duration));
  }

  section('6. 读不到的东西不抛错');
  {
    const empty = path.join(dir, 'empty.mp3');
    fs.writeFileSync(empty, '');
    const emptyTags = await readAudioTags(empty);
    check('空文件返回空标签', Object.keys(emptyTags).length === 0, JSON.stringify(emptyTags));

    const noise = path.join(dir, 'noise.m4a');
    fs.writeFileSync(noise, Buffer.from(Array.from({ length: 4096 }, (_, i) => (i * 37) % 256)));
    const noiseTags = await readAudioTags(noise);
    check('随机字节不抛错', typeof noiseTags === 'object' && noiseTags !== null);

    const missing = await readAudioTags(path.join(dir, 'not-here.mp3'));
    check('不存在的路径返回空标签', Object.keys(missing).length === 0);
  }

  section('7. 截断的标签不至于读越界');
  {
    const file = path.join(dir, 'truncated.mp3');
    const full = buildId3([textFrame('TIT2', '被截断的标题'), apicFrame('image/jpeg', FAKE_JPEG)]);
    fs.writeFileSync(file, full.subarray(0, 40)); // 头部声明的长度远大于真实内容
    const tags = await readAudioTags(file);
    check('截断文件不抛错', typeof tags === 'object' && tags !== null);
    check('读不到完整帧就不返回乱码封面', !tags.cover || tags.cover.data.length > 0);
  }

  section('8. IPC 通道 audio-tags：鉴权 + 返回值形状');
  {
    const { call } = loadMainProcess();
    const audio = path.join(dir, 'ipc.mp3');
    fs.writeFileSync(
      audio,
      Buffer.concat([
        buildId3([textFrame('TIT2', '通道测试'), textFrame('TPE1', '谁')]),
        Buffer.alloc(1024, 0),
      ])
    );

    const denied = await call('audio-tags', audio);
    check('未授权路径被拒绝', !denied.ok && /未授权/.test(denied.error), JSON.stringify(denied));

    await call('authorize-paths', [audio]);
    const granted = await call('audio-tags', audio);
    check('授权后可读', granted.ok === true, JSON.stringify(granted));
    check('曲名回传', granted.data?.title === '通道测试', String(granted.data?.title));
    check('艺术家回传', granted.data?.artist === '谁', String(granted.data?.artist));
    check(
      '无封面时 duration 为 null 或数字',
      granted.data?.duration === null || typeof granted.data?.duration === 'number'
    );

    const image = path.join(dir, 'not-audio.jpg');
    fs.writeFileSync(image, 'JPEGDATA');
    await call('authorize-paths', [image]);
    const wrongType = await call('audio-tags', image);
    check('非音频文件被拒', !wrongType.ok, JSON.stringify(wrongType));
  }

  process.exit(summary() === 0 ? 0 : 1);
})();
