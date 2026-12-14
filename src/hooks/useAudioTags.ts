import { useEffect, useState } from 'react';
import { Photo } from '@/types';
import { assetKeyOf } from '@/lib/media/photoIdentity';
import { createLruCache } from '@/lib/cache/cacheManager';

/**
 * 音频标签（曲名 / 艺术家 / 专辑 / 时长）。
 *
 * 为什么不在导入时就批量读：标签解析要打开文件、跳读几百 KB，一个几千首的曲库
 * 会在导入时多花几十秒，而用户当次很可能只点开其中一首。这里改成「用到才读」，
 * 结果留在会话内缓存里（键走内容指纹，改名 / 移动仍然命中）。
 *
 * 封面**不走这里**：它和图片缩略图共用磁盘缓存与淘汰预算，见主进程 `ensureThumbnail`
 * 的音频分支。把几 MB 的封面塞进 IPC 只为了画一个播放器角落，不划算。
 */
export interface AudioTags {
  duration: number | null;
  title: string | null;
  artist: string | null;
  album: string | null;
}

export type AudioTagsStatus = 'loading' | 'ready' | 'error';

/**
 * 会话内缓存：键是内容指纹，值是一次解析的结果。
 * 走统一的 LRU（AGENTS §4.6：进程内缓存只有一份淘汰实现），上限只防极端情况 ——
 * 几千首都被点开过时，最早的那条自然被淘汰，下次点开重新读一次标签即可。
 */
const cache = createLruCache<string, AudioTags>('audioTags', 600, 'volatile');

export function useAudioTags(
  photo: Photo | undefined,
  enabled = true
): { tags: AudioTags | null; status: AudioTagsStatus } {
  // DetailsPane 在空选中态也会跑到这里（hook 之后才早退），此时不能解引用 photo。
  const key = photo ? assetKeyOf(photo) : '';
  const path = photo?.path;
  const hasPhoto = Boolean(photo);
  const [tags, setTags] = useState<AudioTags | null>(() => (key ? (cache.get(key) ?? null) : null));
  const [status, setStatus] = useState<AudioTagsStatus>(() =>
    key ? (cache.has(key) ? 'ready' : enabled ? 'loading' : 'error') : 'error'
  );

  useEffect(() => {
    // 非音频条目不该发这次 IPC（主进程会直接回「不是音频文件」）；
    // 空选中态同样不读标签，并清掉上一条照片留下的状态。
    if (!enabled || !hasPhoto) {
      setTags(null);
      setStatus('error');
      return;
    }
    const cached = cache.get(key);
    if (cached) {
      setTags(cached);
      setStatus('ready');
      return;
    }
    if (!path || !window.electronAPI?.audioTags) {
      setStatus('error');
      return;
    }

    let cancelled = false;
    setStatus('loading');
    void window.electronAPI.audioTags(path).then((result) => {
      if (cancelled) return;
      if (!result.ok) {
        setStatus('error');
        return;
      }
      const next: AudioTags = {
        duration: result.data.duration,
        title: result.data.title,
        artist: result.data.artist,
        album: result.data.album,
      };
      cache.set(key, next);
      setTags(next);
      setStatus('ready');
    });
    return () => {
      cancelled = true;
    };
  }, [enabled, hasPhoto, key, path]);

  return { tags, status };
}
