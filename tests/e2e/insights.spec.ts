import { expect, test, type APIRequestContext, type Page } from '@playwright/test';
import { collectErrors, E2E_USERS, loginViaUi } from '../helpers/e2e.ts';
import { useDataHygiene } from '../helpers/hygiene.ts';

useDataHygiene();

// 團隊排程（團隊近況的第二個頁籤 /team/schedule，舊網址 /insights 會轉過來；docs/design/admin-oversight.md §4.4、
// docs/design/ui-b-p5.md）與任務區「只看」條件（focus，§4.3）：
// 需要留意六類、數字與 GET /api/tasks?focus= 一致、在清單開啟、每週負載與明細、權限、即時更新。
// 共用資料庫：數量只斷言 ≥ 1 或「與 API 相等」，不斷言絕對值。截圖：設定 SHOTS_DIR 時輸出 1440 / 768。
test.describe.configure({ mode: 'serial' });

const stamp = Date.now();
const T = {
  overdue: `排程逾期-${stamp}`,
  soon: `排程快到期-${stamp}`,
  unscheduled: `排程未排-${stamp}`,
  a: `排程前置-${stamp}`,
  b: `排程後續-${stamp}`,
  load: `排程負載-${stamp}`,
  live: `排程即時-${stamp}`,
};
const KEYS = ['conflict', 'blocking', 'overdue', 'due-soon', 'stale', 'unscheduled'] as const;
const json = { 'Content-Type': 'application/json' };
const shots = process.env.SHOTS_DIR;

type ApiTask = { id: number; title: string };

const pad = (n: number) => String(n).padStart(2, '0');
function dayStr(offset: number) {
  const d = new Date();
  d.setDate(d.getDate() + offset);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

async function createTask(req: APIRequestContext, data: Record<string, unknown>): Promise<ApiTask> {
  const res = await req.post('/api/tasks', { headers: json, data });
  expect(res.status()).toBe(201);
  return (await res.json()) as ApiTask;
}
async function userId(req: APIRequestContext, username: string): Promise<number> {
  const list = (await (await req.get('/api/users')).json()) as { id: number; username: string }[];
  return list.find((u) => u.username === username)!.id;
}
const count = (page: Page, key: string) => page.getByTestId(`ins-count-${key}`);
async function readCount(page: Page, key: string) {
  return Number(await count(page, key).textContent());
}

async function shoot(page: Page, name: string) {
  if (!shots) return;
  for (const width of [1440, 768]) {
    await page.setViewportSize({ width, height: 900 });
    await page.mouse.move(0, 0);
    await page.waitForTimeout(200);
    await page.screenshot({ path: `${shots}/${name}-${width}.png`, fullPage: true });
  }
  await page.setViewportSize({ width: 1280, height: 720 });
}

let A: ApiTask;
let B: ApiTask;
let overdue: ApiTask;

test('需要留意：六類數量、與「只看」筆數一致、開任務、在清單開啟', async ({ page }) => {
  test.setTimeout(90_000);
  const errors = collectErrors(page);
  await loginViaUi(page, E2E_USERS.manager, '/');
  const nav = page.getByRole('navigation', { name: '主要導覽' });
  // 入口：側欄「團隊近況」→ 頁籤「團隊排程」（側欄不再有獨立的團隊排程項目）
  await expect(nav.getByRole('link', { name: '團隊近況' })).toBeVisible();
  await expect(nav.getByRole('link', { name: '團隊排程' })).toHaveCount(0);
  const teamTabs = page.getByRole('navigation', { name: '團隊近況' });

  const req = page.request;
  overdue = await createTask(req, { title: T.overdue, dueDate: dayStr(-2) });
  await createTask(req, { title: T.soon, dueDate: dayStr(3) });
  await createTask(req, { title: T.unscheduled });
  A = await createTask(req, { title: T.a, startDate: dayStr(1), dueDate: dayStr(5) });
  B = await createTask(req, { title: T.b, startDate: dayStr(3), dueDate: dayStr(6) });
  const link = await req.post(`/api/tasks/${B.id}/dependencies`, {
    headers: json,
    data: { direction: 'blocked_by', targetId: A.id },
  });
  expect(link.status()).toBe(201);

  await nav.getByRole('link', { name: '團隊近況' }).click();
  await expect(page).toHaveURL(/\/team$/);
  await teamTabs.getByRole('link', { name: '團隊排程' }).click();
  await expect(page).toHaveURL(/\/team\/schedule$/);
  await expect(teamTabs.getByRole('link', { name: '團隊排程' })).toHaveAttribute('aria-current', 'page');
  await expect(page.getByRole('heading', { name: '需要留意' })).toBeVisible();
  await expect(page.getByRole('heading', { name: '每週負載' })).toBeVisible();
  for (const key of ['overdue', 'due-soon', 'unscheduled', 'conflict', 'blocking'])
    expect(await readCount(page, key), key).toBeGreaterThanOrEqual(1);

  // 數字一致：頁面數量 = GET /api/tasks?focus= 的筆數（重新整理後立即比對）
  await page.reload();
  await expect(count(page, 'conflict')).toBeVisible();
  for (const key of KEYS) {
    const shown = await readCount(page, key);
    const list = (await (await req.get(`/api/tasks?focus=${key}`)).json()) as ApiTask[];
    expect(shown, key).toBe(list.length);
  }

  // 時程衝突 → B，原因含「預計延後」；點標題開抽屜，關閉回到原頁
  await page.getByTestId('ins-tab-conflict').click();
  const item = page.getByTestId(`ins-item-${B.id}`);
  await expect(item).toBeVisible();
  await expect(item.getByTestId('ins-reason')).toContainText('預計延後');
  await expect(item).toContainText(`等待「${T.a}」`);
  // 鍵盤：↓ 切到下一類
  await page.getByTestId('ins-tab-conflict').focus();
  await page.keyboard.press('ArrowDown');
  await expect(page.getByTestId('ins-tab-blocking')).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByTestId(`ins-item-${A.id}`)).toContainText('完成後，有');
  await page.getByTestId('ins-tab-conflict').click();
  await shoot(page, 'insights');
  await item.getByRole('button', { name: T.b }).click();
  await expect(page).toHaveURL(new RegExp(`/team/schedule\\?task=${B.id}$`));
  await expect(page.locator('aside.task-drawer')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page).toHaveURL(/\/team\/schedule$/);

  // 在清單開啟 → focus=conflict；只看顯示「時程衝突」；看板 / 甘特圖保留 focus；改回不限 → 移除
  await page.getByTestId('ins-open-list').click();
  await expect(page).toHaveURL(/\/tasks\/list\?focus=conflict$/);
  await expect(page.getByTestId('filter-focus-value')).toHaveText('只看：時程衝突');
  await expect(page.getByText(T.b).first()).toBeVisible();
  await expect(page.getByText(T.overdue)).toHaveCount(0);
  const tabs = page.getByRole('navigation', { name: '任務檢視' });
  await tabs.getByRole('link', { name: '看板' }).click();
  await expect(page).toHaveURL(/\/tasks\/kanban\?.*focus=conflict/);
  await tabs.getByRole('link', { name: '甘特圖' }).click();
  await expect(page).toHaveURL(/\/tasks\/gantt\?.*focus=conflict/);
  await expect(page.getByTestId(`gantt-bar-${B.id}`)).toBeVisible();
  await expect(page.getByTestId(`gantt-bar-${overdue.id}`)).toHaveCount(0);
  await page.getByRole('button', { name: '只看' }).click();
  await page.getByRole('option', { name: '不限' }).click();
  await expect(page).not.toHaveURL(/focus=/);
  await expect(page.getByTestId('filter-focus-value')).toHaveText('只看');

  // 總覽「逾期 查看 →」帶 focus=overdue
  await page.goto('/team');
  await page.getByTestId('stat-overdue').getByRole('link', { name: '查看 →' }).click();
  await expect(page).toHaveURL(/\/tasks\/list\?focus=overdue$/);
  await expect(page.getByTestId('filter-focus-value')).toHaveText('只看：逾期');
  await expect(page.getByText(T.overdue).first()).toBeVisible();
  await expect(page.getByText(T.soon)).toHaveCount(0);

  // 登入前的 401 為預期內
  expect(errors.filter((e) => !/\b401\b/.test(e))).toEqual([]);
});

test('每週負載：本週格顯示件數與工時，明細列出任務與剩餘工時', async ({ page }) => {
  await loginViaUi(page, E2E_USERS.manager, '/');
  const req = page.request;
  const memberId = await userId(req, 'member');
  const t = await createTask(req, {
    title: T.load,
    startDate: dayStr(0),
    dueDate: dayStr(0),
    estimateHours: 8,
    progress: 50,
    assigneeId: memberId,
  });
  // 舊網址 /insights 仍可用：轉到團隊近況的「團隊排程」頁籤
  await page.goto('/insights');
  await expect(page).toHaveURL(/\/team\/schedule$/);
  const row = page.getByTestId(`ins-row-${memberId}`);
  await expect(row).toBeVisible();
  const cell = page.getByTestId(`ins-cell-${memberId}-0`);
  await expect(cell).toContainText('件');
  await expect(cell).toContainText('約');
  await expect(page.getByTestId('ins-row-none')).toBeVisible();
  await cell.click();
  await expect(cell).toHaveAttribute('aria-pressed', 'true');
  const detail = page.getByTestId('ins-detail');
  await expect(detail).toContainText('本週');
  await expect(detail.getByTestId(`ins-detail-${t.id}`)).toContainText(T.load);
  await expect(detail.getByTestId(`ins-detail-${t.id}`)).toContainText('剩約 4h');
  await shoot(page, 'insights-workload');
  await detail.getByTestId('ins-gantt-link').click();
  await expect(page).toHaveURL(new RegExp(`/tasks/gantt\\?assignee=${memberId}&group=assignee$`));
  // 成員名稱連到清單
  await page.goto('/team/schedule');
  await page.getByTestId(`ins-row-${memberId}`).getByRole('link').click();
  await expect(page).toHaveURL(new RegExp(`/tasks/list\\?assignee=${memberId}$`));
});

test('即時更新：另一個人新增逾期任務，不重新整理數量就加 1', async ({ page, browser }) => {
  await loginViaUi(page, E2E_USERS.manager, '/team/schedule');
  await expect(count(page, 'overdue')).toBeVisible();
  const before = await readCount(page, 'overdue');
  const otherCtx = await browser.newContext();
  const other = await otherCtx.newPage();
  try {
    await loginViaUi(other, E2E_USERS.admin, '/');
    await createTask(other.request, { title: T.live, dueDate: dayStr(-1) });
    await expect(count(page, 'overdue')).toHaveText(String(before + 1), { timeout: 15_000 });
  } finally {
    await otherCtx.close();
  }
});

test('權限：收回成員的「團隊排程」後看不到頁籤、API 403（結尾還原）', async ({ browser }) => {
  const rootCtx = await browser.newContext();
  const root = await rootCtx.newPage();
  await loginViaUi(root, E2E_USERS.admin, '/');
  const memberCtx = await browser.newContext();
  const member = await memberCtx.newPage();
  try {
    // 預設全員可看：團隊近況有「團隊排程」頁籤
    await loginViaUi(member, E2E_USERS.member, '/team');
    const memberTabs = member.getByRole('navigation', { name: '團隊近況' });
    await expect(memberTabs.getByRole('link', { name: '團隊排程' })).toBeVisible();
    const res = await root.request.put('/api/admin/permissions', {
      headers: json,
      data: { changes: [{ role: 'user', capability: 'insights.view', allowed: false }] },
    });
    expect(res.status()).toBe(200);
    await member.reload();
    await expect(member.getByRole('navigation', { name: '主要導覽' })).toBeVisible();
    // 收回後：團隊近況還在（總覽不需要這個權限），但「團隊排程」頁籤不見了
    await expect(memberTabs.getByRole('link', { name: '總覽' })).toBeVisible();
    await expect(memberTabs.getByRole('link', { name: '團隊排程' })).toHaveCount(0);
    expect((await member.request.get('/api/insights')).status()).toBe(403);
    let insightsCalls = 0;
    member.on('request', (r) => {
      if (r.url().includes('/api/insights')) insightsCalls++;
    });
    // 直接開舊網址：轉到 /team/schedule，顯示沒有權限、不打 API
    await member.goto('/insights');
    await expect(member).toHaveURL(/\/team\/schedule$/);
    await expect(member.getByText('沒有權限')).toBeVisible();
    expect(insightsCalls).toBe(0);
  } finally {
    await root.request.post('/api/admin/permissions/reset', { headers: json, data: {} });
    await rootCtx.close();
    await memberCtx.close();
  }
});
