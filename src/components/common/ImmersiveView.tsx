import React from 'react';

/**
 * 沉浸态外壳。
 *
 * 时光画廊 / 按地点浏览 / 人物 / 连拍 / 重复照片都是「照片主导」的整页视图：
 * 界面该退后，让照片自己说话。外壳负责三件事：
 *   1. 隐藏图库 chrome —— 整页视图不渲染图库工具栏 / 详情面板（由 App 的 mainView 分支保证），
 *      侧栏作为跨模块共用导航仍保留；外壳本身只负责内容铺满，不引入任何装饰；
 *   2. 跟随主题 —— 只在子树里声明「整页视图」这件事，不重写色板：
 *      深色主题落在石墨上，浅色主题落在相纸上，两者都是照片的承载面。
 *   3. 内容铺满 —— flex-1 + min-h-0 + overflow-hidden，交给内部视图自行滚动。
 *
 * 早期这层还强行把子树钉成暗房色板（浅色主题下也落黑纸），理由是「照片不该
 * 放在白纸上」。实际用下来，代价是每次从相纸底切进整页视图，整窗亮度反向跳
 * 90%：那不是「界面退后」，是换了一个 app。照片在暖白相纸上同样是主角 —— 纸
 * 本来也承载照片（`--shadow-photo` 就是为这件事准备的）。
 *
 * 真正需要固定深底的只有「逐张查看」：QuickLook 与幻灯片要走 `.darkroom-surface`，
 * 那时用户在做色彩与曝光判断，白纸和亮边会直接干扰。
 */
interface ImmersiveViewProps {
  /** 追加类名（如定位方式 / 层级）；不要在这里改背景色 */
  className?: string;
  children: React.ReactNode;
}

export const ImmersiveView: React.FC<ImmersiveViewProps> = ({ className, children }) => (
  <div
    className={`immersive-surface flex min-h-0 flex-1 flex-col overflow-hidden bg-[var(--bg-primary)] ${className ?? ''}`}
  >
    {children}
  </div>
);

export default ImmersiveView;
