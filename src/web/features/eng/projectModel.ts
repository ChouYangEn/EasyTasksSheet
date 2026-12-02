import type { MachineGroup } from '../../../shared/engManual.ts';

/** 工作樹的專案篩選：'' = 全部、'none' = 未對應專案、其餘為專案 id（字串） */
export const PROJECT_ALL = '';
export const PROJECT_NONE = 'none';

export type ProjectFilter = string;

const matches = (projectId: number | null, filter: ProjectFilter) =>
  filter === PROJECT_NONE ? projectId == null : String(projectId) === filter;

/**
 * 依專案篩選電腦分組：只留下所屬專案符合的紀錄與未登記回報；篩完沒有任何內容的電腦整組拿掉
 * （可疑回報待確認屬於電腦層級，只跟著留下來的電腦顯示）。
 */
export function filterGroupsByProject(groups: MachineGroup[], filter: ProjectFilter): MachineGroup[] {
  if (filter === PROJECT_ALL) return groups;
  return groups
    .map((g) => ({
      ...g,
      records: g.records.filter((r) => matches(r.projectId, filter)),
      reports: g.reports.filter((r) => r.registered || matches(r.projectId, filter)),
    }))
    .filter((g) => g.records.length > 0 || g.reports.some((r) => !r.registered && r.missingSince == null));
}

/** 各專案的紀錄筆數（篩選選單用）；key 為專案 id，未對應專案為 'none' */
export function projectCounts(groups: MachineGroup[]): Map<number | 'none', number> {
  const out = new Map<number | 'none', number>();
  for (const g of groups) {
    for (const r of g.records) {
      const k = r.projectId ?? PROJECT_NONE;
      out.set(k, (out.get(k) ?? 0) + 1);
    }
  }
  return out;
}

/** 編輯對話框的專案選項值：auto = 依 repo 自動對應、none = 不屬於任何專案、數字 = 指定專案 */
export type ProjectChoice = 'auto' | 'none' | number;

export function projectChoiceOf(r: { projectSet: boolean; projectId: number | null }): ProjectChoice {
  if (!r.projectSet) return 'auto';
  return r.projectId ?? 'none';
}

/** 選項值 → PATCH 欄位 */
export function projectPatch(c: ProjectChoice): { projectAuto: true } | { projectId: number | null } {
  if (c === 'auto') return { projectAuto: true };
  return { projectId: c === 'none' ? null : c };
}
