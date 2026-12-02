import { expect, type Locator, type Page } from '@playwright/test';
import type { E2EUser } from './e2e.ts';

/*
 * 手機外殼（寬度 < 768px，docs/design/ui-b-p4.md）的共用操作。
 * 手機沒有側欄，tests/helpers/e2e.ts 的 loginViaUi（以側欄出現判斷登入完成）不適用，改用這裡的 loginMobile。
 */

export const PHONE = { width: 390, height: 844 } as const;

/** 底部分頁列 */
export const bottomNav = (page: Page): Locator => page.getByRole('navigation', { name: '底部分頁列' });

/** 底部分頁列的其中一格（我的 / 任務 / 通知是連結；＋ 與 更多是按鈕） */
export function bottomTab(page: Page, name: '我的' | '任務' | '通知' | '新增任務' | '更多'): Locator {
  const nav = bottomNav(page);
  if (name === '新增任務' || name === '更多') return nav.getByRole('button', { name, exact: true });
  // 通知有未讀時的無障礙名稱是「通知（N 則未讀）」
  return nav.getByRole('link', { name: name === '通知' ? /^通知/ : name });
}

/** 以登入頁登入（手機寬度）並等底部分頁列出現 */
export async function loginMobile(page: Page, user: E2EUser, next = '/') {
  await page.goto(next === '/' ? '/login' : `/login?next=${encodeURIComponent(next)}`);
  await page.getByLabel('帳號').fill(user.username);
  await page.getByLabel('密碼', { exact: true }).fill(user.password);
  await page.getByRole('button', { name: '登入' }).click();
  await expect(bottomNav(page)).toBeVisible();
}

/** 「更多」選單（從右側滑出） */
export const moreDrawer = (page: Page): Locator => page.getByRole('dialog', { name: '更多', exact: true });

/** 打開「更多」選單（已開著就不動） */
export async function openMore(page: Page): Promise<Locator> {
  const toggle = bottomTab(page, '更多');
  if ((await toggle.getAttribute('aria-expanded')) !== 'true') await toggle.click();
  await expect(moreDrawer(page)).toBeVisible();
  return moreDrawer(page);
}

/** 底部新增面板 */
export const addSheet = (page: Page): Locator => page.getByTestId('add-sheet');

/** 點「＋」打開新增面板，回傳輸入框（已取得焦點） */
export async function openAddSheet(page: Page): Promise<Locator> {
  await bottomTab(page, '新增任務').click();
  const input = addSheet(page).getByRole('textbox', { name: '任務標題' });
  await expect(input).toBeFocused();
  return input;
}

/** 手機的任務詳情（全螢幕） */
export const mobileDrawer = (page: Page): Locator => page.locator('aside.task-drawer:not([data-leaving])');

type Box = { x: number; y: number; width: number; height: number };

/**
 * 等元素停下來（進場動畫結束）再回傳它的位置：連續兩次量到同樣的位置才算。
 * 底部新增面板、「更多」選單、全螢幕詳情都有滑入動畫，動畫途中量到的位置不能拿來斷言。
 */
export async function settledBox(el: Locator): Promise<Box> {
  await expect(el).toBeVisible();
  let last = '';
  let box: Box | null = null;
  await expect
    .poll(
      async () => {
        box = await el.boundingBox();
        const now = JSON.stringify(box);
        const same = box != null && now === last;
        last = now;
        return same;
      },
      { intervals: [60] },
    )
    .toBe(true);
  return box!;
}

/** 點擊區至少 44 × 44 */
export async function expectTouchTarget(el: Locator, min = 44) {
  const box = await settledBox(el);
  expect(box.width, `寬度 ${box.width}`).toBeGreaterThanOrEqual(min - 0.5);
  expect(box.height, `高度 ${box.height}`).toBeGreaterThanOrEqual(min - 0.5);
}

/** 整個元素都在視窗的寬度內（沒有被擠到要橫向捲動才看得到） */
export async function expectInViewportWidth(el: Locator, width: number = PHONE.width) {
  const box = await settledBox(el);
  expect(box.x).toBeGreaterThanOrEqual(-0.5);
  expect(box.x + box.width).toBeLessThanOrEqual(width + 0.5);
}

/** 頁面沒有水平捲軸 */
export async function expectNoHorizontalScroll(page: Page) {
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(overflow).toBeLessThanOrEqual(0);
}
