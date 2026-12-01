import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type {
  Channel,
  ChannelInput,
  ChannelName,
  ChannelPatch,
  EmailSettings,
  EmailSettingsInput,
  Integrations,
  NotificationPrefs,
  NotificationPrefsPatch,
  OutboxEntry,
  OutboxStatus,
  TestResult,
} from '../../../shared/notifications.ts';
import { api } from '../../lib/api.ts';

/** 通知串聯（docs/design/notifications.md）：個人偏好（/api/notifications）與後台（/api/admin/integrations） */
export const notifyKeys = {
  prefs: ['notifications', 'prefs'] as const,
  channels: ['notifications', 'channels'] as const,
  admin: ['admin', 'integrations'] as const,
  outbox: (status: OutboxStatus | 'all') => ['admin', 'integrations', 'outbox', status] as const,
};

// ── 個人 ──

export function useNotificationPrefs() {
  return useQuery({
    queryKey: notifyKeys.prefs,
    queryFn: ({ signal }) => api.get<NotificationPrefs>('/notifications/prefs', { signal }),
  });
}

export function useUpdateNotificationPrefs() {
  const qc = useQueryClient();
  return useMutation({
    meta: { errorToast: false },
    mutationFn: (patch: NotificationPrefsPatch) =>
      api.patch<NotificationPrefs>('/notifications/prefs', patch),
    onSuccess: (p) => {
      qc.setQueryData(notifyKeys.prefs, p);
      void qc.invalidateQueries({ queryKey: ['profile'] });
    },
  });
}

export function useSendMyTest() {
  return useMutation({
    meta: { errorToast: false },
    mutationFn: () => api.post<TestResult>('/notifications/test', {}),
  });
}

/** 頻道名稱（自動化規則的「貼到頻道」選單） */
export function useChannelNames(enabled = true) {
  return useQuery({
    queryKey: notifyKeys.channels,
    queryFn: ({ signal }) => api.get<ChannelName[]>('/notifications/channels', { signal }),
    enabled,
    staleTime: 60_000,
  });
}

// ── 後台 ──

export function useIntegrations(enabled = true) {
  return useQuery({
    queryKey: notifyKeys.admin,
    queryFn: ({ signal }) => api.get<Integrations>('/admin/integrations', { signal }),
    enabled,
  });
}

function useRefresh() {
  const qc = useQueryClient();
  return () => {
    void qc.invalidateQueries({ queryKey: notifyKeys.admin });
    void qc.invalidateQueries({ queryKey: notifyKeys.channels });
    void qc.invalidateQueries({ queryKey: notifyKeys.prefs });
  };
}

export function useSaveEmail() {
  const refresh = useRefresh();
  return useMutation({
    meta: { errorToast: false },
    mutationFn: (input: EmailSettingsInput) => api.put<EmailSettings>('/admin/integrations/email', input),
    onSuccess: refresh,
  });
}

export function useTestEmail() {
  const refresh = useRefresh();
  return useMutation({
    meta: { errorToast: false },
    mutationFn: (to: string) => api.post<TestResult>('/admin/integrations/email/test', to ? { to } : {}),
    onSettled: refresh,
  });
}

export function useSaveNotifySettings() {
  const refresh = useRefresh();
  return useMutation({
    mutationFn: (s: { includeCommentBody: boolean }) => api.put('/admin/integrations/settings', s),
    onSuccess: refresh,
  });
}

export function useCreateChannel() {
  const refresh = useRefresh();
  return useMutation({
    meta: { errorToast: false },
    mutationFn: (input: ChannelInput) => api.post<Channel>('/admin/integrations/channels', input),
    onSuccess: refresh,
  });
}

export function useUpdateChannel() {
  const refresh = useRefresh();
  return useMutation({
    meta: { errorToast: false },
    mutationFn: ({ id, ...patch }: ChannelPatch & { id: number }) =>
      api.patch<Channel>(`/admin/integrations/channels/${id}`, patch),
    onSuccess: refresh,
  });
}

export function useDeleteChannel() {
  const refresh = useRefresh();
  return useMutation({
    mutationFn: (id: number) => api.delete(`/admin/integrations/channels/${id}`),
    onSuccess: refresh,
  });
}

export function useTestChannel() {
  const refresh = useRefresh();
  return useMutation({
    meta: { errorToast: false },
    mutationFn: (id: number) => api.post<TestResult>(`/admin/integrations/channels/${id}/test`, {}),
    onSettled: refresh,
  });
}

export function useOutbox(status: OutboxStatus | 'all', enabled = true) {
  return useQuery({
    queryKey: notifyKeys.outbox(status),
    queryFn: ({ signal }) =>
      api.get<OutboxEntry[]>(`/admin/integrations/outbox${status === 'all' ? '' : `?status=${status}`}`, {
        signal,
      }),
    enabled,
    refetchInterval: 10_000,
  });
}

export function useRetryOutbox() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: number) =>
      api.post<{ ok: boolean; message: string }>(`/admin/integrations/outbox/${id}/retry`, {}),
    onSuccess: () => void qc.invalidateQueries({ queryKey: notifyKeys.admin }),
  });
}
