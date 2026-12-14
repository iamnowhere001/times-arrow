/**
 * 分区滚动联动（详情面板的分区导航用）。
 *
 * 独立成纯函数是因为这类判定错得很隐蔽：判定线取错、滚到底时末段永远点不亮、
 * 空列表返回 undefined —— 这些在界面上只表现为「高亮偶尔不对」，没人会写一个
 * 组件测试去盖它。这里只保留一句话的规则，剩下的测量与订阅留在组件里。
 */

export interface SectionAnchor {
  /** 与正文里 `data-details-section` 的值一致 */
  key: string;
  /** 该分区相对滚动容器视口顶部的距离（getBoundingClientRect().top） */
  top: number;
}

/**
 * 取「最后一个已经越过判定线」的分区。
 *
 * @param anchors  按 DOM 顺序排列的分区锚点，正常情况下 `top` 递增
 * @param line     判定线：分区顶部 <= line 即视为已经进入，通常是容器顶部往下 12px
 * @param atBottom 是否已滚到底。末段常常不足一屏，滚到尽头却点不亮它最像一个 bug，
 *                 所以在底部直接点亮最后一项。
 */
export function pickActiveSection(
  anchors: SectionAnchor[],
  line: number,
  atBottom: boolean
): string {
  if (anchors.length === 0) return '';
  if (atBottom) return anchors[anchors.length - 1].key;

  let current = anchors[0].key;
  for (const anchor of anchors) {
    if (anchor.top <= line) current = anchor.key;
  }
  return current;
}
