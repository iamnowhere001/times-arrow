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
      // 实测口径（Electron 45 / Chromium 156）：HEVC 的 mov / mp4 能播，
      // 播不了的是 ProRes、DV、MPEG-2 这一层编码 —— 文案不要再用 HEVC 举例。
      return '编码格式不受支持（例如 ProRes / DV / MPEG-2 等）';
    default:
      return '编码格式可能不受支持';
  }
}

/**
 * 「容器解析成功、却始终没有画面尺寸」时的原因。
 *
 * ProRes 的 `.mov` 属于最坏的一种失败：`loadedmetadata` 正常触发、时长也读到了，
 * 但解码器缺席 —— 不抛 error、不触发 `loadeddata`，界面只会停在黑屏。
 * 这时唯一可靠的判据就是 `videoWidth === 0`，文案由播放器的看门狗传入。
 */
export const NO_DECODER_REASON =
  '这段视频的编码不在内置解码器覆盖范围内（如 ProRes / DV / MPEG-2），可用其他应用打开';

/**
 * 「元数据已到、却没有画面尺寸」—— 判定解码器缺席的**唯一判据**。
 *
 * 为什么是这两条：
 * - `readyState >= HAVE_METADATA(1)`：文件头已解析完，说明不是「还没加载出来」；
 * - `videoWidth === 0`：宽高来自轨道头，能解就能给出尺寸。解析成功却仍然是 0，
 *   只能是编码不被支持（ProRes / DV / MPEG-2 都是这样：不抛 error、也不触发 loadeddata）。
 *
 * 抽成纯函数是为了能单测 —— 这段判断埋在组件里时，只能靠「找一段 ProRes 手工试」验证。
 */
export const isDecoderMissing = (readyState: number, videoWidth: number): boolean =>
  readyState >= 1 && videoWidth === 0;
