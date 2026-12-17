import { MapPinIcon } from './mapIcons';

interface LocationMapEmptyProps {
  /** 全部照片数：用来区分「还没导入」和「导入了但没有 GPS」 */
  photoCount: number;
  onBack: () => void;
}

/**
 * 空状态：没有任何带 GPS 的照片时铺满地图区域。
 *
 * 内容放在一块浮起的面板上，而不是直接压在地图上：底图的地名与点阵在两套主题下
 * 都有自己的灰度，正文直接叠上去会被它们穿过（浅色下尤其明显）。
 */
export default function LocationMapEmpty({ photoCount, onBack }: LocationMapEmptyProps) {
  return (
    <div className="absolute inset-0 flex items-center justify-center px-8">
      <div className="glass-surface glass-surface--strong max-w-sm rounded-2xl p-8 text-center animate-fadeInUp">
        <div className="mx-auto mb-6 flex h-20 w-20 items-center justify-center rounded-md bg-[rgba(var(--accent-blue-rgb),0.1)] border border-[rgba(var(--accent-blue-rgb),0.22)] text-[var(--accent-blue)]">
          <MapPinIcon size={30} />
        </div>
        <h2 className="mb-2 font-display text-display font-medium tracking-[-0.02em] text-balance text-[var(--text-primary)]">
          还没有带地点的照片
        </h2>
        <p className="mb-6 text-pretty text-body leading-relaxed text-[var(--text-secondary)]">
          {photoCount === 0
            ? '导入照片后，带 GPS 信息的照片会在这里落成光点，按拍摄地点聚成一个个可浏览的地点。'
            : `当前图库里的 ${photoCount} 张照片都没有记录拍摄地点。在手机相机的设置里开启「记录位置」再拍摄，导进来就会出现在这里。`}
        </p>
        <button
          type="button"
          onClick={onBack}
          className="inline-flex h-9 items-center justify-center rounded-md border border-[var(--border-default)] px-4 text-body font-medium text-[var(--text-secondary)] transition-all duration-180 hover:bg-[var(--bg-glass-hover)] hover:text-[var(--text-primary)] active:scale-[0.98]"
        >
          返回图库
        </button>
      </div>
    </div>
  );
}
