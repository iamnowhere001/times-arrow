/**
 * 「关于与更新」页的静态内容。
 *
 * 逐版记录已拆到 `src/lib/about/changelogContent.ts`：关于页只讲这个应用是什么、
 * 能做什么、怎么用，版本变化去独立的「更新日志」页签看。
 */

export interface AboutEntry {
  title: string;
  description: string;
}

export interface AboutContent {
  appName: string;
  /**
   * 英文名，与「显影」成对出现。
   *
   * 只用于关于页与文档；`productName` / `appId` / 数据目录 / DMG 文件名
   * 仍是 `PhotoMinder`，那是技术标识，不是品牌名。
   */
  appNameEn: string;
  subtitle: string;
  tagline: string;
  promises: AboutEntry[];
  /**
   * 三条联网通道 + 「没有第四条」。
   *
   * 应用内必须有可核对的口径：用户不该为了确认「会不会上传照片」
   * 去翻仓库里的文档。这里只列行为，不复制实现细节。
   */
  privacy: AboutEntry[];
  features: AboutEntry[];
  highlights: AboutEntry[];
  tips: AboutEntry[];
}

export const ABOUT_CONTENT: AboutContent = {
  appName: '显影',
  appNameEn: 'Proof',
  subtitle: '本地照片整理工作台',
  tagline:
    '把散落在硬盘各处的照片收进一处：认得出、找得到、放心删。文件操作直接作用于磁盘，除 AI 分析、更新检查与人物模型首次下载这三处外，全程不联网。',
  promises: [
    {
      title: '纯本地',
      description:
        '不上报、不云同步；联网只有你主动触发的 AI 分析、可关闭的更新检查与人物模型首次下载。',
    },
    { title: '不覆盖', description: '写盘前先原子占位，同名文件自动追加序号，绝不覆盖已有照片。' },
    {
      title: '可恢复',
      description: '删除进废纸篓；重命名、移动到导出都有操作日志，能撤销就撤销。',
    },
  ],
  privacy: [
    {
      title: 'AI 分析（默认关闭）',
      description:
        '只有你点击「AI 分析」时才把那一张图发往你自己填写的接口；不填密钥就完全不联网。',
    },
    {
      title: '更新检查（可关闭）',
      description: '只向 GitHub 请求公开版本信息，不上报版本、设备或使用情况；本页可关闭自动检查。',
    },
    {
      title: '人物模型首次下载',
      description:
        '首次启用本地人物识别时需联网下载模型（约 15MB），下载后校验文件完整性；之后识别全在本机完成。',
    },
    {
      title: '没有第四条',
      description: '不上传照片、不埋点、不发崩溃报告；诊断包只在你手动导出时生成，且不含照片。',
    },
  ],
  features: [
    {
      title: '导入与扫描',
      description:
        '支持图片、视频与整个文件夹；识别 HEIC 与实况照片，读取 EXIF 拍摄时间与相机信息，重复导入按内容指纹自动去重。',
    },
    {
      title: '搜索与筛选',
      description:
        '按文件名、相机、格式搜索；日期、相机、格式、大小、时长、标签可任意组合，条件条随时可见、可一键清空。',
    },
    {
      title: '标签与相簿',
      description:
        '收藏与标签都按内容指纹记录，改名或移动后依然跟着照片；可以自己建手动相簿挑照片，标签可重命名、合并、删除，也能把筛选条件存成智能相簿。',
    },
    {
      title: '时光画廊',
      description: '按拍摄时间线沉浸式回顾，年份跳转与密度切换随手可用；视频直接内嵌播放。',
    },
    {
      title: '地点',
      description:
        '把带 GPS 的照片落到地图上，按拍摄地点聚合成条；旅行与出差拍的照片可以按地点集中回看。',
    },
    {
      title: '人物',
      description:
        '本地人脸识别把照片按人物分组；支持按姓名搜索、重命名、合并同一人、纠正照片归属与拆开合并。模型首次使用时才下载，识别全程离线。',
    },
    {
      title: '重复照片',
      description:
        '基于内容指纹与画面相似度分组比对，附推荐依据与可释放空间；处理队列记住已处理的组，支持忽略整组、只检测选中项，清理前后都有报告。',
    },
    {
      title: '批量整理',
      description:
        '批量重命名支持模板、预设与冲突处理，改完可整批撤销；移动、导出与删除同处操作；删除走废纸篓并按文件名、体积、修改时间三重校验取回。',
    },
    {
      title: 'AI 分析（可选）',
      description:
        '自行配置兼容 OpenAI 协议的 AI 接口后，可为照片生成描述与标签；没有配置就完全不联网，也不会偷偷降级成别的服务。',
    },
  ],
  highlights: [
    {
      title: '本地优先',
      description:
        '照片、配置、缓存都在本机；网络只出现在 AI 分析、更新检查与人物模型首次下载三处，前两处都能关。',
    },
    {
      title: '内容指纹身份',
      description: '照片身份由内容指纹决定，不认路径。整理时的标注不会因为改名或换个文件夹就丢掉。',
    },
    {
      title: '失败可解释',
      description:
        '每个失败路径都给出原因与下一步：Toast、行内错误或「在数据与备份中查看」，不静默吞错。',
    },
    {
      title: '为长列表设计',
      description: '虚拟滚动、按需缩略图、原图流式读取；几万张照片也不会把内存吃满。',
    },
  ],
  tips: [
    {
      title: '直接拖进来',
      description: '把文件或文件夹拖到窗口任意位置即可导入，不需要先点导入按钮。',
    },
    { title: '⌘F 找照片', description: '聚焦搜索框，文件名、相机、格式一起匹配。' },
    { title: '空格快速预览', description: '选中后按空格打开预览，方向键翻页，可以边看边收藏。' },
    {
      title: '⌘⌫ 移入废纸篓',
      description: '删除先进废纸篓，操作完成后的提示条上可以直接撤销。',
    },
    {
      title: '右键做批量操作',
      description: '选中多张后右键，重命名、移动、导出、加标签都在同一处。',
    },
    { title: '⇧/ 查看全部快捷键', description: '不确定按键时按 ⇧ 加斜杠，随时唤出快捷键总览。' },
  ],
};
