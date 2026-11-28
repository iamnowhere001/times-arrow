import { DotGrid } from '@/components/common/DotField';
import { DuplicateGlyph } from './duplicateIcons';

interface DuplicateIntroStateProps {
  onRecheck: () => void;
}

/** 从未检测：引导首扫 —— 与「扫完很干净」是两种心境，不能共用一张绿色对勾脸 */
export default function DuplicateIntroState({ onRecheck }: DuplicateIntroStateProps) {
  return (
    <div className="relative flex h-full items-center justify-center overflow-hidden p-8 text-center">
      <DotGrid
        cols={36}
        rows={9}
        className="pointer-events-none absolute left-1/2 top-1/2 w-[min(520px,78%)] -translate-x-1/2 -translate-y-1/2 text-[var(--text-quaternary)] opacity-[0.12]"
      />
      <div className="relative max-w-sm animate-fadeInUp">
        <div className="w-20 h-20 mx-auto mb-5 rounded-3xl bg-[rgba(var(--accent-blue-rgb),0.1)] border border-[rgba(var(--accent-blue-rgb),0.22)] text-[var(--accent-blue)] flex items-center justify-center">
          <DuplicateGlyph />
        </div>
        <h3 className="text-lg font-semibold text-[var(--text-primary)] mb-2">
          找出图库里的相似图片
        </h3>
        <p className="text-sm leading-relaxed text-[var(--text-secondary)] mb-6">
          以感知哈希逐张比对，找出重复与近似的照片。全部在本机完成，照片不会离开这台电脑。
        </p>
        <button
          onClick={onRecheck}
          className="px-5 py-2 text-sm font-semibold rounded-xl text-[var(--accent-contrast)] bg-[linear-gradient(135deg,var(--accent-blue),var(--accent-blue-hover))] shadow-lg shadow-[rgba(var(--accent-blue-rgb),0.25)] transition-all duration-200 hover:brightness-110 active:scale-[0.98]"
        >
          开始检测
        </button>
      </div>
    </div>
  );
}
