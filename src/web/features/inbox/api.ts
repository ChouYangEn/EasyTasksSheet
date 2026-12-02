import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { InboxPage, InboxReadInput, InboxSummary } from '../../../shared/notifications.ts';
import { api } from '../../lib/api.ts';
import { listPollInterval } from '../../lib/sync.ts';

/**
 * 站內通知中心（/api/inbox，docs/design/notifications.md §15）。
 * 即時更新：SSE 收到自己的 `notification` 流水 → invalidate ['inbox']（lib/sync.ts 的 ENTITY_QUERY_KEYS）。
 * SSE 中斷時鈴鐺退回 30 秒輪詢。
 */
export const inboxKeys = {
  all: ['inbox'] as const,
  summary: ['inbox', 'summary'] as const,
  list: (unreadOnly: boolean) => ['inbox', 'list', unreadOnly] as const,
};

export const INBOX_PAGE_SIZE = 20;

export function useInboxSummary(enabled = true) {
  return useQuery({
    queryKey: inboxKeys.summary,
    queryFn: ({ signal }) => api.get<InboxSummary>('/inbox/summary', { signal }),
    enabled,
    refetchInterval: listPollInterval,
  });
}

export function useInboxList(unreadOnly: boolean, enabled: boolean) {
  return useInfiniteQuery({
    queryKey: inboxKeys.list(unreadOnly),
    initialPageParam: null as number | null,
    queryFn: ({ pageParam, signal }) => {
      const q = new URLSearchParams({ limit: String(INBOX_PAGE_SIZE) });
      if (pageParam != null) q.set('before', String(pageParam));
      if (unreadOnly) q.set('unread', '1');
      return api.get<InboxPage>(`/inbox?${q.toString()}`, { signal });
    },
    getNextPageParam: (last) =>
      last.hasMore && last.items.length ? last.items[last.items.length - 1]!.id : null,
    enabled,
  });
}

/** 取比 after 新的未讀通知（桌面通知用） */
export function fetchNewer(after: number, limit = 5) {
  return api.get<InboxPage>(`/inbox?after=${after}&unread=1&limit=${limit}`);
}

export function markInboxRead(input: InboxReadInput) {
  return api.post<InboxSummary & { updated: number }>('/inbox/read', input);
}

export function useMarkInboxRead() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: markInboxRead,
    onSuccess: (r) => {
      qc.setQueryData<InboxSummary>(inboxKeys.summary, { unread: r.unread, latestId: r.latestId });
      void qc.invalidateQueries({ queryKey: ['inbox', 'list'] });
    },
  });
}
