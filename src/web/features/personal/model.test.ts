import { describe, expect, it } from 'vitest';
import type { PersonalItem, PersonalStatus } from '../../../shared/personal.ts';
import { applyPatch } from './api.ts';
import { dueLabel, filterCounts, filterTodos, groupTodos, readTodoParam, sectionText } from './model.ts';

describe('dueLabel', () => {
  const now = Date.parse('2026-11-24T10:00:00+08:00');
  it('同年 MM/DD、跨年含年份、無日期為—', () => {
    expect(dueLabel('2026-11-28', false, now)).toEqual({ text: '11/28', overdue: false });
    expect(dueLabel('2027-01-03', false, now)).toEqual({ text: '2027/01/03', overdue: false });
    expect(dueLabel(null, false, now)).toEqual({ text: '—', overdue: false });
  });
  it('逾期只對未完成標示', () => {
    expect(dueLabel('2026-11-20', false, now).overdue).toBe(true);
    expect(dueLabel('2026-11-20', true, now).overdue).toBe(false);
    expect(dueLabel('2026-11-24', false, now).overdue).toBe(false);
  });
});

describe('sectionText', () => {
  it('檢視他人時文案換成成員名稱', () => {
    expect(sectionText(null)).toMatchObject({ work: '我的工作', pinned: '我標記的', todos: '個人待辦' });
    expect(sectionText('王小明')).toMatchObject({
      work: '王小明 的工作',
      pinned: '王小明 標記的',
      todos: '王小明 的個人待辦',
    });
  });
});

const todo = (id: number, status: PersonalStatus, over: Partial<PersonalItem> = {}): PersonalItem => ({
  id,
  userId: 1,
  title: `待辦${id}`,
  note: '',
  detail: '',
  status,
  dueDate: null,
  isDone: status === 'done',
  taskId: null,
  sortOrder: id,
  createdAt: 0,
  updatedAt: 0,
  ...over,
});

describe('個人待辦狀態', () => {
  const list = [
    todo(1, 'todo'),
    todo(2, 'deferred'),
    todo(3, 'doing'),
    todo(4, 'cancelled'),
    todo(5, 'done'),
    todo(6, 'deferred'),
  ];

  it('groupTodos：待處理 + 進行中為主清單；延後 / 取消沉到後面；完成獨立（保持原順序）', () => {
    const g = groupTodos(list);
    expect(g.active.map((i) => i.id)).toEqual([1, 3]);
    expect(g.parked.map((i) => i.id)).toEqual([2, 4, 6]);
    expect(g.done.map((i) => i.id)).toEqual([5]);
  });

  it('filterTodos / filterCounts', () => {
    expect(filterTodos(list, 'all')).toHaveLength(6);
    expect(filterTodos(list, 'deferred').map((i) => i.id)).toEqual([2, 6]);
    expect(filterTodos(list, 'doing').map((i) => i.id)).toEqual([3]);
    expect(filterCounts(list)).toEqual({ all: 6, doing: 1, deferred: 2, cancelled: 1, done: 1 });
  });

  it('applyPatch：status 與 isDone 保持一致（同後端規則）', () => {
    expect(applyPatch(todo(1, 'doing'), { status: 'done' })).toMatchObject({ status: 'done', isDone: true });
    expect(applyPatch(todo(1, 'done'), { status: 'deferred' })).toMatchObject({
      status: 'deferred',
      isDone: false,
    });
    expect(applyPatch(todo(1, 'deferred'), { isDone: true })).toMatchObject({ status: 'done', isDone: true });
    expect(applyPatch(todo(1, 'done'), { isDone: false })).toMatchObject({ status: 'todo', isDone: false });
    expect(applyPatch(todo(1, 'deferred'), { isDone: false })).toMatchObject({
      status: 'deferred',
      isDone: false,
    });
    expect(applyPatch(todo(1, 'todo'), { dueDate: '2026-12-01' }).dueDate).toBe('2026-12-01');
  });

  it('readTodoParam：只接受正整數', () => {
    expect(readTodoParam(new URLSearchParams('todo=12'))).toBe(12);
    expect(readTodoParam(new URLSearchParams('todo=0'))).toBeNull();
    expect(readTodoParam(new URLSearchParams('todo=abc'))).toBeNull();
    expect(readTodoParam(new URLSearchParams(''))).toBeNull();
  });
});
