import type { DuplicateGroup } from '@/types';

/**
 * 组的稳定身份：组内按时间升序，第一张即最早的原图。
 * 用照片 id 而非数组下标 —— 删除整组后，后面的组不会因下标前移而「替位继承」展开态。
 *
 * 放在 lib 是为了让决策会话等纯逻辑也能引用同一份实现，而不必反向依赖展示组件。
 */
export const groupKeyOf = (group: DuplicateGroup): string => group.photos[0]?.id ?? '';
