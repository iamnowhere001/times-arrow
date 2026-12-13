import { describe, expect, it } from 'vitest';
import {
  LAST_LOCATION_MAX_AGE_MS,
  describeLastLocation,
  isLastLocationResumable,
  lastLocationToLocation,
  normalizeLastLocationSnapshot,
  toLastLocationSnapshot,
} from '@/lib/session/lastLocation';

/**
 * 「继续上次」的判定层。
 *
 * 这些用例守的是三条会伤人的边界：过期不能提示、来源不在不能提示、
 * 文件夹跑到来源外面时不能把视图指到一个空集合。
 */

const NOW = 1_800_000_000_000;
const SOURCE = '/Volumes/Photo/旅行';

describe('位置快照', () => {
  it('不在任何位置时不产生快照', () => {
    expect(toLastLocationSnapshot({ sourcePath: null, folderPath: null }, NOW)).toBeNull();
  });

  it('记下来源与文件夹，并带上时间', () => {
    expect(
      toLastLocationSnapshot({ sourcePath: SOURCE, folderPath: `${SOURCE}/2024-06` }, NOW)
    ).toEqual({ sourcePath: SOURCE, folderPath: `${SOURCE}/2024-06`, savedAt: NOW });
  });

  it('读配置时丢掉结构不全的值', () => {
    expect(normalizeLastLocationSnapshot(null)).toBeNull();
    expect(normalizeLastLocationSnapshot({})).toBeNull();
    expect(normalizeLastLocationSnapshot({ sourcePath: SOURCE })).toBeNull();
    expect(normalizeLastLocationSnapshot({ sourcePath: SOURCE, savedAt: 'yesterday' })).toBeNull();
    expect(normalizeLastLocationSnapshot({ sourcePath: '', savedAt: NOW })).toBeNull();
  });

  it('文件夹越出来源时收回来源本身，而不是作废整条记录', () => {
    const snapshot = normalizeLastLocationSnapshot({
      sourcePath: SOURCE,
      folderPath: '/elsewhere/2020',
      savedAt: NOW,
    });
    expect(snapshot).toEqual({ sourcePath: SOURCE, folderPath: null, savedAt: NOW });
  });

  it('快照能还原成可用的位置', () => {
    const location = lastLocationToLocation({
      sourcePath: SOURCE,
      folderPath: `${SOURCE}/2024-06`,
      savedAt: NOW,
    });
    expect(location).toEqual({ sourcePath: SOURCE, folderPath: `${SOURCE}/2024-06` });
  });
});

describe('能不能续做', () => {
  const snapshot = { sourcePath: SOURCE, folderPath: `${SOURCE}/2024-06`, savedAt: NOW };

  it('来源还在且没过期', () => {
    expect(isLastLocationResumable(snapshot, [SOURCE], NOW + 1000)).toBe(true);
  });

  it('过期（30 天）不再提示', () => {
    expect(isLastLocationResumable(snapshot, [SOURCE], NOW + LAST_LOCATION_MAX_AGE_MS + 1)).toBe(
      false
    );
  });

  it('来源已被移除（或卷没插）不提示', () => {
    expect(isLastLocationResumable(snapshot, ['/Volumes/Other'], NOW)).toBe(false);
  });

  it('没有快照就是不能续做', () => {
    expect(isLastLocationResumable(null, [SOURCE], NOW)).toBe(false);
  });
});

describe('文案', () => {
  it('来源根只写来源名', () => {
    expect(describeLastLocation({ sourcePath: SOURCE, folderPath: null, savedAt: NOW })).toBe(
      '旅行'
    );
  });

  it('子文件夹写成「来源 / 末两段」', () => {
    expect(
      describeLastLocation({
        sourcePath: SOURCE,
        folderPath: `${SOURCE}/2024/2024-06-杭州`,
        savedAt: NOW,
      })
    ).toBe('旅行 / 2024/2024-06-杭州');
  });

  it('文件夹等于来源时退回来源名', () => {
    expect(describeLastLocation({ sourcePath: SOURCE, folderPath: SOURCE, savedAt: NOW })).toBe(
      '旅行'
    );
  });
});
