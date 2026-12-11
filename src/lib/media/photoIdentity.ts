import type { Photo } from '@/types';

/**
 * 标注资产主键的**唯一入口**。
 *
 * 收藏 / 用户标签 / 拍摄时间修正 / 视频元数据 / AI 分析结果都用它作 key。
 * 优先用内容指纹 `fileId`：文件重命名、移动、删除后重新导入，标注会自动续上，
 * 不需要任何「路径迁移」补丁。
 *
 * **进入图库的照片一定有 `fileId`**：导入管线算不出指纹时会拒绝入库（并告知用户），
 * 不再用 `path:<绝对路径>` 冒充身份。因此下面两个兜底分支只服务于
 * 「还没入库 / 没有磁盘路径」的临时条目（拖放预览等），不是给图库照片用的第二套身份。
 *
 * 不要在调用点另写一份 `photo.path || photo.id` —— 那正是这套主键要消灭的东西。
 */
export const assetKeyOf = (photo: Pick<Photo, 'id' | 'path' | 'fileId'>): string =>
  photo.fileId || photo.path || photo.id;
