'use strict';

const path = require('path');

/**
 * 媒体类型表与 MIME 映射（主进程侧唯一来源）。
 *
 * 渲染层的同名表在 `src/lib/media/mediaTypes.ts`，两边的一致性与 MIME 键集合
 * 由 `tests/unit/mediaExtensionsParity.test.ts` 守着 —— 改这里也要同步改渲染层。
 * 表项带前导点（`.mp4`），渲染层不带。
 */

const AUDIO_EXTENSIONS = new Set([
  '.mp3',
  '.m4a',
  '.m4b',
  '.aac',
  '.wav',
  '.flac',
  '.aiff',
  '.aif',
  '.ogg',
  '.oga',
  '.opus',
  '.wma',
  '.ape',
  '.amr',
  '.mka',
]);

const IMAGE_EXTENSIONS = new Set([
  '.jpg',
  '.jpeg',
  '.png',
  '.gif',
  '.webp',
  '.svg',
  '.heic',
  '.heif',
  '.avif',
  '.bmp',
  '.tif',
  '.tiff',
  // 实况照片包（内部是 HEIC/JPEG + MOV），按图片入口导入，显示与播放见 livp.cjs
  '.livp',
]);

// 常见视频容器。Chromium 原生可解码的主要是 mp4/m4v/mov(H.264)/webm/ogv，
// 其余格式仍可导入与整理（重命名 / 删除 / 在访达中显示），能否播放取决于内置编解码器。
const VIDEO_EXTENSIONS = new Set([
  '.mp4',
  '.m4v',
  '.mov',
  '.webm',
  '.ogv',
  '.ogg',
  '.mkv',
  '.avi',
  '.wmv',
  '.flv',
  '.3gp',
  '.3g2',
  '.mpeg',
  '.mpg',
  '.m2ts',
  '.mts',
  '.ts',
  '.asf',
  '.rm',
  '.rmvb',
  '.vob',
  '.f4v',
  '.divx',
  '.dv',
  '.mxf',
]);

const VIDEO_MIME_TYPES = {
  '.mp4': 'video/mp4',
  '.m4v': 'video/x-m4v',
  '.mov': 'video/quicktime',
  '.webm': 'video/webm',
  '.ogv': 'video/ogg',
  '.ogg': 'video/ogg',
  '.mkv': 'video/x-matroska',
  '.avi': 'video/x-msvideo',
  '.wmv': 'video/x-ms-wmv',
  '.flv': 'video/x-flv',
  '.3gp': 'video/3gpp',
  '.3g2': 'video/3gpp2',
  '.mpeg': 'video/mpeg',
  '.mpg': 'video/mpeg',
  '.m2ts': 'video/mp2t',
  '.mts': 'video/mp2t',
  '.ts': 'video/mp2t',
  '.asf': 'video/x-ms-asf',
  '.vob': 'video/dvd',
  '.f4v': 'video/x-f4v',
  '.mxf': 'application/mxf',
};

const AUDIO_MIME_TYPES = {
  '.mp3': 'audio/mpeg',
  '.m4a': 'audio/mp4',
  '.m4b': 'audio/mp4',
  '.aac': 'audio/aac',
  '.wav': 'audio/wav',
  '.flac': 'audio/flac',
  '.aiff': 'audio/aiff',
  '.aif': 'audio/aiff',
  '.ogg': 'audio/ogg',
  '.oga': 'audio/ogg',
  '.opus': 'audio/ogg',
  '.wma': 'audio/x-ms-wma',
  '.ape': 'audio/x-ape',
  '.amr': 'audio/amr',
  '.mka': 'audio/x-matroska',
};

const isHeicFile = (filePath) => {
  const ext = path.extname(filePath).toLowerCase();
  return ext === '.heic' || ext === '.heif';
};

const isVideoFile = (filePath) => VIDEO_EXTENSIONS.has(path.extname(filePath).toLowerCase());
const isAudioFile = (filePath) => AUDIO_EXTENSIONS.has(path.extname(filePath).toLowerCase());
const isMediaFile = (filePath) => {
  const ext = path.extname(filePath).toLowerCase();
  return IMAGE_EXTENSIONS.has(ext) || VIDEO_EXTENSIONS.has(ext) || AUDIO_EXTENSIONS.has(ext);
};

const mimeTypeFor = (filePath) => {
  const ext = path.extname(filePath).toLowerCase();
  if (VIDEO_MIME_TYPES[ext]) return VIDEO_MIME_TYPES[ext];
  if (AUDIO_MIME_TYPES[ext]) return AUDIO_MIME_TYPES[ext];
  switch (ext) {
    case '.jpg':
    case '.jpeg':
      return 'image/jpeg';
    case '.png':
      return 'image/png';
    case '.gif':
      return 'image/gif';
    case '.webp':
      return 'image/webp';
    case '.svg':
      return 'image/svg+xml';
    case '.avif':
      return 'image/avif';
    case '.bmp':
      return 'image/bmp';
    case '.tif':
    case '.tiff':
      return 'image/tiff';
    case '.heic':
    case '.heif':
      return 'image/heic';
    // pm://file 对 .livp 会先取出包内主图并转成 JPEG，因此对外按 JPEG 提供
    case '.livp':
      return 'image/jpeg';
    default:
      return 'application/octet-stream';
  }
};

module.exports = {
  AUDIO_EXTENSIONS,
  IMAGE_EXTENSIONS,
  VIDEO_EXTENSIONS,
  VIDEO_MIME_TYPES,
  AUDIO_MIME_TYPES,
  isHeicFile,
  isVideoFile,
  isAudioFile,
  isMediaFile,
  mimeTypeFor,
};
