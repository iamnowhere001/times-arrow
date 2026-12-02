/**
 * 「应用内拖出」的会话标记。
 *
 * **为什么需要它**：拖出用 `webContents.startDrag` 接管，渲染层的 HTML5 拖拽被
 * `preventDefault()` 取消。可拖回本窗口时，系统拖拽会以「外部文件拖入」的身份重新
 * 进入 Chromium —— 于是 `useDragAndDrop` 会弹出一整屏「拖放图片或视频到此处」，
 * 而用户其实只是想把照片挪到侧栏的另一个文件夹。这个标记让导入链路认出「自己人」，
 * 把遮罩让给真正的导入。
 *
 * **清除时机**：系统拖拽期间渲染层收不到 `dragend`（HTML5 拖拽已被取消），
 * 所以只能靠拖拽结束后必然发生的全局事件兜底。标志一旦泄漏，下一次从访达拖入
 * 就不会亮遮罩（导入本身仍能完成），因此清得掉比清得早更重要。
 */

/** 超时保险：一次拖拽不可能持续这么久，超时即视为标志泄漏 */
const STALE_MS = 20_000;

let startedAt = 0;
let listening = false;

function clear(): void {
  startedAt = 0;
}

/**
 * `drop` 必须延后清除。
 *
 * 这个监听挂在 window 的捕获阶段，会先于 React 的根监听器执行；若在这里立刻清标志，
 * 侧栏落点处理器读到的就已经是「不是内部拖拽」，移动会被误判成导入。
 * 推迟到当前事件派发结束后再清，读取方就能拿到正确值。
 */
function clearAfterDispatch(): void {
  window.setTimeout(clear, 0);
}

/** 标记一次应用内拖出的开始（在调用 start-drag 之前调用） */
export function markInternalDragStart(): void {
  startedAt = Date.now();
  if (listening || typeof window === 'undefined') return;
  listening = true;
  window.addEventListener('drop', clearAfterDispatch, true);
  window.addEventListener('mouseup', clear, true);
  window.addEventListener('keydown', clear, true);
}

/** 当前是否有一次应用内拖出正在进行（超时后自动失效） */
export function isInternalDrag(): boolean {
  if (startedAt === 0) return false;
  if (Date.now() - startedAt > STALE_MS) {
    startedAt = 0;
    return false;
  }
  return true;
}

/** 显式结束（落点处理器读完标记后调用，不必等超时） */
export function clearInternalDrag(): void {
  clear();
}
