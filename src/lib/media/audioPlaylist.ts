/**
 * 音频播放列表：同文件夹内的音频按文件名顺序排列。
 *
 * 只收同一目录下的音频，不跨文件夹拼接 —— 用户在听一张专辑时，
 * 下一个文件夹很可能是另一张专辑或完全无关的录音。
 */

import type { Photo } from '@/types';
import { isAudioPhoto } from './mediaTypes';

const dirOfPath = (filePath: string): string => {
  const slash = Math.max(filePath.lastIndexOf('/'), filePath.lastIndexOf('\\'));
  return slash > 0 ? filePath.slice(0, slash) : '';
};

const compareByName = (a: Photo, b: Photo): number =>
  a.name.localeCompare(b.name, 'zh-Hans-CN', { numeric: true, sensitivity: 'base' });

export function buildAudioPlaylist(photos: readonly Photo[], current: Photo): Photo[] {
  if (!isAudioPhoto(current)) return [];
  if (!current.path) return [current];
  const dir = dirOfPath(current.path);
  if (!dir) return [current];

  const playlist = photos.filter(
    (photo) => isAudioPhoto(photo) && photo.path && dirOfPath(photo.path) === dir
  );
  if (!playlist.some((photo) => photo.id === current.id)) playlist.push(current);
  return playlist.sort(compareByName);
}

/** 当前曲目在列表里的下标；不在列表时返回 -1 */
export function audioTrackIndex(playlist: readonly Photo[], current: Photo): number {
  return playlist.findIndex((photo) => photo.id === current.id);
}

/** 上一首 / 下一首：不循环时到边界返回 null（由播放器决定是否停住） */
export function adjacentAudioTrack(
  playlist: readonly Photo[],
  current: Photo,
  direction: -1 | 1
): Photo | null {
  if (playlist.length === 0) return null;
  const index = audioTrackIndex(playlist, current);
  if (index < 0) return null;
  const next = index + direction;
  if (next < 0 || next >= playlist.length) return null;
  return playlist[next];
}
