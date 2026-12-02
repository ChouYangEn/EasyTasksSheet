import { describe, expect, it } from 'vitest';
import { isChildActive, isInSection, NAV_ENTRIES, NAV_SECTIONS, TASK_VIEWS, visibleSections } from './nav.ts';

const labels = (caps: string[]) =>
  visibleSections(new Set(caps)).map((s) => [s.label, s.entries.map((e) => e.label)] as const);

describe('側欄導覽', () => {
  it('一般成員：我的 / 團隊 / 工具三組，沒有管理', () => {
    expect(labels([])).toEqual([
      ['我的', ['我的工作', '通知']],
      ['團隊', ['任務', '團隊近況', '回報箱']],
      ['工具', ['工程追蹤', '自動化']],
    ]);
  });

  it('管理區依權限逐項顯示；資料同步有任一同步權限就顯示', () => {
    expect(labels(['members.manage', 'audit.view']).at(-1)).toEqual(['管理', ['成員管理', '稽核紀錄']]);
    expect(labels(['sync.manage']).at(-1)).toEqual(['管理', ['資料同步']]);
    expect(labels(['sync.resolve']).at(-1)).toEqual(['管理', ['資料同步']]);
    expect(
      labels([
        'members.manage',
        'data.export_json',
        'sync.resolve',
        'audit.view',
        'permissions.configure',
        'integrations.manage',
      ]).at(-1),
    ).toEqual(['管理', ['成員管理', '資料管理', '資料同步', '稽核紀錄', '權限設定', '通知與串聯']]);
  });

  it('任務的子項：清單 · 看板 · 月曆 · 甘特圖，與頂層檢視順序一致，沒有延遲鏈', () => {
    const tasks = NAV_ENTRIES.find((e) => e.key === 'tasks')!;
    expect(tasks.children!.map((c) => c.label)).toEqual(['清單', '看板', '月曆', '甘特圖']);
    expect(tasks.children!.map((c) => c.key)).toEqual([...TASK_VIEWS]);
    expect(TASK_VIEWS as readonly string[]).not.toContain('delay-link');
  });

  it('延遲鏈頁算在甘特圖底下', () => {
    const gantt = NAV_ENTRIES.find((e) => e.key === 'tasks')!.children!.find((c) => c.key === 'gantt')!;
    expect(isChildActive(gantt, '/tasks/gantt')).toBe(true);
    expect(isChildActive(gantt, '/tasks/delay-link')).toBe(true);
    expect(isChildActive(gantt, '/tasks/delay-link/')).toBe(true);
    expect(isChildActive(gantt, '/tasks/list')).toBe(false);
  });

  it('在管理頁時管理區視為所在區段（用來自動展開）', () => {
    const admin = NAV_SECTIONS.find((s) => s.key === 'admin')!;
    expect(admin.collapsible).toBe(true);
    expect(isInSection(admin, '/admin/users')).toBe(true);
    expect(isInSection(admin, '/admin/data/sync')).toBe(true);
    expect(isInSection(admin, '/me')).toBe(false);
    expect(isInSection(admin, '/team')).toBe(false);
  });

  it('改名與搬家後沒有殘留的舊項目', () => {
    const all = NAV_ENTRIES.map((e) => e.label);
    for (const old of ['總覽', '個人清單', '團隊排程']) expect(all).not.toContain(old);
    expect(NAV_ENTRIES.map((e) => e.to)).not.toContain('/');
    expect(NAV_ENTRIES.map((e) => e.to)).not.toContain('/insights');
  });
});
