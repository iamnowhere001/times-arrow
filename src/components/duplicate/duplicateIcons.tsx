import Glyph from '@/components/common/Glyph';

/**
 * 相似检测专用图标。
 *
 * 与侧栏的「相似照片」入口刻意用了不同的图形语言：侧栏是导航（叠放照片），
 * 这里是检测结果里的状态标记（对勾 / 风险三角），两者不该被当成同一件事。
 */

/** 相似检测的图形标识：两张叠合的方框，用于顶栏与首扫引导 */
export const DuplicateGlyph = () => (
  <Glyph size={18} strokeWidth={1.8} className="h-[18px] w-[18px]">
    <rect x="8" y="8" width="12" height="12" rx="2" />
    <path d="M16 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h2" />
  </Glyph>
);

/** 分组行的展开箭头：展开时旋转 90° */
export const ChevronIcon = ({ expanded }: { expanded: boolean }) => (
  <Glyph
    size={14}
    strokeWidth={2.2}
    className={`h-3.5 w-3.5 shrink-0 transition-transform duration-180 ${expanded ? 'rotate-90' : ''}`}
  >
    <path d="M9 5l7 7-7 7" />
  </Glyph>
);

/** 「已处理」对勾：只做状态显示，不承担点击 */
export const CheckIcon = ({ size = 13 }: { size?: number }) => (
  <Glyph size={size} strokeWidth={2.8}>
    <path d="M20 6 9 17l-5-5" />
  </Glyph>
);

/** 风险提示三角：推荐项可能有更好副本时使用 */
export const WarningIcon = ({ size = 12 }: { size?: number }) => (
  <Glyph size={size} strokeWidth={2}>
    <path d="M10.29 3.86 1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z" />
    <path d="M12 9v4" />
    <path d="M12 17h.01" />
  </Glyph>
);

/** 卡片上的大图预览按钮：放大看细节，不改变待删标记 */
export const PreviewIcon = ({ size = 13 }: { size?: number }) => (
  <Glyph size={size} strokeWidth={2}>
    <path d="M15 3h6v6" />
    <path d="M9 21H3v-6" />
    <path d="M21 3l-7 7" />
    <path d="M3 21l7-7" />
  </Glyph>
);
