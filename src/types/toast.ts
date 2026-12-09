/**
 * Toast 的数据模型。
 *
 * 放在 types/ 而不是 components/：hooks 需要构造 Toast 数据（含操作按钮回调），
 * 但不应为此反向依赖展示组件。组件只负责渲染这些结构。
 */
export type ToastType = 'success' | 'info' | 'error' | 'warning';

/** Toast 上的可选操作按钮（如「重试」） */
export interface ToastAction {
  label: string;
  onClick: () => void;
  /** 主操作（如「重启」）：用强调样式，与次级操作（重试 / 查看详情）区分 */
  prominent?: boolean;
  /**
   * 这是「可撤回」动作（撤销）。
   *
   * 它只服务于「刚做完就发现不对」的那几秒，绝大多数情况没人会点；
   * 因此停留时长比「重试 / 查看」短（见 lib/ui/toastPolicy）。
   */
  undo?: boolean;
}

export interface ToastData {
  id: number;
  message: string;
  type: ToastType;
  action?: ToastAction;
}
