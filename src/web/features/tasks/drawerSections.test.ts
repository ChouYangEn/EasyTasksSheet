import { describe, expect, it } from 'vitest';
import type { PropertyDef, PropertyType } from '../../../shared/properties.ts';
import type { Task } from '../../../shared/tasks.ts';
import { morePropsSummary, pinAfterToggle, sectionOpen, sectionPinKey } from './drawerSections.ts';
import { propertyColumn } from './model.ts';

const T0 = Date.UTC(2026, 10, 24);

function task(p: Partial<Task> = {}): Task {
  return {
    id: 1,
    projectId: 1,
    title: '任務',
    description: '',
    statusId: 1,
    assigneeId: null,
    priority: 'none',
    startDate: null,
    dueDate: null,
    estimateHours: null,
    progress: 0,
    sortOrder: 1,
    custom: {},
    createdBy: null,
    updatedBy: null,
    deletedAt: null,
    createdAt: T0,
    updatedAt: T0,
    ...p,
  };
}

const prop = (id: number, name: string, type: PropertyType, options: PropertyDef['options'] = []) =>
  propertyColumn({ id, projectId: null, name, type, options, sortOrder: id, createdAt: T0, updatedAt: T0 });

const LK = { userName: (id: number) => (id === 7 ? '晴恩' : undefined) };

describe('sectionOpen：更多區塊要不要展開', () => {
  it('有內容就展開，沒內容收合', () => {
    expect(sectionOpen(null, 2, false)).toBe(true);
    expect(sectionOpen(null, 0, false)).toBe(false);
  });
  it('還在載入（count 未知）先當成沒有內容', () => {
    expect(sectionOpen(null, undefined, false)).toBe(false);
  });
  it('使用者記住「空的也展開」時，沒內容也展開', () => {
    expect(sectionOpen(null, 0, true)).toBe(true);
    expect(sectionOpen(null, undefined, true)).toBe(true);
  });
  it('這次親手切換過就照使用者的（有內容也可以先收起來）', () => {
    expect(sectionOpen(false, 3, true)).toBe(false);
    expect(sectionOpen(true, 0, false)).toBe(true);
  });
  it('這次開抽屜曾經有內容：清空後仍保持展開（不在操作到一半時收走），除非使用者自己收起來', () => {
    expect(sectionOpen(null, 0, false, true)).toBe(true);
    expect(sectionOpen(null, undefined, false, true)).toBe(true);
    expect(sectionOpen(false, 0, false, true)).toBe(false);
  });
});

describe('pinAfterToggle：偏好只記空的區塊', () => {
  it('空的區塊：展開就記住、收合就取消', () => {
    expect(pinAfterToggle(0, true)).toBe(true);
    expect(pinAfterToggle(0, false)).toBe(false);
    expect(pinAfterToggle(undefined, true)).toBe(true);
  });
  it('有內容的區塊：不改偏好（下一個有內容的任務照樣自動展開）', () => {
    expect(pinAfterToggle(2, false)).toBeNull();
    expect(pinAfterToggle(2, true)).toBeNull();
  });
  it('每個區塊有自己的鍵', () => {
    expect(sectionPinKey('deps')).not.toBe(sectionPinKey('automations'));
  });
});

describe('morePropsSummary：收合時看得出哪些屬性有填', () => {
  it('全部是預設值 → 空', () => {
    expect(morePropsSummary(task(), [], LK, T0)).toEqual([]);
  });
  it('內建屬性只列不是預設值的', () => {
    expect(
      morePropsSummary(
        task({ priority: 'high', startDate: '2026-11-24', estimateHours: 24, progress: 60 }),
        [],
        LK,
        T0,
      ),
    ).toEqual(['優先度 高', '開始 11/24', '工時 24 小時', '進度 60%']);
    expect(morePropsSummary(task({ estimateHours: 1.5 }), [], LK, T0)).toEqual(['工時 1.5 小時']);
    expect(morePropsSummary(task({ estimateHours: 0 }), [], LK, T0)).toEqual(['工時 0 小時']);
  });
  it('跨年的開始日帶年份', () => {
    expect(morePropsSummary(task({ startDate: '2027-01-05' }), [], LK, T0)).toEqual(['開始 2027/01/05']);
  });
  it('自訂欄位：有填才列，依型別顯示', () => {
    const cols = [
      prop(1, '樣品編號', 'text'),
      prop(2, '次數', 'number'),
      prop(3, '類型', 'select', [
        { id: 'a', label: '實驗' },
        { id: 'b', label: '報告' },
      ]),
      prop(4, '標籤', 'multi_select', [
        { id: 'x', label: '急' },
        { id: 'y', label: '外部' },
      ]),
      prop(5, '送件日', 'date'),
      prop(6, '已校正', 'checkbox'),
      prop(7, '文件', 'url'),
      prop(8, '協作', 'person'),
      prop(9, '備註', 'text'),
    ];
    const t = task({
      custom: {
        1: 'A-12',
        2: 3,
        3: 'b',
        4: ['x', 'y'],
        5: '2026-12-01',
        6: true,
        7: 'https://example.com/a/very/long/path',
        8: 7,
      },
    });
    expect(morePropsSummary(t, cols, LK, T0)).toEqual([
      '樣品編號 A-12',
      '次數 3',
      '類型 報告',
      '標籤 急、外部',
      '送件日 12/01',
      '已校正',
      '文件',
      '協作 晴恩',
    ]);
  });
  it('沒勾的勾選框、清空的多選、找不到的選項都不列；太長的文字會截短', () => {
    const cols = [
      prop(1, '已校正', 'checkbox'),
      prop(2, '標籤', 'multi_select', [{ id: 'x', label: '急' }]),
      prop(3, '類型', 'select', [{ id: 'a', label: '實驗' }]),
      prop(4, '備註', 'text'),
    ];
    const t = task({ custom: { 1: false, 2: [], 3: 'gone', 4: '這是一段超過十二個字的很長很長的備註' } });
    expect(morePropsSummary(t, cols, LK, T0)).toEqual(['備註 這是一段超過十二個字的…']);
  });
  it('找不到名字的成員只列欄位名', () => {
    expect(morePropsSummary(task({ custom: { 8: 99 } }), [prop(8, '協作', 'person')], LK, T0)).toEqual([
      '協作',
    ]);
  });
});
