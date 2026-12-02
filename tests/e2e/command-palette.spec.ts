import { expect, test, type Page } from '@playwright/test';
import { collectErrors, E2E_USERS, loginViaUi } from '../helpers/e2e.ts';
import { useDataHygiene } from '../helpers/hygiene.ts';
import { bottomNav, openMore } from '../helpers/mobile.ts';

useDataHygiene();

/*
 * 命令面板（Ctrl+K）與快捷鍵說明（?）：docs/design/ui-b-p6.md。
 * 前五個測試全程只用鍵盤；最後一個測頂欄搜尋鈕（滑鼠）與 390px 寬（手機的入口在底部分頁列「更多」的選單裡）。
 */

const P = `E2E命令 ${Date.now()}`;

type Created = { id: number; title: string };

async function createTask(page: Page, data: Record<string, unknown>): Promise<Created> {
  const res = await page.request.post('/api/tasks', { data });
  expect(res.ok()).toBe(true);
  return (await res.json()) as Created;
}

/** 本地日期（與前端 todayString 相同的時區）往前 / 往後 n 天 */
function localDate(offsetDays: number): string {
  const d = new Date();
  d.setDate(d.getDate() + offsetDays);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

const palette = (page: Page) => page.getByRole('dialog', { name: '搜尋或跳到' });
const combo = (page: Page) => page.getByRole('combobox', { name: '搜尋任務或跳到頁面' });
const options = (page: Page) => palette(page).getByRole('option');
const selected = (page: Page) => palette(page).locator('[role="option"][aria-selected="true"]');
const quickAdd = (page: Page) => page.locator('[data-global-quickadd]');

async function meId(page: Page): Promise<number> {
  return (await (await page.request.get('/api/auth/me')).json()).user.id as number;
}

test('Ctrl+K 搜尋任務 → 方向鍵 → Enter 開啟；Esc 關閉且焦點還原；組字中的 Enter 不執行', async ({ page }) => {
  const errors = collectErrors(page);
  await loginViaUi(page, E2E_USERS.member, '/tasks/list');
  errors.length = 0; // 登入前的 /api/auth/me 401 屬正常
  const me = await meId(page);
  const mine = await createTask(page, {
    title: `${P} 夾爪治具組裝`,
    assigneeId: me,
    dueDate: localDate(-3),
  });
  const other = await createTask(page, { title: `${P} 夾爪交期確認` });
  await createTask(page, { title: `${P} PCB改版` });

  // N 聚焦頂欄快速新增 → 在輸入框裡按 Ctrl+K 也能開啟
  await page.keyboard.press('n');
  await expect(quickAdd(page)).toBeFocused();
  await page.keyboard.press('Control+k');
  await expect(palette(page)).toBeVisible();
  await expect(combo(page)).toBeFocused();
  await expect(combo(page)).toHaveAttribute('aria-expanded', 'true');
  // 空輸入：列出可前往的頁面（依權限：一般成員沒有成員管理）
  await expect(palette(page).getByRole('option', { name: /^前往 任務 › 看板/ })).toBeVisible();
  await expect(palette(page).getByRole('option', { name: /成員管理/ })).toHaveCount(0);

  // Esc 關閉，焦點回到開啟前的輸入框
  await page.keyboard.press('Escape');
  await expect(palette(page)).toBeHidden();
  await expect(quickAdd(page)).toBeFocused();

  // 打字搜尋：自己負責的排前面，顯示狀態、負責人與到期提示
  await page.keyboard.press('Control+k');
  await page.keyboard.type(`${P} 夾爪`);
  const taskOptions = palette(page).getByRole('option', { name: /^任務 #/ });
  await expect(taskOptions).toHaveCount(2);
  await expect(taskOptions.nth(0)).toContainText(mine.title);
  await expect(taskOptions.nth(0)).toContainText(E2E_USERS.member.displayName);
  await expect(taskOptions.nth(0)).toContainText('逾期 3 天');
  await expect(taskOptions.nth(1)).toContainText(other.title);
  await expect(taskOptions.nth(1)).toContainText('未指派');
  await expect(taskOptions.nth(0)).toHaveAttribute('aria-selected', 'true');
  // combobox 以 aria-activedescendant 指向選中的那一筆
  const activeId = await combo(page).getAttribute('aria-activedescendant');
  expect(activeId).toBe(await taskOptions.nth(0).getAttribute('id'));

  // 中文輸入法組字中的 Enter（isComposing / keyCode 229）不執行
  await combo(page).evaluate((el) => {
    el.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', isComposing: true, bubbles: true }));
    el.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', keyCode: 229, bubbles: true }));
  });
  await expect(palette(page)).toBeVisible();
  expect(new URL(page.url()).searchParams.get('task')).toBeNull();

  // 方向鍵移動（頭尾相接）→ Enter 開啟第二筆
  await page.keyboard.press('ArrowDown');
  await expect(taskOptions.nth(1)).toHaveAttribute('aria-selected', 'true');
  await page.keyboard.press('ArrowUp');
  await expect(taskOptions.nth(0)).toHaveAttribute('aria-selected', 'true');
  await page.keyboard.press('ArrowUp');
  await expect(options(page).last()).toHaveAttribute('aria-selected', 'true');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowDown');
  await expect(taskOptions.nth(1)).toHaveAttribute('aria-selected', 'true');
  await page.keyboard.press('Enter');
  await expect(palette(page)).toBeHidden();
  await expect(page.getByRole('dialog', { name: other.title })).toBeVisible();
  expect(new URL(page.url()).searchParams.get('task')).toBe(String(other.id));

  // 用編號找：#id 直接是第一筆
  await page.keyboard.press('Control+k');
  await page.keyboard.type(`#${mine.id}`);
  await expect(selected(page)).toContainText(mine.title);
  await page.keyboard.press('Enter');
  await expect(page.getByRole('dialog', { name: mine.title })).toBeVisible();
  expect(errors).toEqual([]);
});

test('Ctrl+K 跳頁：頁面名稱或英文路徑；依權限過濾', async ({ page }) => {
  await loginViaUi(page, E2E_USERS.member, '/tasks/list');
  await page.keyboard.press('Control+k');
  await page.keyboard.type('看板');
  // 頁面名稱完全相同：「前往」排最前面，Enter 直接跳
  await expect(selected(page)).toHaveAccessibleName(/^前往 任務 › 看板/);
  await page.keyboard.press('Enter');
  await expect(palette(page)).toBeHidden();
  await expect(page).toHaveURL(/\/tasks\/kanban$/);

  // 英文路徑也找得到（沒有符合的任務時，頁面排在「新增任務」之前）
  await page.keyboard.press('Control+k');
  await page.keyboard.type('gantt');
  await expect(palette(page).getByText('沒有符合的任務')).toBeVisible();
  await expect(selected(page)).toHaveAccessibleName(/^前往 任務 › 甘特圖/);
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/\/tasks\/gantt$/);

  // 一般成員找不到管理頁
  await page.keyboard.press('Control+k');
  await page.keyboard.type('成員管理');
  await expect(palette(page).getByText('沒有符合的任務')).toBeVisible();
  await expect(palette(page).getByRole('option', { name: /^前往/ })).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(palette(page)).toBeHidden();
});

test('管理者可以從命令面板跳到管理頁', async ({ page }) => {
  await loginViaUi(page, E2E_USERS.admin, '/tasks/list');
  await page.keyboard.press('Control+k');
  await page.keyboard.type('成員管理');
  await expect(selected(page)).toHaveAccessibleName(/^前往 成員管理/);
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/\/admin\/users$/);
});

test('Ctrl+K 新增任務並指派給我', async ({ page }) => {
  await loginViaUi(page, E2E_USERS.member, '/tasks/list');
  const me = await meId(page);
  const title = `${P} 買螺絲`;
  await page.keyboard.press('Control+k');
  await page.keyboard.type(title);
  // 沒有符合的任務與頁面：第一筆就是「新增任務」
  await expect(palette(page).getByText('沒有符合的任務')).toBeVisible();
  await expect(selected(page)).toHaveAccessibleName(`新增任務「${title}」，指派給我`);
  await page.keyboard.press('Enter');
  await expect(palette(page)).toBeHidden();
  await expect(page.getByText('已建立任務')).toBeVisible();

  const res = await page.request.get(`/api/tasks?q=${encodeURIComponent(title)}`);
  const found = (await res.json()) as { title: string; assigneeId: number | null }[];
  expect(found).toHaveLength(1);
  expect(found[0]).toMatchObject({ title, assigneeId: me });

  // 剛建立的任務馬上搜尋得到
  await page.keyboard.press('Control+k');
  await page.keyboard.type(title);
  await expect(selected(page)).toHaveAccessibleName(new RegExp(`^任務 #\\d+ ${title}`));
  await expect(selected(page)).toContainText(E2E_USERS.member.displayName);
  await page.keyboard.press('Escape');
});

test('? 顯示快捷鍵說明；在輸入框內不觸發；也可從命令面板開啟', async ({ page }) => {
  await loginViaUi(page, E2E_USERS.member, '/tasks/list');
  const help = page.getByRole('dialog', { name: '快捷鍵說明' });

  await page.keyboard.press('?');
  await expect(help).toBeVisible();
  await expect(help.getByRole('heading', { name: '全站' })).toBeVisible();
  await expect(help.getByRole('heading', { name: '跳頁' })).toBeVisible();
  await expect(help.getByRole('heading', { name: '看板' })).toBeVisible();
  await expect(help.getByRole('heading', { name: '甘特圖' })).toBeVisible();
  await expect(help.getByText('搜尋任務、跳到頁面、常用動作')).toBeVisible();
  await expect(help.getByRole('img', { name: 'Ctrl+K' })).toBeVisible();
  await expect(help.getByRole('img', { name: 'G 然後 K' })).toBeVisible();
  // 內容比畫面長時可以直接用鍵盤捲到最後
  await page.setViewportSize({ width: 1280, height: 600 });
  await expect(help.getByRole('heading', { name: '任務詳情' })).not.toBeInViewport();
  await page.keyboard.press('End');
  await expect(help.getByRole('heading', { name: '任務詳情' })).toBeInViewport();
  await page.keyboard.press('Escape');
  await expect(help).toBeHidden();

  // 游標在輸入框裡：? 只是打字
  await page.keyboard.press('n');
  await expect(quickAdd(page)).toBeFocused();
  await page.keyboard.type('?');
  await expect(quickAdd(page)).toHaveValue('?');
  await expect(help).toBeHidden();
  await page.keyboard.press('Escape');

  // 命令面板的輸入框裡打 ? 也不會直接跳出說明，而是找到「快捷鍵說明」這個動作
  await page.keyboard.press('Control+k');
  await page.keyboard.type('?');
  await expect(help).toBeHidden();
  await expect(selected(page)).toHaveAccessibleName('快捷鍵說明');
  await page.keyboard.press('Enter');
  await expect(palette(page)).toBeHidden();
  await expect(help).toBeVisible();
  // 說明開著時 Ctrl+K 不搶（一次只開一個對話框）
  await page.keyboard.press('Control+k');
  await expect(palette(page)).toBeHidden();
  await page.keyboard.press('Escape');
  await expect(help).toBeHidden();
});

test('頂欄搜尋鈕：滑鼠也能開啟；390px 寬從「更多」選單開啟', async ({ page }) => {
  await loginViaUi(page, E2E_USERS.member, '/tasks/list');
  const task = await createTask(page, { title: `${P} 手機搜尋` });
  const button = page.getByRole('button', { name: '搜尋或跳到…' });

  // 桌面寬：按鈕上有文字與快捷鍵提示
  await page.setViewportSize({ width: 1280, height: 800 });
  await expect(button).toContainText('搜尋或跳到…');
  await expect(button).toContainText('K');
  await button.click();
  await expect(combo(page)).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(button).toBeFocused();

  // 手機寬（docs/design/ui-b-p4.md）：頂欄只留標題、鈴鐺、頭像，搜尋在「更多」選單最上面；
  // 面板不超出畫面，點結果開啟任務
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(bottomNav(page)).toBeVisible();
  await expect(button).toHaveCount(0);
  await (await openMore(page)).getByRole('button', { name: /搜尋/ }).click();
  await expect(palette(page)).toBeVisible();
  const box = await palette(page).boundingBox();
  expect(box).not.toBeNull();
  expect(box!.x).toBeGreaterThanOrEqual(0);
  expect(box!.x + box!.width).toBeLessThanOrEqual(390);
  await combo(page).fill(task.title);
  await palette(page)
    .getByRole('option', { name: new RegExp(`^任務 #${task.id} `) })
    .click();
  await expect(palette(page)).toBeHidden();
  await expect(page.getByRole('dialog', { name: task.title })).toBeVisible();
});
