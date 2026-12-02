import { expect, test, type APIRequestContext, type Page } from '@playwright/test';
import { collectErrors, E2E_USERS, loginViaUi } from '../helpers/e2e.ts';
import { useDataHygiene } from '../helpers/hygiene.ts';

useDataHygiene();

// 甘特圖依賴顯示（docs/design/admin-oversight.md §A）：依賴箭頭、時程衝突、等待中標示、「顯示依賴」開關（記住）、
// 收合群組不畫線、前置完成後解除、總覽精簡甘特圖不顯示依賴。
// 截圖：設定 SHOTS_DIR 時輸出 1440 / 768 兩種寬度。
test.describe.configure({ mode: 'serial' });

const stamp = Date.now();
const T = { a: `依賴甘特A-${stamp}`, b: `依賴甘特B-${stamp}` };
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
async function doneStatusId(req: APIRequestContext): Promise<number> {
  const list = (await (await req.get('/api/statuses')).json()) as { id: number; category: string }[];
  return list.find((s) => s.category === 'done')!.id;
}

const line = (page: Page, a: ApiTask, b: ApiTask) => page.getByTestId(`gantt-dep-${a.id}-${b.id}`);
const waitMark = (page: Page, t: ApiTask) => page.getByTestId(`gantt-dep-waiting-${t.id}`);
const toggle = (page: Page) => page.getByRole('checkbox', { name: '顯示依賴' });

async function shoot(page: Page, name: string) {
  if (!shots) return;
  for (const width of [1440, 768]) {
    await page.setViewportSize({ width, height: 900 });
    await page.waitForTimeout(200);
    await page.screenshot({ path: `${shots}/${name}-${width}.png` });
  }
  await page.setViewportSize({ width: 1280, height: 720 });
}

let A: ApiTask;
let B: ApiTask;

test('依賴箭頭、時程衝突與等待中標示；改日期後不再衝突', async ({ page }) => {
  const errors = collectErrors(page);
  await loginViaUi(page, E2E_USERS.admin, '/tasks/list');
  const req = page.request;
  A = await createTask(req, {
    title: T.a,
    startDate: dayStr(1),
    dueDate: dayStr(5),
    assigneeId: await userId(req, 'manager'),
  });
  B = await createTask(req, {
    title: T.b,
    startDate: dayStr(3),
    dueDate: dayStr(6),
    assigneeId: await userId(req, 'member'),
  });
  const link = await req.post(`/api/tasks/${B.id}/dependencies`, {
    headers: json,
    data: { direction: 'blocked_by', targetId: A.id },
  });
  expect(link.status()).toBe(201);

  await page.goto(`/tasks/gantt?q=${stamp}&group=none`);
  await expect(toggle(page)).toBeChecked();
  await expect(line(page, A, B)).toHaveCount(1);
  await expect(line(page, A, B)).toHaveAttribute('data-state', 'conflict');
  await expect(line(page, A, B)).toHaveClass(/is-conflict/);
  await expect(waitMark(page, B)).toBeVisible();
  await expect(waitMark(page, A)).toHaveCount(0);
  await expect(page.locator(`[data-row-key="t${B.id}"]`).getByTestId('gantt-dep-clock')).toBeVisible();
  await expect(page.locator(`[data-row-key="t${B.id}"]`)).toHaveAttribute(
    'aria-label',
    /時程衝突，預計延後 3 天/,
  );
  // 提示：滑到 B 的長條
  await page.getByTestId(`gantt-bar-${B.id}`).hover();
  const tip = page.locator('.gantt-tip');
  await expect(tip).toContainText('預計延後');
  await expect(tip).toContainText(T.a);
  // 滑過時相連的線加強、其他線淡化
  await expect(line(page, A, B)).toHaveClass(/is-related/);
  await shoot(page, 'gantt-deps-conflict');
  await page.mouse.move(0, 0);

  // B 改到 A 之後 → 線仍在、不是衝突；仍是等待中、沒有「預計延後」
  const patch = await req.patch(`/api/tasks/${B.id}`, { headers: json, data: { startDate: dayStr(6) } });
  expect(patch.status()).toBe(200);
  await page.reload();
  await expect(line(page, A, B)).toHaveAttribute('data-state', 'ok');
  await expect(line(page, A, B)).not.toHaveClass(/is-conflict/);
  await expect(waitMark(page, B)).toBeVisible();
  await expect(page.getByTestId(`gantt-dep-note-${B.id}`)).toHaveCount(0);
  await expect(page.getByTestId(`gantt-bar-${B.id}`)).not.toContainText('預計延後');

  // 登入前的 401 為預期內
  expect(errors.filter((e) => !/\b401\b/.test(e))).toEqual([]);
});

test('「顯示依賴」開關：關閉後線與標示消失，重新整理後仍記得', async ({ page }) => {
  await loginViaUi(page, E2E_USERS.admin, `/tasks/gantt?q=${stamp}&group=none`);
  await expect(line(page, A, B)).toHaveCount(1);
  let edgeRequests = 0;
  page.on('request', (r) => {
    if (r.url().includes('/api/tasks/dependency-edges')) edgeRequests++;
  });
  await toggle(page).uncheck();
  await expect(line(page, A, B)).toHaveCount(0);
  await expect(page.getByTestId('gantt-deps')).toHaveCount(0);
  await expect(waitMark(page, B)).toHaveCount(0);
  await expect(page.getByTestId('gantt-dep-clock')).toHaveCount(0);
  // 切換不影響網址
  expect(new URL(page.url()).search).toBe(`?q=${stamp}&group=none`);
  // 重新整理後仍是關閉，且關閉時不發依賴邊請求
  edgeRequests = 0;
  await page.reload();
  await expect(toggle(page)).not.toBeChecked();
  await expect(page.getByTestId(`gantt-bar-${B.id}`)).toBeVisible();
  await page.waitForLoadState('networkidle');
  await expect(line(page, A, B)).toHaveCount(0);
  expect(edgeRequests).toBe(0);
  await toggle(page).check();
  await expect(line(page, A, B)).toHaveCount(1);
  await expect(waitMark(page, B)).toBeVisible();
});

test('收合前置任務所在的群組：不畫線，等待中標示仍在', async ({ page }) => {
  await loginViaUi(page, E2E_USERS.admin, `/tasks/gantt?q=${stamp}&group=assignee`);
  await expect(line(page, A, B)).toHaveCount(1);
  const managerId = await userId(page.request, 'manager');
  await page.locator(`[data-row-key="u${managerId}"] .gantt-cell-left`).click();
  await expect(page.locator(`[data-row-key="t${A.id}"]`)).toHaveCount(0);
  await expect(line(page, A, B)).toHaveCount(0);
  await expect(waitMark(page, B)).toBeVisible();
  // 提示寫出另一端不在目前畫面
  await page.getByTestId(`gantt-bar-${B.id}`).hover();
  await expect(page.locator('.gantt-tip')).toContainText('不在目前畫面');
  // 還原收合（localStorage）
  await page.locator(`[data-row-key="u${managerId}"] .gantt-cell-left`).click();
  await expect(line(page, A, B)).toHaveCount(1);
});

test('前置任務完成 → 線消失、不再等待；總覽精簡甘特圖不顯示依賴', async ({ page }) => {
  await loginViaUi(page, E2E_USERS.admin, '/team');
  await expect(page.locator('.gantt--compact')).toBeVisible();
  await expect(page.locator('.gantt--compact .gantt-deps')).toHaveCount(0);
  await expect(page.locator('.gantt--compact .gantt-dep-waitbar')).toHaveCount(0);

  const req = page.request;
  await req.patch(`/api/tasks/${A.id}`, { headers: json, data: { statusId: await doneStatusId(req) } });
  await page.goto(`/tasks/gantt?q=${stamp}&group=none`);
  await expect(page.getByTestId(`gantt-bar-${B.id}`)).toBeVisible();
  await expect(line(page, A, B)).toHaveCount(0);
  await expect(waitMark(page, B)).toHaveCount(0);
});
