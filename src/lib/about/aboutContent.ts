/**
 * 「关于与更新」页的静态内容（v0.6.7）。
 *
 * 为什么不运行时读 `CHANGELOG.md` / `ROADMAP.md`：package.json 的 build.files
 * 已排除全部 md 文件，装进 DMG 后渲染层读不到。
 * 因此这里维护一份摘要，并由 tests/unit/aboutContent.test.ts 断言
 * 「更新记录第一条 = package.json 版本」，避免发版后忘记补记录。
 */

export type RoadmapStatus = '已完成' | '进行中' | '计划中';

export interface AboutEntry {
  title: string;
  description: string;
}

export interface RoadmapItem {
  version: string;
  theme: string;
  summary: string;
  status: RoadmapStatus;
}

export interface ReleaseNote {
  version: string;
  /** ISO 日期，等宽数字展示 */
  date: string;
  highlights: string[];
}

export interface AboutContent {
  appName: string;
  subtitle: string;
  tagline: string;
  promises: AboutEntry[];
  features: AboutEntry[];
  highlights: AboutEntry[];
  tips: AboutEntry[];
  roadmap: RoadmapItem[];
  releases: ReleaseNote[];
}

export const ABOUT_CONTENT: AboutContent = {
  appName: '显影',
  subtitle: '本地照片整理工作台',
  tagline:
    '把散落在硬盘各处的照片收进一处：认得出、找得到、放心删。文件操作直接作用于磁盘，除可选的 AI 分析外全程不联网。',
  promises: [
    {
      title: '纯本地',
      description: '不上报、不云同步；只有你主动触发的 AI 分析与可关闭的更新检查会联网。',
    },
    { title: '不覆盖', description: '写盘前先原子占位，同名文件自动追加序号，绝不覆盖已有照片。' },
    {
      title: '可恢复',
      description: '删除进系统回收站；重命名、移动到导出都有操作日志，能撤销就撤销。',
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
        '收藏与标签都按内容指纹记录，改名或移动后依然跟着照片；还可以把筛选条件存成智能相簿。',
    },
    {
      title: '时光画廊',
      description: '按拍摄时间线沉浸式回顾，年份跳转与密度切换随手可用；视频直接内嵌播放。',
    },
    {
      title: '按地点浏览',
      description:
        '把带 GPS 的照片落到地图上，按拍摄地点聚合成条；旅行与出差拍的照片可以按地点集中回看。',
    },
    {
      title: '人像',
      description:
        '本地人脸识别把照片按人物分组，可重命名与合并；模型首次使用时才下载，识别全程离线。',
    },
    {
      title: '相似照片',
      description:
        '基于 dHash 感知哈希分组比对，附相似度与可释放空间；支持忽略整组、只检测选中项，清理前后都有报告。',
    },
    {
      title: '批量整理',
      description:
        '批量重命名支持模板、预设与冲突处理，改完可整批撤销；移动、导出与删除同处操作；删除走系统回收站并按文件名、体积、修改时间三重校验取回。',
    },
    {
      title: 'AI 分析（可选）',
      description:
        '自行配置 DeepSeek 后可为照片生成描述与标签；没有配置就完全不联网，也不会偷偷降级成别的服务。',
    },
  ],
  highlights: [
    {
      title: '本地优先',
      description: '照片、配置、缓存都在本机；网络只在 AI 分析与更新检查两处出现，且都能关。',
    },
    {
      title: '内容指纹身份',
      description: '照片身份由内容指纹决定，不认路径。整理时的标注不会因为改名或换个文件夹就丢掉。',
    },
    {
      title: '失败可解释',
      description:
        '每个失败路径都给出原因与下一步：Toast、行内错误或「在数据资产中查看」，不静默吞错。',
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
      title: '⌘⌫ 移入回收站',
      description: '删除先进系统回收站，操作完成后的提示条上可以直接撤销。',
    },
    {
      title: '右键做批量操作',
      description: '选中多张后右键，重命名、移动、导出、加标签都在同一处。',
    },
    { title: '⇧/ 查看全部快捷键', description: '不确定按键时按 ⇧ 加斜杠，随时唤出快捷键总览。' },
  ],
  roadmap: [
    {
      version: 'v0.7.0',
      theme: '重命名版',
      summary: '模板、预设与冲突处理：一条规则表达完整命名逻辑，改完还能整批退回。',
      status: '已完成',
    },
    {
      version: 'v0.6.9',
      theme: '去重版',
      summary: '组内任意两张达标、并排核实、离开页面不重来：重复清理从「能用」到「敢删」。',
      status: '已完成',
    },
    {
      version: 'v0.6.8',
      theme: '显影版',
      summary: '更名为「显影」，并把一键安装更新、统一设置、顶栏情境条与视频播放器精修发出。',
      status: '已完成',
    },
    {
      version: 'v0.6.7',
      theme: '收口版',
      summary: '把已交付未发版的批量标签、身份层与崩溃记录发出去，不加新功能。',
      status: '已完成',
    },
    {
      version: 'v0.7.1',
      theme: '浏览版',
      summary: '文件夹树、框选、位置感与万级库性能：先把「看清、找到」做扎实。',
      status: '计划中',
    },
    {
      version: 'v1.0.0',
      theme: '可托付版',
      summary: '发布可复现、数据可恢复、主进程不静默退出。',
      status: '计划中',
    },
  ],
  releases: [
    {
      version: '0.7.0',
      date: '2026-11-30',
      highlights: [
        '新增命名模板：{date}、{camera}、{seq} 等 10 个占位符组合成一条规则，日期来源与序号顺序可切换。',
        '新增重命名预设：内置「按拍摄日期」「原名 + 序号」「日期 + 相机 + 序号」「截图整理」，也可保存自己的规则。',
        '遇到同名文件可选择自动加序号、跳过或取消整批，预览逐行标出结果；改完可整批撤销。',
        '单张重命名改为先校验：非法字符、保留名、超长与只有扩展名会就地说明原因，不再静默改名。',
        '仅修改大小写的改名会真正生效，也不会被误加序号。',
      ],
    },
    {
      version: '0.6.9',
      date: '2026-11-30',
      highlights: [
        '重复检测改为组内一致：每组任意两张都达到阈值，组头显示最低相似度，不再出现「69% 与 ≥ 80%」的矛盾。',
        '新增完全重复快速通道与「只找完全重复」：按内容指纹分组，不解码、跨目录，秒级出结果。',
        '新增并排对比：2–4 张同步缩放平移，逐行对比尺寸、时间、相机与路径，键盘即可设为保留。',
        '离开重复检测页不再取消扫描，后台继续并可随时取消；结果按内容指纹保存，重启后可「接着上次看」。',
        '删除前列出将删文件与总体积；跳过与无法解码的张数逐项说明原因。',
      ],
    },
    {
      version: '0.6.8',
      date: '2026-11-30',
      highlights: [
        '应用更名为「显影 · 本地照片整理工作台」；数据目录与工程名不变，旧备份仍可导入。',
        '应用内更新支持一键安装：下载后校验 SHA256，确认即退出、替换并重启，失败自动回滚。',
        '新增统一「设置」页；顶栏之下收成一条随上下文切换的情境条，排序与网格缩放常驻顶栏。',
        '视频播放器支持键盘微调进度与音量、中央操作反馈、时间码切换与进度悬停预览。',
      ],
    },
    {
      version: '0.6.7',
      date: '2026-11-30',
      highlights: [
        '批量标签：多选照片可整组添加 / 移除标签，带进度与撤销；侧栏按使用频次列出常用标签。',
        '相似照片检测分两段显示进度，键盘操作、弹层焦点与地图快捷键一并精修。',
        '崩溃后下次启动会提示并给出日志出口；数据资产面板新增健康检查分页。',
      ],
    },
    {
      version: '0.6.6',
      date: '2026-11-21',
      highlights: [
        '左栏新增「人像」：本地识别人脸并按人物分组，支持重命名、合并与人物照片回看。',
        '人脸模型不打进安装包，首次使用时按需下载到本机缓存，之后完全离线运行。',
      ],
    },
    {
      version: '0.6.5',
      date: '2026-11-20',
      highlights: [
        '新增「关于与更新」页：功能、特色、技巧、迭代计划、更新记录与版本检查集中在一处。',
      ],
    },
    {
      version: '0.6.4',
      date: '2026-11-20',
      highlights: ['修复从浏览器下载的安装包被 macOS 判为「已损坏」：瘦身后重新做 ad-hoc 签名。'],
    },
    {
      version: '0.6.3',
      date: '2026-11-20',
      highlights: [
        '应用内检查更新：发现新版本、下载 DMG 并引导安装。',
        '启动后静默检查一次，可在面板里关闭自动检查。',
      ],
    },
    {
      version: '0.6.2',
      date: '2026-11-11',
      highlights: [
        '删除、重命名与重复清理支持现场撤销，失败时给出明确原因与出口。',
        '重复检测支持忽略整组、只检测选中项与清理报告。',
      ],
    },
    {
      version: '0.6.1',
      date: '2026-11-06',
      highlights: ['数据资产面板：配置导出导入、路径重连、操作日志与撤销、按原目录增量备份。'],
    },
  ],
};

/** 最近一条更新记录：AboutView 在主进程版本尚未回传时用它兜底 */
export const LATEST_RELEASE: ReleaseNote = ABOUT_CONTENT.releases[0];
