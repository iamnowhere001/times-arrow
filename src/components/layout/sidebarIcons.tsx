import Glyph from '@/components/common/Glyph';

/**
 * 左栏专用图标。
 *
 * 这些都只有 Sidebar 使用，所以不放进 `components/icons/`（那里只收「图形相同且被两处以上使用」的通用图标）。
 * 尺寸与线宽按所在行的密度写死：导航行 18 / 来源行 13 / 微标记 12–15；
 * 外壳（24 网格、currentColor 描边、圆头圆角）由 Glyph 提供。
 */

export const PhotosIcon = () => (
  <Glyph size={18} strokeWidth={1.7}>
    <rect x="3" y="3" width="18" height="18" rx="2" ry="2"></rect>
    <circle cx="8.5" cy="8.5" r="1.5"></circle>
    <polyline points="21 15 16 10 5 21"></polyline>
  </Glyph>
);

export const VideoIcon = () => (
  <Glyph size={18} strokeWidth={1.7}>
    <rect x="2" y="5" width="14" height="14" rx="2"></rect>
    <polygon points="16 10 22 7 22 17 16 14 16 10" fill="currentColor" stroke="none"></polygon>
  </Glyph>
);

/** 音频：一个音符（与「视频」那条胶片同尺寸、同线宽） */
export const AudioIcon = () => (
  <Glyph size={18} strokeWidth={1.7}>
    <path d="M9 18V5l9-2v13"></path>
    <circle cx="6.5" cy="18" r="2.5"></circle>
    <circle cx="15.5" cy="16" r="2.5"></circle>
  </Glyph>
);

/** 自拍：人像轮廓 */
export const SelfieIcon = () => (
  <Glyph size={18} strokeWidth={1.7}>
    <rect x="3" y="3" width="18" height="18" rx="3"></rect>
    <circle cx="12" cy="10" r="2.6"></circle>
    <path d="M7.4 18c.9-2 2.6-3.1 4.6-3.1s3.7 1.1 4.6 3.1"></path>
  </Glyph>
);

/** 实况照片：同心圆（与系统图标语义一致） */
export const LivePhotoIcon = () => (
  <Glyph size={18} strokeWidth={1.7}>
    <circle cx="12" cy="12" r="9"></circle>
    <circle cx="12" cy="12" r="5.4"></circle>
    <circle cx="12" cy="12" r="1.8" fill="currentColor" stroke="none"></circle>
  </Glyph>
);

/** 截屏：取景框内的相机 */
export const ScreenshotIcon = () => (
  <Glyph size={18} strokeWidth={1.7}>
    <path d="M3 8.5V6a3 3 0 0 1 3-3h2.5"></path>
    <path d="M15.5 3H18a3 3 0 0 1 3 3v2.5"></path>
    <path d="M21 15.5V18a3 3 0 0 1-3 3h-2.5"></path>
    <path d="M8.5 21H6a3 3 0 0 1-3-3v-2.5"></path>
    <rect x="8" y="9" width="8" height="6" rx="1.6"></rect>
  </Glyph>
);

export const HeartIcon = ({ filled }: { filled?: boolean }) => (
  <Glyph size={18} fill={filled ? 'currentColor' : 'none'}>
    <path d="M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 0 0-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 0 0 0-7.78z"></path>
  </Glyph>
);

/** 智能相簿：叠放的照片 */
export const AlbumIcon = () => (
  <Glyph size={18} strokeWidth={1.7}>
    <rect x="3" y="7" width="14" height="12" rx="2"></rect>
    <path d="M7 7V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2h-2"></path>
  </Glyph>
);

/** 时光画廊：时钟 + 胶片，表达「沿时间线回顾记忆」 */
export const TimelineIcon = () => (
  <Glyph size={18} strokeWidth={1.7}>
    <circle cx="12" cy="12" r="9"></circle>
    <polyline points="12 7 12 12 15.5 14"></polyline>
    <rect
      x="3.2"
      y="10.5"
      width="2.2"
      height="3"
      rx="0.6"
      fill="currentColor"
      stroke="none"
      opacity="0.55"
    ></rect>
    <rect
      x="18.6"
      y="10.5"
      width="2.2"
      height="3"
      rx="0.6"
      fill="currentColor"
      stroke="none"
      opacity="0.55"
    ></rect>
  </Glyph>
);

/** 人像：两个人物轮廓，表达「按人物聚照片」 */
export const PeopleIcon = () => (
  <Glyph size={18} strokeWidth={1.7}>
    <circle cx="9" cy="8" r="3.2"></circle>
    <path d="M3.5 19c.6-3.2 2.8-5 5.5-5s4.9 1.8 5.5 5"></path>
    <circle cx="17" cy="9" r="2.4"></circle>
    <path d="M15 14.4c2.6-.5 5 1.2 5.6 4.2"></path>
  </Glyph>
);

/** 相似照片检测：叠放的两张照片 */
export const DuplicateIcon = () => (
  <Glyph size={18} strokeWidth={1.7}>
    <rect x="8" y="8" width="12" height="12" rx="2"></rect>
    <path d="M16 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h2"></path>
  </Glyph>
);

/** 连拍挑选：一叠快速拍下的相框 */
export const BurstIcon = () => (
  <Glyph size={18} strokeWidth={1.7}>
    <rect x="8" y="4" width="12" height="9" rx="2"></rect>
    <path d="M5 7v8a3 3 0 0 0 3 3h8"></path>
    <path d="M11 8h6M11 10.5h4"></path>
  </Glyph>
);

/** 「关于与更新」入口图标：细描边圆环 + i，与视图类图标同一线宽 */
export const InfoIcon = () => (
  <Glyph size={18} strokeWidth={1.7}>
    <circle cx="12" cy="12" r="9"></circle>
    <line x1="12" y1="11" x2="12" y2="16.5"></line>
    <line x1="12" y1="7.6" x2="12.01" y2="7.6"></line>
  </Glyph>
);

/** 整页视图入口的右侧标记：不是计数，而是「会离开当前列表」 */
export const ChevronRightIcon = () => (
  <Glyph size={14} strokeWidth={2.2}>
    <polyline points="9 5 16 12 9 19"></polyline>
  </Glyph>
);

/** 文件夹来源：常驻入口，重启后据此重建图库 */
export const FolderIcon = () => (
  <Glyph size={13} strokeWidth={1.7}>
    <path d="M3 7a2 2 0 0 1 2-2h4l2 2.5h8a2 2 0 0 1 2 2V17a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7z"></path>
  </Glyph>
);

/** 单独添加的文件：来源聚合行 */
export const FileIcon = () => (
  <Glyph size={13} strokeWidth={1.7}>
    <path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8l-5-5z"></path>
    <path d="M14 3v5h5"></path>
  </Glyph>
);

/** 来源不可用：小三角感叹号，只在需要提示时占位 */
export const WarningIcon = () => (
  <Glyph size={12} strokeWidth={2.2}>
    <path d="M12 3.6 21 19.4H3L12 3.6z"></path>
    <path d="M12 10v4"></path>
    <path d="M12 17h.01"></path>
  </Glyph>
);

/** 移除来源：×（移除的是「记住的来源」，不是磁盘上的文件，所以不用垃圾桶） */
export const RemoveSourceIcon = () => (
  <Glyph size={12} strokeWidth={2.4}>
    <path d="M6 6l12 12M18 6 6 18"></path>
  </Glyph>
);

export const TrashIcon = () => (
  <Glyph size={13}>
    <polyline points="3 6 5 6 21 6"></polyline>
    <path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"></path>
  </Glyph>
);

/** 标签：# 轮廓，与图库/相簿图标同宽对齐 */
export const TagIcon = () => (
  <Glyph size={15} strokeWidth={1.7}>
    <line x1="4" y1="9" x2="20" y2="9"></line>
    <line x1="4" y1="15" x2="20" y2="15"></line>
    <line x1="10" y1="3" x2="8" y2="21"></line>
    <line x1="16" y1="3" x2="14" y2="21"></line>
  </Glyph>
);

/**
 * 快捷键：键盘轮廓。比一个「?」更直说它打开的是什么 ——
 * 「?」是「我不懂」的求助语义，而这里给的是操作说明。
 * 尺寸与其它导航行图标同为 18，行首才能对齐成一竖列。
 */
export const KeyboardIcon = () => (
  <Glyph size={18} strokeWidth={1.7}>
    <rect x="2" y="5" width="20" height="14" rx="2.5"></rect>
    <path d="M6 9.5h.01M10 9.5h.01M14 9.5h.01M18 9.5h.01M6 13h.01M18 13h.01M9 16.5h6"></path>
  </Glyph>
);

export const SunIcon = () => (
  <Glyph size={15} strokeWidth={1.7}>
    <circle cx="12" cy="12" r="5"></circle>
    <line x1="12" y1="1" x2="12" y2="3"></line>
    <line x1="12" y1="21" x2="12" y2="23"></line>
    <line x1="4.22" y1="4.22" x2="5.64" y2="5.64"></line>
    <line x1="18.36" y1="18.36" x2="19.78" y2="19.78"></line>
    <line x1="1" y1="12" x2="3" y2="12"></line>
    <line x1="21" y1="12" x2="23" y2="12"></line>
    <line x1="4.22" y1="19.78" x2="5.64" y2="18.36"></line>
    <line x1="18.36" y1="5.64" x2="19.78" y2="4.22"></line>
  </Glyph>
);

export const MoonIcon = () => (
  <Glyph size={15} strokeWidth={1.7}>
    <path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"></path>
  </Glyph>
);

export const MonitorIcon = () => (
  <Glyph size={15} strokeWidth={1.7}>
    <rect x="2" y="3" width="20" height="14" rx="2"></rect>
    <line x1="8" y1="21" x2="16" y2="21"></line>
    <line x1="12" y1="17" x2="12" y2="21"></line>
  </Glyph>
);

/** 设置：齿轮轮廓，尺寸与其它导航行图标一致（18） */
export const SettingsIcon = () => (
  <Glyph size={18} strokeWidth={1.7}>
    <circle cx="12" cy="12" r="3"></circle>
    <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09a1.65 1.65 0 0 0-1.08-1.51 1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09a1.65 1.65 0 0 0 1.51-1.08 1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"></path>
  </Glyph>
);
