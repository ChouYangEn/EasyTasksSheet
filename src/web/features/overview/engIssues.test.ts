import { describe, expect, it } from 'vitest';
import type { EngStatus, ManualIssue } from '../../../shared/engManual.ts';
import { overviewIssues } from './engIssues.ts';

const issue = (id: number, status: string, updatedAt: number): ManualIssue => ({
  id,
  title: `i${id}`,
  description: '',
  project: '',
  status,
  assigneeId: null,
  url: null,
  githubRepo: null,
  githubNumber: null,
  githubState: null,
  syncedAt: null,
  createdBy: null,
  updatedBy: null,
  createdAt: 0,
  updatedAt,
});

const st = (key: string, category: 'open' | 'closed'): EngStatus =>
  ({ key, label: key, color: 'gray', category, kind: 'issue', isArchived: false }) as unknown as EngStatus;
const statuses = [st('open', 'open'), st('blocked', 'open'), st('closed', 'closed'), st('c_done', 'closed')];

describe('總覽的工程問題', () => {
  it('只算未結案（依狀態類別，含自訂狀態），依更新時間新到舊、最多 N 筆', () => {
    const list = [
      issue(1, 'open', 10),
      issue(2, 'closed', 99),
      issue(3, 'blocked', 30),
      issue(4, 'c_done', 50),
      issue(5, 'open', 20),
      issue(6, 'open', 20),
    ];
    const r = overviewIssues(list, statuses, 3);
    expect(r.openCount).toBe(4);
    expect(r.items.map((i) => i.id)).toEqual([3, 6, 5]);
  });
  it('沒有未結案時為 0 筆', () => {
    expect(overviewIssues([issue(1, 'closed', 1)], statuses)).toEqual({ openCount: 0, items: [] });
    expect(overviewIssues([], statuses)).toEqual({ openCount: 0, items: [] });
  });
});
