/**
 * 媒体错误码 → 用户能理解的原因。
 *
 * 放在 `lib/media` 而不是组件目录：文案会被反复调整，而播放器的状态机不该跟着一起改；
 * 同时 `src/hooks` 里的播放器相关 hook 也需要用它，避免 hooks 反向依赖 components。
 */

/** 把媒体错误码翻译成用户能理解的原因，而不是干巴巴的「无法播放」 */
export function describeMediaError(code?: number): string {
  switch (code) {
    case 1:
      return '播放被中断';
    case 2:
      return '读取文件失败，文件可能已被移动或删除';
    case 3:
      return '视频解码失败，文件可能已损坏';
    case 4:
      return '编码格式不受支持（例如 HEVC / ProRes 等）';
    default:
      return '编码格式可能不受支持';
  }
}
