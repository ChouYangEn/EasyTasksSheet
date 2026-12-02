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

// ── 區間顯示（本輪小優化）：摘要、兩端標記、連續色帶、滑鼠 / 鍵盤預覽、快捷區間 ──

const WD = ['日', '一', '二', '三', '四', '五', '六'];
/** 摘要用的日期：2026-12-05（六） */
function rangeDate(s: string): string {
  const [y, m, d] = s.split('-').map(Number) as [number, number, number];
  return `${s}（${WD[new Date(y, m - 1, d).getDay()]}）`;
}
function daysBetween(a: string, b: string): number {
  const t = (s: string) => {
    const [y, m, d] = s.split('-').map(Number) as [number, number, number];
    return Date.UTC(y, m - 1, d);
  };
  return Math.round((t(b) - t(a)) / 86_400_000) + 1;
}
const summaryOf = (a: string, b: string) => `區間：${rangeDate(a)}→ ${rangeDate(b)}· ${daysBetween(a, b)} 天`;
/** 週一起始的一週（offset = 0 本週、1 下週、-1 上週） */
function week(offset: number): { start: string; end: string } {
  const mon = -((new Date().getDay() + 6) % 7) + offset * 7;
  return { start: day(mon), end: day(mon + 6) };
}

test('區間：清單就地編輯到期日時看得到開始 → 到期的摘要、兩端與色帶，滑鼠與鍵盤移動即時預覽', async ({
  page,
}) => {
  await loginViaUi(page, E2E_USERS.admin, '/');
  const errors = collectErrors(page);
  const title = `${P} 區間`;
  const start = day(1);
  const due = day(4);
  expect(
    (
      await page.request.post('/api/tasks', {
        headers: json,
        data: { title, startDate: start, dueDate: due },
      })
    ).status(),
  ).toBe(201);
  await page.goto(`/tasks/list?q=${encodeURIComponent(title)}`);
  const row = page.locator('.tl-row--task').filter({ hasText: title }).first();
  const cell = row.locator('.tl-field--dueDate');
  const pop = page.getByRole('dialog', { name: '到期日' });
  const summary = pop.getByRole('group', { name: /^區間：/ });

  await cell.click();
  // 已存的區間：摘要 + 終點實心標記（終點就是目前的值）+ 中間色帶
  await expect(summary).toHaveAttribute('aria-label', summaryOf(start, due));
  await expect(summary.locator('[data-part="end"]')).toHaveClass(/is-editing/);
  await expect(summary.locator('[data-part="end"]')).toContainText(rangeDate(due));
  const dueCell = pop.locator(`[data-date="${due}"]`);
  await expect(dueCell).toHaveClass(/is-range-end/);
  await expect(dueCell).toHaveAttribute('aria-selected', 'true');
  await expect(pop.locator(`[data-date="${day(2)}"]`)).toHaveClass(/is-in-range/);
  // 兩端是實心 accent、中間格是另一種底色（色帶）
  const bg = (sel: string) => pop.locator(sel).evaluate((el) => getComputedStyle(el).backgroundColor);
  const edgeBg = await bg(`[data-date="${due}"] .ui-cal-num`);
  expect(edgeBg).not.toBe('rgba(0, 0, 0, 0)');
  expect(
    await pop.locator(`[data-date="${day(2)}"]`).evaluate((el) => getComputedStyle(el).backgroundImage),
  ).toContain('gradient');

  // 滑鼠停在月曆最後一格（一定晚於到期日）：摘要與色帶預覽新的區間，原值還沒變
  const last = pop.locator('.ui-cal-day').last();
  const target = (await last.getAttribute('data-date'))!;
  expect(target > due).toBe(true);
  await last.hover();
  await expect(summary).toHaveAttribute('aria-label', summaryOf(start, target));
  await expect(summary).toHaveAttribute('data-preview', 'true');
  await expect(last).toHaveClass(/is-preview/);
  await expect(last).toHaveClass(/is-range-end/);
  await expect(dueCell).not.toHaveClass(/is-range-edge/);
  await expect(dueCell).toHaveClass(/is-in-range/);
  await expect(dueCell).toHaveAttribute('aria-selected', 'true');
  // 移開月曆：回到已存的區間
  await pop.getByRole('textbox', { name: '到期日' }).hover();
  await expect(summary).toHaveAttribute('aria-label', summaryOf(start, due));
  await expect(summary).not.toHaveAttribute('data-preview', 'true');

  // 鍵盤：↓ 進月曆、→ 移一天，摘要跟著預覽；Enter 套用
  await page.keyboard.press('ArrowDown');
  await expect(pop.getByRole('gridcell', { selected: true })).toBeFocused();
  await page.keyboard.press('ArrowRight');
  await expect(summary).toHaveAttribute('aria-label', summaryOf(start, day(5)));
  await page.keyboard.press('Enter');
  await expect(pop).toHaveCount(0);
  await expect(cell).toContainText(short(day(5)));

  // 打字也會預覽
  await cell.click();
  await expect(summary).toHaveAttribute('aria-label', summaryOf(start, day(5)));
  await pop.getByRole('textbox', { name: '到期日' }).fill('+10');
  await expect(summary).toHaveAttribute('aria-label', summaryOf(start, day(10)));
  await page.keyboard.press('Escape');
  await expect(pop).toHaveCount(0);

  // 編輯開始日：標出的是「開始」那一端，晚於到期日的日期不可點
  const startCell = row.locator('.tl-field--startDate');
  await startCell.click();
  const startPop = page.getByRole('dialog', { name: '開始日' });
  const startSummary = startPop.getByRole('group', { name: /^區間：/ });
  await expect(startSummary).toHaveAttribute('aria-label', summaryOf(start, day(5)));
  await expect(startSummary.locator('[data-part="start"]')).toHaveClass(/is-editing/);
  await expect(startPop.locator(`[data-date="${start}"]`)).toHaveClass(/is-range-start/);
  await page.keyboard.press('Escape');
  expect(errors).toEqual([]);
});

test('區間：甘特「排入日期」的快捷區間一次填好兩端；稽核自訂區間顯示摘要與色帶', async ({ page }) => {
  await loginViaUi(page, E2E_USERS.admin, '/');
  const errors = collectErrors(page);
  const title = `${P} 未排程`;
  const me = (await (await page.request.get('/api/auth/me')).json()) as { user: { id: number } };
  const created = await page.request.post('/api/tasks', {
    headers: json,
    data: { title, assigneeId: me.user.id },
  });
  expect(created.status()).toBe(201);
  const taskId = ((await created.json()) as { id: number }).id;

  // 甘特：開始日的面板 → 快捷區間「下週」→ 開始日 / 到期日一起變成下週一 ~ 下週日
  await page.goto(`/tasks/gantt?q=${encodeURIComponent(title)}`);
  await page.getByRole('button', { name: '排入日期' }).first().click();
  const dialog = page.getByRole('dialog', { name: `設定「${title}」的日期` });
  await dialog.getByLabel('開始日').click();
  const panel = page.getByRole('dialog', { name: '選擇日期' });
  const summary = panel.getByRole('group', { name: /^區間：/ });
  await expect(summary).toHaveAttribute('aria-label', summaryOf(day(0), day(0)));
  const next = week(1);
  await panel
    .getByRole('group', { name: '快捷區間' })
    .getByRole('button', { name: '下週', exact: true })
    .click();
  await expect(panel).toHaveCount(0);
  await expect(dialog.getByLabel('開始日')).toHaveValue(next.start);
  await expect(dialog.getByLabel('到期日')).toHaveValue(next.end);
  // 到期日面板：7 天、終點在下週日、快捷區間「下週」為選取態
  await dialog.getByLabel('到期日').click();
  await expect(summary).toHaveAttribute('aria-label', summaryOf(next.start, next.end));
  await expect(panel.locator(`[data-date="${next.end}"]`)).toHaveClass(/is-range-end/);
  await expect(panel.getByRole('button', { name: '下週', exact: true })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await page.keyboard.press('Escape');
  await dialog.getByRole('button', { name: '儲存' }).click();
  await expect(dialog).toHaveCount(0);
  await expect
    .poll(async () => {
      const t = (await (await page.request.get(`/api/tasks/${taskId}`)).json()) as {
        startDate: string | null;
        dueDate: string | null;
      };
      return [t.startDate, t.dueDate];
    })
    .toEqual([next.start, next.end]);

  // 稽核紀錄：自訂區間 → 快捷區間「上週」→ 兩個欄位與網址一起更新；再開面板看得到區間
  await page.goto('/admin/audit');
  await page.getByRole('group', { name: '時間範圍' }).getByRole('button', { name: '自訂' }).click();
  const inputs = page.locator('.aud-dates input[type="text"]');
  await inputs.nth(0).click();
  await expect(
    panel.getByRole('group', { name: '快捷日期' }).getByRole('button', { name: /昨天/ }),
  ).toBeVisible();
  const prev = week(-1);
  await panel
    .getByRole('group', { name: '快捷區間' })
    .getByRole('button', { name: '上週', exact: true })
    .click();
  await expect(inputs.nth(0)).toHaveValue(prev.start);
  await expect(inputs.nth(1)).toHaveValue(prev.end);
  await expect(page).toHaveURL(
    new RegExp(`from=${prev.start}.*to=${prev.end}|to=${prev.end}.*from=${prev.start}`),
  );
  await inputs.nth(1).click();
  await expect(summary).toHaveAttribute('aria-label', summaryOf(prev.start, prev.end));
  await expect(panel.locator(`[data-date="${prev.end}"]`)).toHaveClass(/is-range-end/);
  await expect(panel.locator('.ui-cal-day.is-in-range')).not.toHaveCount(0);
  await page.keyboard.press('Escape');
  expect(errors).toEqual([]);
});
