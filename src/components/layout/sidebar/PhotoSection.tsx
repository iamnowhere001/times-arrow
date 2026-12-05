import React, { useEffect, useState } from 'react';
import { MediaFilter } from '@/types';
import { navItemActive } from '@/lib/filter/viewContext';
import {
  HeartIcon,
  LivePhotoIcon,
  PhotosIcon,
  ScreenshotIcon,
  SelfieIcon,
  VideoIcon,
} from '../sidebarIcons';
import {
  DisclosureLabel,
  GROUP_CARD,
  GROUP_DIVIDER,
  NavRow,
  SectionLabel,
  type SidebarNavItem,
} from './parts';

/**
 * 分组卡 · 照片：只看哪一类。
 *
 * 「图片」与「所有照片」几乎等价，不再单列；智能分类（自拍 / 实况 / 截屏）
 * 是本地启发式，折进一行可展开的「智能分类」，不再与主入口抢四行。
 */
interface PhotoSectionProps {
  counts: {
    all: number;
    images: number;
    videos: number;
    favorites: number;
    /** 智能分类计数（本地启发式，见 mediaTypes.ts） */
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
  /** 智能分类默认收起：自拍 / 实况 / 截屏是本地启发式，不该常驻四行 */
  const [isSmartOpen, setIsSmartOpen] = useState(false);

  // 「照片」：三个入口回答「我现在要看哪一类照片」。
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
  ];

  const smartItems: SidebarNavItem[] = [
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

  const smartActive = smartItems.some((item) =>
    navItemActive(item, activeCategory, mediaFilter, isLocationActive)
  );
  const hasSmartItems = smartActive || smartItems.some((item) => item.count > 0);

  // 通过筛选面板选中某个智能分类时自动展开，避免「已经筛了却看不见」。
  // 用户仍可手动收起；只有 active 变化才会再次展开。
  useEffect(() => {
    if (smartActive) setIsSmartOpen(true);
  }, [smartActive]);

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

      {hasSmartItems && (
        <>
          <div aria-hidden="true" className={GROUP_DIVIDER} />
          <DisclosureLabel
            open={isSmartOpen}
            onToggle={() => setIsSmartOpen((prev) => !prev)}
            title="自拍 / 实况照片 / 截屏：本地启发式分类，点开查看"
            active={smartActive}
          >
            智能分类
          </DisclosureLabel>
          {isSmartOpen && (
            <ul className="space-y-0.5">
              {smartItems.map((item) => (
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
          )}
        </>
      )}
    </section>
  );
};

export default React.memo(PhotoSection);
