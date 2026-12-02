import { useMutation, useQueries, useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query';
import { useMemo } from 'react';
import type { InboxItem, InboxPage } from '../../../shared/notifications.ts';
import type {
  PersonalCreateInput,
  PersonalItem,
  PersonalReport,
  PersonalUpdateInput,
  PinnedTask,
} from '../../../shared/personal.ts';
import type { Task } from '../../../shared/tasks.ts';
import { api } from '../../lib/api.ts';
import { useCurrentUser } from '../../lib/auth.ts';
import { emptyFilters } from '../../lib/filters.ts';
import { todayString } from '../../lib/format.ts';
import { useStatusesById, useTasks } from '../../lib/hooks.ts';
import { LIST_POLL_MS, queryKeys } from '../../lib/queryClient.ts';
import { listPollInterval } from '../../lib/sync.ts';
import { useMarkInboxRead } from '../inbox/api.ts';
import { useNow } from '../presence/usePresence.ts';
import { commentKeys } from '../tasks/discussionApi.ts';
import type { ThreadsPage } from '../tasks/discussionModel.ts';
import { recordTodoCreate, recordTodoDelete, recordTodoUpdate } from '../undo/simpleUndo.ts';
import {
  agendaCounts,
  buildAgenda,
  doneTasks,
  hasRepliedSince,
  mentionCandidates,
  type AgendaCounts,
  type AgendaGroup,
} from './model.ts';

/** 個人清單的查詢鍵：皆以成員 id 區分（檢視他人時使用他人 id） */
export const personalKeys = {
  all: ['personal'] as const,
  todos: (userId: number) => ['personal', 'todos', userId] as const,
  pins: (userId: number) => ['personal', 'pins', userId] as const,
};

const userQuery = (userId: number, me: number | undefined) => (userId === me ? '' : `?user=${userId}`);

/** 某成員的自由待辦（依 sortOrder 遞增） */
export function useTodos(userId: number) {
  const me = useCurrentUser()?.id;
  return useQuery({
    queryKey: personalKeys.todos(userId),
    queryFn: ({ signal }) => api.get<PersonalItem[]>(`/personal${userQuery(userId, me)}`, { signal }),
    refetchInterval: LIST_POLL_MS,
    enabled: me != null,
  });
}

/** 某成員標記的任務（依標記時間新→舊）；PinButton 以登入者 id 共用同一個查詢 */
export function usePins(userId: number | undefined) {
  const me = useCurrentUser()?.id;
  return useQuery({
    queryKey: personalKeys.pins(userId ?? 0),
    queryFn: ({ signal }) => api.get<PinnedTask[]>(`/personal/pins${userQuery(userId!, me)}`, { signal }),
    refetchInterval: LIST_POLL_MS,
    enabled: me != null && userId != null,
  });
}

/** 匯報報告：某成員在 from~to（含頭尾日）的完成事項；extra 為 include 項目（doing / deferred / cancelled / created） */
export function useReport(
  userId: number,
  range: { from: string; to: string },
  include: readonly string[],
  enabled: boolean,
) {
  const me = useCurrentUser()?.id;
  const inc = include.join(',');
  return useQuery({
    queryKey: [...personalKeys.all, 'report', userId, range.from, range.to, inc] as const,
    queryFn: ({ signal }) => {
      const q = new URLSearchParams({ from: range.from, to: range.to });
      if (userId !== me) q.set('user', String(userId));
      if (inc) q.set('include', inc);
      return api.get<PersonalReport>(`/personal/report?${q}`, { signal });
    },
    enabled: enabled && me != null,
    staleTime: 0,
  });
}

/* ── 自由待辦寫入（皆只能改自己的清單） ─────────────────────── */

function useMyTodoKey() {
  return personalKeys.todos(useCurrentUser()?.id ?? 0);
}

export function useCreateTodo() {
  const qc = useQueryClient();
  const key = useMyTodoKey();
  return useMutation({
    // 表單 / 頁面自行顯示失敗訊息，不發全域失敗 toast
    meta: { errorToast: false },
    mutationFn: (input: PersonalCreateInput) => api.post<PersonalItem>('/personal', input),
    onSuccess: (item) => {
      qc.setQueryData<PersonalItem[]>(key, (prev) => [item, ...(prev ?? [])]);
      recordTodoCreate(qc, key, item);
      return qc.invalidateQueries({ queryKey: key });
    },
  });
}

export type TodoPatch = PersonalUpdateInput & { id: number };

const bySort = (a: PersonalItem, b: PersonalItem) => a.sortOrder - b.sortOrder || a.id - b.id;

/** 樂觀套用 PATCH：與後端一致，status 與 isDone 保持同步 */
export function applyPatch(item: PersonalItem, patch: PersonalUpdateInput): PersonalItem {
  const next = { ...item, ...patch } as PersonalItem;
  if (patch.status !== undefined) next.isDone = patch.status === 'done';
  else if (patch.isDone !== undefined) {
    if (patch.isDone) next.status = 'done';
    else if (item.status === 'done') next.status = 'todo';
  }
  return next;
}

/** PATCH：樂觀更新，失敗還原（錯誤由呼叫端顯示） */
export function useUpdateTodo() {
  const qc = useQueryClient();
  const key = useMyTodoKey();
  return useMutation({
    // 表單 / 頁面自行顯示失敗訊息，不發全域失敗 toast
    meta: { errorToast: false },
    mutationFn: ({ id, ...patch }: TodoPatch) => api.patch<PersonalItem>(`/personal/${id}`, patch),
    onMutate: async ({ id, ...patch }) => {
      await qc.cancelQueries({ queryKey: key });
      const prev = qc.getQueryData<PersonalItem[]>(key);
      qc.setQueryData<PersonalItem[]>(key, (list) =>
        list?.map((i) => (i.id === id ? applyPatch(i, patch) : i)).sort(bySort),
      );
      return { prev };
    },
    onError: (_err, _vars, ctx) => {
      if (ctx?.prev) qc.setQueryData(key, ctx.prev);
    },
    onSuccess: (item, { id: _id, ...patch }, ctx) => {
      qc.setQueryData<PersonalItem[]>(key, (list) =>
        list?.map((i) => (i.id === item.id ? item : i)).sort(bySort),
      );
      recordTodoUpdate(
        qc,
        key,
        ctx?.prev?.find((i) => i.id === item.id),
        patch,
        item,
      );
    },
    onSettled: () => qc.invalidateQueries({ queryKey: key }),
  });
}

export function useDeleteTodo() {
  const qc = useQueryClient();
  const key = useMyTodoKey();
  return useMutation({
    // 表單 / 頁面自行顯示失敗訊息，不發全域失敗 toast
    meta: { errorToast: false },
    mutationFn: (id: number) => api.delete<{ ok: true }>(`/personal/${id}`),
    onMutate: async (id) => {
      await qc.cancelQueries({ queryKey: key });
      const prev = qc.getQueryData<PersonalItem[]>(key);
      qc.setQueryData<PersonalItem[]>(key, (list) => list?.filter((i) => i.id !== id));
      return { prev };
    },
    onError: (_err, _id, ctx) => {
      if (ctx?.prev) qc.setQueryData(key, ctx.prev);
    },
    onSuccess: (_res, id, ctx) => {
      const item = ctx?.prev?.find((i) => i.id === id);
      if (item) recordTodoDelete(qc, key, item);
    },
    onSettled: () => qc.invalidateQueries({ queryKey: key }),
  });
}

export function useClearDoneTodos() {
  const qc = useQueryClient();
  const key = useMyTodoKey();
  return useMutation({
    // 表單 / 頁面自行顯示失敗訊息，不發全域失敗 toast
    meta: { errorToast: false },
    mutationFn: () => api.delete<{ ok: true; deleted: number }>('/personal/done'),
    onSuccess: () => {
      qc.setQueryData<PersonalItem[]>(key, (list) => list?.filter((i) => i.status !== 'done'));
      return qc.invalidateQueries({ queryKey: key });
    },
  });
}

/* ── 標記 ─────────────────────── */

/** 從任何已載入的任務查詢中找出任務（樂觀加入「我標記的」用） */
function findCachedTask(qc: QueryClient, taskId: number): Task | undefined {
  const detail = qc.getQueryData<Task>(queryKeys.tasks.detail(taskId));
  if (detail) return detail;
  for (const [, data] of qc.getQueriesData<Task[] | Task>({ queryKey: queryKeys.tasks.all })) {
    if (Array.isArray(data)) {
      const t = data.find((x) => x.id === taskId);
      if (t) return t;
    }
  }
  for (const [, data] of qc.getQueriesData<PinnedTask[]>({ queryKey: personalKeys.all })) {
    if (Array.isArray(data)) {
      const p = data.find((x) => x && typeof x === 'object' && 'task' in x && x.task.id === taskId);
      if (p) return p.task;
    }
  }
  return undefined;
}

/** 標記 / 取消標記登入者自己的任務；樂觀更新全站共用的「我的標記」查詢 */
export function useTogglePin() {
  const qc = useQueryClient();
  const me = useCurrentUser()?.id ?? 0;
  const key = personalKeys.pins(me);
  return useMutation({
    mutationFn: async ({ taskId, pinned }: { taskId: number; pinned: boolean }): Promise<void> => {
      if (pinned) await api.put<PersonalItem>(`/personal/pins/${taskId}`);
      else await api.delete<{ ok: true }>(`/personal/pins/${taskId}`);
    },
    onMutate: async ({ taskId, pinned }) => {
      await qc.cancelQueries({ queryKey: key });
      const prev = qc.getQueryData<PinnedTask[]>(key);
      if (pinned) {
        const task = findCachedTask(qc, taskId);
        if (task) {
          const t = Date.now();
          const pin: PersonalItem = {
            id: -taskId,
            userId: me,
            title: '',
            note: '',
            detail: '',
            status: 'todo',
            dueDate: null,
            isDone: false,
            taskId,
            sortOrder: 0,
            createdAt: t,
            updatedAt: t,
          };
          qc.setQueryData<PinnedTask[]>(key, (list) => [
            { pin, task },
            ...(list ?? []).filter((p) => p.task.id !== taskId),
          ]);
        }
      } else {
        qc.setQueryData<PinnedTask[]>(key, (list) => list?.filter((p) => p.task.id !== taskId));
      }
      return { prev };
    },
    onError: (_err, _vars, ctx) => {
      if (ctx?.prev) qc.setQueryData(key, ctx.prev);
    },
    onSettled: () => qc.invalidateQueries({ queryKey: key }),
  });
}

/* ── 我的工作：任務與個人待辦依時間分組 ─────────────────────── */

const NO_TODOS: PersonalItem[] = [];

export type Agenda = {
  ready: boolean;
  error: unknown;
  retry: () => void;
  today: string;
  groups: AgendaGroup[];
  counts: AgendaCounts;
  done: Task[];
};

/** 某位成員的「我的工作」資料：指派給他的任務＋他的個人待辦，依時間分組（頁首摘要與清單共用） */
export function useAgenda(userId: number): Agenda {
  const filters = useMemo(() => ({ ...emptyFilters(), assignee: [userId] }), [userId]);
  const tasks = useTasks(filters);
  const todos = useTodos(userId);
  const statuses = useStatusesById();
  // 跨過午夜時自動換日（每分鐘檢查一次）
  const today = todayString(useNow(60_000));
  // 個人待辦載入失敗時仍顯示任務（待辦卡片會自己顯示錯誤）
  const todoList = todos.data ?? (todos.isError ? NO_TODOS : undefined);
  const taskList = tasks.data;
  const ready = taskList != null && statuses.size > 0 && todoList != null;

  const computed = useMemo(() => {
    const groups = ready ? buildAgenda(taskList, todoList, statuses, today) : [];
    return { groups, counts: agendaCounts(groups), done: ready ? doneTasks(taskList, statuses) : [] };
  }, [ready, taskList, todoList, statuses, today]);

  return {
    ...computed,
    ready,
    today,
    error: !ready && tasks.isError ? tasks.error : null,
    retry: () => void tasks.refetch(),
  };
}

/* ── 等我回覆（docs/design/ui-b-p2.md §5） ─────────────────────── */

/** 放在 ['inbox'] 底下：SSE 收到自己的 notification 流水時會一起重抓（lib/sync.ts） */
const awaitingKey = ['inbox', 'awaiting-reply'] as const;
/** 一次看幾則未讀通知（後端上限 100） */
const AWAITING_SCAN = 100;
/** 最多列幾個任務 */
export const AWAITING_MAX = 8;

/**
 * 「等我回覆」：別人在討論中 @ 我、我還沒處理的任務。不改資料表，用現有的兩個 API 推得：
 * 1. 站內通知中還沒讀的「提到你」（同一個任務只留最新一則）；
 * 2. 再看那個任務的討論：被提到之後我已經留過言的就不列。
 * 只能查自己的通知，所以只在看自己的頁面時使用（enabled）。
 */
export function useAwaitingReply(enabled: boolean) {
  const me = useCurrentUser()?.id;
  const inbox = useQuery({
    queryKey: awaitingKey,
    queryFn: ({ signal }) => api.get<InboxPage>(`/inbox?unread=1&limit=${AWAITING_SCAN}`, { signal }),
    enabled: enabled && me != null,
    refetchInterval: listPollInterval,
  });
  const candidates = useMemo(
    () => mentionCandidates(inbox.data?.items ?? []).slice(0, AWAITING_MAX),
    [inbox.data],
  );
  // 鍵在 ['taskComments', taskId] 底下：有人（含自己）留言時會重抓；任務被刪除時不再重抓（lib/sync.ts 的 isTaskDetailOf）
  const checks = useQueries({
    queries: candidates.map((c) => ({
      queryKey: [...commentKeys.task(c.taskId!), 'reply-check'] as const,
      queryFn: ({ signal }: { signal: AbortSignal }) =>
        api.get<ThreadsPage>(`/tasks/${c.taskId}/comments`, { signal }),
      enabled: enabled && me != null,
      retry: false,
    })),
  });
  const items: InboxItem[] = candidates.filter((c, i) => {
    const threads = checks[i]?.data?.threads;
    return !(threads && me != null && hasRepliedSince(threads, me, c.createdAt));
  });
  return {
    items,
    isLoading: inbox.isPending && enabled,
    isError: inbox.isError && !inbox.data,
    error: inbox.error,
    refetch: () => void inbox.refetch(),
  };
}

/** 「不用回覆了」：把這個任務所有未讀的「提到你」通知標為已讀（鈴鐺的未讀數一起更新） */
export function useDismissAwaiting() {
  const qc = useQueryClient();
  const mark = useMarkInboxRead();
  return (item: InboxItem) => {
    const all = qc.getQueryData<InboxPage>(awaitingKey)?.items ?? [];
    const ids = all
      .filter((i) => i.event === 'mentioned' && i.readAt == null && i.taskId === item.taskId)
      .map((i) => i.id);
    if (!ids.includes(item.id)) ids.push(item.id);
    const readAt = Date.now();
    qc.setQueryData<InboxPage>(
      awaitingKey,
      (d) => d && { ...d, items: d.items.map((i) => (ids.includes(i.id) ? { ...i, readAt } : i)) },
    );
    mark.mutate({ ids }, { onSettled: () => void qc.invalidateQueries({ queryKey: awaitingKey }) });
  };
}
