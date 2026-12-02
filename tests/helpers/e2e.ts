import { expect, type Page } from '@playwright/test';

export { E2E_USERS } from './e2eUsers.ts';

export type E2EUser = { username: string; password: string };

/** 以登入頁登入並等待進入 shell（next 為登入後要前往的路徑） */
export async function loginViaUi(page: Page, user: E2EUser, next = '/') {
  await page.goto(next === '/' ? '/login' : `/login?next=${encodeURIComponent(next)}`);
  await page.getByLabel('帳號').fill(user.username);
  await page.getByLabel('密碼', { exact: true }).fill(user.password);
  await page.getByRole('button', { name: '登入' }).click();
  await expect(page.getByRole('navigation', { name: '主要導覽' })).toBeVisible();
}

/** 側欄的主要導覽 */
export const mainNav = (page: Page) => page.getByRole('navigation', { name: '主要導覽' });

const adminToggle = (page: Page) => mainNav(page).getByRole('button', { name: '管理', exact: true });

/**
 * 展開側欄的「管理」區（預設收起，進入管理頁時才自動展開）。
 * 沒有任何管理權限的人沒有這一區，此時什麼都不做——之後斷言「看不到某個管理連結」才有意義。
 */
export async function openAdminNav(page: Page) {
  const toggle = adminToggle(page);
  if ((await toggle.count()) === 0) return;
  if ((await toggle.getAttribute('aria-expanded')) !== 'true') await toggle.click();
}

/** 等側欄「管理」區出現（權限剛被授予時要等即時同步）並展開，回傳其中的連結 */
export async function adminNavLink(page: Page, name: string, timeout = 5_000) {
  await expect(adminToggle(page)).toBeVisible({ timeout });
  await openAdminNav(page);
  return mainNav(page).getByRole('link', { name, exact: true });
}

/** 收集頁面 console error 與未捕捉例外 */
export function collectErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text());
  });
  page.on('pageerror', (e) => errors.push(e.message));
  return errors;
}
