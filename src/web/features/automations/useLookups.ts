import { useMemo } from 'react';
import type { AutomationRule, RuleTaskRef } from '../../../shared/automations.ts';
import { emptyFilters } from '../../lib/filters.ts';
import { useProjectsById, useProperties, useStatusesById, useTasks, useUsersById } from '../../lib/hooks.ts';
import { useChannelNames } from '../integrations/api.ts';
import type { Lookups } from './actions.ts';

/** 合併多條規則提到的任務（規則 API 的 tasks 欄位） */
export function mergeRefs(rules: AutomationRule[] | undefined): Record<string, RuleTaskRef> {
  const out: Record<string, RuleTaskRef> = {};
  for (const r of rules ?? []) Object.assign(out, r.tasks);
  return out;
}

const NO_REFS: Record<string, RuleTaskRef> = {};

/**
 * 規則句子用的名稱查詢：狀態 / 成員 / 專案 / 自訂欄位取全站快取；任務先看規則帶回的 refs，再看任務清單。
 * withTaskList：另外載入全部任務清單（編輯對話框剛選的任務還不在 refs 裡時用）。
 * 任務詳情與自動化頁不載入（規則帶回的 refs 已足夠），避免抽屜多一個「全部任務」的查詢、拖慢任務相關的重抓。
 */
export function useLookups(
  refs: Record<string, RuleTaskRef> = NO_REFS,
  { withTaskList = false }: { withTaskList?: boolean } = {},
): Lookups {
  const statuses = useStatusesById();
  const users = useUsersById();
  const projects = useProjectsById();
  const properties = useProperties().data;
  const tasks = useTasks(emptyFilters(), { enabled: withTaskList }).data;
  const channels = useChannelNames().data;
  return useMemo(() => {
    const channelById = new Map((channels ?? []).map((c) => [c.id, c]));
    const taskById = new Map((tasks ?? []).map((t) => [t.id, t.title]));
    const propById = new Map((properties ?? []).map((p) => [p.id, p]));
    return {
      statusName: (id) => (id == null ? '任何狀態' : (statuses.get(id)?.name ?? '已刪除的狀態')),
      userName: (id) => (id == null ? '未指派' : (users.get(id)?.displayName ?? `成員 #${id}`)),
      projectName: (id) => projects.get(id)?.name ?? '已刪除的專案',
      taskTitle: (id) => {
        if (id == null) return '（未選擇任務）';
        const ref = refs[String(id)];
        if (ref?.deleted) return `${ref.title ?? `任務 #${id}`}（已刪除）`;
        return ref?.title ?? taskById.get(id) ?? `任務 #${id}`;
      },
      propertyName: (id) => propById.get(id)?.name ?? '已刪除的欄位',
      optionLabel: (pid, oid) => propById.get(pid)?.options.find((o) => o.id === oid)?.label ?? oid,
      channelName: (id) => {
        if (id == null) return '（未選頻道）';
        const c = channelById.get(id);
        if (!c) return `已刪除的頻道 #${id}`;
        return c.enabled ? c.name : `${c.name}（已停用）`;
      },
    };
  }, [statuses, users, projects, properties, tasks, refs, channels]);
}
