import { expect, test, type Browser, type Page } from '@playwright/test';
import { collectErrors, E2E_USERS, loginViaUi, type E2EUser } from '../helpers/e2e.ts';
import { useDataHygiene } from '../helpers/hygiene.ts';

useDataHygiene();

// 自動化規則的日期觸發（docs/design/automations.md §13）與「全域規則開放給成員」：
// 1. 管理員在自動化頁用對話框建立「逾期就留系統訊息」全域規則（限本測試的專案）→ 以測試時鐘（E2E 伺服器設
//    AUTOMATION_TEST_CLOCK=true）把「現在」設成明天、觸發一次掃描 → 任務的討論區出現自動化的系統訊息；再掃一次不重複。
// 2. 成員看得到「新增全域規則」、能建立並編輯自己的全域規則；別人建立的規則沒有編輯 / 停用，API 也拒絕。
test.describe.configure({ mode: 'serial' });

const SYNC = { timeout: 8_000 };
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

async function openAs(browser: Browser, user: E2EUser, path: string) {
  const context = await browser.newContext();
  const page = await context.newPage();
  const errors = collectErrors(page);
  await loginViaUi(page, user, path);
  return { page, errors };
}

/** 站台時區（Asia/Taipei）的日期，offset 天後 */
function taipeiDate(offsetDays = 0): string {
  const d = new Date(Date.now() + offsetDays * 86_400_000);
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Taipei' }).format(d);
}

const drawer = (page: Page) => page.locator('aside.task-drawer');

type ScanResult = { day: string; fired: number; success: number; failed: number; skipped: number };

test('日期觸發：逾期就留系統訊息（測試時鐘觸發掃描），同一個到期日只觸發一次', async ({ browser }) => {
  test.setTimeout(120_000);
  const P = `到期自動化-${Date.now()}`;
  const a = await openAs(browser, E2E_USERS.admin, '/automations');

  // 專屬專案：規則加上「專案是 P」的條件，掃描不會碰到其他 spec 的任務
  const proj = await a.page.request.post('/api/projects', { data: { name: P } });
  expect(proj.ok()).toBeTruthy();
  const projectId = ((await proj.json()) as { id: number }).id;
  const today = taipeiDate(0);
  const taskRes = await a.page.request.post('/api/tasks', {
    data: { title: `${P} 報告`, projectId, dueDate: today },
  });
  expect(taskRes.ok()).toBeTruthy();
  const task = (await taskRes.json()) as { id: number; title: string };

  // ── 用對話框建立規則 ──
  await a.page.reload();
  await a.page.getByRole('button', { name: '新增全域規則' }).click();
  const dlg = a.page.getByRole('dialog', { name: '新增全域自動化規則' });
  await dlg.getByRole('button', { name: '觸發條件' }).click();
  await a.page.getByRole('option', { name: '已逾期（過了到期日仍未完成）' }).click();
  await expect(dlg.getByTestId('auto-schedule-hint')).toContainText('每天 08:00 檢查一次');
  await dlg.getByRole('button', { name: '動作 1 的類型' }).click();
  await a.page.getByRole('option', { name: '在討論區留言' }).click();
  await dlg.getByRole('textbox', { name: '留言內容' }).fill('{task} 已逾期（到期日 {due}），請更新進度');
  await dlg.getByRole('button', { name: '條件：專案' }).click();
  await a.page.getByRole('option', { name: P, exact: true }).click();
  await dlg.getByText('而且（可不填）').click(); // 點旁邊關閉下拉（Esc 可能連對話框一起關）
  await expect(dlg.getByRole('listbox')).toHaveCount(0);
  await expect(dlg.getByTestId('auto-preview')).toHaveText(
    `當任務已逾期且未完成（專案是「${P}」），就在該任務的討論區留言「{task} 已逾期（到期日 {due}），請更新進度」`,
  );
  // 到期前 N 天：切換後可設天數，預覽跟著變
  await dlg.getByRole('button', { name: '觸發條件' }).click();
  await a.page.getByRole('option', { name: '到期日前幾天（未完成）' }).click();
  await dlg.getByRole('spinbutton', { name: '到期前幾天' }).fill('1');
  await expect(dlg.getByTestId('auto-preview')).toContainText('當任務到期前 1 天且未完成（專案是');
  await dlg.getByRole('button', { name: '觸發條件' }).click();
  await a.page.getByRole('option', { name: '已逾期（過了到期日仍未完成）' }).click();
  await dlg.getByLabel('名稱').fill(`${P} 逾期提醒`);
  await shoot(a.page, 'automation-due-editor');
  await dlg.getByRole('button', { name: '建立規則' }).click();
  await expect(dlg).toBeHidden();
  const ruleRow = a.page.getByTestId('auto-rule').filter({ hasText: `${P} 逾期提醒` });
  await expect(ruleRow).toContainText('當任務已逾期且未完成');
  await expect(ruleRow.getByTestId('auto-rule-creator')).toContainText(E2E_USERS.admin.displayName);
  const ruleId = Number(await ruleRow.getAttribute('data-rule-id'));
  // 日期觸發的排程說明與「立即檢查」（管理者以上）
  const bar = a.page.getByTestId('auto-schedule-bar');
  await expect(bar).toContainText('每天 08:00 檢查一次');
  await expect(bar.getByRole('button', { name: '立即檢查' })).toBeVisible();
  await shoot(a.page, 'automation-due-page');

  // 今天到期：現在檢查還不算逾期
  const scanNow = await a.page.request.post('/api/automations/scan', { data: {} });
  expect(scanNow.ok()).toBeTruthy();
  expect(((await scanNow.json()) as ScanResult).fired).toBe(0);

  // ── 測試時鐘：把「現在」設成明天 09:00（站台時區）觸發一次掃描 ──
  const tomorrow = taipeiDate(1);
  const scan = await a.page.request.post('/api/automations/scan', { data: { at: `${tomorrow}T09:00` } });
  expect(scan.ok()).toBeTruthy();
  expect((await scan.json()) as ScanResult).toEqual({
    day: tomorrow,
    fired: 1,
    success: 1,
    failed: 0,
    skipped: 0,
  });

  // 任務的討論區出現自動化的系統訊息
  await a.page.goto(`/tasks/list?task=${task.id}`);
  const sysMsg = drawer(a.page).locator('.disc-msg', {
    hasText: `${task.title} 已逾期（到期日 ${today}），請更新進度`,
  });
  await expect(sysMsg).toBeVisible(SYNC);
  await expect(sysMsg).toContainText(`自動化「${P} 逾期提醒」`);

  // 同一個到期日不重複觸發
  const again = await a.page.request.post('/api/automations/scan', { data: { at: `${tomorrow}T10:00` } });
  expect(((await again.json()) as ScanResult).fired).toBe(0);
  await expect(drawer(a.page).locator('.disc-msg', { hasText: '已逾期（到期日' })).toHaveCount(1);

  // 執行紀錄
  const runs = (await (await a.page.request.get(`/api/automations/${ruleId}/runs`)).json()) as {
    status: string;
    event: string;
  }[];
  expect(runs).toHaveLength(1);
  expect(runs[0].status).toBe('success');
  expect(runs[0].event).toContain(`已逾期（到期日 ${today}）`);

  // 清理
  expect((await a.page.request.delete(`/api/automations/${ruleId}`)).ok()).toBeTruthy();
  await a.page.request.patch(`/api/projects/${projectId}`, { data: { isArchived: true } });
  expect(a.errors.filter((e) => !/status of 401/.test(e))).toEqual([]);
});

test('全域規則開放給成員：能建立並編輯自己的，不能改別人的', async ({ browser }) => {
  test.setTimeout(120_000);
  const P = `成員全域-${Date.now()}`;
  const admin = await openAs(browser, E2E_USERS.admin, '/automations');
  const member = await openAs(browser, E2E_USERS.member, '/automations');

  // 管理員（別人）建立的規則
  const other = await admin.page.request.post('/api/automations', {
    data: {
      scope: 'global',
      name: `${P} 管理員的規則`,
      enabled: false,
      trigger: { type: 'task_created' },
      actions: [{ type: 'add_comment', target: 'trigger', body: 'x' }],
    },
  });
  expect(other.ok()).toBeTruthy();
  const otherId = ((await other.json()) as { id: number }).id;

  // ── 成員用對話框建立自己的全域規則（停用狀態建立，不影響其他測試）──
  await member.page.reload();
  await member.page.getByRole('button', { name: '新增全域規則' }).click();
  const dlg = member.page.getByRole('dialog', { name: '新增全域自動化規則' });
  await dlg.getByRole('button', { name: '觸發條件' }).click();
  await member.page.getByRole('option', { name: '到期日前幾天（未完成）' }).click();
  await dlg.getByRole('spinbutton', { name: '到期前幾天' }).fill('2');
  await dlg.getByRole('button', { name: '動作 1 的類型' }).click();
  await member.page.getByRole('option', { name: '在討論區留言' }).click();
  await dlg.getByRole('textbox', { name: '留言內容' }).fill('{task} 快到期了');
  await expect(dlg.getByTestId('auto-preview')).toHaveText(
    '當任務到期前 2 天且未完成，就在該任務的討論區留言「{task} 快到期了」',
  );
  await dlg.getByLabel('名稱').fill(`${P} 我的提醒`);
  await dlg.getByRole('checkbox', { name: '啟用這條規則' }).uncheck();
  await dlg.getByRole('button', { name: '建立規則' }).click();
  await expect(dlg).toBeHidden();
  const mine = member.page.getByTestId('auto-rule').filter({ hasText: `${P} 我的提醒` });
  await expect(mine).toContainText('已停用');
  await expect(mine.getByTestId('auto-rule-creator')).toContainText(E2E_USERS.member.displayName);
  const mineId = Number(await mine.getAttribute('data-rule-id'));

  // 編輯自己的規則：改名
  await mine.getByRole('button', { name: `「${P} 我的提醒」的動作` }).click();
  await member.page.getByRole('menuitem', { name: '編輯' }).click();
  const edit = member.page.getByRole('dialog', { name: '編輯自動化規則' });
  await expect(edit.getByRole('spinbutton', { name: '到期前幾天' })).toHaveValue('2');
  await edit.getByLabel('名稱').fill(`${P} 我的提醒（改）`);
  await edit.getByRole('button', { name: '儲存' }).click();
  await expect(edit).toBeHidden();
  await expect(member.page.locator(`[data-rule-id="${mineId}"]`)).toContainText(`${P} 我的提醒（改）`);

  // 別人的規則：看得到建立者，但沒有啟用 / 編輯 / 刪除；API 也拒絕
  const theirs = member.page.locator(`[data-rule-id="${otherId}"]`);
  await expect(theirs.getByTestId('auto-rule-creator')).toContainText(E2E_USERS.admin.displayName, SYNC);
  await expect(theirs.getByRole('button', { name: '啟用' })).toHaveCount(0);
  await theirs.getByRole('button', { name: `「${P} 管理員的規則」的動作` }).click();
  await expect(member.page.getByRole('menuitem', { name: '執行紀錄' })).toBeVisible();
  await expect(member.page.getByRole('menuitem', { name: '編輯' })).toHaveCount(0);
  await member.page.keyboard.press('Escape');
  const denied = await member.page.request.patch(`/api/automations/${otherId}`, { data: { enabled: true } });
  expect(denied.status()).toBe(403);
  expect((await member.page.request.delete(`/api/automations/${otherId}`)).status()).toBe(403);
  // 成員沒有「立即檢查」
  expect((await member.page.request.post('/api/automations/scan', { data: {} })).status()).toBe(403);
  await shoot(member.page, 'automation-member-global');

  // 管理員可以管理成員的規則（刪除）
  expect((await admin.page.request.delete(`/api/automations/${mineId}`)).ok()).toBeTruthy();
  expect((await admin.page.request.delete(`/api/automations/${otherId}`)).ok()).toBeTruthy();
  await expect(member.page.locator(`[data-rule-id="${mineId}"]`)).toHaveCount(0, SYNC);
  expect(admin.errors.filter((e) => !/status of 401/.test(e))).toEqual([]);
  // 成員打到 403 的 API 不經畫面，console 不應有錯誤
  expect(member.errors.filter((e) => !/status of (401|403)/.test(e))).toEqual([]);
});
