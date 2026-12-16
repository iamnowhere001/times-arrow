/** 顶栏活动指示器订阅的进行中长任务快照（数据来源见 `lib/state/activity.ts`） */
import { useSyncExternalStore } from 'react';
import {
  getActivitiesSnapshot,
  subscribeActivities,
  type ActivityView,
} from '@/lib/state/activity';

export function useActivities(): readonly ActivityView[] {
  return useSyncExternalStore(subscribeActivities, getActivitiesSnapshot, getActivitiesSnapshot);
}
