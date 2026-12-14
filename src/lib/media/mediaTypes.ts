/**
 * 媒体类型：判定与智能分类。
 *
 * ## 判定（扩展名表）
 * `IMAGE_EXTENSIONS` / `VIDEO_EXTENSIONS` 必须与主进程 `electron/main/media-pipeline.cjs`
 * 里的同名表逐项相等，否则会出现「渲染层认为可导入、主进程扫描时却过滤掉」这类割裂。
 * 这条不再是注释里的君子协定：`tests/unit/mediaExtensionsParity.test.ts` 会直接比对两份源码。
 * 由 `isVideoName` / `isImageName` / `mediaKindOf` / `mediaMimeType` / `isVideoPhoto` 提供。
 *
 * ## 智能分类（仿 macOS「照片」：视频 / 自拍 / 实况照片 / 截屏）
 * 全部为**本地启发式**，不依赖任何网络或额外依赖：
 * - 截屏：文件名关键词，或「PNG + 无相机 EXIF + 精确命中常见屏幕分辨率」；
 * - 自拍：文件名关键词，或前置镜头型号（iPhone 等 EXIF 会写明 front camera）；
 * - 实况照片：同目录下存在主干名相同的图片 + 视频配对（iOS 的 HEIC + MOV）。
 *
 * 命中不了的条目只是「不归类」，不会影响导入、浏览与管理。
 */

import { MediaKind, Photo } from '@/types';
// 只依赖 pathUtils 与 types —— 刻意**不**从 '@/utils' 取（那是 barrel，
// 会与本文件形成循环：utils → mediaTypes → utils）
import { extOfName } from '@/lib/fs/pathUtils';

// ---------------------------------------------------------------------------
// 媒体类型判定（扩展名表与主进程 main.cjs 的 IMAGE_EXTENSIONS / VIDEO_EXTENSIONS 保持一致）
// ---------------------------------------------------------------------------

/** 图片扩展名（不含点） */
export const IMAGE_EXTENSIONS = new Set([
  'jpg',
  'jpeg',
  'png',
  'gif',
  'webp',
  'svg',
  'heic',
  'heif',
  'avif',
  'bmp',
  'tif',
  'tiff',
  // 实况照片包（HEIC/JPEG + MOV 的 ZIP），主图与实况视频由主进程按条目读取
  'livp',
]);

/** 视频扩展名（不含点） */
export const VIDEO_EXTENSIONS = new Set([
  'mp4',
  'm4v',
  'mov',
  'webm',
  'ogv',
  'ogg',
  'mkv',
  'avi',
  'wmv',
  'flv',
  '3gp',
  '3g2',
  'mpeg',
  'mpg',
  'm2ts',
  'mts',
  'ts',
  'asf',
  'rm',
  'rmvb',
  'vob',
  'f4v',
  'divx',
  'dv',
  'mxf',
]);

/** 视频扩展名 → MIME */
const VIDEO_MIME_BY_EXT: Record<string, string> = {
  mp4: 'video/mp4',
  m4v: 'video/x-m4v',
  mov: 'video/quicktime',
  webm: 'video/webm',
  ogv: 'video/ogg',
  ogg: 'video/ogg',
  mkv: 'video/x-matroska',
  avi: 'video/x-msvideo',
  wmv: 'video/x-ms-wmv',
  flv: 'video/x-flv',
  '3gp': 'video/3gpp',
  '3g2': 'video/3gpp2',
  mpeg: 'video/mpeg',
  mpg: 'video/mpeg',
  m2ts: 'video/mp2t',
  mts: 'video/mp2t',
  ts: 'video/mp2t',
  asf: 'video/x-ms-asf',
  vob: 'video/dvd',
  f4v: 'video/x-f4v',
  mxf: 'application/mxf',
};

/**
 * 音频扩展名（不含点）。
 *
 * 与视频同理，与主进程 `media-pipeline.cjs` 的 `AUDIO_EXTENSIONS` 逐项相等
 * （`tests/unit/mediaExtensionsParity.test.ts` 守）。
 * 其中 `aiff` / `aif` 是 macOS 录音与 GarageBand 的默认格式，**能进库但不能播**
 * —— 内置 ffmpeg 没有 AIFF 解封装器（实测 `DEMUXER_ERROR_COULD_NOT_OPEN`），
 * 因此界面要负责把它说明白，而不是给一个黑着的播放器。
 */
export const AUDIO_EXTENSIONS = new Set([
  'mp3',
  'm4a',
  'm4b',
  'aac',
  'wav',
  'flac',
  'aiff',
  'aif',
  'ogg',
  'oga',
  'opus',
  'wma',
  'ape',
  'amr',
  'mka',
]);

/** 音频扩展名 → MIME */
const AUDIO_MIME_BY_EXT: Record<string, string> = {
  mp3: 'audio/mpeg',
  m4a: 'audio/mp4',
  m4b: 'audio/mp4',
  aac: 'audio/aac',
  wav: 'audio/wav',
  flac: 'audio/flac',
  aiff: 'audio/aiff',
  aif: 'audio/aiff',
  ogg: 'audio/ogg',
  oga: 'audio/ogg',
  opus: 'audio/ogg',
  wma: 'audio/x-ms-wma',
  ape: 'audio/x-ape',
  amr: 'audio/amr',
  mka: 'audio/x-matroska',
};

export const isVideoName = (name: string): boolean => VIDEO_EXTENSIONS.has(extOfName(name));
export const isImageName = (name: string): boolean => IMAGE_EXTENSIONS.has(extOfName(name));
export const isAudioName = (name: string): boolean => AUDIO_EXTENSIONS.has(extOfName(name));

/**
 * HEIC / HEIF 判定。
 *
 * 与其他图片不同，这类文件不能直接交给 `<img>`：要么主进程转码（慢），
 * 要么渲染层走 WebCodecs 硬解（见 `src/lib/heic/`）。
 */
export const isHeicName = (name: string): boolean => {
  const ext = extOfName(name);
  return ext === 'heic' || ext === 'heif';
};

/**
 * `.livp` 实况照片包判定。
 *
 * 这类文件是一个 ZIP，内部同时装着主图与配套视频；它**不是** HEIC 文件本身，
 * 但主进程会按条目取出主图，因此渲染层的 HEIC 硬解链路同样适用于它。
 */
export const isLivpName = (name: string): boolean => extOfName(name) === 'livp';

/** 文件名 / 路径 → 媒体类型 */
export const mediaKindOf = (name: string): MediaKind => {
  if (isVideoName(name)) return 'video';
  if (isAudioName(name)) return 'audio';
  return 'image';
};

/** 文件名 → MIME（HEIC 统一按 JPEG 处理，因为主进程会转码后提供） */
export const mediaMimeType = (name: string): string => {
  const ext = extOfName(name);
  if (VIDEO_EXTENSIONS.has(ext)) return VIDEO_MIME_BY_EXT[ext] || 'video/mp4';
  if (AUDIO_EXTENSIONS.has(ext)) return AUDIO_MIME_BY_EXT[ext] || 'audio/mpeg';
  // .livp 由主进程取出包内主图并转成 JPEG，因此对外按 JPEG 提供
  if (ext === 'livp') return 'image/jpeg';
  if (ext === 'heic' || ext === 'heif') return 'image/jpeg';
  return `image/${ext || 'jpeg'}`;
};

/** 是否为视频条目（兼容旧数据：未写入 kind 时按扩展名推断） */
export const isVideoPhoto = (photo: Photo): boolean =>
  photo.kind ? photo.kind === 'video' : isVideoName(photo.name);

/** 是否为音频条目（兼容旧数据：未写入 kind 时按扩展名推断） */
export const isAudioPhoto = (photo: Photo): boolean =>
  photo.kind ? photo.kind === 'audio' : isAudioName(photo.name);

/**
 * 是否为图片条目。
 *
 * 加音频之前，很多地方用 `!isVideoPhoto(p)` 表达「这是图片」—— 那只对一分为二的世界成立。
 * 凡是要「只处理图片」的路径（AI 分析、人脸、重复检测的感知哈希、导出重编码、幻灯片），
 * 必须改用这个判定，否则音频会被当成图片送去解码。
 */
export const isImagePhoto = (photo: Photo): boolean =>
  photo.kind ? photo.kind === 'image' : isImageName(photo.name);

/**
 * 内置播放器对某个容器的**预期**能力。
 *
 * | 取值 | 含义 | 界面动作 |
 * | --- | --- | --- |
 * | `native` | 容器能解封装，常见编码能出画面 | 静默播放 |
 * | `uncertain` | 能解封装，但能否出画面取决于内部编码 | 一次性轻提示 |
 * | `unsupported` | 连解封装都没有 | 直接给外部播放器入口 |
 *
 * **口径来自实测**（Electron 45 / Chromium 156 / macOS arm64：同一批真实样本 + 数帧验证，
 * 升级 Electron 时复测结论一致；不是按「常见程度」猜的）：
 * - HEVC 的 `.mov` / `.mp4` **能播**（走 VideoToolbox 平台解码）；
 * - MKV（H.264）**能播** —— 早先把它判为「不确定」是误报；
 * - AVI / WMV / ASF 直接 `NotSupportedError`；
 * - mp4 家族 4K 与 HDR 未逐一实测，仍按 `native` 处理。
 *
 * 容器级判断**看不穿编码**：ProRes 的 `.mov` 属于 `native`，实际解码会失败
 * —— 这类「元数据到了但没有画面尺寸」由播放器的解码看门狗兜底
 * （`VideoPlayer` 的 `DECODER_PROBE_DELAY` 那一段），不靠扩展名猜。
 */
/** 播放预期的三档取值（视频与音频共用） */
export type PlaybackOutlook = 'native' | 'uncertain' | 'unsupported';

/**
 * 扩展名 → 可播放性预期。**单一数据源**：新增视频扩展名必须在这里登记，
 * `tests/unit/mediaTypes.test.ts` 会检查 `VIDEO_EXTENSIONS` 是否被完全覆盖。
 *
 * - `native`：解封装 + 常见编码都吃得住（mp4 / m4v / mov / mkv / webm / ogv / ogg）
 * - `uncertain`：能解封装，出不出画面看内部编码（3gp 家族、MPEG-1/2、TS 家族、f4v）
 * - `unsupported`：连解封装器都没有（avi / wmv / asf / flv / rm 家族 / vob / divx / dv / mxf）
 */
export const VIDEO_PLAYBACK_OUTLOOK: Record<string, PlaybackOutlook> = {
  // 解封装 + 常见编码
  mp4: 'native',
  m4v: 'native',
  mov: 'native',
  mkv: 'native',
  webm: 'native',
  ogv: 'native',
  ogg: 'native',
  // 能解封装，编码不一定
  '3gp': 'uncertain',
  '3g2': 'uncertain',
  mpeg: 'uncertain',
  mpg: 'uncertain',
  ts: 'uncertain',
  m2ts: 'uncertain',
  mts: 'uncertain',
  f4v: 'uncertain',
  // 没有解封装器
  avi: 'unsupported',
  wmv: 'unsupported',
  asf: 'unsupported',
  flv: 'unsupported',
  rm: 'unsupported',
  rmvb: 'unsupported',
  vob: 'unsupported',
  divx: 'unsupported',
  dv: 'unsupported',
  mxf: 'unsupported',
};

/**
 * 该视频在其容器层面的可播放性预期。
 *
 * 非视频一律返回 `native`（调用点不必先判类型）；**未登记**的视频容器返回 `uncertain`
 * —— 宁可给一次轻提示，也不要假装一个没实测过的容器一定能播。
 */
export const videoPlaybackOutlook = (name: string): PlaybackOutlook => {
  const known = VIDEO_PLAYBACK_OUTLOOK[extOfName(name)];
  if (known) return known;
  return isVideoName(name) ? 'uncertain' : 'native';
};

/** 该视频的容器是否「可播放性不确定」，用于提示用户可能需要外部播放器 */
export const isVideoPlaybackUncertain = (name: string): boolean =>
  isVideoName(name) && videoPlaybackOutlook(name) === 'uncertain';

/** 该视频的容器是否**确定**播不了（解封装器缺失），用于直接给外部播放器入口 */
export const isVideoPlaybackUnsupported = (name: string): boolean =>
  isVideoName(name) && videoPlaybackOutlook(name) === 'unsupported';

/**
 * 音频扩展名 → 可播放性预期。口径同样来自实测：
 *
 * - `native`：m4a(AAC) / mp3 / flac(24bit) / wav 都能播；
 * - `uncertain`：裸 AAC 流与 matroska 音频，取决于内部编码；
 * - `unsupported`：**aiff / aif**（内置 ffmpeg 没有 AIFF 解封装器，实测直接打不开）、
 *   wma / ape / amr —— 这类只做整理，播放交给系统播放器。
 */
export const AUDIO_PLAYBACK_OUTLOOK: Record<string, PlaybackOutlook> = {
  mp3: 'native',
  m4a: 'native',
  m4b: 'native',
  wav: 'native',
  flac: 'native',
  ogg: 'native',
  oga: 'native',
  opus: 'native',
  aac: 'uncertain',
  mka: 'uncertain',
  aiff: 'unsupported',
  aif: 'unsupported',
  wma: 'unsupported',
  ape: 'unsupported',
  amr: 'unsupported',
};

/** 该音频在其容器层面的可播放性预期（非音频返回 `native`，调用点不必先判类型） */
export const audioPlaybackOutlook = (name: string): PlaybackOutlook => {
  const known = AUDIO_PLAYBACK_OUTLOOK[extOfName(name)];
  if (known) return known;
  return isAudioName(name) ? 'uncertain' : 'native';
};

/** 该音频是否**确定**播不了（如 AIFF / WMA），界面要直接给外部播放器入口 */
export const isAudioPlaybackUnsupported = (name: string): boolean =>
  isAudioName(name) && audioPlaybackOutlook(name) === 'unsupported';

// ---------------------------------------------------------------------------
// 智能分类：视频 / 自拍 / 实况照片 / 截屏
// ---------------------------------------------------------------------------

/** 文件名中明确指代截屏的关键词（中英 + 常见截图工具） */
const SCREENSHOT_NAME = /(screenshot|screen[\s_-]?shot|snipaste|截屏|截图|屏幕快照)/i;
/** 文件名中明确指代自拍的关键词 */
const SELFIE_NAME = /(selfie|自拍)/i;
/** EXIF 镜头型号里指向前置摄像头的关键词 */
const FRONT_LENS = /(front|前置)/i;

/**
 * 常见屏幕分辨率（宽x高，横竖两种朝向都列出）。
 * 仅当「PNG + 无相机 EXIF + 精确命中」三条同时成立时才判定为截屏：
 * 单看文件名会漏掉 iOS 这类以 IMG_xxxx 命名的截屏，
 * 单看分辨率又会误伤恰好在同尺寸导出的图片，组合起来才足够可靠。
 */
const SCREEN_RESOLUTIONS = new Set<string>([
  // 手机
  '1080x1920',
  '1920x1080',
  '1170x2532',
  '2532x1170',
  '1179x2556',
  '2556x1179',
  '1284x2778',
  '2778x1284',
  '1290x2796',
  '2796x1290',
  '1440x2560',
  '2560x1440',
  '1440x3200',
  '3200x1440',
  '1242x2688',
  '2688x1242',
  '828x1792',
  '1792x828',
  // 平板
  '1536x2048',
  '2048x1536',
  '1668x2388',
  '2388x1668',
  '1620x2160',
  '2160x1620',
  '2048x2732',
  '2732x2048',
  // 桌面
  '2560x1600',
  '1600x2560',
  '2880x1800',
  '1800x2880',
  '3024x1964',
  '1964x3024',
  '3456x2234',
  '2234x3456',
  '3840x2160',
  '2160x3840',
  '5120x2880',
  '2880x5120',
]);

/** 去掉扩展名，只保留主干名 */
const stemOf = (name: string): string => {
  const dot = name.lastIndexOf('.');
  return dot > 0 ? name.slice(0, dot) : name;
};

/** 是否为截屏（仅图片） */
export const isScreenshotPhoto = (photo: Photo): boolean => {
  if (isVideoPhoto(photo)) return false;

  if (SCREENSHOT_NAME.test(stemOf(photo.name))) return true;

  // 次级判定：PNG + 无相机信息 + 精确屏幕分辨率
  if (extOfName(photo.name) !== 'png') return false;
  if (photo.exif?.make || photo.exif?.model) return false;
  const dim = photo.dimensions;
  if (!dim) return false;
  return SCREEN_RESOLUTIONS.has(`${dim.width}x${dim.height}`);
};

/** 是否为自拍（仅图片，尽力识别） */
export const isSelfiePhoto = (photo: Photo): boolean => {
  if (isVideoPhoto(photo)) return false;

  if (SELFIE_NAME.test(stemOf(photo.name))) return true;

  const lens = photo.exif?.lensModel;
  return !!lens && FRONT_LENS.test(lens);
};

/**
 * 配对键：目录 + 主干名（小写）。
 * iOS 实况照片即 `IMG_1234.HEIC` + `IMG_1234.MOV`，两者目录与主干名完全一致。
 */
const pairKeyOf = (photo: Photo): string | null => {
  const filePath = photo.path;
  if (!filePath) return null;

  const slash = Math.max(filePath.lastIndexOf('/'), filePath.lastIndexOf('\\'));
  const dir = slash > 0 ? filePath.slice(0, slash) : '';
  const fileName = slash >= 0 ? filePath.slice(slash + 1) : filePath;
  return `${dir}\u0000${stemOf(fileName).toLowerCase()}`;
};

/**
 * 实况照片配对结果。
 *
 * `pairedVideoIds` 是这次新增的关键：配对上的视频不再作为独立条目出现在图库里。
 * 之前只标记图片、视频照旧显示，结果同一张实况照片在图库和「视频」里各出现一次。
 */
export interface LivePairs {
  /** 标记为「实况照片」的图片 id */
  livePhotoIds: Set<string>;
  /** 图片 id → 配对视频 id（展开播放用） */
  videoOfImage: Map<string, string>;
  /** 已被图片吸收的视频 id（列表与计数里排除它们） */
  pairedVideoIds: Set<string>;
}

/**
 * 识别实况照片配对：同目录、同主干名的一张图片 + 一个视频；`.livp` 包直接算实况。
 *
 * 同名多图（`IMG_1.HEIC` + `IMG_1.JPG`）都算实况照片，共享同一个配对视频；
 * 同名多视频时只吸收第一个，其余仍作为普通视频保留 —— 宁可多留一条，
 * 也不要把用户真正拍的独立视频藏起来。
 */
export const buildLivePairs = (photos: Photo[]): LivePairs => {
  const videosByKey = new Map<string, Photo[]>();
  for (const photo of photos) {
    if (!isVideoPhoto(photo)) continue;
    const key = pairKeyOf(photo);
    if (!key) continue;
    const list = videosByKey.get(key);
    if (list) list.push(photo);
    else videosByKey.set(key, [photo]);
  }

  const livePhotoIds = new Set<string>();
  const videoOfImage = new Map<string, string>();
  const pairedVideoIds = new Set<string>();
  // `.livp` 本身就是实况照片包（主图 + 视频在同一个文件里），不依赖同目录配对。
  // 必须在下面的「没有配对视频就提前返回」之前标记，否则整批 .livp 会被漏掉。
  for (const photo of photos) {
    if (!isVideoPhoto(photo) && isLivpName(photo.name)) livePhotoIds.add(photo.id);
  }
  if (videosByKey.size === 0) return { livePhotoIds, videoOfImage, pairedVideoIds };

  for (const photo of photos) {
    if (isVideoPhoto(photo)) continue;
    const key = pairKeyOf(photo);
    if (!key) continue;
    const videos = videosByKey.get(key);
    if (!videos || videos.length === 0) continue;
    const video = videos[0];
    livePhotoIds.add(photo.id);
    videoOfImage.set(photo.id, video.id);
    pairedVideoIds.add(video.id);
  }

  return { livePhotoIds, videoOfImage, pairedVideoIds };
};
