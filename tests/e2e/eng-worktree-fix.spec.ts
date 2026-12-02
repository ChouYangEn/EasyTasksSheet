import { mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { collectErrors, E2E_USERS, loginViaUi } from '../helpers/e2e.ts';
import { useDataHygiene } from '../helpers/hygiene.ts';

useDataHygiene();

// 工程追蹤：中文路徑亂碼提示與修正、worktree 所屬專案（顯示 / 篩選 / 手動指定）、總覽「工程問題」區塊。
// 截圖：設定 ENG_SHOT_DIR（與 ENG_SHOT_WIDTH）時存檔。
test.describe.configure({ mode: 'serial' });

const stamp = Date.now().toString(36);
const SHOT_DIR = process.env.ENG_SHOT_DIR;
const WIDTH = Number(process.env.ENG_SHOT_WIDTH ?? 1280);
test.use({ viewport: { width: WIDTH, height: 900 } });

async function shot(page: Page, name: string) {
  if (!SHOT_DIR) return;
  mkdirSync(SHOT_DIR, { recursive: true });
  await page.waitForTimeout(350);
  await page.screenshot({ path: resolve(SHOT_DIR, `${name}-${WIDTH}.png`), animations: 'disabled' });
}

const json = { 'Content-Type': 'application/json' };
const MACHINE = `629曉恩-${stamp}`;
const BRANCH = `feat/nturanking-three-stages-${stamp}`;
/** 使用者回報的亂碼紀錄（PowerShell 以 cp950 解讀 git 的 UTF-8 輸出） */
const GARBLED = `C:/Users/629/Desktop/local?洌???worktrees/pyDMS_ntr_${stamp}`;
const CORRECT = `C:/Users/629/Desktop/local 的專案 worktrees/pyDMS_ntr_${stamp}`;
const wtRow = (page: Page, text: string) => page.locator('tr.eng-wt-row').filter({ hasText: text });

async function memberId(page: Page): Promise<number> {
  const me = (await (await page.request.get('/api/auth/me')).json()) as {
    user?: { id: number };
    id?: number;
  };
  return me.user?.id ?? me.id!;
}

test('亂碼路徑：列上提示 → 編輯對話框說明 → 貼上正確的 git worktree list 以正確路徑覆蓋', async ({
  page,
}) => {
  const errors = collectErrors(page);
  await loginViaUi(page, E2E_USERS.member, '/eng?tab=worktrees');
  const ownerId = await memberId(page);
  const res = await page.request.post('/api/eng/worktree-records', {
    headers: json,
    data: { machine: MACHINE, path: GARBLED, branch: BRANCH, ownerId },
  });
  expect(res.status()).toBe(201);
  expect(((await res.json()) as { pathSuspect: boolean }).pathSuspect).toBe(true);
  await page.reload();

  const row = wtRow(page, BRANCH);
  await expect(row.getByTestId('path-garbled')).toHaveText('路徑可能有亂碼');
  await shot(page, 'g1-garbled-row');

  // 編輯對話框：路徑欄下方說明
  await row.getByRole('button', { name: `「${BRANCH}」的操作` }).click();
  await page.getByRole('menuitem', { name: '編輯' }).click();
  const dialog = page.getByRole('dialog', { name: '編輯 worktree 紀錄' });
  await expect(dialog.getByTestId('path-garbled-hint')).toContainText('路徑可能有亂碼，請重新掃描或手動修正');
  await shot(page, 'g2-edit-dialog');
  await dialog.getByRole('button', { name: '取消' }).click();
  await expect(dialog).toHaveCount(0);

  // 貼上正確內容：辨識為「修正亂碼路徑」、預設勾選，登記後改成正確路徑（不另外新增）
  await page.getByRole('button', { name: '貼上 git worktree list' }).click();
  const paste = page.getByRole('dialog', { name: '貼上 git worktree list' });
  await expect(paste.getByTestId('paste-copy-tip')).toContainText('[Console]::OutputEncoding');
  await paste.getByLabel('電腦名稱').fill(MACHINE);
  await paste
    .getByTestId('paste-text')
    .fill(`C:/Users/629/Desktop/pyDMS  1111111 [main]\n${CORRECT}  2222222 [${BRANCH}]\n`);
  const item = paste.locator('tr.eng-paste-row').filter({ hasText: BRANCH });
  await expect(item.getByText('修正亂碼路徑')).toBeVisible();
  await expect(paste.getByLabel(`登記 ${BRANCH}`)).toBeChecked();
  await paste.getByLabel('登記 main').uncheck();
  await shot(page, 'g3-paste-fix');
  await paste.getByRole('button', { name: '登記 1 筆' }).click();
  await expect(paste).toHaveCount(0);

  await expect(wtRow(page, BRANCH)).toHaveCount(1);
  await expect(wtRow(page, BRANCH).getByTestId('path-garbled')).toHaveCount(0);
  await expect(wtRow(page, BRANCH).getByLabel(`路徑 ${CORRECT}`)).toBeVisible();

  // 貼上本身就是亂碼（PowerShell cp950）：標「路徑可能有亂碼」、預設不勾、顯示改用 UTF-8 的說明
  await page.getByRole('button', { name: '貼上 git worktree list' }).click();
  await paste.getByLabel('電腦名稱').fill(MACHINE);
  await paste
    .getByTestId('paste-text')
    .fill(`C:/x/local ??worktrees/other_${stamp}  3333333 [feat/other-${stamp}]\n`);
  await expect(paste.getByTestId('paste-garbled-note')).toBeVisible();
  await expect(paste.getByText('路徑可能有亂碼')).toBeVisible();
  await expect(paste.getByLabel(`登記 feat/other-${stamp}`)).not.toBeChecked();
  await paste.getByRole('button', { name: '取消' }).click();
  expect(errors.filter((e) => !e.includes('Failed to load resource'))).toEqual([]);
});

test('worktree 所屬專案：依 repo 自動對應顯示 → 依專案篩選 → 編輯時手動改為不屬於任何專案', async ({
  page,
}) => {
  const errors = collectErrors(page);
  await loginViaUi(page, E2E_USERS.member, '/eng?tab=worktrees');
  const ownerId = await memberId(page);
  const projectName = `pyDMS-${stamp}`;
  const created = await page.request.post('/api/projects', { headers: json, data: { name: projectName } });
  expect(created.status()).toBe(201);
  const branch = `feat/proj-${stamp}`;
  const other = `feat/noproj-${stamp}`;
  for (const [b, repo] of [
    [branch, `PYDMS_${stamp}`],
    [other, `unrelated-${stamp}`],
  ]) {
    const r = await page.request.post('/api/eng/worktree-records', {
      headers: json,
      data: { machine: MACHINE, path: `C:/e2e/${stamp}/${b}`, branch: b, repo, ownerId },
    });
    expect(r.status()).toBe(201);
  }
  await page.reload();

  const row = wtRow(page, branch);
  await expect(row.getByTestId('wt-project')).toHaveText(projectName);
  await expect(wtRow(page, other).getByTestId('wt-project')).toHaveCount(0);
  await shot(page, 'p1-project-badge');

  // 依專案篩選
  await page.getByRole('button', { name: '依專案篩選' }).click();
  await page.getByRole('option', { name: new RegExp(`^${projectName}（1）`) }).click();
  await expect(wtRow(page, branch)).toHaveCount(1);
  await expect(wtRow(page, other)).toHaveCount(0);
  await shot(page, 'p2-project-filter');
  await page.getByRole('button', { name: '依專案篩選' }).click();
  await page.getByRole('option', { name: /^未對應專案/ }).click();
  await expect(wtRow(page, other)).toHaveCount(1);
  await expect(wtRow(page, branch)).toHaveCount(0);
  await page.getByRole('button', { name: '依專案篩選' }).click();
  await page.getByRole('option', { name: '全部專案' }).click();
  await expect(wtRow(page, branch)).toHaveCount(1);

  // 編輯對話框：預設「自動（專案名）」→ 改為不屬於任何專案
  await row.getByRole('button', { name: `「${branch}」的操作` }).click();
  await page.getByRole('menuitem', { name: '編輯' }).click();
  const dialog = page.getByRole('dialog', { name: '編輯 worktree 紀錄' });
  const select = dialog.getByRole('button', { name: '所屬專案' });
  await expect(select).toContainText(`自動（${projectName}）`);
  await select.click();
  await page.getByRole('option', { name: '不屬於任何專案' }).click();
  await shot(page, 'p3-edit-project');
  await dialog.getByRole('button', { name: '儲存' }).click();
  await expect(dialog).toHaveCount(0);
  await expect(wtRow(page, branch).getByTestId('wt-project')).toHaveCount(0);

  // 再手動指定回該專案（非自動）
  await wtRow(page, branch)
    .getByRole('button', { name: `「${branch}」的操作` })
    .click();
  await page.getByRole('menuitem', { name: '編輯' }).click();
  await dialog.getByRole('button', { name: '所屬專案' }).click();
  await page.getByRole('option', { name: projectName, exact: true }).click();
  await dialog.getByRole('button', { name: '儲存' }).click();
  await expect(wtRow(page, branch).getByTestId('wt-project')).toHaveText(projectName);
  await expect(wtRow(page, branch).getByTestId('wt-project')).not.toHaveAttribute('data-auto', /.*/);
  expect(errors.filter((e) => !e.includes('Failed to load resource'))).toEqual([]);
});

test('總覽「工程問題」：0 筆精簡一行 → 有未結案時列出 → 點一筆開到該問題 → 查看全部', async ({ page }) => {
  const errors = collectErrors(page);
  // 總覽在團隊近況的第一個頁籤（/team）
  await loginViaUi(page, E2E_USERS.member, '/team');

  // 0 筆（以攔截回應模擬，不動到其他測試的資料）
  await page.route('**/api/eng/issues', async (route) => {
    const res = await route.fetch();
    const body = (await res.json()) as { issues: unknown[] };
    await route.fulfill({ response: res, json: { ...body, issues: [] } });
  });
  await page.reload();
  await expect(page.getByTestId('ov-eng-empty')).toContainText('目前沒有未結案的問題');
  await expect(page.getByTestId('ov-eng')).toHaveCount(0);
  await shot(page, 'o1-empty');
  await page.unroute('**/api/eng/issues');

  const title = `總覽工程問題-${stamp}`;
  const res = await page.request.post('/api/eng/issues', {
    headers: json,
    data: { title, project: `pyDMS-${stamp}`, description: '從總覽開啟' },
  });
  expect(res.status()).toBe(201);
  const issueId = ((await res.json()) as { id: number }).id;
  await page.reload();
  const section = page.getByTestId('ov-eng');
  await expect(section.getByRole('heading', { name: /工程問題/ })).toContainText('未結案');
  const row = section.getByTestId('ov-eng-row').filter({ hasText: title });
  await expect(row).toBeVisible();
  await expect(row).toContainText(`pyDMS-${stamp}`);
  await expect(row).toContainText('未處理');
  await shot(page, 'o2-list');

  await row.getByRole('link', { name: title }).click();
  await expect(page).toHaveURL(new RegExp(`/eng\\?issue=${issueId}$`));
  const issueRow = page.locator(`tr.eng-issue-row[data-issue-id="${issueId}"]`);
  await expect(issueRow).toHaveAttribute('data-expanded', 'true');
  await expect(issueRow).toHaveAttribute('data-focused', 'true');
  await expect(page.locator('.eng-detail-row')).toContainText('從總覽開啟');
  await shot(page, 'o3-opened');

  await page.goto('/team');
  await page.getByTestId('ov-eng').getByRole('link', { name: '查看全部 →' }).click();
  await expect(page).toHaveURL(/\/eng$/);
  await expect(page.getByRole('region', { name: '問題' })).toBeVisible();
  expect(errors.filter((e) => !e.includes('Failed to load resource'))).toEqual([]);
});
