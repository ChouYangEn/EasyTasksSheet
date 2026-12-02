import {
  expect,
  test,
  type APIRequestContext,
  type Browser,
  type Locator,
  type Page,
} from '@playwright/test';
import { collectErrors, E2E_USERS, loginViaUi } from '../helpers/e2e.ts';
import { useDataHygiene } from '../helpers/hygiene.ts';

useDataHygiene();

// 任務月曆（docs/design/task-calendar.md）：跨日色條、拖曳改到期日 → 另一個瀏覽器即時看到、
// 整條平移、復原、未排程拖入、鍵盤改日期、篩選、週檢視。截圖於設定 CAL_SHOTS 時輸出。
test.describe.configure({ mode: 'serial' });

type ApiTask = { id: number; title: string; startDate: string | null; dueDate: string | null };

const stamp = `cal${Date.now().toString(36)}`;
const SHOTS = process.env.CAL_SHOTS;
const json = { 'Content-Type': 'application/json' };

// 以本月 15 日為錨點，日期與「今天」無關（不會因月底跨月而落到格子外）
const now = new Date();
const pad = (n: number) => String(n).padStart(2, '0');
const ym = `${now.getFullYear()}-${pad(now.getMonth() + 1)}`;
const d = (day: number) => `${ym}-${pad(day)}`;
const URL_BASE = `/tasks/calendar?q=${stamp}&date=${d(15)}&cal=month`;

const T = {
  range: `月曆-跨日-${stamp}`,
  due: `月曆-到期-${stamp}`,
  todo: `月曆-未排程-${stamp}`,
  member: `月曆-成員-${stamp}`,
};
const ids: Record<keyof typeof T, number> = { range: 0, due: 0, todo: 0, member: 0 };

async function getTask(req: APIRequestContext, id: number): Promise<ApiTask> {
  return (await (await req.get(`/api/tasks/${id}`)).json()) as ApiTask;
}

const bar = (page: Page, id: number) => page.getByTestId(`tc-bar-${id}`).first();
const cell = (page: Page, date: string) => page.locator(`[data-cal-date="${date}"]`);

/** 以 page.mouse 分段移動拖曳到某一天的日格（落在日格下半部，避開日期數字） */
async function dragTo(page: Page, from: Locator, date: string, { shot }: { shot?: string } = {}) {
  const a = (await from.boundingBox())!;
  const ax = a.x + a.width / 2;
  const ay = a.y + a.height / 2;
  const b = (await cell(page, date).boundingBox())!;
  const tx = b.x + b.width / 2;
  const ty = b.y + b.height - 10;
  await page.mouse.move(ax, ay);
  await page.mouse.down();
  await page.mouse.move(ax + 8, ay + 2, { steps: 3 });
  await page.mouse.move(tx, ty, { steps: 15 });
  await expect(cell(page, date)).toHaveAttribute('data-over', 'true');
  if (shot && SHOTS) await page.screenshot({ path: `${SHOTS}/${shot}` });
  await page.mouse.up();
}

async function newLoggedIn(browser: Browser, user: (typeof E2E_USERS)[keyof typeof E2E_USERS], next: string) {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await context.newPage();
  await loginViaUi(page, user, next);
  return { context, page };
}

test('色條、拖曳改到期日（另一個瀏覽器即時同步）、平移、復原、未排程拖入、鍵盤', async ({
  page,
  browser,
}) => {
  test.setTimeout(120_000);
  await page.setViewportSize({ width: 1440, height: 900 });
  await loginViaUi(page, E2E_USERS.admin, '/tasks/list');
  const errors = collectErrors(page);
  const req = page.request;
  const users = (await (await req.get('/api/users')).json()) as { id: number; username: string }[];
  const memberId = users.find((u) => u.username === E2E_USERS.member.username)!.id;
  const create = async (data: Record<string, unknown>) =>
    ((await (await req.post('/api/tasks', { headers: json, data })).json()) as ApiTask).id;
  ids.range = await create({ title: T.range, startDate: d(15), dueDate: d(17) });
  ids.due = await create({ title: T.due, dueDate: d(16) });
  ids.todo = await create({ title: T.todo });
  ids.member = await create({ title: T.member, dueDate: d(18), assigneeId: memberId });

  await page.goto(URL_BASE);
  await expect(page.getByRole('link', { name: '月曆' }).first()).toHaveAttribute('aria-current', 'page');
  await expect(bar(page, ids.range)).toBeVisible();
  await expect(bar(page, ids.range)).toHaveAttribute('data-kind', 'range');
  await expect(bar(page, ids.due)).toHaveAttribute('data-kind', 'due');
  await expect(page.getByTestId(`tc-unscheduled-${ids.todo}`)).toBeVisible();
  // 跨日色條橫跨 3 格
  const rangeBox = (await bar(page, ids.range).boundingBox())!;
  const cellBox = (await cell(page, d(15)).boundingBox())!;
  expect(rangeBox.width).toBeGreaterThan(cellBox.width * 2.5);
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/calendar-1440.png` });

  // 另一個瀏覽器（管理者）開著同一個月曆
  const other = await newLoggedIn(browser, E2E_USERS.manager, URL_BASE);
  await expect(bar(other.page, ids.range)).toHaveAttribute('data-due-date', d(17));

  // 拖右端把手：到期日 17 → 19（開始日不變）
  await bar(page, ids.range).hover();
  await dragTo(page, page.getByTestId(`tc-handle-end-${ids.range}`).last(), d(19), {
    shot: 'calendar-drag.png',
  });
  await expect.poll(async () => (await getTask(req, ids.range)).dueDate).toBe(d(19));
  expect((await getTask(req, ids.range)).startDate).toBe(d(15));
  await expect(bar(page, ids.range)).toHaveAttribute('data-due-date', d(19));
  // 另一個瀏覽器不重新整理就看到新的到期日
  await expect(bar(other.page, ids.range)).toHaveAttribute('data-due-date', d(19), { timeout: 10_000 });
  await other.context.close();

  // 只有到期日的卡片：拖整張 = 改到期日
  await dragTo(page, bar(page, ids.due), d(20));
  await expect.poll(async () => (await getTask(req, ids.due)).dueDate).toBe(d(20));
  expect((await getTask(req, ids.due)).startDate).toBeNull();

  // 拖整條跨日色條 = 平移，長度不變（從 15 那格抓、放到 22 → +7 天）
  const grab = cell(page, d(15));
  const g = (await grab.boundingBox())!;
  const rb = (await bar(page, ids.range).boundingBox())!;
  await page.mouse.move(g.x + g.width / 2, rb.y + rb.height / 2);
  await page.mouse.down();
  await page.mouse.move(g.x + g.width / 2 + 10, rb.y + rb.height / 2, { steps: 3 });
  const t22 = (await cell(page, d(22)).boundingBox())!;
  await page.mouse.move(t22.x + t22.width / 2, t22.y + t22.height - 10, { steps: 15 });
  const moved = page.waitForResponse(
    (r) => r.url().endsWith(`/api/tasks/${ids.range}`) && r.request().method() === 'PATCH',
  );
  await page.mouse.up();
  expect((await moved).status()).toBe(200);
  // 復原紀錄在回應處理後登記
  await expect(page.locator('button[aria-label^="復原：改『月曆-跨日"]')).toBeVisible();
  await expect.poll(async () => (await getTask(req, ids.range)).startDate).toBe(d(22));
  expect((await getTask(req, ids.range)).dueDate).toBe(d(26));

  // Ctrl+Z 復原平移
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await page.keyboard.press('Control+z');
  await expect.poll(async () => (await getTask(req, ids.range)).startDate).toBe(d(15));
  expect((await getTask(req, ids.range)).dueDate).toBe(d(19));

  // 未排程拖進 12 日 → 設定到期日，從側欄消失、出現在月曆
  await dragTo(page, page.getByTestId(`tc-unscheduled-${ids.todo}`), d(12));
  await expect.poll(async () => (await getTask(req, ids.todo)).dueDate).toBe(d(12));
  await expect(page.getByTestId(`tc-unscheduled-${ids.todo}`)).toHaveCount(0);
  await expect(bar(page, ids.todo)).toBeVisible();
  await expect(page.getByText(`已排入『${T.todo}』`)).toBeVisible();

  // 鍵盤替代：Alt + → 到期日 +1；D 開啟改日期
  await bar(page, ids.todo).focus();
  await page.keyboard.press('Alt+ArrowRight');
  await expect.poll(async () => (await getTask(req, ids.todo)).dueDate).toBe(d(13));
  await bar(page, ids.todo).focus();
  await page.keyboard.press('d');
  const dlg = page.getByRole('dialog', { name: `設定「${T.todo}」的日期` });
  await expect(dlg).toBeVisible();
  await dlg.getByRole('button', { name: '取消' }).click();

  // 點色條開啟詳情抽屜
  await bar(page, ids.due).click();
  await expect(page).toHaveURL(new RegExp(`task=${ids.due}`));
  await expect(page.getByRole('heading', { name: T.due })).toBeVisible();
  await page.keyboard.press('Escape');

  expect(errors).toEqual([]);
});

test('篩選存在網址並生效、週檢視、子路徑導航', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await loginViaUi(page, E2E_USERS.admin, '/tasks/list');
  const users = (await (await page.request.get('/api/users')).json()) as { id: number; username: string }[];
  const memberId = users.find((u) => u.username === E2E_USERS.member.username)!.id;

  await page.goto(`${URL_BASE}&assignee=${memberId}`);
  await expect(bar(page, ids.member)).toBeVisible();
  await expect(page.getByTestId(`tc-bar-${ids.range}`)).toHaveCount(0);
  await expect(page.getByTestId(`tc-bar-${ids.due}`)).toHaveCount(0);

  // 切到清單再切回月曆：篩選保留
  await page.getByRole('navigation', { name: '任務檢視' }).getByRole('link', { name: '清單' }).click();
  await expect(page).toHaveURL(new RegExp(`assignee=${memberId}`));
  await page.getByRole('navigation', { name: '任務檢視' }).getByRole('link', { name: '月曆' }).click();
  await expect(page).toHaveURL(/\/tasks\/calendar\?/);
  await expect(bar(page, ids.member)).toBeVisible();

  // 週檢視：18 日那一週
  await page.goto(`/tasks/calendar?q=${stamp}&date=${d(18)}&cal=week`);
  await expect(page.getByRole('button', { name: '週', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await expect(bar(page, ids.member)).toBeVisible();
  await expect(page.locator('.tc-week')).toHaveCount(1);
  await page.getByRole('button', { name: '下一週' }).click();
  await expect(page.getByTestId(`tc-bar-${ids.member}`)).toHaveCount(0);
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/calendar-week-1440.png` });

  // 768 寬：可用（側欄移到下方）
  await page.setViewportSize({ width: 768, height: 900 });
  await page.goto(URL_BASE);
  await expect(bar(page, ids.member)).toBeVisible();
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/calendar-768.png`, fullPage: true });
});
