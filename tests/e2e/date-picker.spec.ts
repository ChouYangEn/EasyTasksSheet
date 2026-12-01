import { expect, test, type Page } from '@playwright/test';
import { collectErrors, E2E_USERS, loginViaUi } from '../helpers/e2e.ts';
import { useDataHygiene } from '../helpers/hygiene.ts';

useDataHygiene();

// 共用日期選擇器（docs/design/date-picker.md）：到期日語意上色（清單 / 看板 / 個人 / 甘特）、
// 就地編輯的文字解析與鍵盤、快捷選項、清除；對話框內的 DateInput（top layer 面板可操作、Esc 不關對話框）
test.describe.configure({ mode: 'serial' });

const pad = (n: number) => String(n).padStart(2, '0');
function day(offset: number): string {
  const d = new Date();
  d.setDate(d.getDate() + offset);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}
/** 清單格的短格式：今年 MM/DD，跨年 YYYY/MM/DD */
const short = (s: string) =>
  s.slice(0, 4) === day(0).slice(0, 4) ? `${s.slice(5, 7)}/${s.slice(8)}` : s.replaceAll('-', '/');
/** 下週一（週一起始） */
function nextMonday(): string {
  const d = new Date();
  const w = d.getDay();
  return day(7 - ((w + 6) % 7));
}

const P = `日期選擇-${Date.now().toString(36)}`;
const OVERDUE = `${P} 逾期`;
const TODAY = `${P} 今天到期`;
const DONE = `${P} 已完成逾期`;
const json = { 'Content-Type': 'application/json' };

async function seed(page: Page) {
  const me = (await (await page.request.get('/api/auth/me')).json()) as { user: { id: number } };
  const statuses = (await (await page.request.get('/api/statuses')).json()) as {
    id: number;
    category: string;
  }[];
  const doing = statuses.find((s) => s.category === 'doing' || s.category === 'in_progress') ?? statuses[1]!;
  const done = statuses.find((s) => s.category === 'done')!;
  const rows = [
    { title: OVERDUE, statusId: doing.id, startDate: day(-10), dueDate: day(-3) },
    { title: TODAY, statusId: doing.id, startDate: day(-2), dueDate: day(0) },
    { title: DONE, statusId: done.id, startDate: day(-9), dueDate: day(-4) },
  ];
  for (const r of rows) {
    const res = await page.request.post('/api/tasks', {
      headers: json,
      data: { ...r, assigneeId: me.user.id },
    });
    expect(res.status()).toBe(201);
  }
}

test('到期日語意上色：逾期 / 今天到期 / 已完成不標（清單、看板、個人清單、甘特）', async ({ page }) => {
  await loginViaUi(page, E2E_USERS.admin, '/');
  const errors = collectErrors(page);
  await seed(page);
  const q = `?q=${encodeURIComponent(P)}`;

  // 清單
  await page.goto(`/tasks/list${q}`);
  const row = (t: string) => page.locator('.tl-row--task').filter({ hasText: t }).first();
  await expect(row(OVERDUE).locator('.tl-field--dueDate [data-due="overdue"]')).toHaveText(
    new RegExp(`^${short(day(-3))}`),
  );
  await expect(row(TODAY).locator('.tl-field--dueDate [data-due="today"]')).toBeVisible();
  await expect(row(DONE).locator('.tl-field--dueDate [data-due="normal"]')).toBeVisible();
  // 逾期色來自語意 token，而不是一般文字色
  const color = (sel: string) =>
    row(OVERDUE)
      .locator(sel)
      .evaluate((el) => getComputedStyle(el).color);
  const bodyColor = await page.locator('body').evaluate((el) => getComputedStyle(el).color);
  expect(await color('.tl-field--dueDate [data-due="overdue"]')).not.toBe(bodyColor);

  // 看板
  await page.goto(`/tasks/kanban${q}`);
  const card = (t: string) => page.getByRole('listitem').filter({ hasText: t }).first();
  await expect(card(OVERDUE).locator('[data-due="overdue"]')).toBeVisible();
  await expect(card(TODAY).locator('[data-due="today"]')).toHaveText(/今天/);

  // 個人清單（指派給我）
  await page.goto('/me');
  await expect(
    page.locator('.pl-task-row', { hasText: OVERDUE }).locator('[data-due="overdue"]'),
  ).toBeVisible();
  await expect(page.locator('.pl-task-row', { hasText: TODAY }).locator('[data-due="today"]')).toBeVisible();

  // 甘特左欄
  await page.goto(`/tasks/gantt${q}`);
  await expect(page.locator('.gantt-task-dates[data-due="overdue"]').first()).toBeVisible();
  await expect(page.locator('.gantt-task-dates[data-due="today"]').first()).toBeVisible();
  expect(errors).toEqual([]);
});

test('就地編輯：打「明天」Enter、方向鍵 + Enter、快捷「下週一」、清除；詳情抽屜顯示星期與逾期天數', async ({
  page,
}) => {
  await loginViaUi(page, E2E_USERS.admin, `/tasks/list?q=${encodeURIComponent(P)}`);
  const errors = collectErrors(page);
  const row = page.locator('.tl-row--task').filter({ hasText: TODAY }).first();
  const cell = row.locator('.tl-field--dueDate');
  const pop = page.getByRole('dialog', { name: '到期日' });

  // 文字解析：明天 → 預覽 → Enter 套用
  await cell.click();
  const input = pop.getByRole('textbox', { name: '到期日' });
  await expect(input).toBeFocused();
  await input.fill('明天');
  await expect(pop.getByText(/按 Enter 套用：/)).toContainText(day(1).replaceAll('-', '/'));
  await input.press('Enter');
  await expect(pop).toHaveCount(0);
  await expect(cell).toContainText(short(day(1)));

  // 看不懂的字：提示，不送出
  await cell.click();
  await pop.getByRole('textbox', { name: '到期日' }).fill('隨便');
  await expect(pop.getByText(/看不懂這個日期/)).toBeVisible();
  await page.keyboard.press('Enter');
  await expect(pop).toBeVisible();
  // ↓ 進月曆（焦點在目前的值），→ 移一天，Enter 選取
  await page.keyboard.press('ArrowDown');
  await expect(pop.getByRole('gridcell', { selected: true })).toBeFocused();
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('Enter');
  await expect(pop).toHaveCount(0);
  await expect(cell).toContainText(short(day(2)));

  // 快捷選項
  await cell.click();
  await pop
    .getByRole('group', { name: '快捷日期' })
    .getByRole('button', { name: /下週一/ })
    .click();
  await expect(cell).toContainText(short(nextMonday()));

  // 清除
  await cell.click();
  await pop.getByRole('button', { name: '清除日期' }).click();
  await expect(cell).toHaveText('—');

  // 詳情抽屜：長格式含星期，逾期寫出天數
  const od = page.locator('.tl-row--task').filter({ hasText: OVERDUE }).first();
  await od.hover();
  await od.getByRole('button', { name: '開啟' }).click();
  const drawerDue = page.locator('.tl-field--dueDate').last();
  await expect(drawerDue.locator('[data-due="overdue"]')).toContainText(/（週.）已逾期 3 天/);
  await page.keyboard.press('Escape');
  expect(errors).toEqual([]);
});

test('對話框內的 DateInput：點開月曆選日、可直接打相對日期、Esc 只關面板', async ({ page }) => {
  await loginViaUi(page, E2E_USERS.admin, '/me');
  const errors = collectErrors(page);
  await page.getByRole('button', { name: '產生匯報報告' }).click();
  const dialog = page.getByRole('dialog', { name: '匯報報告' });
  const from = dialog.getByRole('textbox', { name: '開始日' });
  await expect(from).toHaveValue(/^\d{4}-\d{2}-\d{2}$/);

  // 點輸入框 → 面板（top layer，位於 modal dialog 之上仍可操作）
  await from.click();
  const panel = page.getByRole('dialog', { name: '選擇日期' });
  await expect(panel.getByRole('grid')).toBeVisible();
  await expect(panel.getByRole('gridcell', { name: /（今天）$/ })).toHaveAttribute('aria-current', 'date');
  // Esc：關面板、對話框仍在、焦點回輸入框
  await page.keyboard.press('Escape');
  await expect(panel).toHaveCount(0);
  await expect(dialog).toBeVisible();
  await expect(from).toBeFocused();

  // 直接打相對日期，Enter 套用
  await from.fill('-7');
  await from.press('Enter');
  await expect(from).toHaveValue(day(-7));
  await expect(dialog.getByLabel('快速區間')).toHaveValue('custom');

  // 月曆按鈕 → 焦點進月曆 → 選一個日期
  await dialog.getByRole('button', { name: '開啟日曆' }).first().click();
  await expect(panel.getByRole('gridcell', { selected: true })).toBeFocused();
  await page.keyboard.press('ArrowLeft');
  await page.keyboard.press('Enter');
  await expect(from).toHaveValue(day(-8));
  await expect(panel).toHaveCount(0);
  expect(errors).toEqual([]);
});
