import React from 'react';
import type { Photo } from '@/types';
import { extOfName, formatBytes, formatDate } from '@/utils';

export interface FileInfoPanelProps {
  photo: Photo;
  isVideo: boolean;
  /** 图片才有「格式」这一行：视频 / 音频的容器格式由各自的信息面板给出 */
  showFormat?: boolean;
}

/**
 * 文件信息（格式 / 体积 / 尺寸 / 时间 / 拍摄参数）。纯展示，不持有状态。
 * 调用点用 key 绑定 photo.id，切图时重播一次入场动画。
 *
 * 两条排版规则：
 *   1. **读数是右对齐的一列**：用 `dl` + 两端对齐的行，不用定宽截断 ——
 *      定宽 160px 在 320px 的窄面板里会把「2020年9月18日 19:12」截成半句。
 *   2. **一条发丝线只代表一次语境切换**：从「文件的属性」切到「图像的属性」。
 *      线后面必须有组标，否则那道线看起来只是随手的留白。
 */
const Row: React.FC<{
  label: React.ReactNode;
  value: React.ReactNode;
  title?: string;
  /** 缺失值用低一档颜色，并且不要让它看起来像真值 */
  muted?: boolean;
  /** 长文本（镜头型号）允许截断 */
  truncate?: boolean;
}> = ({ label, value, title, muted = false, truncate = false }) => (
  <div className="flex items-baseline justify-between gap-3 py-1">
    <dt className="shrink-0 text-[var(--text-secondary)]">{label}</dt>
    <dd
      title={title}
      className={`min-w-0 text-right font-medium tabular-nums ${
        truncate ? 'truncate' : 'whitespace-nowrap'
      } ${muted ? 'text-[var(--text-tertiary)]' : 'text-[var(--text-primary)]'}`}
    >
      {value}
    </dd>
  </div>
);

const GroupLabel: React.FC<{ children: React.ReactNode }> = ({ children }) => (
  <label className="section-label">{children}</label>
);

export const FileInfoPanel: React.FC<FileInfoPanelProps> = ({
  photo,
  isVideo,
  showFormat = false,
}) => {
  const exif = photo.exif;
  const format = extOfName(photo.name).toUpperCase();

  const takenText = photo.dateTaken ? formatDate(photo.dateTaken) : null;
  const modifiedText = formatDate(photo.lastModified);
  const createdText = photo.dateCreated ? formatDate(photo.dateCreated) : null;
  /** 同一分钟内创建与修改相同，就是「拷进来之后没再动过」：
      两行一模一样的值只会让人以为自己看错了，合成一行「文件时间」 */
  const sameFileTime = createdText !== null && createdText === modifiedText;

  const hasGear = Boolean(exif && (exif.make || exif.model || exif.lensModel));
  const hasShotMeta = Boolean(
    exif && (exif.focalLength || exif.fNumber || exif.exposureTime || exif.iso)
  );
  const hasImageMeta = Boolean(exif && (exif.orientation || exif.colorSpace || exif.gps));

  return (
    <div className="border-t-[0.5px] border-[var(--border-hairline)] pt-4 animate-fadeIn">
      <GroupLabel>文件信息</GroupLabel>
      <dl className="mt-2.5 text-body">
        {showFormat && format && <Row label="格式" value={format} />}
        <Row label="体积" value={formatBytes(photo.size)} />
        {!isVideo && photo.dimensions && (
          <Row label="尺寸" value={`${photo.dimensions.width} × ${photo.dimensions.height}`} />
        )}
        <Row
          label={
            <>
              拍摄时间
              {photo.dateAdjusted && (
                <span
                  className="ml-1.5 text-micro font-medium text-[var(--accent-cyan)]"
                  title="该时间已被手动调整（原文件未改动）"
                >
                  已修正
                </span>
              )}
            </>
          }
          value={takenText ?? '—'}
          muted={!takenText}
          title={takenText ? undefined : '该照片未包含拍摄时间（EXIF）信息'}
        />
        {sameFileTime ? (
          <Row
            label="文件时间"
            value={modifiedText}
            title={`文件系统记录的创建与修改时间相同（${modifiedText}）`}
          />
        ) : (
          <>
            <Row label="修改时间" value={modifiedText} />
            <Row
              label="创建时间"
              // 文件系统没给出 birthtime 时不再拿「修改时间」顶替：
              // 两者一旦长得一样，就分不清这是真值还是兜底值
              value={createdText ?? '—'}
              muted={!createdText}
              title={createdText ? undefined : '系统没有记录这个文件的创建时间'}
            />
          </>
        )}
      </dl>

      {(hasGear || hasShotMeta || hasImageMeta) && (
        <div className="mt-3 border-t-[0.5px] border-[var(--border-hairline)] pt-3">
          <GroupLabel>图像属性</GroupLabel>
          <dl className="mt-2 text-body">
            {exif?.model && (
              <Row
                label="相机"
                value={`${exif.make ?? ''} ${exif.model}`.trim()}
                title={`${exif.make ?? ''} ${exif.model}`.trim()}
                truncate
              />
            )}
            {exif?.lensModel && (
              <Row label="镜头" value={exif.lensModel} title={exif.lensModel} truncate />
            )}
            {hasShotMeta && (
              <div className="flex flex-wrap justify-end gap-x-2.5 gap-y-1 py-1 text-body tabular-nums text-[var(--text-tertiary)]">
                {exif?.focalLength && <span>{exif.focalLength}</span>}
                {exif?.fNumber && <span>{exif.fNumber}</span>}
                {exif?.exposureTime && <span>{exif.exposureTime}s</span>}
                {exif?.iso && <span>ISO {exif.iso}</span>}
              </div>
            )}
            {exif?.orientation && <Row label="方向" value={exif.orientation} />}
            {exif?.colorSpace && <Row label="色彩空间" value={exif.colorSpace} />}
            {exif?.gps && (
              <Row
                label="位置"
                value={`${exif.gps.latitude.toFixed(4)}, ${exif.gps.longitude.toFixed(4)}`}
                title={`${exif.gps.latitude}, ${exif.gps.longitude}`}
              />
            )}
          </dl>
        </div>
      )}
    </div>
  );
};
