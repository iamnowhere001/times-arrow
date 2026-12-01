/**
 * HEIC 解码：容器解析（`heicContainer.ts`）之后，把 HEVC 码流交给 WebCodecs，
 * 由 macOS 的 VideoToolbox 硬解。
 *
 * ## 为什么不是 WASM
 *
 * 主进程的 heic-convert（libheif-js）是纯软件解码：一张 12MP 的 HEIC 要
 * 数百毫秒到数秒，而且跑在主进程里会卡住所有 IPC。VideoToolbox 解同一张
 * 12MP 网格图（48 个 512×512 分片）实测约 100ms，内嵌的 320×240 缩略图约 5ms。
 *
 * ## 分层
 *
 * - 本模块只负责「字节 → 画布」；
 * - 缓存（磁盘缩略图 / blob URL）与回退策略在 `heicThumbnail.ts`、`heicDisplay.ts`；
 * - 任何失败都抛错，由调用方回退到主进程转码 —— 不在这里悄悄返回空图。
 */

import { parseHeicContainer, type HeicContainer, type HeicItem } from './heicContainer';

export interface HeicDecodedImage {
  canvas: OffscreenCanvas | HTMLCanvasElement;
  width: number;
  height: number;
}

export interface HeicDecodeOptions {
  /** 输出最长边上限（像素）；省略表示原尺寸 */
  maxSize?: number;
  /**
   * 缩略图场景：优先解内嵌的 `thmb` 小图。
   * 它通常只有 320×240，解码成本是主图的百分之一。
   */
  preferThumbnail?: boolean;
  /** 解码超时（毫秒）；损坏文件不应让卡片永久转圈 */
  timeoutMs?: number;
}

type AnyCanvas = OffscreenCanvas | HTMLCanvasElement;
type AnyContext2D = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;

const DEFAULT_TIMEOUT_MS = 8000;

/** WebCodecs 是否可用；不可用时调用方应直接走主进程回退 */
export function isHeicDecodeSupported(): boolean {
  return typeof VideoDecoder !== 'undefined' && typeof EncodedVideoChunk !== 'undefined';
}

/** 画布编码为 JPEG：缩略图回写与整图预览共用同一套质量口径 */
export function canvasToJpegBlob(canvas: AnyCanvas, quality = 0.8): Promise<Blob> {
  if ('convertToBlob' in canvas) {
    return canvas.convertToBlob({ type: 'image/jpeg', quality });
  }
  return new Promise<Blob>((resolve, reject) => {
    canvas.toBlob(
      (blob) => {
        if (blob) resolve(blob);
        else reject(new Error('HEIC：JPEG 编码失败'));
      },
      'image/jpeg',
      quality
    );
  });
}

function withTimeout<T>(promise: Promise<T>, timeoutMs: number, message: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(message)), timeoutMs);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error: unknown) => {
        clearTimeout(timer);
        reject(error);
      }
    );
  });
}

function createCanvas(width: number, height: number): AnyCanvas {
  if (typeof OffscreenCanvas !== 'undefined') return new OffscreenCanvas(width, height);
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  return canvas;
}

function context2d(canvas: AnyCanvas): AnyContext2D {
  const context = (canvas as OffscreenCanvas).getContext('2d') as AnyContext2D | null;
  if (!context) throw new Error('HEIC：无法创建 2D 画布');
  return context;
}

function sameBytes(a: Uint8Array | null, b: Uint8Array | null): boolean {
  if (!a || !b) return a === b;
  if (a.byteLength !== b.byteLength) return false;
  for (let i = 0; i < a.byteLength; i += 1) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

interface FrameGroup {
  /** 顺序与入参 itemIds 一一对应 */
  frames: VideoFrame[];
  codedWidth: number;
  codedHeight: number;
}

/**
 * 用同一个 VideoDecoder 解一组共用参数集的分片。
 * HEIC 的每一个分片都是一个独立的 HEVC 关键帧，因此 timestamp 直接当序号用。
 */
async function decodeGroup(
  container: HeicContainer,
  itemIds: number[],
  timeoutMs: number
): Promise<FrameGroup> {
  const first = container.itemById(itemIds[0]);
  if (!first) throw new Error('HEIC：缺少分片数据');
  if (!first.hvcC || !first.codec) throw new Error('HEIC：缺少 hvcC 参数集');

  const config: VideoDecoderConfig = {
    codec: first.codec,
    description: first.hvcC,
    codedWidth: first.width ?? undefined,
    codedHeight: first.height ?? undefined,
    hardwareAcceleration: 'prefer-hardware',
  };
  const support = await VideoDecoder.isConfigSupported(config);
  if (!support.supported) throw new Error(`HEIC：当前环境不支持 ${first.codec}`);

  const frames: VideoFrame[] = [];
  let decodeError: Error | null = null;
  const decoder = new VideoDecoder({
    output: (frame) => frames.push(frame),
    error: (error) => {
      decodeError = error;
    },
  });

  try {
    decoder.configure(config);
    for (let index = 0; index < itemIds.length; index += 1) {
      const item = container.itemById(itemIds[index]);
      if (!item) throw new Error('HEIC：缺少分片数据');
      decoder.decode(
        new EncodedVideoChunk({
          type: 'key',
          timestamp: index,
          data: container.itemData(item),
        })
      );
    }
    await withTimeout(decoder.flush(), timeoutMs, 'HEIC：解码超时');
  } catch (error) {
    for (const frame of frames) frame.close();
    throw error;
  } finally {
    try {
      decoder.close();
    } catch {
      /* 已经关闭 */
    }
  }

  if (decodeError) {
    for (const frame of frames) frame.close();
    throw decodeError;
  }
  if (frames.length !== itemIds.length) {
    for (const frame of frames) frame.close();
    throw new Error(`HEIC：分片解码不完整（${frames.length}/${itemIds.length}）`);
  }
  frames.sort((a, b) => a.timestamp - b.timestamp);
  const firstFrame = frames[0];
  return { frames, codedWidth: firstFrame.codedWidth, codedHeight: firstFrame.codedHeight };
}

/** 分片参数集不一致时逐个解（极罕见，但不能因此整张图失败） */
async function decodeItems(
  container: HeicContainer,
  itemIds: number[],
  timeoutMs: number
): Promise<FrameGroup> {
  const firstHvcC = container.itemById(itemIds[0])?.hvcC ?? null;
  const uniform = itemIds.every((id) => sameBytes(container.itemById(id)?.hvcC ?? null, firstHvcC));
  if (uniform) return decodeGroup(container, itemIds, timeoutMs);

  const frames: VideoFrame[] = [];
  let codedWidth = 0;
  let codedHeight = 0;
  try {
    for (const id of itemIds) {
      const group = await decodeGroup(container, [id], timeoutMs);
      codedWidth = group.codedWidth;
      codedHeight = group.codedHeight;
      frames.push(...group.frames);
    }
  } catch (error) {
    for (const frame of frames) frame.close();
    throw error;
  }
  return { frames, codedWidth, codedHeight };
}

/**
 * 把源图按 irot / imir 摆正并缩放到画布。
 *
 * 变换顺序遵循规范：先镜像（imir），再旋转（irot）；canvas 的变换按调用顺序
 * 左乘，所以「先 rotate 后 scale」得到的矩阵正好是 R × M。
 * irot 的角度是逆时针，而 canvas 在 y 轴向下的坐标系里正角度是顺时针，因此取负。
 */
function renderToCanvas(
  sourceWidth: number,
  sourceHeight: number,
  rotation: number,
  mirror: number,
  maxSize: number | undefined,
  draw: (context: AnyContext2D, scale: number) => void
): HeicDecodedImage {
  const swap = rotation % 2 === 1;
  const orientedWidth = swap ? sourceHeight : sourceWidth;
  const orientedHeight = swap ? sourceWidth : sourceHeight;
  const scale = maxSize ? Math.min(1, maxSize / Math.max(orientedWidth, orientedHeight)) : 1;
  const width = Math.max(1, Math.round(orientedWidth * scale));
  const height = Math.max(1, Math.round(orientedHeight * scale));

  const canvas = createCanvas(width, height);
  const context = context2d(canvas);
  context.save();
  context.translate(width / 2, height / 2);
  if (rotation) context.rotate((-rotation * Math.PI) / 2);
  if (mirror === 0) context.scale(-1, 1);
  else if (mirror === 1) context.scale(1, -1);
  context.translate((-sourceWidth * scale) / 2, (-sourceHeight * scale) / 2);
  draw(context, scale);
  context.restore();

  return { canvas, width, height };
}

function displaySizeOf(item: HeicItem, fallbackWidth: number, fallbackHeight: number) {
  return {
    width: item.width ?? fallbackWidth,
    height: item.height ?? fallbackHeight,
  };
}

/**
 * 解码一张 HEIC：优先内嵌缩略图 → 网格分片 → 单张主图。
 * 返回一个已经摆正、可继续缩放或编码的 2D 画布。
 */
export async function decodeHeicImage(
  bytes: Uint8Array,
  options: HeicDecodeOptions = {}
): Promise<HeicDecodedImage> {
  if (!isHeicDecodeSupported()) throw new Error('HEIC：当前环境不支持 WebCodecs');

  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const container = parseHeicContainer(bytes);
  const maxSize = options.maxSize;

  // 1) 内嵌缩略图：尺寸够用就不解主图
  if (options.preferThumbnail && maxSize && container.thumbnail) {
    const thumbnail = container.thumbnail;
    const longEdge = Math.max(thumbnail.width ?? 0, thumbnail.height ?? 0);
    if (longEdge > 0 && longEdge >= maxSize * 0.8) {
      try {
        const group = await decodeItems(container, [thumbnail.id], timeoutMs);
        try {
          const frame = group.frames[0];
          if (!frame) throw new Error('HEIC：缩略图解码为空');
          const { width, height } = displaySizeOf(thumbnail, frame.codedWidth, frame.codedHeight);
          return renderToCanvas(
            width,
            height,
            thumbnail.rotation,
            thumbnail.mirror,
            maxSize,
            (context, scale) => {
              context.drawImage(frame, 0, 0, width * scale, height * scale);
            }
          );
        } finally {
          for (const frame of group.frames) frame.close();
        }
      } catch {
        // 缩略图坏了不影响主图：继续往下走
      }
    }
  }

  // 2) 网格分片（iPhone 12MP 常见 6×8 块）
  if (container.grid && container.grid.tileIds.length > 0) {
    const { tileIds, columns, outputWidth, outputHeight } = container.grid;
    const group = await decodeItems(container, tileIds, timeoutMs);
    try {
      return renderToCanvas(
        outputWidth,
        outputHeight,
        container.rotation,
        container.mirror,
        maxSize,
        (context, scale) => {
          for (let index = 0; index < group.frames.length; index += 1) {
            const frame = group.frames[index];
            if (!frame) continue;
            const tile = container.itemById(tileIds[index]);
            const tileWidth = tile?.width ?? frame.codedWidth;
            const tileHeight = tile?.height ?? frame.codedHeight;
            const column = index % columns;
            const row = Math.floor(index / columns);
            context.drawImage(
              frame,
              column * tileWidth * scale,
              row * tileHeight * scale,
              tileWidth * scale,
              tileHeight * scale
            );
          }
        }
      );
    } finally {
      for (const frame of group.frames) frame.close();
    }
  }

  // 3) 单张主图
  const primary = container.primary;
  const group = await decodeItems(container, [primary.id], timeoutMs);
  try {
    const frame = group.frames[0];
    if (!frame) throw new Error('HEIC：主图解码为空');
    const { width, height } = displaySizeOf(primary, group.codedWidth, group.codedHeight);
    return renderToCanvas(
      width,
      height,
      primary.rotation,
      primary.mirror,
      maxSize,
      (context, scale) => {
        context.drawImage(frame, 0, 0, width * scale, height * scale);
      }
    );
  } finally {
    for (const frame of group.frames) frame.close();
  }
}
