import { expect, test, type Page, type Route } from '@playwright/test';
import { adminNavLink, collectErrors, E2E_USERS, loginViaUi, mainNav } from '../helpers/e2e.ts';
import { useDataHygiene } from '../helpers/hygiene.ts';

useDataHygiene();

// 第 7 期（docs/design/ui-b-p7.md）：不常用的頁面進入時才載入、各空畫面的主要按鈕、刪除規則的提示
const SYNC = { timeout: 8_000 };
// 截圖：設定 SHOTS_DIR 時輸出 1280 / 390 兩種寬度
const shots = process.env.SHOTS_DIR;

async function shoot(page: Page, name: string) {
  if (!shots) return;
  for (const width of [1280, 390]) {
    await page.setViewportSize({ width, height: width === 390 ? 844 : 800 });
    await page.mouse.move(0, 0);
    await page.waitForTimeout(250);
    await page.screenshot({ path: `${shots}/p7-${name}-${width}.png` });
  }
  await page.setViewportSize({ width: 1280, height: 720 });
}

/** 記下這個分頁抓過哪些前端程式檔（/assets/<名稱>-<雜湊>.js → 名稱） */
function trackChunks(page: Page): Set<string> {
  const seen = new Set<string>();
  page.on('request', (r) => {
    const m = /\/assets\/([A-Za-z]+)-[\w-]+\.js$/.exec(new URL(r.url()).pathname);
    if (m) seen.add(m[1]!);
  });
  return seen;
}

const toasts = (page: Page) => page.getByRole('region', { name: '通知' });
const quickAdd = (page: Page) => page.locator('[data-global-quickadd]');

/** 讓某個 GET API 回空清單（模擬全新的站） */
async function emptyList(page: Page, url: RegExp) {
  await page.route(url, async (route: Route) => {
    if (route.request().method() === 'GET') await route.fulfill({ json: [] });
    else await route.continue();
  });
}

test('延遲載入：首頁不含管理頁與甘特圖的程式，點進去才抓，畫面正常', async ({ page }) => {
  const errors = collectErrors(page);
  const chunks = trackChunks(page);
  await loginViaUi(page, E2E_USERS.admin, '/me');
  await expect(page.getByRole('heading', { name: '我的工作', level: 1 })).toBeVisible();
  // 管理頁不預抓：沒進去之前不會下載
  expect(chunks.has('AuditPage')).toBe(false);
  expect(chunks.has('DataPage')).toBe(false);

  // 甘特圖（任務區的頁籤）
  await page.goto('/tasks/gantt');
  await expect(page.locator('.gantt-page')).toBeVisible();
  expect(chunks.has('GanttPage')).toBe(true);

  // 稽核紀錄（管理頁，從側欄點進去）
  await (await adminNavLink(page, '稽核紀錄')).click();
  await expect(page).toHaveURL(/\/admin\/audit/);
  await expect(page.locator('.adm-page')).toBeVisible();
  expect(chunks.has('AuditPage')).toBe(true);

  // 工程追蹤、自動化（側欄「工具」）
  await mainNav(page).getByRole('link', { name: '工程追蹤', exact: true }).click();
  await expect(page.locator('.eng-section').first()).toBeVisible();
  expect(chunks.has('EngPage')).toBe(true);
  await mainNav(page).getByRole('link', { name: '自動化', exact: true }).click();
  await expect(page.getByRole('heading', { name: '全域規則' })).toBeVisible();
  expect(chunks.has('AutomationsPage')).toBe(true);

  // 樣式仍是單一檔，且全域樣式排在各功能、共用元件自己的樣式之前（順序錯了日期輸入框等會跑版）
  const cssHrefs = await page
    .locator('link[rel="stylesheet"]')
    .evaluateAll((els) => els.map((e) => (e as HTMLLinkElement).href));
  expect(cssHrefs).toHaveLength(1);
  const css = await (await page.request.get(cssHrefs[0]!)).text();
  const at = (s: string) => css.indexOf(s);
  expect(at('.ui-input{')).toBeGreaterThan(0);
  expect(at('.ui-date-input{')).toBeGreaterThan(at('.ui-input{'));
  expect(at('.adm-page')).toBeGreaterThan(at('.ui-btn'));
  expect(at('.gantt-page')).toBeGreaterThan(at('.ui-btn'));

  expect(errors.filter((e) => !e.includes('401'))).toEqual([]);
});

test('延遲載入失敗（例如網站更新後舊分頁）：顯示說明與「重新整理」，不是空白畫面', async ({ page }) => {
  await loginViaUi(page, E2E_USERS.admin, '/me');
  await expect(page.getByRole('heading', { name: '我的工作', level: 1 })).toBeVisible();

  // 模擬部署後檔名已換：這一頁的程式檔抓不到
  const chunk = /\/assets\/DataPage-[\w-]+\.js$/;
  await page.route(chunk, (route) => route.abort());
  await (await adminNavLink(page, '資料管理')).click();
  const failed = page.getByTestId('page-load-failed');
  await expect(failed).toBeVisible();
  await expect(failed).toContainText('這個頁面沒有載入成功');
  // 外框還在，可以先去別的頁面
  await expect(mainNav(page)).toBeVisible();
  await shoot(page, 'load-failed');

  // 重新整理後恢復
  await page.unroute(chunk);
  await failed.getByRole('button', { name: '重新整理' }).click();
  await expect(page.locator('.adm-page')).toBeVisible();
  await expect(page.getByTestId('page-load-failed')).toHaveCount(0);
  await expect(page).toHaveURL(/\/admin\/data$/);
});

test('空畫面：月曆、看板、甘特圖、清單沒有任務時有「新增任務」，按了就能輸入', async ({ page }) => {
  await emptyList(page, /\/api\/tasks(\?|$)/);
  await loginViaUi(page, E2E_USERS.member, '/tasks/calendar');

  for (const [view, text] of [
    ['calendar', '會出現在月曆上'],
    ['gantt', '會出現在時間軸上'],
    ['kanban', '依狀態排進下面各欄'],
  ] as const) {
    await page.goto(`/tasks/${view}`);
    const empty = page.getByTestId('no-tasks-yet');
    await expect(empty).toContainText('還沒有任務');
    await expect(empty).toContainText(text);
    await empty.getByRole('button', { name: '新增任務' }).click();
    await expect(quickAdd(page)).toBeFocused();
    await page.keyboard.press('Escape');
    await shoot(page, `empty-${view}`);
  }

  // 清單：按鈕聚焦到清單自己的輸入框（就在按鈕下面）
  await page.goto('/tasks/list');
  const empty = page.getByTestId('no-tasks-yet');
  await expect(empty).toContainText('還沒有任務');
  await empty.getByRole('button', { name: '新增任務' }).click();
  await expect(page.locator('.tl-empty-insert input')).toBeFocused();
  await page.keyboard.press('Escape');
  await shoot(page, 'empty-list');
});

test('空畫面：沒有權限的人只看到說明，沒有按鈕', async ({ page }) => {
  await emptyList(page, /\/api\/tasks(\?|$)/);
  await emptyList(page, /\/api\/feedback$/);
  await page.route(/\/api\/auth\/me$/, async (route) => {
    const res = await route.fetch();
    if (!res.ok()) return route.fulfill({ response: res });
    const me = (await res.json()) as { capabilities: string[] };
    me.capabilities = me.capabilities.filter((c) => c !== 'tasks.edit' && c !== 'feedback.edit');
    await route.fulfill({ response: res, json: me });
  });
  await loginViaUi(page, E2E_USERS.member, '/tasks/calendar');
  const empty = page.getByTestId('no-tasks-yet');
  await expect(empty).toContainText('有任務之後會顯示在這裡');
  await expect(empty.getByRole('button')).toHaveCount(0);
  await page.goto('/tasks/kanban');
  await expect(page.getByTestId('no-tasks-yet')).toContainText('還沒有任務');
  await expect(page.getByTestId('empty-add-task')).toHaveCount(0);
  await page.goto('/feedback');
  await expect(page.getByTestId('feedback-empty')).toContainText('回報箱是空的');
  await expect(page.getByTestId('feedback-empty').getByRole('button')).toHaveCount(0);
});

test('空畫面：回報箱「寫一則回報」、自動化「新增規則」、工程追蹤的主要按鈕', async ({ page }) => {
  await emptyList(page, /\/api\/feedback$/);
  await emptyList(page, /\/api\/automations$/);
  await loginViaUi(page, E2E_USERS.member, '/feedback');

  const fb = page.getByTestId('feedback-empty');
  await expect(fb).toContainText('回報箱是空的');
  await fb.getByRole('button', { name: '寫一則回報' }).click();
  await expect(page.getByRole('textbox', { name: '新增回報' })).toBeFocused();
  await page.getByRole('textbox', { name: '新增回報' }).blur();
  await shoot(page, 'empty-feedback');

  await page.goto('/automations');
  const auto = page.getByTestId('auto-global-empty');
  await expect(auto).toContainText('還沒有全域規則');
  await shoot(page, 'empty-automations');
  await auto.getByRole('button', { name: '新增規則' }).click();
  const dlg = page.getByRole('dialog', { name: '新增全域自動化規則' });
  await expect(dlg).toBeVisible();
  await dlg.getByRole('button', { name: '取消' }).click();
  await expect(dlg).toBeHidden();

  // 工程追蹤 › 工作樹：還沒登記時的按鈕開啟「貼上 git worktree list」
  await page.route(/\/api\/eng\/worktrees$/, async (route) => {
    if (route.request().method() !== 'GET') return route.continue();
    const res = await route.fetch();
    const data = (await res.json()) as { machines: unknown[] };
    data.machines = [];
    await route.fulfill({ response: res, json: data });
  });
  await page.goto('/eng?tab=worktrees');
  const paste = page.getByTestId('eng-empty-paste');
  await expect(paste).toBeVisible();
  await shoot(page, 'empty-eng');
  await paste.click();
  await expect(page.getByRole('dialog')).toBeVisible();
});

test('自動化：刪除規則後「已刪除」提示一定出現（即使刪除的回應比清單更新慢）', async ({ page }) => {
  const P = `P7-${Date.now() % 1_000_000}`;
  await loginViaUi(page, E2E_USERS.admin, '/automations');
  await expect(page.getByRole('heading', { name: '全域規則' })).toBeVisible();

  const create = async (name: string) => {
    await page.getByRole('button', { name: '新增全域規則' }).click();
    const dlg = page.getByRole('dialog', { name: '新增全域自動化規則' });
    await dlg.getByLabel('名稱').fill(name);
    await dlg.getByRole('button', { name: '建立規則' }).click();
    await expect(dlg).toBeHidden();
    const row = page.getByTestId('auto-rule').filter({ hasText: name });
    await expect(row).toBeVisible();
    // 先停用，避免測試期間真的被別的任務觸發
    await row.getByRole('button', { name: '停用', exact: true }).click();
    await expect(row.getByRole('button', { name: '啟用', exact: true })).toBeVisible();
    return row;
  };
  const remove = async (name: string) => {
    const row = page.getByTestId('auto-rule').filter({ hasText: name });
    await row.getByRole('button', { name: `「${name}」的動作` }).click();
    await page.getByRole('menuitem', { name: '刪除' }).click();
    await page.getByRole('alertdialog').getByRole('button', { name: '刪除', exact: true }).click();
    await expect(row).toHaveCount(0, SYNC);
  };

  // 情境一：刪除的回應還沒回來，這一列就先因為清單重抓而消失（回到分頁時的自動重抓、連線中斷時的定時重抓都會這樣）
  // ——以前這時「已刪除」不會出現。做法：攔住刪除的回應，等清單資料超過 5 秒變舊後模擬「回到分頁」觸發重抓
  const first = `${P} 甲`;
  await create(first);
  let release!: () => void;
  const gate = new Promise<void>((r) => (release = r));
  const slowDelete = /\/api\/automations\/\d+$/;
  await page.route(slowDelete, async (route) => {
    if (route.request().method() !== 'DELETE') return route.continue();
    const res = await route.fetch();
    await gate;
    await route.fulfill({ response: res });
  });
  const firstRow = page.getByTestId('auto-rule').filter({ hasText: first });
  await firstRow.getByRole('button', { name: `「${first}」的動作` }).click();
  await page.getByRole('menuitem', { name: '刪除' }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: '刪除', exact: true }).click();
  await page.waitForTimeout(5_300);
  await page.evaluate(() => window.dispatchEvent(new Event('visibilitychange')));
  await expect(firstRow).toHaveCount(0, SYNC);
  release();
  await expect(toasts(page).getByText(`已刪除「${first}」`)).toBeVisible(SYNC);
  await page.unroute(slowDelete);

  // 情境二：規則清單的重抓比較慢
  const second = `${P} 乙`;
  await create(second);
  const slowList = /\/api\/automations(\?.*)?$/;
  await page.route(slowList, async (route) => {
    if (route.request().method() === 'GET') await new Promise((r) => setTimeout(r, 700));
    await route.continue();
  });
  await remove(second);
  await expect(toasts(page).getByText(`已刪除「${second}」`)).toBeVisible(SYNC);
  await page.unroute(slowList);
});
