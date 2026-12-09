/**
 * `pm://` 自定义协议：向渲染进程以「流」的方式提供原图与磁盘缩略图。
 *
 * ## 为什么需要它
 *
 * 把整张图片以 base64 塞给渲染进程，是这类照片应用最经典的 OOM 根因：
 * 一张 50MB 的 HEIC 转成 base64 后约 66MB，再乘以几十张预览就是几个 GB 的常驻内存。
 * 自定义协议让渲染进程只持有「地址」，由主进程按需读盘、按 Range 返回字节。
 *
 * ## 两条硬约束
 *
 * 1. `pm://file/<base64url>` 与 `pm://raw/<base64url>`（原始字节，供渲染层硬解 HEIC）
 *    每次请求都做会话白名单校验（`isPathAuthorized`），未授权返回 403。这是本协议最
 *    关键的一道闸门 —— 没有它，任意 base64 都能读到本机任意文件。图库里一张精心构造
 *    的 SVG 就有能力构造这种请求。
 * 2. 视频必须实现 HTTP Range（206 Partial Content），否则 `<video>` 无法
 *    seek、无法边下边播；整段读进内存会撑爆主进程。
 *
 * 协议本身不联网、不缓存到磁盘（缩略图缓存由 media-pipeline 负责）。
 */
const { protocol } = require('electron');
const fs = require('fs');
const { Readable } = require('stream');
const { promisify } = require('util');
const path = require('path');

const readFile = promisify(fs.readFile);
const stat = promisify(fs.stat);

/** 必须在 app ready 之前调用一次：注册协议的特权标记（standard / secure / stream） */
function registerPmScheme() {
  protocol.registerSchemesAsPrivileged([
    {
      scheme: 'pm',
      privileges: {
        standard: true,
        secure: true,
        supportFetchAPI: true,
        corsEnabled: true,
        bypassCSP: true,
        stream: true,
      },
    },
  ]);
}

/**
 * @param {object} deps
 * @param {object} deps.logger
 * @param {() => string} deps.getThumbDir 缩略图缓存目录
 * @param {(key: string) => void} deps.noteThumbAccess 记录一次缩略图访问（LRU 排序依据）
 * @param {() => string} deps.getFaceDir 人像封面目录
 * @param {(p: string) => boolean} deps.isPathAuthorized
 * @param {(p: string) => boolean} deps.isHeicFile
 * @param {(p: string) => Promise<Buffer>} deps.readHeicAsJpeg
 * @param {(p: string) => Promise<Buffer>} deps.readLivpAsJpeg
 * @param {object} deps.livp .livp 包解析模块（见 ./livp.cjs）
 * @param {(p: string) => string} deps.mimeTypeFor
 */
function createPmProtocol({
  logger,
  getThumbDir,
  noteThumbAccess,
  getFaceDir,
  isPathAuthorized,
  isHeicFile,
  readHeicAsJpeg,
  readLivpAsJpeg,
  livp,
  mimeTypeFor,
}) {
  /** 解析 `Range: bytes=...`；返回 null 表示没有区间，`{ invalid: true }` 表示不可满足 */
  function parseRange(rangeHeader, total) {
    if (!rangeHeader) return null;
    const match = /^bytes=(\d*)-(\d*)$/i.exec(rangeHeader.trim());
    if (!match) return null;
    let start = match[1] === '' ? null : Number(match[1]);
    let end = match[2] === '' ? null : Number(match[2]);
    if (start === null && end === null) return { invalid: true };
    if (start === null) {
      // 后缀区间：最后 N 字节
      const suffix = Math.min(end, total);
      start = total - suffix;
      end = total - 1;
    } else if (end === null || end >= total) {
      end = total - 1;
    }
    if (start > end || start >= total || start < 0) return { invalid: true };
    return { start, end };
  }

  function rangeNotSatisfiable(total) {
    return new Response('Range Not Satisfiable', {
      status: 416,
      headers: { 'Content-Range': `bytes */${total}` },
    });
  }

  /**
   * 以「流」的方式返回磁盘文件（或其中一段），并实现 HTTP Range 语义。
   * <video> 依赖 206 Partial Content 才能拖动进度条 / 边下边播，
   * 直接把整个视频读进内存既无法 seek，也会让大文件撑爆主进程。
   *
   * `baseOffset` / `total` 用于 `.livp` 这类「字节在容器里、但逻辑上是一个文件」的场景：
   * 只映射偏移，不做任何复制。
   */
  async function streamFileResponse(request, filePath, options = {}) {
    const { baseOffset = 0, total: explicitTotal, contentType } = options;
    const total = explicitTotal === undefined ? (await stat(filePath)).size : explicitTotal;
    const baseHeaders = {
      'Content-Type': contentType || mimeTypeFor(filePath),
      'Cache-Control': 'max-age=3600',
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Expose-Headers': 'Content-Range, Content-Length, Accept-Ranges',
      'Accept-Ranges': 'bytes',
    };

    const range = parseRange(request.headers.get('range'), total);
    if (range && range.invalid) return rangeNotSatisfiable(total);
    if (range) {
      const stream = fs.createReadStream(filePath, {
        start: baseOffset + range.start,
        end: baseOffset + range.end,
      });
      return new Response(Readable.toWeb(stream), {
        status: 206,
        headers: {
          ...baseHeaders,
          'Content-Range': `bytes ${range.start}-${range.end}/${total}`,
          'Content-Length': String(range.end - range.start + 1),
        },
      });
    }

    const stream = fs.createReadStream(filePath, {
      start: baseOffset,
      end: baseOffset + total - 1,
    });
    return new Response(Readable.toWeb(stream), {
      status: 200,
      headers: { ...baseHeaders, 'Content-Length': String(total) },
    });
  }

  /** 内存里的一段字节同样要支持 Range（.livp 内条目被压缩时走这条兜底） */
  function bufferResponse(request, buffer, contentType) {
    const total = buffer.length;
    const baseHeaders = {
      'Content-Type': contentType,
      'Cache-Control': 'max-age=3600',
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Expose-Headers': 'Content-Range, Content-Length, Accept-Ranges',
      'Accept-Ranges': 'bytes',
    };
    const range = parseRange(request.headers.get('range'), total);
    if (range && range.invalid) return rangeNotSatisfiable(total);
    if (range) {
      return new Response(buffer.subarray(range.start, range.end + 1), {
        status: 206,
        headers: {
          ...baseHeaders,
          'Content-Range': `bytes ${range.start}-${range.end}/${total}`,
          'Content-Length': String(range.end - range.start + 1),
        },
      });
    }
    return new Response(buffer, {
      status: 200,
      headers: { ...baseHeaders, 'Content-Length': String(total) },
    });
  }

  /** 在 app ready 之后注册 handler。缩略图按文件名取（basename 归一化，避免路径穿越） */
  function register() {
    protocol.handle('pm', async (request) => {
      try {
        const url = new URL(request.url);
        const segments = url.pathname.split('/').filter(Boolean).map(decodeURIComponent);
        const [kind, payload] = segments;

        if (kind === 'thumb' && payload) {
          const filePath = path.join(getThumbDir(), path.basename(payload));
          // 记住这次访问：macOS 的 atime 默认不更新，不能拿它当 LRU 依据
          noteThumbAccess?.(path.basename(payload, '.jpg'));
          const data = await readFile(filePath);
          return new Response(data, {
            headers: {
              'Content-Type': 'image/jpeg',
              'Cache-Control': 'max-age=31536000, immutable',
              'Access-Control-Allow-Origin': '*',
            },
          });
        }

        // 人像封面是主进程裁好的小方图，内容由本机生成，不含用户路径
        if (kind === 'face' && payload) {
          const filePath = path.join(getFaceDir(), path.basename(payload));
          const data = await readFile(filePath);
          return new Response(data, {
            headers: {
              'Content-Type': 'image/jpeg',
              'Cache-Control': 'max-age=31536000, immutable',
              'Access-Control-Allow-Origin': '*',
            },
          });
        }

        if (kind === 'file' && payload) {
          const filePath = Buffer.from(payload, 'base64url').toString('utf8');

          // 白名单：只允许本次会话中用户主动打开过的图库范围内文件。
          // 这是本协议最关键的一道闸门 —— 没有它，任意 base64 都能读到本机任意文件。
          if (!isPathAuthorized(filePath)) {
            logger.warn('[pm] blocked unauthorized file request');
            return new Response('Forbidden', { status: 403 });
          }

          // HEIC 走转换缓存，避免每次打开大图都重新解码；
          // .livp 是压缩包，先取出包内主图再走同一条转码缓存
          if (isHeicFile(filePath)) {
            const jpeg = await readHeicAsJpeg(filePath);
            return new Response(jpeg, {
              headers: {
                'Content-Type': 'image/jpeg',
                'Cache-Control': 'max-age=3600',
                'Access-Control-Allow-Origin': '*',
              },
            });
          }
          if (livp.isLivpFile(filePath)) {
            const jpeg = await readLivpAsJpeg(filePath);
            return new Response(jpeg, {
              headers: {
                'Content-Type': 'image/jpeg',
                'Cache-Control': 'max-age=3600',
                'Access-Control-Allow-Origin': '*',
              },
            });
          }

          return await streamFileResponse(request, filePath);
        }

        // 原始字节（不做任何转码）：渲染层 WebCodecs 硬解 HEIC 时用它取原文件。
        // 与 file 走同一道授权闸门；以流返回，避免把几 MB 文件塞进 IPC / base64。
        // .livp 返回包内主图条目（而不是整包 ZIP），渲染层才能直接硬解。
        if (kind === 'raw' && payload) {
          const filePath = Buffer.from(payload, 'base64url').toString('utf8');
          if (!isPathAuthorized(filePath)) {
            logger.warn('[pm] blocked unauthorized raw request');
            return new Response('Forbidden', { status: 403 });
          }
          if (livp.isLivpFile(filePath)) {
            const extracted = await livp.readImageBuffer(filePath);
            if (!extracted) return new Response('Not Found', { status: 404 });
            return bufferResponse(request, extracted.buffer, extracted.entry.mimeType);
          }
          return await streamFileResponse(request, filePath);
        }

        // .livp 包内的实况视频：按条目偏移流式返回，支持 Range（拖动进度条 / 边下边播），
        // 不把包内视频解压到磁盘。授权与 file / raw 完全一致，仍以 .livp 路径为准。
        if (kind === 'livp-video' && payload) {
          const filePath = Buffer.from(payload, 'base64url').toString('utf8');
          if (!isPathAuthorized(filePath)) {
            logger.warn('[pm] blocked unauthorized livp video request');
            return new Response('Forbidden', { status: 403 });
          }
          if (!livp.isLivpFile(filePath)) return new Response('Not Found', { status: 404 });
          const entry = await livp.readVideoEntry(filePath);
          if (!entry) return new Response('Not Found', { status: 404 });
          if (entry.method === 0) {
            return await streamFileResponse(request, filePath, {
              baseOffset: entry.dataOffset,
              total: entry.size,
              contentType: entry.mimeType,
            });
          }
          const buffer = await livp.readEntryBuffer(filePath, entry, 0, entry.size - 1);
          return bufferResponse(request, buffer, entry.mimeType);
        }

        return new Response('Not Found', { status: 404 });
      } catch (error) {
        return new Response(String(error && error.message ? error.message : error), {
          status: 500,
        });
      }
    });
  }

  return { register, streamFileResponse };
}

module.exports = { registerPmScheme, createPmProtocol };
