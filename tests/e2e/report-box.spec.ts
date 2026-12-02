import { expect, test, type APIRequestContext, type Browser, type Page } from '@playwright/test';
import { collectErrors, E2E_USERS, loginViaUi } from '../helpers/e2e.ts';
import { useDataHygiene } from '../helpers/hygiene.ts';

useDataHygiene();

// 回報箱（docs/design/report-box.md；原「問題回饋 + 月曆」的 E2E 依新行為改寫）：
// 成員新增回報 → 篩選 → 編輯 / 解決自己的、他人的唯讀 → 刪除；
// 管理者轉成任務 → 任務出現、回報顯示已轉任務並可點過去 → 任務詳情「來自回報箱」連回 → 復原 / 重做；
// 舊排程日顯示「原排程」並預填到期日；寬度不產生水平捲軸。截圖於設定 SHOTS_DIR 時輸出。
test.describe.configure({ mode: 'serial' });

type Item = {
  id: number;
  title: string;
  status: string;
  scheduledDate: string | null;
  taskId: number | null;
};
type ApiTask = { id: number; title: string; dueDate: string | null };

const SHOTS = process.env.SHOTS_DIR;
const stamp = Date.now();
const problem = `E2E 離心機溫度異常 ${stamp}`;
const suggestion = `E2E 週報格式建議 ${stamp}`;
const legacy = `E2E 舊排程回報 ${stamp}`;
const othersTitle = `E2E 他人建議 ${stamp}`;
const json = { 'Content-Type': 'application/json' };

let adminApi: APIRequestContext;
let othersId = 0;

test.beforeAll(async ({ playwright }, info) => {
  adminApi = await playwright.request.newContext({ baseURL: String(info.project.use.baseURL) });
  const login = await adminApi.post('/api/auth/login', {
    headers: json,
    data: { username: E2E_USERS.admin.username, password: E2E_USERS.admin.password },
  });
  expect(login.ok()).toBe(true);
  const res = await adminApi.post('/api/feedback', {
    headers: json,
    data: { kind: 'feedback', title: othersTitle },
  });
  othersId = ((await res.json()) as Item).id;
});

test.afterAll(async () => {
  // 清掉本 spec 建立的回報（管理員可刪任何人的）
  const all = (await (await adminApi.get('/api/feedback')).json()) as Item[];
  for (const i of all.filter((x) => x.title.endsWith(String(stamp))))
    await adminApi.delete(`/api/feedback/${i.id}`);
  await adminApi.dispose();
});

async function findItem(page: Page, title: string): Promise<Item> {
  const res = await page.request.get('/api/feedback');
  const item = ((await res.json()) as Item[]).find((i) => i.title === title);
  expect(item, title).toBeTruthy();
  return item!;
}

async function newLoggedIn(browser: Browser, user: (typeof E2E_USERS)[keyof typeof E2E_USERS], next: string) {
  const context = await browser.newContext({ viewport: { width: 1280, height: 860 } });
  const page = await context.newPage();
  await loginViaUi(page, user, next);
  return { context, page };
}

test('成員：新增回報 → 篩選 → 編輯 → 解決 / 重新開啟；他人的回報唯讀；刪除自己的', async ({ page }) => {
  test.setTimeout(90_000);
  const errors = collectErrors(page);
  await loginViaUi(page, E2E_USERS.member, '/feedback');
  await expect(page).toHaveURL(/\/feedback$/);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('回報箱');
  await expect(page.getByText('發現問題或有建議就丟進來；管理者會轉成任務或直接處理。')).toBeVisible();
  await expect(
    page.getByRole('navigation', { name: '主要導覽' }).getByRole('link', { name: '回報箱' }),
  ).toBeVisible();
  // 月曆已移到任務區，回報箱不再有月曆與排程
  await expect(page.getByRole('region', { name: '月曆' })).toHaveCount(0);

  const list = page.getByRole('region', { name: '回報清單' });
  // C 聚焦新增列；Enter 建立後清空並保持 focus
  await page.locator('#main').click({ position: { x: 5, y: 5 } });
  await page.keyboard.press('c');
  const input = page.getByRole('textbox', { name: '新增回報' });
  await expect(input).toBeFocused();
  await input.fill(problem);
  await input.press('Enter');
  await expect(list.getByText('已建立')).toBeVisible();
  await expect(input).toHaveValue('');
  await expect(input).toBeFocused();
  await page.getByRole('button', { name: '類型' }).click();
  await page.getByRole('option', { name: '建議' }).click();
  await input.fill(suggestion);
  await input.press('Enter');
  await expect(input).toHaveValue('');

  const p = await findItem(page, problem);
  const s = await findItem(page, suggestion);
  expect(p).toMatchObject({ status: 'open', taskId: null });
  const pCard = page.getByTestId(`fb-card-${p.id}`);
  const sCard = page.getByTestId(`fb-card-${s.id}`);
  await expect(list.getByRole('region', { name: '待處理' }).getByTestId(`fb-card-${p.id}`)).toBeVisible();
  await expect(pCard.getByText('問題回報', { exact: true })).toBeVisible();
  await expect(sCard.getByText('建議', { exact: true })).toBeVisible();
  await expect(pCard.getByText(`${E2E_USERS.member.displayName} 回報`)).toBeVisible();
  await expect(pCard.locator('time')).toHaveText('剛剛');

  // 類型篩選（URL 驅動）
  await list.getByRole('radio', { name: '問題回報' }).click();
  await expect(page).toHaveURL(/kind=problem/);
  await expect(sCard).toHaveCount(0);
  await expect(pCard).toBeVisible();
  await list.getByRole('button', { name: '清除', exact: true }).click();
  await expect(page).not.toHaveURL(/kind=/);
  await expect(sCard).toBeVisible();

  // 狀態篩選：已轉任務 → 兩筆都不在
  await list.getByRole('button', { name: '狀態篩選' }).click();
  await page.getByRole('option', { name: '已轉任務' }).click();
  await page.keyboard.press('Escape');
  await expect(page).toHaveURL(/status=converted/);
  await expect(pCard).toHaveCount(0);
  await list.getByRole('button', { name: '清除', exact: true }).click();
  await expect(pCard).toBeVisible();

  // 編輯自己的回報；一般成員沒有「轉成任務」
  await pCard.click();
  const edit = page.getByRole('dialog', { name: '編輯問題回報' });
  await expect(edit).toBeVisible();
  await expect(edit.getByText(/更新於/)).toBeVisible();
  await expect(edit.getByRole('button', { name: '轉成任務…' })).toHaveCount(0);
  await expect(edit.getByRole('button', { name: '儲存' })).toBeDisabled();
  await edit.getByLabel('內容').fill('讀數高於設定 3 度');
  await edit.getByRole('button', { name: '儲存' }).click();
  await expect(edit).toHaveCount(0);

  // 標記已解決 → 移到已解決群組（預設收合）→ 重新開啟
  await sCard.getByRole('button', { name: /標記「.*」為已解決/ }).click();
  await expect.poll(async () => (await findItem(page, suggestion)).status).toBe('resolved');
  await expect(sCard).toHaveCount(0);
  await list.getByRole('region', { name: '已解決' }).getByRole('button', { expanded: false }).click();
  await expect(sCard).toBeVisible();
  await sCard.getByRole('button', { name: /重新開啟/ }).click();
  await expect.poll(async () => (await findItem(page, suggestion)).status).toBe('open');

  // 他人的回報：解決圈停用、對話框唯讀、API 403
  const other = page.getByTestId(`fb-card-${othersId}`);
  await expect(other.getByRole('button', { name: /標記「.*」為已解決/ })).toBeDisabled();
  await other.click();
  const view = page.getByRole('dialog', { name: '建議' });
  await expect(view.getByText('只有回報者本人或管理者可以修改這則回報。')).toBeVisible();
  await expect(view.getByRole('button', { name: '儲存' })).toHaveCount(0);
  await view.getByRole('button', { name: '完成' }).click();
  const denied = await page.request.patch(`/api/feedback/${othersId}`, {
    headers: json,
    data: { title: 'x' },
  });
  expect(denied.status()).toBe(403);

  // 刪除自己的（⋯ 選單 → 確認）
  await sCard.hover();
  await sCard.getByRole('button', { name: /更多動作/ }).click();
  await page.getByRole('menuitem', { name: '刪除' }).click();
  const confirm = page.getByRole('alertdialog', { name: /刪除這則建議/ });
  await confirm.getByRole('button', { name: '刪除' }).click();
  await expect(sCard).toHaveCount(0);

  // 登入前的 /api/auth/me 探測回 401 屬預期
  expect(errors.filter((e) => !/status of 401/.test(e))).toEqual([]);
});

test('管理者轉成任務 → 任務出現、回報已轉任務並可點過去、任務詳情連回、可復原；舊排程資料保留', async ({
  page,
  browser,
}) => {
  test.setTimeout(90_000);
  // 舊資料：有排程日的回報（介面不再設定排程日，API 仍相容）
  const member = await newLoggedIn(browser, E2E_USERS.member, '/feedback');
  const legacyRes = await member.page.request.post('/api/feedback', {
    headers: json,
    data: { kind: 'problem', title: legacy, scheduledDate: '2026-12-24' },
  });
  expect(legacyRes.status()).toBe(201);
  const p = await findItem(member.page, problem);

  await page.setViewportSize({ width: 1280, height: 860 });
  await loginViaUi(page, E2E_USERS.manager, '/feedback');
  const errors = collectErrors(page);
  const legacyItem = await findItem(page, legacy);
  const legacyCard = page.getByTestId(`fb-card-${legacyItem.id}`);
  await expect(legacyCard.getByText('原排程 12/24')).toBeVisible();
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/report-box-1280.png` });

  // 轉成任務：預填標題、描述含回報內容與回報人；指定負責人
  const card = page.getByTestId(`fb-card-${p.id}`);
  await card.hover();
  await card.getByRole('button', { name: /更多動作/ }).click();
  await page.getByRole('menuitem', { name: '轉成任務…' }).click();
  const dlg = page.getByRole('dialog', { name: '轉成任務' });
  await expect(dlg.getByLabel('任務標題')).toHaveValue(problem);
  await expect(dlg.getByLabel('描述')).toHaveValue(
    new RegExp(`讀數高於設定 3 度[\\s\\S]*來自回報箱，回報人：${E2E_USERS.member.displayName}`),
  );
  await dlg.getByLabel('負責人').click();
  await page.getByRole('option', { name: E2E_USERS.member.displayName }).click();
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/report-box-convert.png` });
  await dlg.getByRole('button', { name: '建立任務' }).click();
  await expect(dlg).toHaveCount(0);

  // 回報：已轉任務 + 任務連結
  await expect.poll(async () => (await findItem(page, problem)).status).toBe('converted');
  const firstTaskId = (await findItem(page, problem)).taskId!;

  // 復原（Ctrl+Z；堆疊在記憶體，重新整理前執行）：取消轉換並刪除轉出的任務；重做再轉一次（新任務）
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await page.keyboard.press('Control+z');
  await expect.poll(async () => (await findItem(page, problem)).status).toBe('open');
  expect((await page.request.get(`/api/tasks/${firstTaskId}`)).status()).toBe(404);
  // 復原完成（含重抓）後才可重做
  await expect(page.getByText(`已復原：把回報『`)).toBeVisible();
  await page.keyboard.press('Control+Shift+z');
  await expect.poll(async () => (await findItem(page, problem)).status).toBe('converted');
  const taskId = (await findItem(page, problem)).taskId!;
  expect(taskId).not.toBe(firstTaskId);
  const task = (await (await page.request.get(`/api/tasks/${taskId}`)).json()) as ApiTask;
  expect(task.title).toBe(problem);
  const list = page.getByRole('region', { name: '回報清單' });
  await expect(list.getByRole('region', { name: '已轉任務' }).getByTestId(`fb-card-${p.id}`)).toBeVisible();

  // 回報人那邊不重新整理就看到「任務：…」
  await expect(member.page.getByTestId(`fb-task-link-${p.id}`)).toBeVisible({ timeout: 10_000 });
  await member.context.close();

  // 任務出現在任務清單
  await page.goto(`/tasks/list?q=${stamp}`);
  await expect(page.getByText(problem).first()).toBeVisible();

  // 點回報上的任務連結 → 任務詳情；詳情顯示「來自回報箱」並可連回該則回報
  await page.goto('/feedback');
  await page.getByTestId(`fb-task-link-${p.id}`).click();
  await expect(page).toHaveURL(new RegExp(`task=${taskId}`));
  const source = page.getByTestId('task-source-report');
  await expect(source).toContainText(`來自回報箱：問題回報「${problem}」`);
  await expect(source).toContainText(E2E_USERS.member.displayName);
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/report-box-task-drawer.png` });
  await source.getByRole('link').click();
  const back = page.getByRole('dialog', { name: '編輯問題回報' });
  await expect(back).toBeVisible();
  await back.getByRole('button', { name: '取消' }).click();
  await expect(page).not.toHaveURL(/report=/);

  // 舊排程回報轉成任務：到期日預填為原排程日；排程日資料保留
  await legacyCard.click();
  await page.getByRole('dialog', { name: '編輯問題回報' }).getByRole('button', { name: '轉成任務…' }).click();
  const dlg2 = page.getByRole('dialog', { name: '轉成任務' });
  await expect(dlg2.getByLabel('到期日')).toHaveValue('2026-12-24');
  await dlg2.getByRole('button', { name: '建立任務' }).click();
  await expect.poll(async () => (await findItem(page, legacy)).status).toBe('converted');
  const legacyAfter = await findItem(page, legacy);
  expect(legacyAfter.scheduledDate).toBe('2026-12-24');
  const legacyTask = (await (await page.request.get(`/api/tasks/${legacyAfter.taskId}`)).json()) as ApiTask;
  expect(legacyTask.dueDate).toBe('2026-12-24');

  expect(errors).toEqual([]);
});

test('1280 / 1024 / 768 寬度不產生水平捲軸', async ({ page }) => {
  await loginViaUi(page, E2E_USERS.member, '/feedback');
  for (const width of [1280, 1024, 768]) {
    await page.setViewportSize({ width, height: 800 });
    await page.goto('/feedback');
    await expect(page.getByRole('region', { name: '回報清單' })).toBeVisible();
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(overflow, `${width}px`).toBeLessThanOrEqual(0);
    if (SHOTS) await page.screenshot({ path: `${SHOTS}/report-box-${width}.png` });
  }
});
