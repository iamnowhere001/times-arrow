import React from 'react';
import { MediaFilter } from '@/types';
import { navItemActive } from '@/lib/filter/viewContext';
import {
  AudioIcon,
  HeartIcon,
  LivePhotoIcon,
  PhotosIcon,
  ScreenshotIcon,
  SelfieIcon,
  VideoIcon,
} from '../sidebarIcons';
import { GROUP_CARD, NavRow, SectionLabel, type SidebarNavItem } from './parts';

/**
 * 分组卡 · 照片：只看哪一类。
 *
 * 「图片」与「所有照片」几乎等价，不再单列；自拍 / 实况 / 截屏
 * 也是本地启发式分类，与全部 / 收藏 / 视频同属这一组，不再单设小标题。
 */
interface PhotoSectionProps {
  counts: {
    all: number;
    images: number;
    videos: number;
    audios: number;
    favorites: number;
    /** 本地媒体分类计数（启发式规则，见 mediaTypes.ts） */
    selfies: number;
    livePhotos: number;
    screenshots: number;
  };
  activeCategory: string;
  /** 当前媒体类型筛选：与分类共同决定哪一项处于选中态 */
  mediaFilter: MediaFilter;
  /** 位置生效时「所有照片」不再高亮（它此刻名不副实），见 viewContext.navItemActive */
  isLocationActive: boolean;
  /** 选择图库分类（分类 + 媒体类型同时落地，避免出现「收藏夹里的视频」这类组合） */
  onSelectNav: (category: string, filter: MediaFilter) => void;
}

const PhotoSection: React.FC<PhotoSectionProps> = ({
  counts,
  activeCategory,
  mediaFilter,
  isLocationActive,
  onSelectNav,
}) => {
  // 「照片」：六行回答「我现在要看哪一类照片」，媒体类型不另起小标题。
  const photoItems: SidebarNavItem[] = [
    {
      id: 'all',
      label: '所有照片',
      category: 'all',
      filter: 'all',
      count: counts.all,
      icon: <PhotosIcon />,
    },
    {
      id: 'favorites',
      label: '收藏夹',
      category: 'favorites',
      filter: 'all',
      count: counts.favorites,
      icon: <HeartIcon filled={activeCategory === 'favorites'} />,
    },
    {
      id: 'videos',
      label: '视频',
      category: 'all',
      filter: 'video',
      count: counts.videos,
      icon: <VideoIcon />,
    },
    {
      id: 'audios',
      label: '音频',
      category: 'all',
      filter: 'audio',
      count: counts.audios,
      icon: <AudioIcon />,
    },
    {
      id: 'selfies',
      label: '自拍',
      category: 'all',
      filter: 'selfie',
      count: counts.selfies,
      icon: <SelfieIcon />,
    },
    {
      id: 'livePhotos',
      label: '实况照片',
      category: 'all',
      filter: 'live',
      count: counts.livePhotos,
      icon: <LivePhotoIcon />,
    },
    {
      id: 'screenshots',
      label: '截屏',
      category: 'all',
      filter: 'screenshot',
      count: counts.screenshots,
      icon: <ScreenshotIcon />,
    },
  ];

  return (
    <section aria-label="照片" className={GROUP_CARD}>
      <SectionLabel title="按全部、收藏或媒体类型浏览照片">照片</SectionLabel>
      <ul className="space-y-0.5">
        {photoItems.map((item) => (
          <li key={item.id}>
            <NavRow
              icon={item.icon}
              label={item.label}
              count={item.count}
              active={navItemActive(item, activeCategory, mediaFilter, isLocationActive)}
              onClick={() => onSelectNav(item.category, item.filter)}
            />
          </li>
        ))}
      </ul>
    </section>
  );
};

export default React.memo(PhotoSection);
