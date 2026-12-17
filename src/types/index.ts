export interface ExifData {
  make?: string;
  model?: string;
  exposureTime?: string;
  fNumber?: string;
  iso?: string;
  focalLength?: string;
  lensModel?: string;
  /** EXIF 方向（已转成可读文案，如「顺时针旋转 90°」） */
  orientation?: string;
  /** 色彩空间（如 sRGB / 未校准） */
  colorSpace?: string;
  /** GPS 十进制度数坐标（只读展示） */
  gps?: { latitude: number; longitude: number };
}

export interface Photo {
  /** 会话内唯一标识：React key、选中态、重复检测分组都用它，同一文件重复导入互不影响 */
  id: string;
  /** 内容指纹：跨重启的身份；收藏 / 标签 / 时间修正 / AI 结果全部以它为键 */
  fileId?: string;
  file?: File;
  fileHandle?: FileSystemFileHandle;
  name: string; // Mutable name for renaming
  url: string;
  thumbnail?: string; // Thumbnail URL for memory optimization
  path?: string; // Full path for Electron file operations
  size: number;
  type: string;
  lastModified: number; // File Modification Date
  dateCreated?: number; // File Creation Date from filesystem
  dateTaken?: number; // EXIF Content Creation Date
  exif?: ExifData; // Detailed EXIF metadata
  dimensions?: { width: number; height: number };
  /**
   * 网格铺排用的实测宽高比（缩略图加载后由渲染层回写）。
   *
   * 与 `dimensions` 分开：缩略图是缩放过的，`naturalWidth / naturalHeight` 只保证
   * 比例正确、绝对值不是原图尺寸 —— 写进 `dimensions` 会让详情面板显示出错误的
   * 「3200 × 2400」。这里只服务 `photoAspect()`，不参与任何对外展示的读数。
   */
  gridAspect?: number;
  aiDescription?: string;
  aiTags?: string[];
  isFavorite: boolean;
  isRecommended?: boolean; // Recommended photo to keep in duplicate group
  /** 用户手动标签（与 AI 生成的 aiTags 分开维护，可编辑） */
  tags?: string[];
  /** 拍摄时间已被手动修正（详情面板据此提示，避免误解为相机原始信息） */
  dateAdjusted?: boolean;
  hash?: string; // Image hash for duplicate detection
  /** 媒体类型：图片 / 视频 / 音频（旧数据缺省时按扩展名推断） */
  kind?: MediaKind;
  /** 视频时长（秒），仅在播放器加载元数据后可得 */
  duration?: number;
}

/**
 * 条目类型：图片 / 视频 / 音频。
 *
 * 音频是 v0.7.8 新增的第三态。旧数据（`kind` 缺省）仍按扩展名推断，
 * 因此加这一态不会让已有库里的条目错位。
 */
export type MediaKind = 'image' | 'video' | 'audio';

/**
 * 媒体类型筛选。
 * `image` / `video` 是基础类型；`selfie` / `live` / `screenshot` 为
 * 仿 macOS「照片」媒体类型的智能分类（识别规则见 `mediaTypes.ts`）。
 */
export type MediaFilter = 'all' | 'image' | 'video' | 'audio' | 'selfie' | 'live' | 'screenshot';

export type SortKey = 'name' | 'size' | 'dateModified' | 'dateCreated' | 'dateTaken';
export type SortDirection = 'asc' | 'desc';

/**
 * 重复检测的比对范围。
 * 'selected' 是 v0.6.2 批次 3 新增的「只检测选中项」：与另外两项共用同一个控件语义，
 * 不另开一套开关，避免「同一件事两种走法」（ROADMAP 原则 7）。
 */
export type DuplicateScope = 'all' | 'sameFolder' | 'selected';

export interface SortConfig {
  key: SortKey;
  direction: SortDirection;
}

export type ViewMode = 'grid' | 'list';

/** 文件大小筛选档位 */
export type SizeFilter = 'any' | 'lt500k' | '500k-2m' | '2m-10m' | 'gt10m';

/** 视频时长筛选档位 */
export type DurationFilter = 'any' | 'lt10s' | '10-60s' | '1-5min' | 'gt5min';

/**
 * 可组合的筛选条件（N3）。
 * 与搜索关键词、侧栏分类共同决定 `visiblePhotos`，是当前视图的唯一数据源。
 */
export interface PhotoFilters {
  /** 仅显示收藏 */
  favoritesOnly: boolean;
  /** 媒体类型：全部 / 图片 / 视频 / 自拍 / 实况照片 / 截屏 */
  mediaFilter: MediaFilter;
  /** 选中的用户标签（多选，命中任意一个即算符合） */
  tags: string[];
  /** 拍摄（缺失时用修改）时间范围，含端点，毫秒时间戳 */
  dateFrom: number | null;
  dateTo: number | null;
  /** 选中的相机 / 机型（EXIF 厂商 + 机型组合键） */
  cameras: string[];
  /** 选中的扩展名（小写，不含点） */
  formats: string[];
  /** 文件大小档位 */
  sizeFilter: SizeFilter;
  /** 视频时长档位 */
  durationFilter: DurationFilter;
}

/**
 * 图库「位置」（v0.7.2）：我现在在哪个来源、哪个文件夹。
 *
 * 刻意**不**并进 `PhotoFilters`：位置回答「我在哪」，筛选回答「我要什么」。
 * 混在一起会让智能相簿把「哪个文件夹」当成条件存下来 —— 那是一条路径键，
 * 与「收藏 / 标签按内容指纹记录」的不变式直接冲突（ADR-018）。
 *
 * `sourcePath` 显式记录而不是从 `folderPath` 反推：允许来源套来源
 * （先开 `~/Photos`、再开 `~/Photos/2024`），最长前缀匹配会二义。
 */
export interface LibraryLocation {
  /** 来源根路径；null 表示未按位置收窄 */
  sourcePath: string | null;
  /** 当前文件夹绝对路径；null 表示整个来源 */
  folderPath: string | null;
}

/**
 * 智能相簿：一组可复用的筛选条件。
 * 相簿只存条件、不存照片，每次打开都按当前图库实时求值，因此内容自动更新。
 */
export interface SmartAlbum {
  id: string;
  name: string;
  filters: PhotoFilters;
  createdAt: number;
}

/**
 * 手动相簿：用户显式挑出来的一组照片。
 *
 * 与智能相簿的语义分工，是这个类型存在的理由：
 * - 智能相簿存**条件**，新照片符合条件会自动进来；
 * - 手动相簿存**成员**，只有用户放进去的才在里面，图库怎么变都不增不减。
 *
 * 成员按内容指纹（`Photo.fileId`）记录，不存路径：重命名 / 移动 / 换机都不断。
 * 相簿本身是**虚拟集合**，不加文件夹、不动磁盘（ADR-022）。
 */
export interface ManualAlbum {
  id: string;
  name: string;
  /** 成员的内容指纹列表，保持用户加入的先后顺序 */
  itemKeys: string[];
  createdAt: number;
}

/**
 * 图库来源（N8）：一次「打开文件夹 / 添加文件」被存为常驻入口，
 * 重启后据此重建图库，不必每次开机重找目录。
 */
export interface LibrarySource {
  /** 绝对路径：文件夹或单独添加的文件 */
  path: string;
  /** 来源类型：文件夹（递归扫描）或单独添加的文件 */
  kind: 'directory' | 'file';
  /** 首次加入时间（毫秒时间戳） */
  addedAt: number;
  /** 最近一次成功导入时间（毫秒时间戳），用于「最近使用在前」排序 */
  lastOpenedAt: number;
}

/**
 * 视频元数据。
 * 主进程无法解码视频，因此时长 / 分辨率只能由渲染进程的播放器读取后上报；
 * 读取结果会缓存并持久化，避免每次启动都重新探测。
 */
export interface VideoMetaRecord {
  /** 时长（秒） */
  duration: number;
  width: number;
  height: number;
}

/**
 * 「上次停在哪」的快照（config 的 `preferences.lastLocation`）。
 *
 * 它是导航状态，不是筛选条件：不进 `PhotoFilters`、不参与智能相簿与 `filtersEqual`
 * （ADR-018 的同一条线）。只用来在情境条上给一句「继续上次」的可点提示 ——
 * 启动时不会自动跳过去，来源不在或过期就不提示（判定见 `lib/session/lastLocation.ts`）。
 */
export interface LastLocationSnapshot {
  sourcePath: string;
  folderPath: string | null;
  /** 最近一次记录时间：让「上次」自然过期 */
  savedAt: number;
}

/**
 * 视图偏好：决定「重启后打开看到什么样」。
 * 与照片数据无关，全部是原始类型，直接写进 config.json。
 */
export interface ViewPreferences {
  /** 外观模式；'system' 表示跟随系统（加载端显式接受该值） */
  theme?: 'light' | 'dark' | 'system';
  viewMode?: ViewMode;
  sortKey?: SortKey;
  sortDirection?: SortDirection;
  /** 网格缩放 */
  scale?: number;
  /** 媒体类型筛选（只记这一项，日期 / 标签等高级条件不跨启动保留） */
  mediaFilter?: MediaFilter;
  leftPaneOpen?: boolean;
  detailsPaneOpen?: boolean;
  /** 侧栏宽度（220–300）与详情面板宽度（320–480） */
  sidebarWidth?: number;
  detailsPaneWidth?: number;
  /**
   * 上次停留的位置。`null` 表示「明确没有」—— 写入时用它覆盖旧值；
   * 缺省表示「这一版还不知道这件事」，读盘时按没有处理。
   */
  lastLocation?: LastLocationSnapshot | null;
}

/**
 * 重复组的保留推荐规则。
 *
 * 默认仍是「最早」（拍摄 → 创建 → 修改时间 → 尺寸 → 体积 → 文件名），
 * 让喜欢「原始件优先」的人不用改设置；另两档把「文件最大」或「分辨率最高」
 * 提到最前，用户可以在参数面板里切换，结果按同一规则重新分组。
 */
export type DuplicateKeepRule = 'earliest' | 'largest' | 'highestResolution';

/** 重复检测参数 */
export interface DuplicatePreferences {
  /** 相似度阈值（百分比 80–100） */
  similarity?: number;
  scope?: DuplicateScope;
  /** 只找完全重复（按内容指纹分组，不解码） */
  exactOnly?: boolean;
  /** 每组推荐保留哪一张：最早 / 文件最大 / 分辨率最高 */
  keepRule?: DuplicateKeepRule;
}

/**
 * 重复组的类型，决定组头怎么说、以及「这组有多可信」。
 *
 * - `identical`：内容指纹一致（`sha256(size + 头尾各 64KB)`）—— 跨目录 / 跨文件名的同一份
 *   文件，但**只覆盖头尾**：中间像素不参与哈希，所以它不等于「逐字节相同」。
 *   删除前必须再做一次全文校验（`src/lib/duplicate/contentVerify.ts`）。
 * - `exact`：感知哈希一致 —— 像素级几乎相同，跨格式（PNG ↔ JPEG）也可能落在这里。
 * - `similar`：达到当前阈值但并非完全一致，组头必须给出最低相似度。
 *
 * 三种类型都保证**组内任意两张**达标（v0.8.0 起不再用传递闭包把 A–C 硬凑在一起）。
 */
export type DuplicateGroupKind = 'identical' | 'exact' | 'similar';

/** 一组重复照片。组内已按当前保留规则排序，第一张即推荐保留项（带 isRecommended） */
export interface DuplicateGroup {
  photos: Photo[];
  kind: DuplicateGroupKind;
  /** 组内两两相似度的最小值；`identical` / `exact` 恒为 100 */
  minSimilarity: number;
}

/** 重复照片结果列表的排序方式；只影响展示顺序，不影响分组与批量作用域 */
export type DuplicateSortMode = 'default' | 'space' | 'similarity' | 'oldest';

/**
 * 上次检测结果的快照（config 顶层 `duplicateScan`）。
 *
 * 只存内容指纹而不存图片本身：重启后按 fileId 接回当前图库，
 * 照片被删 / 改名 / 移动都不会让摘要变成假的「还在这儿」。
 */
export interface DuplicateScanSnapshot {
  finishedAt: number;
  /** 产生这份结果的参数：继续查看时界面参数必须与结果一致，否则数字会对不上 */
  similarity: number;
  scope: DuplicateScope;
  exactOnly: boolean;
  /** 本轮参与检测的图片张数 */
  scanned: number;
  groups: { kind: DuplicateGroupKind; minSimilarity: number; fileIds: string[] }[];
  /** 超出保存上限：只保留了前若干组，界面必须说明「不是全部」 */
  truncated?: boolean;
}

/**
 * 用户标记为「不是重复」的组（v0.6.2 批次 3）。
 * 存在 config 顶层而不是 duplicate 偏好里 —— 后者每次调阈值都被整体替换，会把忽略集抹掉。
 */
export interface IgnoredDuplicateGroup {
  /** 组内成员稳定标识排序拼接后压缩出的定长 key，见 groupIdentityKey */
  key: string;
  /** 记录时的成员数，仅用于展示 */
  memberCount: number;
  /** 记录时组内第一张照片的文件名 */
  label: string;
  ignoredAt: number;
  /**
   * 记录时组内原图的 fileId：用于在「已忽略」列表里显示一张可辨认的封面。
   * 旧配置没有这个字段，缺省时退化为无封面的占位块（不阻塞解析）。
   */
  coverFileId?: string;
  /** 记录时组内前几个文件名：封面照片已被删除 / 移走时，仍能靠名字认出是哪一组 */
  memberNames?: string[];
}

/** AI 分析结果缓存条目 */
export interface AiCacheEntry {
  description?: string;
  tags?: string[];
}

/** 持久化到 `userData/ai-cache.json` 的 AI 分析结果（体量较大，单独成文件并限量） */
export interface PersistedAiCache {
  version?: number;
  /** 内容指纹 → AI 结果 */
  entries?: Record<string, AiCacheEntry>;
  /** 迁移时不可达的旧记录：原路径 → AI 结果 */
  orphans?: Record<string, AiCacheEntry>;
}

/** 生效中的 API Key 来源：应用内设置 / 环境变量 / 未配置 */
export type AiKeySource = 'settings' | 'env' | 'none';

/**
 * API Key 的磁盘存储形态。
 * `plaintext` 只应出现在「旧版本遗留、尚未迁移」或「系统密钥串不可用」两种情况下，
 * 界面要如实说明；`unreadable` 表示有密文但当前解不开，需要用户重填。
 */
export type AiKeyStorage = 'encrypted' | 'plaintext' | 'unreadable' | 'env' | 'none';

/** AI 服务配置（可由应用内「AI 设置」写入 `userData/ai-config.json`）—— 仅写入方向 */
export interface AiConfigPatch {
  /** API Key；留空表示清除覆盖、回退到环境变量。不传该字段表示保持现有值不变 */
  apiKey?: string;
  /** 接口地址；留空回退到环境变量或内置默认值，需兼容 OpenAI /chat/completions 协议 */
  baseUrl?: string;
  /** 模型名；留空回退到环境变量或内置默认值 */
  model?: string;
}

/**
 * 「AI 设置」弹窗读取到的配置快照（含内置默认值供占位展示）。
 * 刻意不继承 `AiConfigPatch`：读取方向**不含完整密钥**，界面只能拿到
 * 「是否已配置 + 尾号掩码」，因此渲染层可以写入新值但读不回旧值。
 */
export interface AiConfigSnapshot {
  /** 当前是否已配置密钥 */
  hasApiKey: boolean;
  /** 已生效密钥的尾号掩码，如 `••••••••abcd`；未配置时为空串 */
  maskedApiKey: string;
  /** 接口地址 */
  baseUrl?: string;
  /** 模型名 */
  model?: string;
  /** 当前实际生效的密钥来源 */
  keySource: AiKeySource;
  /** 密钥的磁盘存储形态：加密 / 仍是明文 / 解不开 / 来自环境变量 / 未配置 */
  keyStorage: AiKeyStorage;
  defaults: { baseUrl: string; model: string };
}

/** 更新检查的用户偏好：字段缺省时视为开启（默认自动检查） */
export interface UpdatePreferences {
  autoCheck?: boolean;
}

// ---------------------------------------------------------------------------
// 本地人物识别（v0.6.6）
// ---------------------------------------------------------------------------

/** 人脸模型状态：模型不进安装包，首次使用时由主进程下载 */
export type FaceModelState =
  'unknown' | 'missing' | 'downloading' | 'installing' | 'ready' | 'error';

export interface FaceModelStatus {
  state: FaceModelState;
  /** 下载进度（0–100） */
  percent: number;
  received: number;
  total: number;
  error: string | null;
}

export type FaceScanPhase =
  'idle' | 'preparing' | 'detecting' | 'grouping' | 'done' | 'cancelled' | 'error';

/** 扫描进度（主进程 → 渲染层事件） */
export interface FaceScanState {
  isScanning: boolean;
  phase: FaceScanPhase;
  done: number;
  total: number;
  current: string;
  faces: number;
  failed: number;
}

export interface FaceStats {
  /** 已建立索引的照片数（含未检出人脸的） */
  indexed: number;
  photosWithFaces: number;
  faces: number;
  people: number;
}

export interface FaceStatus {
  model: FaceModelStatus;
  scan: FaceScanState;
  stats: FaceStats;
}

/** 人物网格里的一个人物（不包含特征向量，向量只留在主进程） */
export interface FacePerson {
  id: string;
  name: string;
  createdAt: number;
  faceCount: number;
  photoCount: number;
  /** pm://local/face/<封面文件>；封面缺失时为 null */
  coverUrl: string | null;
  /** 合并结果上可按原分组拆回的人数；0 表示不是合并结果 */
  mergedCount: number;
}

/** 某个人的照片引用：按 fileId 回连渲染层已有的 Photo */
export interface FacePersonPhotoRef {
  fileId: string;
  faceCount: number;
}

/** 一对「可能是同一人」的人物组合（相似人物建议） */
export interface FaceSimilarPair {
  aId: string;
  bId: string;
  /** 两人物质心的余弦相似度（0–1，越大越像） */
  similarity: number;
}

/** 相似人物建议结果 */
export interface FaceSimilarResult {
  pairs: FaceSimilarPair[];
  /** 实际参与比较的人物数 */
  checked: number;
  /** 人物过多时只比较了人脸最多的一部分 */
  truncated: boolean;
}

/** 照片级人物归属操作结果（从人物移除 / 移动到其他人物） */
export interface FaceReassignResult {
  /** 实际改归属的人脸数（一张照片可能有多张脸） */
  moved: number;
  /** 源人物已没有留下任何人脸，索引里已被移除 */
  personRemoved: boolean;
  /** 目标人物；null 表示只解除了归属 */
  targetId: string | null;
}

/** 扫描完成汇总 */
export interface FaceScanDone extends FaceStats {
  failed: number;
  skipped: number;
}

/** GitHub Release 里可下载的安装包资产 */
export interface UpdateAsset {
  name: string;
  size: number;
  url: string;
  /** zip 可自动安装；dmg 只能手动拖入「应用程序」 */
  kind: 'zip' | 'dmg';
  /** 来自 GitHub asset.digest 或 SHA256SUMS.txt；缺失时禁止自动安装 */
  sha256?: string | null;
}

export type UpdateCheckStatus = 'available' | 'up-to-date' | 'no-release';

/** 一次检查更新的结果；错误通过 IpcResult 的 ok:false 表达 */
export interface UpdateCheckResult {
  status: UpdateCheckStatus;
  currentVersion: string;
  latestVersion?: string;
  releaseName?: string;
  /** Release 正文（已由主进程截断）；只按纯文本渲染 */
  releaseNotes?: string;
  releaseUrl?: string;
  publishedAt?: string;
  /** 未提供 DMG 时为 null，界面降级为「前往发布页」 */
  asset?: UpdateAsset | null;
}

/** 主进程记录的更新状态；面板重开时据此恢复进度 */
export interface UpdateDownloadState {
  state: 'idle' | 'downloading' | 'done' | 'installing' | 'error';
  version: string | null;
  kind?: 'zip' | 'dmg' | null;
  percent: number;
  received: number;
  total: number;
  error?: string;
}

/** 主进程 → 渲染层的更新进度事件 */
export interface UpdateProgress {
  phase: 'downloading' | 'done' | 'installing' | 'cancelled' | 'error';
  version: string;
  kind?: 'zip' | 'dmg' | null;
  percent: number;
  received: number;
  total: number;
  message?: string;
}

export interface UpdateStatus {
  currentVersion: string;
  latest: UpdateCheckResult | null;
  download: UpdateDownloadState;
  /** 上次自动安装的失败原因（helper 写入，下次启动读取） */
  installError?: string;
}

/** 持久化到 `userData/config.json` 的数据（全部为可 JSON 序列化的原始类型） */
export interface PersistedConfig {
  /** 配置结构版本（v2 起标注数据以内容指纹为键） */
  version?: number;
  /** 收藏项内容指纹 */
  favorites?: string[];
  /** 用户标签：内容指纹 → 标签数组 */
  tags?: Record<string, string[]>;
  /** 拍摄时间修正：内容指纹 → 毫秒时间戳 */
  dateOverrides?: Record<string, number>;
  /** 智能相簿 */
  albums?: SmartAlbum[];
  /** 手动相簿：成员按内容指纹记录，与智能相簿并列存在 */
  manualAlbums?: ManualAlbum[];
  /** 视频元数据：内容指纹 → 时长 / 分辨率 */
  videoMeta?: Record<string, VideoMetaRecord>;
  /** 视图偏好（主题 / 排序 / 缩放 / 面板开合…） */
  preferences?: ViewPreferences;
  /**
   * 常驻来源（N8）：文件夹与单独添加的文件，重启后据此重建图库。
   * 来源只增不减（移除靠用户显式操作），因此兼作「整理过哪些目录」的记录。
   */
  sources?: LibrarySource[];
  /**
   * 最近打开过的目录（新在前）。
   * 已被 `sources` 取代，仅为兼容旧配置保留：读取端会把其中的目录
   * 升级为常驻来源，写入端不再更新。
   * @deprecated 使用 `sources`
   */
  recentDirectories?: string[];
  /** 重复检测参数 */
  duplicate?: DuplicatePreferences;
  /** 已标记为「不是重复」的组；按内容指纹持久化，检测时过滤 */
  ignoredDuplicateGroups?: IgnoredDuplicateGroup[];
  /** 上次检测结果摘要与组快照：重启后据此显示「上次扫到哪」 */
  duplicateScan?: DuplicateScanSnapshot;
  /**
   * v1 → v2 迁移时文件已不可达、尚未续接的旧记录（按原路径保存，绝不静默丢弃）。
   * 「路径重连」会用它们把标注接回新位置。
   */
  orphans?: {
    favorites?: string[];
    tags?: Record<string, string[]>;
    dateOverrides?: Record<string, number>;
    videoMeta?: Record<string, VideoMetaRecord>;
  };
  /** 窗口尺寸与位置（仅由主进程读写） */
  windowBounds?: { x?: number; y?: number; width: number; height: number };
  windowMaximized?: boolean;
  /** 更新检查偏好；缺省视为开启自动检查 */
  updatePrefs?: UpdatePreferences;
  /**
   * 首启向导是否已完成。
   *
   * 刻意放在顶层而不是 `preferences`：`preferences` 是整体替换写入的，
   * 为了记一个一次性标记去写它，会顺手覆盖主题 / 视图偏好。
   */
  onboardingDone?: boolean;
  /**
   * 用户手动开启的「降低透明度」（设置 → 外观）。
   *
   * 同样放顶层：`preferences` 整体替换，为一个布尔值写它会把主题与面板宽度一起冲掉。
   * 系统层面的同名偏好不落盘 —— 它每次启动由主进程读出来（见 lib/ui/appearance.ts）。
   */
  reduceTransparency?: boolean;
  /**
   * 自定义重命名预设（v0.7.0）。内置预设由代码提供，不落盘；
   * 这里只存用户自己保存的规则，条数由 UI 侧限制。
   */
  renamePresets?: RenamePreset[];
}

/**
 * 重命名模式。
 *
 * `template` 是 v0.7.0（重命名版）引入的通用模式：一条模板可以表达
 * 「日期 + 相机 + 序号」这类组合规则，是预设的载体。
 * 其余四种保留原语义 —— 它们是一步就能完成的简单路径，不需要模板语法。
 */
export type RenameMode = 'template' | 'sequence' | 'replace' | 'date' | 'repair';

/** 模板里日期取哪个时间：拍摄 / 创建 / 修改；缺失时按各自回退链补齐 */
export type RenameDateSource = 'taken' | 'created' | 'modified';

/** 序号排序依据：当前选择顺序 / 文件名 / 拍摄时间 / 体积 */
export type RenameSeqOrder = 'selection' | 'name' | 'taken' | 'size';

/**
 * 冲突处理策略。
 * - `suffix`：自动加序号（默认，绝不覆盖）
 * - `skip`：跳过冲突项，其余照常改名
 * - `cancel`：只要存在冲突就整批不动（确认按钮置灰并说明原因）
 */
export type RenameConflictStrategy = 'suffix' | 'skip' | 'cancel';

/** 模板模式的可选项 */
export interface RenameTemplateOptions {
  /** 形如 `{date}_{camera}_{seq}`；未知占位符会在预览阶段报错 */
  template: string;
  dateSource: RenameDateSource;
  seqOrder: RenameSeqOrder;
  seqStart: number;
  seqPadding: number;
  /** 结果末尾追加原文件名（模板里已含 `{name}` 时不重复追加） */
  keepOriginalName: boolean;
  /** 扩展名统一小写 */
  lowerExtension: boolean;
  /** 空格处理：保留 / 换成下划线 / 换成连字符 */
  spaceReplacement: 'keep' | '_' | '-';
}

/** 「乱码修复」模式的子选项 */
export interface RepairNameOptions {
  /** 尝试修复被错误解码的乱码字符（UTF-8 / GBK 被当作 Latin-1 读取） */
  fixMojibake: boolean;
  /** 去除 IMG_、DSC、mmexport、微信图片 等无意义前缀 */
  stripJunkPrefix: boolean;
  /** 去除「(1)」「副本」「copy」等重复标记 */
  stripCopyMarks: boolean;
  /** 清理后仍无意义时，改用拍摄时间命名 */
  fallbackToDate: boolean;
  dateFormat?: string;
  datePrefix?: string;
}

export interface RenameOptions {
  mode: RenameMode;
  prefix: string;
  startNumber: number;
  /** 编号补零位数（格式化名称模式），默认 3 */
  numberPadding?: number;
  findText: string;
  replaceText: string;
  useRegex: boolean;
  dateFormat?: string;
  /** 按拍摄时间命名时的前缀，默认 photo_ */
  datePrefix?: string;
  /** 「乱码修复」模式的子选项 */
  repair?: RepairNameOptions;
  /** 模板模式的可选项（mode === 'template' 时生效） */
  template?: RenameTemplateOptions;
  /** 冲突处理策略，缺省按 `suffix`（自动加序号） */
  conflict?: RenameConflictStrategy;
}

/**
 * 重命名预设。
 *
 * 只保存**规则**，不保存某一次的选择集 —— 应用预设后仍然必须预览。
 * `builtin` 的内置预设在代码里定义，不写进 config.json；自定义预设才落盘。
 */
export interface RenamePreset {
  id: string;
  name: string;
  /** 预设携带的模板与选项（只取模板相关字段，其余模式字段按默认补齐） */
  template: RenameTemplateOptions;
  conflict: RenameConflictStrategy;
  /** 是否内置；内置预设不可改名 / 删除 */
  builtin?: boolean;
}

/**
 * 导出结束汇总（由 ExportModal 回传）。
 *
 * 放在 types/ 而不是组件里：编排层（导出流程 Hook）要据此做决策 ——
 * 哪些失败可重试、文件消失的条目怎么剔除 —— 而 hooks 不应反向依赖组件。
 */
export interface ExportSummary {
  succeeded: number;
  failed: number;
  cancelled: boolean;
  /** 首个失败原因（已翻译成用户可读的说明），供调用方在汇总里带上 */
  firstError?: string;
  /** 实际写入的目标目录，让用户知道文件去哪了 */
  targetDir: string;
  /**
   * 源文件已不在磁盘（外部删除 / 移动）的照片：调用方应把它们从列表剔除，
   * 并从「重新导出」集合中排除 —— 再试多少次都只会失败。
   */
  gonePhotos?: Photo[];
  /**
   * 拍摄信息（EXIF）的去向说明：转换格式时如实告知「已保留 / 未保留」，
   * 不让用户以为「导出 = 复制一份」。
   */
  exifNote?: string;
}
