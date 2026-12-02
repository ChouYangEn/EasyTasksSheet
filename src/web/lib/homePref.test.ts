import { describe, expect, it } from 'vitest';
import { canChooseHome, homePrefKey, resolveHome } from './homePref.ts';

describe('首頁偏好', () => {
  it('管理者以上才能選', () => {
    expect(canChooseHome('user')).toBe(false);
    expect(canChooseHome('manager')).toBe(true);
    expect(canChooseHome('root')).toBe(true);
  });

  it('預設是我的工作', () => {
    expect(resolveHome({ id: 1, role: 'manager' }, null)).toBe('me');
    expect(resolveHome({ id: 1, role: 'root' }, '')).toBe('me');
    expect(resolveHome(null, 'team')).toBe('me');
  });

  it('管理者存了團隊近況才會改', () => {
    expect(resolveHome({ id: 1, role: 'manager' }, 'team')).toBe('team');
    expect(resolveHome({ id: 1, role: 'root' }, 'team')).toBe('team');
    expect(resolveHome({ id: 1, role: 'manager' }, 'overview')).toBe('me');
  });

  it('一般成員即使 localStorage 有值也是我的工作（例如降為成員之後）', () => {
    expect(resolveHome({ id: 1, role: 'user' }, 'team')).toBe('me');
  });

  it('依帳號分開存', () => {
    expect(homePrefKey(3)).toBe('ts.home.3');
    expect(homePrefKey(3)).not.toBe(homePrefKey(4));
  });
});
