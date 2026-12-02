import { describe, expect, it } from 'vitest';
import { bottomTabFor } from './bottomTabs.ts';

describe('bottomTabFor：目前頁面屬於底部分頁列的哪一格', () => {
  it('我的工作', () => {
    expect(bottomTabFor('/me')).toBe('me');
    expect(bottomTabFor('/me/')).toBe('me');
  });

  it('任務區的每個檢視（含延遲鏈）', () => {
    for (const p of [
      '/tasks',
      '/tasks/list',
      '/tasks/kanban',
      '/tasks/calendar',
      '/tasks/gantt',
      '/tasks/delay-link',
    ])
      expect(bottomTabFor(p)).toBe('tasks');
  });

  it('通知', () => {
    expect(bottomTabFor('/inbox')).toBe('inbox');
  });

  it('其他頁面都在「更多」裡', () => {
    for (const p of [
      '/team',
      '/team/schedule',
      '/feedback',
      '/eng',
      '/automations',
      '/settings',
      '/admin/users',
      '/nope',
    ])
      expect(bottomTabFor(p)).toBe('more');
  });

  it('只是開頭相同的路徑不算', () => {
    expect(bottomTabFor('/meeting')).toBe('more');
    expect(bottomTabFor('/tasksheet')).toBe('more');
    expect(bottomTabFor('/inbox2')).toBe('more');
  });
});
