import { expect, type Locator, type Page } from '@playwright/test';

/*
 * 任務詳情抽屜（減量版面，docs/design/ui-b-p3.md）的共用操作：
 * 屬性區只留三列，其餘在「更多屬性」；依賴 / 相關任務 / 自動化在「更多」裡，沒有內容時是收合的；
 * 討論區沒有留言時只有一列輸入框。既有 spec 要操作這些地方時先用這裡的函式展開。
 */

export type DrawerSection = 'deps' | 'relations' | 'automations';

const drawerOf = (page: Page) => page.locator('aside.task-drawer:not([data-leaving])');

/** 「更多」裡的區塊外框（data-count＝內容筆數，載入完成才有；data-open＝展開中） */
export const drawerSection = (page: Page, name: DrawerSection): Locator =>
  drawerOf(page).getByTestId(`drawer-sec-${name}`);

/** 展開「更多」裡的區塊：等數量載入完（有內容會自動展開），還收著才點一下 */
export async function openDrawerSection(page: Page, name: DrawerSection): Promise<Locator> {
  const section = drawerSection(page, name);
  await expect(section).toHaveAttribute('data-count', /^\d+$/);
  const toggle = section.locator(':scope > button.td-toggle');
  if ((await toggle.getAttribute('aria-expanded')) !== 'true') await toggle.click();
  await expect(toggle).toHaveAttribute('aria-expanded', 'true');
  return section;
}

/** 展開「更多屬性」（優先度、開始日、預估工時、進度、自訂欄位）；已展開就不動 */
export async function openDrawerMoreProps(page: Page): Promise<void> {
  const toggle = drawerOf(page).getByTestId('drawer-more-props');
  if ((await toggle.getAttribute('aria-expanded')) !== 'true') await toggle.click();
  await expect(toggle).toHaveAttribute('aria-expanded', 'true');
}

/** 討論區只有一列輸入框時的那一列 */
export const discussionRow = (page: Page): Locator => drawerOf(page).getByTestId('drawer-disc-row');

/**
 * 把焦點放進討論區的輸入框並回傳它：沒有留言時先點那一列輸入框，展開成完整的討論區；
 * 已經是完整討論區就直接點輸入框。
 */
export async function focusDiscussion(page: Page): Promise<Locator> {
  const drawer = drawerOf(page);
  const composer = drawer.locator('section.disc').getByRole('combobox', { name: '討論區訊息' });
  await composer.or(discussionRow(page).getByRole('textbox', { name: '討論區訊息' })).click();
  await expect(composer).toBeFocused();
  return composer;
}
