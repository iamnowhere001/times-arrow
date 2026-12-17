import type { ReactNode } from 'react';

/**
 * 描边图标外壳 —— 24 网格 / currentColor / 圆头圆角的唯一实现。
 *
 * 图形本身各不相同，外壳却逐字相同：全仓二十多个文件里，每个图标都要重复
 * 九行 `width / height / viewBox / fill / stroke / strokeWidth / linecap /
 * linejoin`。重复的代价不是这九行，而是参数开始漂移 —— 同款视频时长角标
 * 曾在一个视图里 10px、另一个里 9.5px，正是各自写外壳的后果。
 *
 * 只收「描边型 24 网格」图标。实心品牌图形、点阵语言、地图销钉这类与业务
 * 语义强绑定的图形仍留在各自模块 —— 它们的差异是有意为之。
 *
 * 尺寸与线宽不在这里替调用点决定：外壳给一档默认值，图标模块按所在行的
 * 密度覆盖（导航行 18 / 来源行 13 / 微标记 12–15）。
 */
export interface GlyphProps {
  /** 边长（px） */
  size?: number;
  strokeWidth?: number;
  /** 只给「实心 / 空心」会变的图标（收藏心形）用 */
  fill?: string;
  /** 纯实心图形传 `none`，否则描边会把色块撑粗一圈 */
  stroke?: string;
  /** 单线图形（加号、减号）可以关掉连接圆角，避免拐角被磨圆 */
  strokeLinejoin?: 'miter' | 'round' | 'bevel';
  className?: string;
  children: ReactNode;
}

const Glyph = ({
  size = 18,
  strokeWidth = 1.6,
  fill = 'none',
  stroke = 'currentColor',
  strokeLinejoin = 'round',
  className,
  children,
}: GlyphProps) => (
  <svg
    width={size}
    height={size}
    viewBox="0 0 24 24"
    fill={fill}
    stroke={stroke}
    strokeWidth={strokeWidth}
    strokeLinecap="round"
    strokeLinejoin={strokeLinejoin}
    className={className}
    aria-hidden
  >
    {children}
  </svg>
);

export default Glyph;
