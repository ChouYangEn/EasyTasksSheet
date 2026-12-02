import { describe, expect, it } from 'vitest';
import type { MachineGroup } from '../../../shared/engManual.ts';
import {
  filterGroupsByProject,
  PROJECT_ALL,
  PROJECT_NONE,
  projectChoiceOf,
  projectCounts,
  projectPatch,
} from './projectModel.ts';

type Rec = MachineGroup['records'][number];
type Rep = MachineGroup['reports'][number];
const rec = (id: number, projectId: number | null) =>
  ({ id, projectId, path: `C:/r${id}` }) as unknown as Rec;
const rep = (id: number, projectId: number | null, registered = false) =>
  ({ id, projectId, registered, missingSince: null, path: `C:/u${id}` }) as unknown as Rep;
const group = (key: string, records: Rec[], reports: Rep[] = []) =>
  ({ key, machine: key, records, reports, repos: [] }) as unknown as MachineGroup;

const groups = [
  group('A', [rec(1, 10), rec(2, null)], [rep(5, 10), rep(6, 20)]),
  group('B', [rec(3, 20)]),
  group('C', [], [rep(7, null)]),
];

describe('工作樹依專案篩選', () => {
  it('全部：原樣回傳', () => {
    expect(filterGroupsByProject(groups, PROJECT_ALL)).toBe(groups);
  });
  it('指定專案：只留該專案的紀錄與未登記回報，沒有內容的電腦拿掉', () => {
    const out = filterGroupsByProject(groups, '10');
    expect(out.map((g) => g.key)).toEqual(['A']);
    expect(out[0]!.records.map((r) => r.id)).toEqual([1]);
    expect(out[0]!.reports.map((r) => r.id)).toEqual([5]);
    expect(filterGroupsByProject(groups, '20').map((g) => g.key)).toEqual(['A', 'B']);
  });
  it('未對應專案', () => {
    const out = filterGroupsByProject(groups, PROJECT_NONE);
    expect(out.map((g) => g.key)).toEqual(['A', 'C']);
    expect(out[0]!.records.map((r) => r.id)).toEqual([2]);
  });
  it('各專案筆數', () => {
    const c = projectCounts(groups);
    expect(c.get(10)).toBe(1);
    expect(c.get(20)).toBe(1);
    expect(c.get(PROJECT_NONE)).toBe(1);
  });
});

describe('編輯對話框的專案選項', () => {
  it('自動 / 不屬於任何專案 / 指定專案 ↔ PATCH 欄位', () => {
    expect(projectChoiceOf({ projectSet: false, projectId: 3 })).toBe('auto');
    expect(projectChoiceOf({ projectSet: true, projectId: null })).toBe('none');
    expect(projectChoiceOf({ projectSet: true, projectId: 3 })).toBe(3);
    expect(projectPatch('auto')).toEqual({ projectAuto: true });
    expect(projectPatch('none')).toEqual({ projectId: null });
    expect(projectPatch(3)).toEqual({ projectId: 3 });
  });
});
