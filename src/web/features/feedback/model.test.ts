import { describe, expect, it } from 'vitest';
import type { FeedbackItem } from '../../../shared/feedback.ts';
import { dayLabel, monthDay, WEEKDAY_LABELS } from '../calendar/dates.ts';
import {
  applyFilters,
  applyPatch,
  canConvert,
  canModify,
  convertDescription,
  groupItems,
  readFilters,
  writeFilters,
} from './model.ts';

let seq = 0;
const mk = (over: Partial<FeedbackItem> = {}): FeedbackItem => {
  seq += 1;
  return {
    id: seq,
    projectId: null,
    kind: 'problem',
    title: `t${seq}`,
    body: '',
    status: 'open',
    scheduledDate: null,
    reporterId: 1,
    assigneeId: null,
    updatedBy: 1,
    createdAt: seq * 1000,
    updatedAt: seq * 1000,
    ...over,
  };
};

describe('URL 篩選', () => {
  it('讀取時忽略無效值（含舊的 scheduled）、去重；寫回時保留其他參數', () => {
    const f = readFilters(new URLSearchParams('kind=bug&status=open,zzz,open,resolved,scheduled&task=3'));
    expect(f).toEqual({ kind: null, status: ['open', 'resolved'] });
    expect(readFilters(new URLSearchParams('kind=feedback')).kind).toBe('feedback');
    const sp = writeFilters(new URLSearchParams('task=3'), { kind: 'problem', status: ['converted'] });
    expect(sp.toString()).toBe('task=3&kind=problem&status=converted');
    expect(writeFilters(sp, { kind: null, status: [] }).toString()).toBe('task=3');
  });

  it('applyFilters 同時依類型與狀態', () => {
    const a = mk({ kind: 'problem', status: 'open' });
    const b = mk({ kind: 'feedback', status: 'converted', taskId: 9 });
    const c = mk({ kind: 'problem', status: 'resolved' });
    expect(applyFilters([a, b, c], { kind: null, status: [] })).toEqual([a, b, c]);
    expect(applyFilters([a, b, c], { kind: 'problem', status: [] })).toEqual([a, c]);
    expect(applyFilters([a, b, c], { kind: null, status: ['converted', 'resolved'] })).toEqual([b, c]);
  });
});

describe('分群與排序', () => {
  it('待處理建立新→舊、已轉任務轉換新→舊、已解決更新新→舊', () => {
    const o1 = mk();
    const o2 = mk();
    const c1 = mk({ status: 'converted', taskId: 1, convertedAt: 10 });
    const c2 = mk({ status: 'converted', taskId: 2, convertedAt: 20 });
    const r1 = mk({ status: 'resolved', updatedAt: 99_000 });
    const r2 = mk({ status: 'resolved', updatedAt: 1 });
    const g = groupItems([o1, c1, r2, o2, c2, r1]);
    expect(g.open.map((i) => i.id)).toEqual([o2.id, o1.id]);
    expect(g.converted.map((i) => i.id)).toEqual([c2.id, c1.id]);
    expect(g.resolved.map((i) => i.id)).toEqual([r1.id, r2.id]);
  });
});

describe('樂觀更新 applyPatch（與後端相同的狀態推導）', () => {
  it('排程日不影響狀態；解決 / 重新開啟依是否已轉任務', () => {
    const item = mk();
    const s = applyPatch(item, { scheduledDate: '2026-11-26' }, 5);
    expect(s).toMatchObject({ status: 'open', scheduledDate: '2026-11-26', updatedAt: 5 });
    const r = applyPatch(s, { resolved: true });
    expect(r).toMatchObject({ status: 'resolved', scheduledDate: '2026-11-26' });
    expect('resolved' in r).toBe(false);
    expect(applyPatch(r, { resolved: false }).status).toBe('open');
    const conv = mk({ status: 'resolved', taskId: 7 });
    expect(applyPatch(conv, { resolved: false }).status).toBe('converted');
  });
});

describe('權限與轉任務', () => {
  it('回報者本人或管理者可修改', () => {
    const item = mk({ reporterId: 5 });
    expect(canModify(item, 5, false)).toBe(true);
    expect(canModify(item, 6, false)).toBe(false);
    expect(canModify(item, 6, true)).toBe(true);
    expect(canModify(mk({ reporterId: null }), null, false)).toBe(false);
  });
  it('可轉成任務：有權限、未轉換（或任務已刪除）、未解決', () => {
    expect(canConvert(mk(), true)).toBe(true);
    expect(canConvert(mk(), false)).toBe(false);
    expect(canConvert(mk({ status: 'converted', taskId: 3 }), true)).toBe(false);
    expect(canConvert(mk({ status: 'converted', taskId: 3, taskDeleted: true }), true)).toBe(true);
    expect(canConvert(mk({ status: 'resolved' }), true)).toBe(false);
  });
  it('預填描述帶入回報內容與回報人', () => {
    const at = new Date(2026, 11, 1, 10).getTime();
    expect(convertDescription(mk({ body: ' 讀數偏高 ', createdAt: at }), 'Alice')).toBe(
      '讀數偏高\n\n（來自回報箱，回報人：Alice，2026/12/1 回報）',
    );
    expect(convertDescription(mk({ createdAt: at }), null)).toBe('（來自回報箱，回報人：—，2026/12/1 回報）');
  });
});

describe('日期文字（任務月曆共用）', () => {
  it('週一起始；日期說明', () => {
    expect(WEEKDAY_LABELS).toEqual(['一', '二', '三', '四', '五', '六', '日']);
    expect(dayLabel('2026-11-24')).toBe('11 月 24 日 星期二');
    expect(monthDay('2026-01-05')).toBe('1/5');
  });
});
