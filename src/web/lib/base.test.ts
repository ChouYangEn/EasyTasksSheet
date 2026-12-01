import { afterEach, describe, expect, it, vi } from 'vitest';
import { apiUrl, BASE_PATH, stripBase, toRoutePath, withBase } from './base.ts';

// 測試環境的 BASE_URL 為 "/"（根目錄部署）：所有函式都應維持原本的網址
describe('base（根目錄部署）', () => {
  it('BASE_PATH 為空字串', () => expect(BASE_PATH).toBe(''));
  it('apiUrl 加上 /api', () => expect(apiUrl('/tasks?x=1')).toBe('/api/tasks?x=1'));
  it('withBase / stripBase 不改路徑', () => {
    expect(withBase('/login')).toBe('/login');
    expect(stripBase('/me')).toBe('/me');
    expect(toRoutePath('/me?task=1')).toBe('/me?task=1');
  });
});

describe('base（子路徑部署 /easytasks/）', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.resetModules();
  });

  it('toRoutePath 去掉誤傳的前綴，其餘不動', async () => {
    vi.stubEnv('BASE_URL', '/easytasks/');
    vi.resetModules();
    const b = await import('./base.ts');
    expect(b.BASE_PATH).toBe('/easytasks');
    expect(b.toRoutePath('/easytasks/tasks/list?task=10')).toBe('/tasks/list?task=10');
    expect(b.toRoutePath('/easytasks/?task=10')).toBe('/?task=10');
    expect(b.toRoutePath('/easytasks?task=10')).toBe('/?task=10');
    expect(b.toRoutePath('/easytasks')).toBe('/');
    expect(b.toRoutePath('/tasks/list?task=10')).toBe('/tasks/list?task=10');
    expect(b.toRoutePath('/easytasks2/x')).toBe('/easytasks2/x');
  });
});
