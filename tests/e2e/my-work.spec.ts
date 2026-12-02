import { expect, test, type APIRequestContext, type Locator, type Page } from '@playwright/test';
import { collectErrors, E2E_USERS, loginViaUi } from '../helpers/e2e.ts';
import { useDataHygiene } from '../helpers/hygiene.ts';

useDataHygiene();

/*
 * 「我的工作」（/me，docs/design/ui-b-p2.md）：
 * 時間分組與標題數量、個人待辦混排、390 寬看得到狀態與到期日、完成圈一次點擊完成 + Ctrl+Z 復原、
 * 可點的狀態徽章、等待中標示、等我回覆、空畫面的主要按鈕、檢視他人唯讀。
 * 日期一律相對於今天（本地時區）計算；成員可能已有別的資料，所以數量都以「建立前的數字 + 本 spec 建立的」比對。
 */
test.describe.configure({ mode: 'serial' });

const stamp = Date.now().toString(36);
const P = `我的工作-${stamp}`;
const json = { 'Content-Type': 'application/json' };
const SYNC = { timeout: 15_000 };

const pad = (n: number) => String(n).padStart(2, '0');
function day(offset: number): string {
  const d = new Date();
  d.setDate(d.getDate() + offset);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}
/** 到本週日還有幾天（週一起始；週日 = 0） */
const toSunday = (7 - new Date().getDay()) % 7;

const T = {
  overdue: `${P} 逾期`,
  today: `${P} 今天`,
  started: `${P} 已開始沒期限`,
  week: `${P} 本週日`,
  later: (i: number) => `${P} 之後${i}`,
  none: `${P} 沒日期`,
  blocker: `${P} 前置`,
  todoToday: `${P} 待辦今天`,
  todoNone: `${P} 待辦沒日期`,
  mention1: `${P} 提及甲`,
  mention2: `${P} 提及乙`,
};

type Buckets = Record<'overdue' | 'today' | 'week' | 'later' | 'none', number>;
type Status = { id: number; name: string; category: string; sortOrder: number };
type Created = { id: number };

const agenda = (page: Page) => page.getByRole('region', { name: '我的工作', exact: true });
const section = (page: Page, name: string) => page.getByRole('region', { name, exact: true });
const group = (page: Page, bucket: string) => page.locator(`.mw-group[data-bucket="${bucket}"]`);
const taskRow = (page: Page, title: string) => agenda(page).locator('.mw-row').filter({ hasText: title });
const toasts = (page: Page) => page.getByRole('region', { name: '通知' });

async function ready(page: Page) {
  await expect(page.getByTestId('mw-summary')).toHaveAttribute('aria-busy', 'false');
}

async function counts(page: Page): Promise<Buckets> {
  await ready(page);
  const out: Buckets = { overdue: 0, today: 0, week: 0, later: 0, none: 0 };
  for (const b of Object.keys(out) as (keyof Buckets)[]) {
    const g = group(page, b);
    out[b] = (await g.count()) ? Number(await g.getAttribute('data-count')) : 0;
  }
  return out;
}

async function post<R>(req: APIRequestContext, url: string, data: unknown): Promise<R> {
  const res = await req.post(url, { headers: json, data });
  expect(res.ok(), `${url} → ${res.status()} ${await res.text()}`).toBe(true);
  return (await res.json()) as R;
}

async function statusesOf(req: APIRequestContext): Promise<Status[]> {
  const list = (await (await req.get('/api/statuses')).json()) as Status[];
  return [...list].sort((a, b) => a.sortOrder - b.sortOrder);
}

const ids: Record<string, number> = {};
let base: Buckets;
let expected: Buckets;

test('時間分組：五組的標題數量正確、個人待辦混排、摘要一句話、「另外 N 件…」', async ({ page }) => {
  test.setTimeout(120_000);
  const errors = collectErrors(page);
  await loginViaUi(page, E2E_USERS.member, '/me');
  base = await counts(page);

  const req = page.request;
  const me = ((await (await req.get('/api/auth/me')).json()) as { user: { id: number } }).user.id;
  const mk = async (key: string, title: string, extra: Record<string, unknown> = {}) => {
    ids[key] = (await post<Created>(req, '/api/tasks', { title, assigneeId: me, ...extra })).id;
  };
  await mk('overdue', T.overdue, { dueDate: day(-1) });
  await mk('today', T.today, { dueDate: day(0) });
  await mk('started', T.started, { startDate: day(-3) });
  await mk('week', T.week, { dueDate: day(toSunday) });
  for (let i = 1; i <= 5; i++) await mk(`later${i}`, T.later(i), { dueDate: day(toSunday + i) });
  await mk('none', T.none);
  // 等待中：「之後1」要等「前置」完成（前置指派給自己、沒有日期）
  await mk('blocker', T.blocker);
  await post(req, `/api/tasks/${ids.later1}/dependencies`, {
    direction: 'blocked_by',
    targetId: ids.blocker,
  });
  ids.todoToday = (await post<Created>(req, '/api/personal', { title: T.todoToday, dueDate: day(0) })).id;
  ids.todoNone = (await post<Created>(req, '/api/personal', { title: T.todoNone })).id;

  // 今天是週日時「本週日」就是今天
  const weekIsToday = toSunday === 0;
  expected = {
    overdue: base.overdue + 1,
    today: base.today + 3 + (weekIsToday ? 1 : 0), // 今天、已開始沒期限、待辦今天
    week: base.week + (weekIsToday ? 0 : 1),
    later: base.later + 5,
    none: base.none + 3, // 沒日期、前置、待辦沒日期
  };

  await page.reload();
  await ready(page);
  for (const [bucket, label] of [
    ['overdue', '逾期'],
    ['today', '今天'],
    ['week', '本週'],
    ['later', '之後'],
    ['none', '沒有日期'],
  ] as const) {
    const n = expected[bucket];
    if (n === 0) {
      await expect(group(page, bucket)).toHaveCount(0);
      continue;
    }
    await expect(group(page, bucket), bucket).toHaveAttribute('data-count', String(n));
    await expect(group(page, bucket).locator('.mw-group-head')).toHaveText(
      new RegExp(`^${label}·${n}\\s*件$`),
    );
  }

  // 每一筆都在對的組裡
  await expect(group(page, 'overdue').getByText(T.overdue)).toBeVisible();
  await expect(group(page, 'today').getByText(T.today, { exact: true })).toBeVisible();
  await expect(group(page, 'today').getByText(T.started)).toBeVisible();
  await expect(group(page, weekIsToday ? 'today' : 'week').getByText(T.week)).toBeVisible();

  // 列上的日期：昨天 / 今天；只有開始日寫「已開始」，不當成逾期
  await expect(taskRow(page, T.overdue).locator('.mw-date')).toHaveText(/^昨天/);
  await expect(taskRow(page, T.overdue).locator('.mw-date')).toHaveAttribute('data-due', 'overdue');
  await expect(taskRow(page, T.today).locator('.mw-date')).toHaveAttribute('data-due', 'today');
  await expect(taskRow(page, T.started).locator('.mw-date')).toHaveText('已開始');

  // 個人待辦混排：有到期日的排在「今天」，沒有的在「沒有日期」，列上標「個人待辦」
  const todoRow = group(page, 'today').locator(`[data-agenda-todo="${ids.todoToday}"]`);
  await expect(todoRow).toContainText(T.todoToday);
  await expect(todoRow.getByText('個人待辦', { exact: true })).toBeVisible();
  await expect(todoRow.locator('.mw-date')).toHaveText(/^今天/);

  // 摘要：今天 N 件、逾期 M 件；有等待中的任務
  const summary = page.getByTestId('mw-summary');
  await expect(summary).toContainText(`今天有 ${expected.today} 件要做，${expected.overdue} 件已經逾期。`);
  await expect(summary).toContainText(/另有 \d+ 件在等前置任務完成。/);

  // 「之後」只先顯示 3 筆 +「另外 N 件…」；點開後全部顯示，可再收合
  const later = group(page, 'later');
  await expect(later.locator('.mw-row')).toHaveCount(3);
  const more = later.getByRole('button', { name: `另外 ${expected.later - 3} 件…` });
  await more.click();
  await expect(later.locator('.mw-row')).toHaveCount(expected.later);
  await expect(later.getByText(T.later(5))).toBeVisible();
  // 等待中標示（被前置任務擋住）
  await expect(taskRow(page, T.later(1)).getByTestId('mw-waiting')).toHaveText('等待中');
  await expect(taskRow(page, T.later(2)).getByTestId('mw-waiting')).toHaveCount(0);
  await later.getByRole('button', { name: '收合' }).click();
  await expect(later.locator('.mw-row')).toHaveCount(3);

  // 「沒有日期」的待辦：收在後面也找得到
  const none = group(page, 'none');
  const noneMore = none.getByRole('button', { name: /^另外 \d+ 件…$/ });
  if (await noneMore.count()) await noneMore.click();
  await expect(none.locator(`[data-agenda-todo="${ids.todoNone}"]`)).toBeVisible();

  // 待辦卡片上明講誰看得到
  await expect(section(page, '個人待辦').getByText('其他成員看得到、不能修改')).toBeVisible();

  // 1280 寬沒有水平捲軸
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow).toBeLessThanOrEqual(0);
  expect(errors.filter((e) => !/status of 401/.test(e))).toEqual([]);
});

test('390 寬：列上看得到狀態與到期日，沒有水平捲軸', async ({ page }) => {
  // 先用桌面寬度登入（登入輔助函式以側欄判斷），再縮到手機寬度
  await loginViaUi(page, E2E_USERS.member, '/me');
  await page.setViewportSize({ width: 390, height: 844 });
  await ready(page);

  const inViewport = async (el: Locator) => {
    await el.scrollIntoViewIfNeeded();
    await expect(el).toBeVisible();
    const box = (await el.boundingBox())!;
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(390);
    expect(box.width).toBeGreaterThan(0);
  };

  for (const title of [T.overdue, T.today]) {
    const row = taskRow(page, title);
    await inViewport(row.locator('.mw-status'));
    await inViewport(row.locator('.mw-date'));
    await inViewport(row.getByRole('button', { name: `完成任務：${title}` }));
  }
  await expect(taskRow(page, T.overdue).locator('.mw-date')).toHaveText(/^昨天/);
  await expect(taskRow(page, T.today).locator('.mw-date')).toHaveText(/^今天/);
  // 狀態是文字徽章（不是只剩色點）
  await expect(taskRow(page, T.today).locator('.mw-status')).toHaveText(/\S+/);

  // 個人待辦列：標籤與到期日也看得到
  const todoRow = agenda(page).locator(`[data-agenda-todo="${ids.todoToday}"]`);
  await inViewport(todoRow.getByText('個人待辦', { exact: true }));
  await inViewport(todoRow.locator('.mw-date'));

  // 完成圈的點擊區至少 44px
  const circle = (await taskRow(page, T.today)
    .getByRole('button', { name: `完成任務：${T.today}` })
    .boundingBox())!;
  expect(circle.width).toBeGreaterThanOrEqual(44);
  expect(circle.height).toBeGreaterThanOrEqual(44);

  // 兩張小卡排在清單下方
  const agendaBox = (await agenda(page).boundingBox())!;
  const pinnedBox = (await section(page, '我標記的').boundingBox())!;
  expect(pinnedBox.y).toBeGreaterThan(agendaBox.y + agendaBox.height - 1);

  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow).toBeLessThanOrEqual(0);
});

test('完成圈：一次點擊完成，Ctrl+Z 與提示上的「復原」都能復原；狀態徽章可以直接改', async ({ page }) => {
  test.setTimeout(90_000);
  const errors = collectErrors(page);
  await loginViaUi(page, E2E_USERS.member, '/me');
  await ready(page);
  const req = page.request;
  const statuses = await statusesOf(req);
  const byId = new Map(statuses.map((s) => [s.id, s]));
  const categoryOf = async (id: number) => {
    const t = (await (await req.get(`/api/tasks/${id}`)).json()) as { statusId: number };
    return byId.get(t.statusId)!.category;
  };
  const before = (await (await req.get(`/api/tasks/${ids.today}`)).json()) as { statusId: number };

  const row = taskRow(page, T.today);
  const todayGroup = group(page, 'today');
  await expect(todayGroup).toHaveAttribute('data-count', String(expected.today));

  // 一次點擊完成：列消失、數量 -1、伺服器狀態變成完成類
  await row.getByRole('button', { name: `完成任務：${T.today}` }).click();
  await expect(row).toHaveCount(0);
  await expect(todayGroup).toHaveAttribute('data-count', String(expected.today - 1));
  await expect(toasts(page).getByText(`已完成『${T.today}』`)).toBeVisible();
  await expect.poll(() => categoryOf(ids.today!)).toBe('done');
  expect(new URL(page.url()).searchParams.get('task')).toBeNull(); // 沒有順便開啟詳情

  // Ctrl+Z 復原：列回來、狀態回到原本那一個
  await page.keyboard.press('Control+z');
  await expect(row).toBeVisible();
  await expect(todayGroup).toHaveAttribute('data-count', String(expected.today));
  await expect
    .poll(
      async () =>
        ((await (await req.get(`/api/tasks/${ids.today}`)).json()) as { statusId: number }).statusId,
    )
    .toBe(before.statusId);

  // 再完成一次，改用提示上的「復原」
  await row.getByRole('button', { name: `完成任務：${T.today}` }).click();
  await expect(row).toHaveCount(0);
  await toasts(page).getByRole('button', { name: '復原' }).last().click();
  await expect(row).toBeVisible();
  await expect.poll(() => categoryOf(ids.today!)).not.toBe('done');

  // 勾「顯示已完成」：完成的任務列在最後一組，圓圈是勾起來的，再點一次取消完成
  await row.getByRole('button', { name: `完成任務：${T.today}` }).click();
  await expect(row).toHaveCount(0);
  await agenda(page).getByRole('checkbox', { name: '顯示已完成' }).check();
  const doneRow = group(page, 'done').locator('.mw-row').filter({ hasText: T.today });
  await expect(doneRow).toBeVisible();
  await doneRow.getByRole('button', { name: `標為未完成：${T.today}` }).click();
  await expect(group(page, 'today').locator('.mw-row').filter({ hasText: T.today })).toBeVisible();
  await expect.poll(() => categoryOf(ids.today!)).not.toBe('done');
  await agenda(page).getByRole('checkbox', { name: '顯示已完成' }).uncheck();

  // 狀態徽章：點開選單直接改（不用進詳情）
  const from = byId.get(
    ((await (await req.get(`/api/tasks/${ids.overdue}`)).json()) as { statusId: number }).statusId,
  )!;
  const to = statuses.find((s) => s.category !== 'done' && s.id !== from.id)!;
  const overdueRow = taskRow(page, T.overdue);
  await overdueRow.getByRole('button', { name: `狀態：${from.name}，點擊變更：${T.overdue}` }).click();
  await page.getByRole('menuitem', { name: to.name, exact: true }).click();
  await expect(
    overdueRow.getByRole('button', { name: `狀態：${to.name}，點擊變更：${T.overdue}` }),
  ).toBeVisible();
  await expect
    .poll(
      async () =>
        ((await (await req.get(`/api/tasks/${ids.overdue}`)).json()) as { statusId: number }).statusId,
    )
    .toBe(to.id);
  expect(new URL(page.url()).searchParams.get('task')).toBeNull();

  // 點標題才開啟詳情
  await overdueRow.getByRole('button', { name: `開啟任務：${T.overdue}` }).click();
  await expect(page).toHaveURL(new RegExp(`task=${ids.overdue}`));

  expect(errors.filter((e) => !/status of 401/.test(e))).toEqual([]);
});

test('個人待辦混排：清單上勾掉 → 移到待辦卡片的已完成；Ctrl+Z 復原；點標題開啟待辦詳情', async ({ page }) => {
  test.setTimeout(60_000);
  await loginViaUi(page, E2E_USERS.member, '/me');
  await ready(page);
  const row = agenda(page).locator(`[data-agenda-todo="${ids.todoToday}"]`);
  const card = section(page, '個人待辦');
  await expect(row).toBeVisible();
  // 同一筆也在個人待辦卡片裡（可以排序、改狀態）
  await expect(card.getByRole('button', { name: `開啟待辦詳情：${T.todoToday}` })).toBeVisible();

  await row.getByRole('button', { name: `完成待辦：${T.todoToday}` }).click();
  await expect(row).toHaveCount(0);
  await card.getByRole('button', { name: /^已完成 \d+/ }).click();
  await expect(card.getByRole('checkbox', { name: `標為未完成：${T.todoToday}` })).toBeChecked();

  await page.keyboard.press('Control+z');
  await expect(row).toBeVisible();
  await expect(card.getByRole('checkbox', { name: `標為完成：${T.todoToday}` })).not.toBeChecked();

  // 點標題開啟待辦詳情（?todo=<id>），Esc 關閉後 focus 回到清單上的那一列
  await row.getByRole('button', { name: `開啟個人待辦：${T.todoToday}` }).click();
  await expect(page).toHaveURL(new RegExp(`todo=${ids.todoToday}`));
  await expect(page.locator('.pl-inspector').getByRole('textbox', { name: '標題' })).toHaveValue(T.todoToday);
  await page.keyboard.press('Escape');
  await expect(page.locator('.pl-inspector')).toHaveCount(0);
  await expect(row.getByRole('button', { name: `開啟個人待辦：${T.todoToday}` })).toBeFocused();

  // 清單上的小狀態：改成「延後」就從清單移到待辦卡片的「延後與取消」
  await row.getByRole('button', { name: `狀態：待處理，點擊變更：${T.todoToday}` }).click();
  await page.getByRole('menuitem', { name: '延後' }).click();
  await expect(row).toHaveCount(0);
  await expect(card.getByRole('list', { name: '延後與取消' }).getByText(T.todoToday)).toBeVisible();
});

test('等我回覆：被 @ 之後出現，回覆後自動消失；也可以按「不用回覆了」', async ({
  page,
  playwright,
  baseURL,
}) => {
  test.setTimeout(90_000);
  const admin = await playwright.request.newContext({ baseURL });
  const { username, password } = E2E_USERS.admin;
  expect((await admin.post('/api/auth/login', { data: { username, password } })).ok()).toBe(true);
  try {
    await loginViaUi(page, E2E_USERS.member, '/me');
    await ready(page);
    const card = section(page, '等我回覆');
    await expect(card).toBeVisible();
    const item = (title: string) => card.locator('.mw-reply').filter({ hasText: title });

    // 管理員在自己的任務裡 @ 成員（成員的清單上沒有這個任務）
    const t1 = await post<Created>(admin, '/api/tasks', { title: T.mention1 });
    await post(admin, `/api/tasks/${t1.id}/comments`, {
      body: `@${E2E_USERS.member.username} 週四組會前可以先給我一版數字嗎？`,
    });
    // 不用重新整理就出現
    await expect(item(T.mention1)).toBeVisible(SYNC);
    await expect(item(T.mention1)).toContainText(`${E2E_USERS.admin.displayName} 在「${T.mention1}」提到你`);
    await expect(item(T.mention1)).toContainText('週四組會前可以先給我一版數字嗎？');

    // 點開 → 開啟任務詳情；還沒回覆所以仍然列著
    await item(T.mention1)
      .getByRole('button', { name: /提到你，開啟任務$/ })
      .click();
    await expect(page).toHaveURL(new RegExp(`task=${t1.id}`));
    await expect(page.locator('.task-drawer')).toBeVisible();
    await expect(item(T.mention1)).toBeVisible();

    // 成員回覆之後自動消失
    await post(page.request, `/api/tasks/${t1.id}/comments`, { body: '好，週三給你' });
    await expect(item(T.mention1)).toHaveCount(0, SYNC);
    await page.goto('/me');
    await ready(page);
    await expect(card.getByText('沒有等你回覆的討論')).toBeVisible();

    // 第二則：按「不用回覆了」→ 消失，鈴鐺的未讀也跟著少，重新整理後不會回來
    const t2 = await post<Created>(admin, '/api/tasks', { title: T.mention2 });
    await post(admin, `/api/tasks/${t2.id}/comments`, { body: `@${E2E_USERS.member.username} 僅供參考` });
    await expect(item(T.mention2)).toBeVisible(SYNC);
    const unreadBefore = ((await (await page.request.get('/api/inbox/summary')).json()) as { unread: number })
      .unread;
    await item(T.mention2)
      .getByRole('button', { name: `不用回覆了，標為已讀：${T.mention2}` })
      .click();
    await expect(item(T.mention2)).toHaveCount(0);
    await expect
      .poll(
        async () =>
          ((await (await page.request.get('/api/inbox/summary')).json()) as { unread: number }).unread,
      )
      .toBe(unreadBefore - 1);
    await page.reload();
    await ready(page);
    await expect(item(T.mention2)).toHaveCount(0);
  } finally {
    await admin.dispose();
  }
});

test('空畫面：有「新增任務」主要按鈕，按下後游標進到頂欄的快速新增', async ({ page }) => {
  // 模擬完全沒有任務與待辦的成員（成員實際上可能有別的資料）
  await page.route(/\/api\/tasks\?assignee=\d+$/, (route) =>
    route.request().method() === 'GET' ? route.fulfill({ json: [] }) : route.fallback(),
  );
  await page.route(/\/api\/personal$/, (route) =>
    route.request().method() === 'GET' ? route.fulfill({ json: [] }) : route.fallback(),
  );
  await loginViaUi(page, E2E_USERS.member, '/me');
  await ready(page);
  await expect(page.getByTestId('mw-summary')).toHaveText('目前沒有排給你的事。');
  await expect(agenda(page).getByText('目前沒有排給你的事', { exact: true })).toBeVisible();
  await expect(agenda(page).locator('.mw-group')).toHaveCount(0);
  await agenda(page).getByRole('button', { name: '新增任務' }).click();
  await expect(page.getByRole('textbox', { name: '快速新增任務' })).toBeFocused();
});

test('檢視其他成員：看得到分組與內容，沒有完成圈、不能改狀態，並說明是唯讀', async ({ page }) => {
  await loginViaUi(page, E2E_USERS.admin, '/me');
  const users = (await (await page.request.get('/api/users')).json()) as { id: number; username: string }[];
  const memberId = users.find((u) => u.username === E2E_USERS.member.username)!.id;
  const name = E2E_USERS.member.displayName;
  await page.goto(`/me?user=${memberId}`);
  await ready(page);

  await expect(page.getByText(`正在檢視 ${name} 的工作（唯讀）：看得到內容，不能修改`)).toBeVisible();
  const list = section(page, `${name} 的工作`);
  const row = list.locator('.mw-row').filter({ hasText: T.overdue });
  await expect(row).toBeVisible();
  await expect(row.locator('.mw-status')).toBeVisible();
  await expect(list.getByRole('button', { name: /^(完成任務|標為未完成|完成待辦)：/ })).toHaveCount(0);
  await expect(list.getByRole('button', { name: /點擊變更/ })).toHaveCount(0);
  await expect(page.getByTestId('mw-summary')).toContainText(name);

  // 個人待辦：看得到，明講不能改；沒有「等我回覆」（那是對方自己的通知）
  await expect(section(page, `${name} 的個人待辦`).getByText('你只能看，不能修改')).toBeVisible();
  await expect(section(page, '等我回覆')).toHaveCount(0);
  await expect(section(page, `${name} 標記的`)).toBeVisible();

  // 仍可點標題開啟任務
  await row.getByRole('button', { name: `開啟任務：${T.overdue}` }).click();
  await expect(page).toHaveURL(new RegExp(`task=${ids.overdue}`));
});
