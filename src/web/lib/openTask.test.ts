import { afterEach, describe, expect, it, vi } from 'vitest';

// taskRoutePath 的結果會交給 router.navigate（router 會自己加 basename），所以必須是「不含子路徑前綴」的路由路徑
describe('taskRoutePath', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.resetModules();
  });

  it('根目錄部署：保留原路徑並加上 ?task', async () => {
    const { taskRoutePath } = await import('./openTask.ts');
    expect(taskRoutePath(10, 'http://h/tasks/list?view=a')).toBe('/tasks/list?view=a&task=10');
    expect(taskRoutePath(null, 'http://h/tasks/list?task=10')).toBe('/tasks/list');
  });

  it('子路徑部署（/easytasks/）：去掉前綴，避免變成 /easytasks/easytasks/... 找不到頁面', async () => {
    vi.stubEnv('BASE_URL', '/easytasks/');
    vi.resetModules();
    const { taskRoutePath } = await import('./openTask.ts');
    expect(taskRoutePath(10, 'http://h/easytasks/')).toBe('/?task=10');
    expect(taskRoutePath(10, 'http://h/easytasks')).toBe('/?task=10');
    expect(taskRoutePath(7, 'http://h/easytasks/tasks/kanban?task=3')).toBe('/tasks/kanban?task=7');
    expect(taskRoutePath(null, 'http://h/easytasks/me?task=3&x=1')).toBe('/me?x=1');
  });
});
