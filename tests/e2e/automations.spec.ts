import { expect, test, type Browser, type Page } from '@playwright/test';
import { collectErrors, E2E_USERS, loginViaUi, type E2EUser } from '../helpers/e2e.ts';
import { openDrawerSection } from '../helpers/drawer.ts';
import { useDataHygiene } from '../helpers/hygiene.ts';

useDataHygiene();

// 自動化規則（docs/design/automations.md）：在 A（審查）的詳情一鍵建立「B 完成時完成本任務」→
// 另一位成員在清單把 B 標記完成 → 兩個瀏覽器都即時看到 A 變成完成（不重新整理），並標示是自動化做的
// → 活動歷史、執行紀錄、自動化頁都看得到。
test.describe.configure({ mode: 'serial' });

const SYNC = { timeout: 8_000 };
// 截圖：設定 SHOTS_DIR 時輸出 1440 / 768 兩種寬度（docs/design/ui-polish.md §8）
const shots = process.env.SHOTS_DIR;

async function shoot(page: Page, name: string) {
  if (!shots) return;
  for (const width of [1440, 768]) {
    await page.setViewportSize({ width, height: 900 });
    await page.mouse.move(0, 0);
    await page.waitForTimeout(200);
    await page.screenshot({ path: `${shots}/${name}-${width}.png` });
  }
  await page.setViewportSize({ width: 1280, height: 720 });
}
type ApiTask = { id: number; title: string };

async function openAs(browser: Browser, user: E2EUser, path: string) {
  const context = await browser.newContext();
  const page = await context.newPage();
  const errors = collectErrors(page);
  await loginViaUi(page, user, path);
  return { page, errors };
}

const rowOf = (page: Page, title: string) => page.locator('.tl-row--task', { hasText: title });
const drawer = (page: Page) => page.locator('aside.task-drawer');
const autoSection = (page: Page) => drawer(page).getByTestId('auto-section');

async function createTask(page: Page, title: string): Promise<ApiTask> {
  const res = await page.request.post('/api/tasks', { data: { title } });
  expect(res.ok()).toBeTruthy();
  return (await res.json()) as ApiTask;
}

test('單一任務規則：B 完成 → A 審查自動完成，雙方畫面即時更新並標示自動化', async ({ browser }) => {
  test.setTimeout(120_000);
  const P = `自動化-${Date.now()}`;
  const a = await openAs(browser, E2E_USERS.admin, `/tasks/list?q=${P}`);
  const b = await openAs(browser, E2E_USERS.member, `/tasks/list?q=${P}`);

  const review = await createTask(a.page, `${P} A 審查`);
  const work = await createTask(a.page, `${P} B 實作`);
  await expect(rowOf(b.page, work.title)).toBeVisible(SYNC);

  // ── 在 A 的詳情一鍵建立規則 ──
  await a.page.goto(`/tasks/list?q=${P}&task=${review.id}`);
  // 還沒有規則時「自動化」收在「更多」裡，先展開
  await openDrawerSection(a.page, 'automations');
  await expect(autoSection(a.page)).toBeVisible();
  await expect(rowOf(a.page, review.title)).toBeVisible();
  await autoSection(a.page).getByRole('button', { name: '當其他任務完成時，自動完成本任務' }).click();
  const search = a.page.getByRole('combobox', { name: '等待完成的任務' });
  await search.fill(work.title);
  await expect(a.page.getByRole('option', { name: work.title })).toBeVisible();
  await search.press('Enter');
  await expect(a.page.getByRole('region', { name: '通知' }).getByText('已建立自動化規則')).toBeVisible();
  const ruleRow = autoSection(a.page).getByTestId('auto-rule');
  await expect(ruleRow).toHaveCount(1);
  await expect(ruleRow).toContainText(`當「${work.title}」變成完成，就把本任務設為「完成」`);
  await expect(ruleRow).toContainText('尚未執行過');

  // B 的詳情也看得到「其他任務的規則也會牽動本任務」
  const ruleId = Number(await ruleRow.getAttribute('data-rule-id'));
  const rel = (await (await a.page.request.get(`/api/tasks/${work.id}/automations`)).json()) as {
    related: { id: number }[];
  };
  expect(rel.related.map((r) => r.id)).toEqual([ruleId]);

  // ── 另一位成員在清單把 B 標記完成（UI 操作）──
  const statusCell = rowOf(b.page, work.title).locator('.tl-field--status');
  await statusCell.click();
  await b.page.getByRole('option', { name: '完成' }).click();
  await expect(statusCell).toContainText('完成');

  // 觸發者自己的畫面：A 也即時變成完成（自動化的變更不當成自己的回音）
  await expect(rowOf(b.page, review.title).locator('.tl-field--status')).toContainText('完成', SYNC);

  // 建立規則的人：清單列、開著的詳情抽屜都即時更新，並標示是自動化做的
  await expect(rowOf(a.page, review.title).locator('.tl-field--status')).toContainText('完成', SYNC);
  await expect(drawer(a.page).locator('.tl-drawer-status')).toContainText('完成', SYNC);
  await expect(drawer(a.page).getByTestId('auto-updated')).toBeVisible(SYNC);
  await expect(drawer(a.page).locator('.tl-rt-notice')).toContainText('自動化', SYNC);
  await expect(ruleRow).toContainText('成功', SYNC);

  await shoot(a.page, 'automations-drawer');

  // 活動歷史：自動化的紀錄有「自動化」標記
  await drawer(a.page).getByRole('button', { name: '活動歷史' }).click();
  const autoEntry = drawer(a.page).locator('.aud-history-item', { hasText: '自動化「' }).first();
  await expect(autoEntry).toBeVisible(SYNC);
  await expect(autoEntry).toContainText('自動化');

  // 執行紀錄
  await ruleRow.getByRole('button', { name: /上次執行/ }).click();
  const runs = a.page.getByRole('dialog', { name: /執行紀錄/ });
  await expect(runs.getByTestId('auto-run').first()).toContainText('成功');
  await expect(runs.getByTestId('auto-run').first()).toContainText(`${work.title}』的狀態`);
  await runs.getByRole('button', { name: '關閉' }).click();

  // ── 自動化頁 ──
  await a.page.goto('/automations');
  await expect(a.page.getByRole('heading', { name: '單一任務的規則' })).toBeVisible();
  const pageRule = a.page.locator(`[data-rule-id="${ruleId}"]`);
  await expect(pageRule).toContainText(`當「${work.title}」變成完成，就把「${review.title}」設為「完成」`);
  await expect(a.page.getByTestId('auto-run').first()).toBeVisible();
  await shoot(a.page, 'automations-page');

  // ── 全域規則：用對話框建立「任何任務變成完成時留言」→ 完成 C → C 的討論區出現自動化的系統訊息 ──
  await a.page.getByRole('button', { name: '新增全域規則' }).click();
  const dlg = a.page.getByRole('dialog', { name: '新增全域自動化規則' });
  await expect(dlg.getByTestId('auto-preview')).toHaveText('當任何任務變成完成，就把該任務設為「完成」');
  await dlg.getByRole('button', { name: '動作 1 的類型' }).click();
  await a.page.getByRole('option', { name: '在討論區留言' }).click();
  await dlg.getByRole('textbox', { name: '留言內容' }).fill('{task} 完成了，辛苦了');
  await expect(dlg.getByTestId('auto-preview')).toHaveText(
    '當任何任務變成完成，就在該任務的討論區留言「{task} 完成了，辛苦了」',
  );
  await dlg.getByLabel('名稱').fill(`${P} 完成通知`);
  await shoot(a.page, 'automations-editor');
  await dlg.getByRole('button', { name: '建立規則' }).click();
  await expect(dlg).toBeHidden();
  const globalRule = a.page.getByTestId('auto-rule').filter({ hasText: `${P} 完成通知` });
  await expect(globalRule).toBeVisible();
  const globalId = Number(await globalRule.getAttribute('data-rule-id'));
  const third = await createTask(a.page, `${P} C`);
  const done = (await (await a.page.request.get('/api/statuses')).json()) as {
    id: number;
    category: string;
  }[];
  const doneId = done.find((s) => s.category === 'done')!.id;
  expect(
    (await a.page.request.patch(`/api/tasks/${third.id}`, { data: { statusId: doneId } })).ok(),
  ).toBeTruthy();
  expect((await a.page.request.delete(`/api/automations/${globalId}`)).ok()).toBeTruthy();
  await a.page.goto(`/tasks/list?q=${P}&task=${third.id}`);
  const sysMsg = drawer(a.page).locator('.disc-msg', { hasText: `${third.title} 完成了，辛苦了` });
  await expect(sysMsg).toBeVisible(SYNC);
  await expect(sysMsg).toContainText(`自動化「${P} 完成通知」`);
  await expect(sysMsg).toContainText('自動化');

  // 成員看得到頁面，也可以新增全域規則（只能改自己建立的；詳見 automation-due spec）
  await b.page.goto('/automations');
  await expect(b.page.getByRole('heading', { name: '全域規則' })).toBeVisible();
  await expect(b.page.getByRole('button', { name: '新增全域規則' })).toBeVisible();

  // 清理：刪除規則
  expect((await a.page.request.delete(`/api/automations/${ruleId}`)).ok()).toBeTruthy();
  // 登入前的 /api/auth/me 401 屬正常
  expect(a.errors.filter((e) => !/status of 401/.test(e))).toEqual([]);
  expect(b.errors.filter((e) => !/status of 401/.test(e))).toEqual([]);
});
