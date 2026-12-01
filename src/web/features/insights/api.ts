import { useQuery } from '@tanstack/react-query';
import type { InsightsResponse } from '../../../shared/insights.ts';
import { api } from '../../lib/api.ts';
import { listPollInterval } from '../../lib/sync.ts';

/** 查詢鍵以 ['insights'] 開頭：任務、成員、留言的 SSE 事件會 invalidate（lib/sync.ts） */
export const insightsKey = (weeks: number) => ['insights', weeks] as const;

/** GET /api/insights?weeks=N；enabled = false（沒有 insights.view）時不發請求 */
export function useInsights(weeks: number, enabled = true) {
  return useQuery({
    queryKey: insightsKey(weeks),
    queryFn: ({ signal }) => api.get<InsightsResponse>(`/insights?weeks=${weeks}`, { signal }),
    enabled,
    refetchInterval: listPollInterval,
    placeholderData: (prev) => prev,
  });
}
