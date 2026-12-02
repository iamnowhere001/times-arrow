/**
 * 从一次拖放事件里取出真实磁盘路径。
 *
 * **为什么放在 lib**：`window.electronAPI` 是进程边界，组件层不允许直连
 * （见 `tests/main-process/layering.test.cjs` §4）。而「把 DataTransfer 里的
 * File 还原成路径」这件事，拖放导入与侧栏落点都要用 —— 各写一份必然分叉，
 * 一处记得处理「拿不到路径」，另一处忘了，就会把空串当路径传下去。
 */
export function filePathsFromDrop(dataTransfer: DataTransfer | null): string[] {
  if (!dataTransfer) return [];
  const api = window.electronAPI;
  if (!api) return [];
  const paths: string[] = [];
  for (const file of Array.from(dataTransfer.files)) {
    const filePath = api.getFilePath(file);
    if (filePath) paths.push(filePath);
  }
  return paths;
}
