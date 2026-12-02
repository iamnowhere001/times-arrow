import React from 'react';

export interface QuickLookCrossfadeProps {
  /** 快照读到的当时变换（缩放 / 平移）；空串表示当时没有变换 */
  transform: string;
  /** 上一张的地址：只复用已解码结果 */
  src: string | null;
  /** 是否按原图宽高比撑开（与它当时在主层里的分支保持一致） */
  boxed: boolean;
  ratio: number;
  /** 新图已就绪：淡出层隐藏 */
  hidden: boolean;
}

/**
 * 翻页交叉淡入的底层：上一张的定格快照。
 *
 * 尺寸规则必须与被替换的主图完全一致（占位分支 / 自适应分支），
 * 否则过渡的瞬间会看到一次尺寸跳动。
 */
const QuickLookCrossfade: React.FC<QuickLookCrossfadeProps> = ({
  transform,
  src,
  boxed,
  ratio,
  hidden,
}) => {
  return (
    <div
      aria-hidden
      className={`absolute inset-0 z-0 flex items-center justify-center pointer-events-none transition-opacity duration-500 ${
        hidden ? 'opacity-0' : 'opacity-100'
      }`}
      style={transform ? { transform } : undefined}
    >
      {boxed ? (
        <div
          className="relative"
          style={{
            aspectRatio: String(ratio),
            width: `min(90vw, calc(85vh * ${ratio}))`,
          }}
        >
          {src && (
            <img
              src={src}
              alt=""
              draggable={false}
              className="absolute inset-0 w-full h-full object-contain shadow-2xl rounded-lg border border-[rgba(255,255,255,0.1)]"
            />
          )}
        </div>
      ) : (
        src && (
          <img
            src={src}
            alt=""
            draggable={false}
            className="max-w-[90vw] max-h-[85vh] object-contain shadow-2xl rounded-lg border border-[rgba(255,255,255,0.1)]"
          />
        )
      )}
    </div>
  );
};

export default QuickLookCrossfade;
