import { describe, expect, it } from 'vitest';
import type { AutomationRule } from '../../../shared/automations.ts';
import { ACTION_DEFS, actionDef, type Lookups } from './actions.ts';
import {
  canEditGlobalRule,
  changeActionType,
  cleanTrigger,
  decodeStatusPick,
  defaultRuleName,
  describeConditions,
  describeTrigger,
  draftFromRule,
  draftToInput,
  emptyDraft,
  encodeStatusPick,
  firstDoneStatusId,
  hasDeletedTask,
  isScheduledTrigger,
  lastAutomation,
  newAction,
  quickDoneRule,
  ruleSentence,
  validateDraft,
} from './model.ts';

const lk: Lookups = {
  statusName: (id) =>
    id == null
      ? '任何狀態'
      : (({ 1: '待辦', 2: '進行中', 4: '完成' } as Record<number, string>)[id] ?? '已刪除的狀態'),
  userName: (id) => (id == null ? '未指派' : (({ 7: 'Bob' } as Record<number, string>)[id] ?? `成員 #${id}`)),
  projectName: (id) => (id === 1 ? '預設專案' : '已刪除的專案'),
  taskTitle: (id) =>
    id == null
      ? '（未選擇任務）'
      : (({ 10: 'A 審查', 11: 'B 實作' } as Record<number, string>)[id] ?? `任務 #${id}`),
  propertyName: () => '標籤',
  optionLabel: (_p, o) => (o === 'bug' ? 'Bug' : o),
};

function rule(over: Partial<AutomationRule> = {}): AutomationRule {
  return {
    id: 1,
    name: '審查自動完成',
    enabled: true,
    scope: 'task',
    taskId: 10,
    trigger: { type: 'status_changed', taskId: 11, fromStatusId: null, toStatusId: null, toCategory: 'done' },
    conditions: {},
    actions: [{ type: 'set_status', target: 'task', taskId: 10, statusId: 4 }],
    createdBy: 1,
    updatedBy: 1,
    createdAt: 1,
    updatedAt: 1,
    lastRunAt: null,
    lastRunStatus: null,
    tasks: {},
    ...over,
  };
}

describe('規則句子', () => {
  it('單一任務規則：從所屬任務看是「本任務」', () => {
    expect(ruleSentence(rule(), lk)).toBe('當「B 實作」變成完成，就把本任務設為「完成」');
    // 從被監看的任務看
    expect(ruleSentence(rule(), lk, 11)).toBe('當本任務變成完成，就把「A 審查」設為「完成」');
  });

  it('全域規則：任何任務、條件、多個動作', () => {
    const r = rule({
      scope: 'global',
      taskId: null,
      trigger: { type: 'status_changed', fromStatusId: 2, toStatusId: 4, toCategory: null },
      conditions: {
        projectIds: [1],
        assigneeIds: [7, null],
        priorities: ['high', 'urgent'],
        property: { propertyId: 3, optionIds: ['bug'] },
      },
      actions: [
        { type: 'set_assignee', target: 'trigger', assigneeId: null },
        { type: 'add_comment', target: 'trigger', body: '完成了，辛苦了' },
      ],
    });
    expect(ruleSentence(r, lk)).toBe(
      '當任何任務的狀態從「進行中」變成「完成」（專案是「預設專案」、負責人是Bob或未指派、優先度是高或緊急、「標籤」含「Bug」），就取消該任務的負責人，並在該任務的討論區留言「完成了，辛苦了」',
    );
  });

  it('各種觸發', () => {
    expect(describeTrigger({ type: 'status_changed' }, 'global', lk)).toBe('當任何任務的狀態改變');
    expect(describeTrigger({ type: 'status_changed', fromStatusId: 1 }, 'global', lk)).toBe(
      '當任何任務的狀態從「待辦」改成其他狀態',
    );
    expect(describeTrigger({ type: 'status_changed', toCategory: 'doing' }, 'global', lk)).toBe(
      '當任何任務的狀態變成進行中類的狀態',
    );
    expect(describeTrigger({ type: 'assignee_changed', assigneeId: 7 }, 'global', lk)).toBe(
      '當任何任務被指派給 Bob',
    );
    expect(describeTrigger({ type: 'assignee_changed', taskId: 11 }, 'task', lk, 10)).toBe(
      '當「B 實作」被指派給某人',
    );
    expect(describeTrigger({ type: 'task_created' }, 'global', lk)).toBe('當有新任務建立');
    expect(describeConditions({}, lk)).toBe('');
  });

  it('留言內容過長時截斷；未知動作類型只顯示代碼', () => {
    const long = '很長'.repeat(30);
    const r = rule({ actions: [{ type: 'add_comment', target: 'task', taskId: 10, body: long }] });
    expect(ruleSentence(r, lk)).toContain('…」');
    expect(ruleSentence(rule({ actions: [{ type: 'send_email', to: 'x' }] }), lk)).toBe(
      '當「B 實作」變成完成，就執行「send_email」',
    );
  });
});

describe('狀態選項編碼', () => {
  it('any / 類別 / 狀態互轉', () => {
    expect(encodeStatusPick(null)).toBe('any');
    expect(encodeStatusPick(4)).toBe('s:4');
    expect(encodeStatusPick(4, 'done')).toBe('cat:done');
    expect(decodeStatusPick('any')).toEqual({ statusId: null, category: null });
    expect(decodeStatusPick('s:4')).toEqual({ statusId: 4, category: null });
    expect(decodeStatusPick('cat:doing')).toEqual({ statusId: null, category: 'doing' });
  });
});

describe('草稿', () => {
  it('單一任務規則的預設：監看任務未選、動作作用在本任務並設為完成', () => {
    const d = emptyDraft('task', 10, 4);
    expect(d.trigger).toEqual({
      type: 'status_changed',
      taskId: null,
      fromStatusId: null,
      toStatusId: null,
      toCategory: 'done',
    });
    expect(d.actions).toEqual([{ type: 'set_status', statusId: 4, target: 'task', taskId: 10 }]);
    expect(validateDraft(d)).toBe('請選擇要監看的任務');
    d.trigger.taskId = 11;
    expect(validateDraft(d)).toBeNull();
  });

  it('全域規則預設作用在觸發的任務；換動作類型保留目標', () => {
    const a = newAction('add_comment', 'global', null, 4);
    expect(a).toEqual({ type: 'add_comment', body: '', target: 'trigger' });
    expect(
      changeActionType({ type: 'set_status', target: 'task', taskId: 5, statusId: 4 }, 'set_assignee', 4),
    ).toEqual({
      type: 'set_assignee',
      assigneeId: null,
      target: 'task',
      taskId: 5,
    });
  });

  it('檢查', () => {
    const d = emptyDraft('global', null, 4);
    expect(validateDraft({ ...d, actions: [] })).toBe('請至少加入一個動作');
    expect(validateDraft({ ...d, actions: [{ type: 'add_comment', target: 'trigger', body: '  ' }] })).toBe(
      '請輸入留言內容',
    );
    expect(validateDraft({ ...d, actions: [{ type: 'set_status', target: 'task', statusId: 4 }] })).toBe(
      '請選擇動作要套用的任務',
    );
    expect(validateDraft({ ...d, actions: [{ type: 'set_status', target: 'trigger' }] })).toBe(
      '請選擇要改成的狀態',
    );
    expect(validateDraft({ ...emptyDraft('task', 1, 4), trigger: { type: 'task_created', taskId: 2 } })).toBe(
      '單一任務規則不能用「建立任務」觸發',
    );
    expect(validateDraft({ ...d, name: 'x'.repeat(101) })).toBe('名稱最多 100 字');
  });

  it('送出時只帶需要的欄位；未填名稱用句子命名', () => {
    expect(
      cleanTrigger({ type: 'assignee_changed', taskId: 3, fromStatusId: 1, assigneeId: 7 }, 'global'),
    ).toEqual({
      type: 'assignee_changed',
      assigneeId: 7,
    });
    expect(
      cleanTrigger({ type: 'status_changed', taskId: 3, toStatusId: 4, toCategory: 'done' }, 'task'),
    ).toEqual({
      type: 'status_changed',
      taskId: 3,
      fromStatusId: null,
      toCategory: 'done',
      toStatusId: null,
    });
    const d = draftFromRule(rule({ name: '' }));
    const input = draftToInput(d, lk);
    expect(input.name).toBe('「B 實作」變成完成，就把「A 審查」設為「完成」');
    expect(input).toMatchObject({ scope: 'task', taskId: 10, conditions: {} });
    // 全域規則才送條件；空條件不送
    const g = { ...emptyDraft('global', null, 4), conditions: { projectIds: [], priorities: ['high'] } };
    expect(draftToInput(g, lk).conditions).toEqual({ priorities: ['high'] });
    const named = defaultRuleName(
      {
        ...g,
        actions: [
          { type: 'add_comment', target: 'trigger', body: 'x'.repeat(80) },
          { type: 'set_assignee', target: 'trigger', assigneeId: 7 },
        ],
      },
      lk,
    );
    expect(named).toHaveLength(60);
    expect(named.endsWith('…')).toBe(true);
  });
});

describe('其他', () => {
  it('快速規則：B 完成時把本任務設為完成', () => {
    expect(quickDoneRule(10, { id: 11, title: 'B 實作' }, 4)).toEqual({
      name: '「B 實作」完成時，完成本任務',
      scope: 'task',
      taskId: 10,
      trigger: {
        type: 'status_changed',
        taskId: 11,
        fromStatusId: null,
        toStatusId: null,
        toCategory: 'done',
      },
      conditions: {},
      actions: [{ type: 'set_status', target: 'task', taskId: 10, statusId: 4 }],
    });
  });

  it('第一個完成類狀態', () => {
    expect(
      firstDoneStatusId([
        { id: 9, category: 'done', sortOrder: 5 },
        { id: 4, category: 'done', sortOrder: 4 },
        { id: 1, category: 'todo', sortOrder: 1 },
      ]),
    ).toBe(4);
    expect(firstDoneStatusId(undefined)).toBeNull();
  });

  it('最後一次由自動化更新：autoAt 等於 updatedAt', () => {
    expect(lastAutomation({ autoAt: 5, autoRuleName: 'R', updatedAt: 5 })).toBe('R');
    expect(lastAutomation({ autoAt: 5, autoRuleName: 'R', updatedAt: 6 })).toBeNull();
    expect(lastAutomation({ updatedAt: 6 })).toBeNull();
  });

  it('規則提到的任務被刪除', () => {
    expect(hasDeletedTask(rule())).toBe(false);
    expect(
      hasDeletedTask(rule({ tasks: { '11': { id: 11, title: 'B', statusId: 1, deleted: true } } })),
    ).toBe(true);
  });

  it('動作註冊表：每個類型都有名稱與預設值，未知類型有後備', () => {
    for (const d of ACTION_DEFS) {
      expect(d.label).not.toBe('');
      expect(typeof d.defaults({ doneStatusId: 4 })).toBe('object');
    }
    expect(actionDef('nope')).toMatchObject({ type: 'nope', hasTarget: false });
    expect(actionDef('set_assignee').describe({ type: 'set_assignee', assigneeId: 7 }, '本任務', lk)).toBe(
      '把本任務指派給 Bob',
    );
  });
});

describe('日期觸發（到期 / 逾期 / 開始日）', () => {
  it('句子讀成「當任務到期前 1 天且未完成，就…」', () => {
    const notify = { type: 'notify_users', to: ['assignee'], channels: ['inbox'] };
    expect(
      ruleSentence(
        rule({ scope: 'global', taskId: null, trigger: { type: 'due_soon', days: 1 }, actions: [notify] }),
        lk,
      ),
    ).toBe('當任務到期前 1 天且未完成，就站內通知負責人');
    expect(describeTrigger({ type: 'due_soon', days: 0 }, 'global', lk)).toBe('當任務到期當天且未完成');
    expect(describeTrigger({ type: 'overdue' }, 'global', lk)).toBe('當任務已逾期且未完成');
    expect(describeTrigger({ type: 'start_reached' }, 'global', lk)).toBe('當任務的開始日到了且未完成');
    // 單一任務規則：從所屬任務看是「本任務」
    expect(describeTrigger({ type: 'due_soon', taskId: 10, days: 3 }, 'task', lk, 10)).toBe(
      '當本任務到期前 3 天且未完成',
    );
    expect(
      ruleSentence(
        rule({
          scope: 'global',
          taskId: null,
          trigger: { type: 'overdue' },
          actions: [{ type: 'add_comment', target: 'trigger', body: '{task} 逾期了' }],
        }),
        lk,
      ),
    ).toBe('當任務已逾期且未完成，就在該任務的討論區留言「{task} 逾期了」');
    expect(isScheduledTrigger('overdue')).toBe(true);
    expect(isScheduledTrigger('status_changed')).toBe(false);
  });

  it('送出與檢查：到期前天數 0–60 的整數', () => {
    expect(cleanTrigger({ type: 'due_soon', days: 2, toCategory: 'done' }, 'global')).toEqual({
      type: 'due_soon',
      days: 2,
    });
    expect(cleanTrigger({ type: 'due_soon' }, 'global')).toEqual({ type: 'due_soon', days: 1 });
    expect(cleanTrigger({ type: 'overdue', taskId: 10 }, 'task')).toEqual({ type: 'overdue', taskId: 10 });
    const d = emptyDraft('global', null, 4);
    expect(validateDraft({ ...d, trigger: { type: 'due_soon', days: 0 } })).toBeNull();
    expect(validateDraft({ ...d, trigger: { type: 'due_soon', days: 61 } })).toMatch('0–60');
    expect(validateDraft({ ...d, trigger: { type: 'due_soon', days: 1.5 } })).toMatch('整數');
    expect(validateDraft({ ...d, trigger: { type: 'due_soon' } })).toMatch('到期前天數');
    // 單一任務規則也可以用日期觸發（仍需選監看的任務）
    const t = emptyDraft('task', 10, 4);
    expect(validateDraft({ ...t, trigger: { type: 'overdue', taskId: null } })).toBe('請選擇要監看的任務');
    expect(validateDraft({ ...t, trigger: { type: 'overdue', taskId: 10 } })).toBeNull();
  });
});

describe('全域規則的編輯權限', () => {
  it('成員只能改自己建立的；manage_all 可改全部；沒有 manage 都不行', () => {
    const r = rule({ scope: 'global', taskId: null, createdBy: 5 });
    expect(canEditGlobalRule(r, 5, { manage: true, manageAll: false })).toBe(true);
    expect(canEditGlobalRule(r, 6, { manage: true, manageAll: false })).toBe(false);
    expect(canEditGlobalRule(r, 6, { manage: true, manageAll: true })).toBe(true);
    expect(canEditGlobalRule({ createdBy: null }, 6, { manage: true, manageAll: false })).toBe(false);
    expect(canEditGlobalRule(r, 5, { manage: false, manageAll: true })).toBe(false);
    expect(canEditGlobalRule(r, null, { manage: true, manageAll: false })).toBe(false);
  });
});
