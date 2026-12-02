import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type {
  FeedbackConvertInput,
  FeedbackCreateInput,
  FeedbackItem,
  FeedbackUpdateInput,
} from '../../../shared/feedback.ts';
import type { Task } from '../../../shared/tasks.ts';
import { api } from '../../lib/api.ts';
import { LIST_POLL_MS, queryKeys } from '../../lib/queryClient.ts';
import { recordFeedbackConvert, recordFeedbackCreate } from '../undo/simpleUndo.ts';
import { applyPatch } from './model.ts';

export const feedbackKeys = {
  all: ['feedback'] as const,
  list: () => ['feedback', 'list'] as const,
  /** 任務詳情「來自回報箱」：['feedback', 'task', taskId]（lib/sync.ts 的 isTaskDetailOf 認得） */
  byTask: (taskId: number) => ['feedback', 'task', taskId] as const,
};

/** 全部回報（篩選在前端進行） */
export function useFeedbackItems() {
  return useQuery({
    queryKey: feedbackKeys.list(),
    queryFn: ({ signal }) => api.get<FeedbackItem[]>('/feedback', { signal }),
    refetchInterval: LIST_POLL_MS,
  });
}

/** 由某任務轉出的回報（任務詳情抽屜用；抽屜非使用中時 enabled = false） */
export function useFeedbackForTask(taskId: number, enabled: boolean) {
  return useQuery({
    queryKey: feedbackKeys.byTask(taskId),
    queryFn: ({ signal }) => api.get<FeedbackItem[]>(`/feedback?taskId=${taskId}`, { signal }),
    enabled,
  });
}

export function useCreateFeedback() {
  const qc = useQueryClient();
  return useMutation({
    // 表單 / 頁面自行顯示失敗訊息，不發全域失敗 toast
    meta: { errorToast: false },
    mutationFn: (input: FeedbackCreateInput) => api.post<FeedbackItem>('/feedback', input),
    onSuccess: (item, input) => {
      qc.setQueryData<FeedbackItem[]>(feedbackKeys.list(), (prev) => (prev ? [item, ...prev] : [item]));
      recordFeedbackCreate(qc, feedbackKeys.list(), item, input);
      return qc.invalidateQueries({ queryKey: feedbackKeys.all });
    },
  });
}

export type FeedbackPatch = FeedbackUpdateInput & { id: number };

/** PATCH：樂觀更新，失敗時還原（錯誤由呼叫端顯示） */
export function useUpdateFeedback() {
  const qc = useQueryClient();
  return useMutation({
    // 表單 / 頁面自行顯示失敗訊息，不發全域失敗 toast
    meta: { errorToast: false },
    mutationFn: ({ id, ...patch }: FeedbackPatch) => api.patch<FeedbackItem>(`/feedback/${id}`, patch),
    onMutate: async ({ id, ...patch }) => {
      await qc.cancelQueries({ queryKey: feedbackKeys.list() });
      const prev = qc.getQueryData<FeedbackItem[]>(feedbackKeys.list());
      qc.setQueryData<FeedbackItem[]>(feedbackKeys.list(), (list) =>
        list?.map((i) => (i.id === id ? applyPatch(i, patch) : i)),
      );
      return { prev };
    },
    onError: (_err, _vars, ctx) => {
      if (ctx?.prev) qc.setQueryData(feedbackKeys.list(), ctx.prev);
    },
    onSuccess: (item) => {
      qc.setQueryData<FeedbackItem[]>(feedbackKeys.list(), (list) =>
        list?.map((i) => (i.id === item.id ? item : i)),
      );
    },
    onSettled: () => qc.invalidateQueries({ queryKey: feedbackKeys.all }),
  });
}

export function useDeleteFeedback() {
  const qc = useQueryClient();
  return useMutation({
    // 表單 / 頁面自行顯示失敗訊息，不發全域失敗 toast
    meta: { errorToast: false },
    mutationFn: (id: number) => api.delete<{ ok: true }>(`/feedback/${id}`),
    onSuccess: (_res, id) => {
      qc.setQueryData<FeedbackItem[]>(feedbackKeys.list(), (list) => list?.filter((i) => i.id !== id));
      return qc.invalidateQueries({ queryKey: feedbackKeys.all });
    },
  });
}

/** 轉成任務（feedback.manage）：成功後更新回報、重抓任務清單，並登記復原 */
export function useConvertFeedback() {
  const qc = useQueryClient();
  return useMutation({
    meta: { errorToast: false },
    mutationFn: ({ id, ...input }: FeedbackConvertInput & { id: number }) =>
      api.post<{ feedback: FeedbackItem; task: Task }>(`/feedback/${id}/convert`, input),
    onSuccess: ({ feedback }, { id: _id, ...input }) => {
      qc.setQueryData<FeedbackItem[]>(feedbackKeys.list(), (list) =>
        list?.map((i) => (i.id === feedback.id ? feedback : i)),
      );
      recordFeedbackConvert(qc, feedback, input);
      return Promise.all([
        qc.invalidateQueries({ queryKey: feedbackKeys.all }),
        qc.invalidateQueries({ queryKey: queryKeys.tasks.lists() }),
      ]);
    },
  });
}
