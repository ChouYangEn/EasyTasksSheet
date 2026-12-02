import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type {
  AutomationRule,
  AutomationRuleInput,
  AutomationRuleUpdate,
  AutomationRun,
  AutomationScanResult,
  AutomationSchedule,
  AutomationScope,
  TaskAutomations,
} from '../../../shared/automations.ts';
import { api } from '../../lib/api.ts';
import { queryKeys } from '../../lib/queryClient.ts';
import { listPollInterval } from '../../lib/sync.ts';

/*
 * 自動化規則 hooks（docs/design/automations.md）。查詢鍵都以 'automations' 開頭：
 * SSE 收到 automation（規則異動 / 執行）或 task 變更時整組重抓（lib/sync.ts 的 ENTITY_QUERY_KEYS）。
 */
export const automationKeys = {
  all: ['automations'] as const,
  list: (scope: AutomationScope | 'all') => ['automations', 'list', scope] as const,
  task: (taskId: number) => ['automations', 'task', taskId] as const,
  runs: (ruleId: number) => ['automations', 'runs', ruleId] as const,
  recentRuns: ['automations', 'runs', 'recent'] as const,
  schedule: ['automations', 'schedule'] as const,
};

export function useAutomationRules(scope: AutomationScope | 'all' = 'all') {
  return useQuery({
    queryKey: automationKeys.list(scope),
    queryFn: ({ signal }) =>
      api.get<AutomationRule[]>(scope === 'all' ? '/automations' : `/automations?scope=${scope}`, { signal }),
    refetchInterval: listPollInterval,
  });
}

export function useTaskAutomations(taskId: number, enabled = true) {
  return useQuery({
    queryKey: automationKeys.task(taskId),
    queryFn: ({ signal }) => api.get<TaskAutomations>(`/tasks/${taskId}/automations`, { signal }),
    enabled,
    refetchInterval: listPollInterval,
  });
}

export function useRuleRuns(ruleId: number, enabled = true) {
  return useQuery({
    queryKey: automationKeys.runs(ruleId),
    queryFn: ({ signal }) => api.get<AutomationRun[]>(`/automations/${ruleId}/runs?limit=50`, { signal }),
    enabled,
  });
}

export function useRecentRuns(enabled = true) {
  return useQuery({
    queryKey: automationKeys.recentRuns,
    queryFn: ({ signal }) => api.get<AutomationRun[]>('/automations/runs?limit=50', { signal }),
    enabled,
    refetchInterval: listPollInterval,
  });
}

/** 日期觸發的每日排程（每天幾點檢查、最後一次檢查的結果） */
export function useAutomationSchedule(enabled = true) {
  return useQuery({
    queryKey: automationKeys.schedule,
    queryFn: ({ signal }) => api.get<AutomationSchedule>('/automations/schedule', { signal }),
    enabled,
    staleTime: 60_000,
  });
}

/** 「立即檢查」日期觸發的規則（需 automations.manage_all） */
export function useScanNow() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => api.post<AutomationScanResult>('/automations/scan', {}),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: automationKeys.all });
      void qc.invalidateQueries({ queryKey: queryKeys.tasks.all });
    },
  });
}

/** 規則異動後：規則與活動歷史重抓 */
function useInvalidate() {
  const qc = useQueryClient();
  return () => {
    void qc.invalidateQueries({ queryKey: automationKeys.all });
    void qc.invalidateQueries({ queryKey: ['audit'] });
  };
}

/** 建立規則；驗證失敗由呼叫端顯示訊息（不發全域 toast） */
export function useCreateRule() {
  const invalidate = useInvalidate();
  return useMutation({
    meta: { errorToast: false },
    mutationFn: (input: AutomationRuleInput) => api.post<AutomationRule>('/automations', input),
    onSuccess: invalidate,
  });
}

export function useUpdateRule() {
  const invalidate = useInvalidate();
  return useMutation({
    meta: { errorToast: false },
    mutationFn: ({ id, patch }: { id: number; patch: AutomationRuleUpdate }) =>
      api.patch<AutomationRule>(`/automations/${id}`, patch),
    onSuccess: invalidate,
  });
}

export function useDeleteRule() {
  const invalidate = useInvalidate();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: number) => api.delete<{ ok: true }>(`/automations/${id}`),
    onSuccess: () => {
      invalidate();
      void qc.invalidateQueries({ queryKey: queryKeys.tasks.all });
    },
  });
}
