import { expect, test, type APIRequestContext, type Page } from '@playwright/test';
import { collectErrors, E2E_USERS, loginViaUi } from '../helpers/e2e.ts';
import { useDataHygiene } from '../helpers/hygiene.ts';
import { addSheet, openAddSheet } from '../helpers/mobile.ts';

useDataHygiene();

// 介面大更新（方向 B）第 1 期：快速新增升級（docs/design/ui-b-p1.md）
// 預設指派給自己、看得懂開頭或結尾的日期 / @人 / #專案、標籤可以點掉、專案預設、輸入法組字中的 Enter 不送出
test.describe.configure({ mode: 'serial' });

const stamp = Date.now();
/** 本 spec 專用的兩個專案：名稱開頭相同（#前綴不唯一），多打一個字就唯一 */
const PROJECT_PREFIX = `快加${stamp}`;
const PROJECT_A = `${PROJECT_PREFIX}甲案`;
const PROJECT_B = `${PROJECT_PREFIX}乙案`;
const projectIds: { a: number; b: number } = { a: 0, b: 0 };

type ApiTask = {
  id: number;
  title: string;
  projectId: number;
  assigneeId: number | null;
  dueDate: string | null;
};
type ApiUser = { id: number; username: string };

/** 設定 QUICKADD_SHOTS_DIR 時輸出設計文件用的截圖（見 designShots）；沒設定時完全不執行 */
const SHOTS = process.env.QUICKADD_SHOTS_DIR;
/** 截圖用的示範專案（結束時一併封存） */
const demoProjectIds: number[] = [];

const pad = (n: number) => String(n).padStart(2, '0');
/** 今天起第 n 天的本地日期（瀏覽器與測試行程在同一台機器、同一個時區） */
function localDate(offsetDays: number): string {
  const d = new Date();
  d.setDate(d.getDate() + offsetDays);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

type PlaywrightApi = { request: { newContext: (o: { baseURL: string }) => Promise<APIRequestContext> } };

async function adminApi(playwright: PlaywrightApi, baseURL: string) {
  const ctx = await playwright.request.newContext({ baseURL });
  const res = await ctx.post('/api/auth/login', {
    data: { username: E2E_USERS.admin.username, password: E2E_USERS.admin.password },
  });
  expect(res.ok()).toBeTruthy();
  return ctx;
}

test.beforeAll(async ({ playwright }, testInfo) => {
  const admin = await adminApi(playwright, String(testInfo.project.use.baseURL));
  for (const [key, name] of [
    ['a', PROJECT_A],
    ['b', PROJECT_B],
  ] as const) {
    const res = await admin.post('/api/projects', { data: { name } });
    expect(res.ok()).toBeTruthy();
    projectIds[key] = ((await res.json()) as { id: number }).id;
  }
  await admin.dispose();
});

test.afterAll(async ({ playwright }, testInfo) => {
  // 專案封存起來，不影響後面的 spec
  const admin = await adminApi(playwright, String(testInfo.project.use.baseURL));
  for (const id of [projectIds.a, projectIds.b, ...demoProjectIds]) {
    if (id) await admin.patch(`/api/projects/${id}`, { data: { isArchived: true } });
  }
  await admin.dispose();
});

const quickAddOf = (page: Page) => page.getByRole('textbox', { name: '快速新增任務' });
const panelOf = (page: Page) => page.locator('[data-quickadd-panel]');
const chipsOf = (page: Page) => panelOf(page).getByRole('group', { name: '會建立的任務' });

async function userId(page: Page, username: string): Promise<number> {
  const users = (await (await page.request.get('/api/users')).json()) as ApiUser[];
  const user = users.find((u) => u.username === username);
  expect(user, `找不到帳號 ${username}`).toBeTruthy();
  return user!.id;
}

async function tasksOf(page: Page, query: string): Promise<ApiTask[]> {
  const res = await page.request.get(`/api/tasks${query}`);
  expect(res.ok()).toBeTruthy();
  return (await res.json()) as ApiTask[];
}

/** 以標題找剛建立的任務（等後端寫入完成） */
async function taskByTitle(page: Page, title: string): Promise<ApiTask> {
  let found: ApiTask | undefined;
  await expect
    .poll(async () => {
      found = (await tasksOf(page, `?q=${encodeURIComponent(title)}`)).find((t) => t.title === title);
      return found?.id ?? 0;
    })
    .toBeGreaterThan(0);
  return found!;
}

/**
 * 設計文件截圖（docs/design/ui-b/p1-*.png）：放幾筆看得懂的示範資料再截 1280 與 390 兩種寬度。
 * 只在設定 QUICKADD_SHOTS_DIR 時執行；示範任務由 useDataHygiene 清掉、示範專案在 afterAll 封存。
 */
async function designShots(page: Page, playwright: PlaywrightApi, baseURL: string, me: number) {
  const admin = await adminApi(playwright, baseURL);
  const ids: Record<string, number> = {};
  for (const name of ['國科會期末報告', '感測資料平台']) {
    const res = await admin.post('/api/projects', { data: { name } });
    expect(res.ok()).toBeTruthy();
    ids[name] = ((await res.json()) as { id: number }).id;
    demoProjectIds.push(ids[name]);
  }
  await admin.dispose();
  for (const [title, due, project] of [
    ['專利申請資料補件', -1, '國科會期末報告'],
    ['溫濕度感測器校正', 0, '感測資料平台'],
    ['第二章：研究方法', 2, '國科會期末報告'],
    ['每週組會簡報', 3, '感測資料平台'],
  ] as const) {
    const res = await page.request.post('/api/tasks', {
      data: { title, assigneeId: me, dueDate: localDate(due), projectId: ids[project] },
    });
    expect(res.ok()).toBeTruthy();
  }
  const snap = async (name: string, clip?: { x: number; y: number; width: number; height: number }) => {
    await page.waitForTimeout(400);
    await page.screenshot({ path: `${SHOTS}/${name}.png`, clip });
  };
  const top = { x: 440, y: 0, width: 840, height: 190 };

  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/me');
  const quickAdd = quickAddOf(page);
  await quickAdd.click();
  await quickAdd.fill('明天 交週報 @晴恩 #國科會');
  await expect(chipsOf(page)).toContainText('專案國科會期末報告');
  await snap('p1-quickadd-1280');
  await quickAdd.fill('跟廠商確認明天的會議');
  await snap('p1-quickadd-middle-1280', top);
  await quickAdd.fill('交週報 @管理');
  await quickAdd.press('Enter');
  await expect(panelOf(page)).toContainText('請先點選一個');
  await snap('p1-quickadd-candidates-1280', top);
  await quickAdd.fill('丟進池子');
  await panelOf(page).getByRole('button', { name: '移除：指派給 我' }).click();
  await snap('p1-quickadd-unassigned-1280', top);
  await quickAdd.press('Escape');

  // 手機寬度的新增入口是底部的「＋」（第 4 期，docs/design/ui-b-p4.md）；同一套解析
  await page.setViewportSize({ width: 390, height: 780 });
  await page.goto('/me');
  const sheetInput = await openAddSheet(page);
  await sheetInput.fill('明天 交週報 #國科會');
  await expect(addSheet(page).getByRole('group', { name: '會建立的任務' })).toContainText(
    '專案國科會期末報告',
  );
  await snap('p1-quickadd-390');
  await sheetInput.press('Escape');
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.goto('/me');
}

test('我的工作頁輸入「明天 交週報」：我的任務多一件、到期日是明天、負責人是自己', async ({
  page,
  playwright,
}, testInfo) => {
  const errors = collectErrors(page);
  await loginViaUi(page, E2E_USERS.member, '/me');
  const me = await userId(page, E2E_USERS.member.username);
  if (SHOTS) await designShots(page, playwright, String(testInfo.project.use.baseURL), me);
  const before = (await tasksOf(page, `?assignee=${me}`)).length;
  const title = `交週報${stamp}`;

  const quickAdd = quickAddOf(page);
  await quickAdd.click();
  // 還沒打字：先告訴使用者預設會指派給自己，以及可以怎麼寫
  await expect(chipsOf(page)).toContainText('指派給我');
  await expect(panelOf(page)).toContainText('可以在開頭或結尾加上');

  await quickAdd.fill(`明天 ${title}`);
  const chips = chipsOf(page);
  await expect(chips.getByText('到期')).toBeVisible();
  await expect(chips).toContainText(/到期明天 \d{2}\/\d{2}/);
  await expect(chips).toContainText('指派給我');

  await quickAdd.press('Enter');
  await expect(quickAdd).toHaveValue('');
  await expect(quickAdd).toBeFocused();

  // 我的任務多一件：頁面上出現（標題不含「明天」），API 也確認
  await expect(page.locator('#main').getByText(title, { exact: true }).first()).toBeVisible();
  await expect(page.locator('#main').getByText(`明天 ${title}`)).toHaveCount(0);
  const task = await taskByTitle(page, title);
  expect(task.dueDate).toBe(localDate(1));
  expect(task.assigneeId).toBe(me);
  expect((await tasksOf(page, `?assignee=${me}`)).length).toBe(before + 1);
  expect(errors.filter((e) => !/status of 401/.test(e))).toEqual([]);
});

test('標題中間的字不解析；標籤可以點掉（字留在標題、或回到未指派）', async ({ page }) => {
  const errors = collectErrors(page);
  await loginViaUi(page, E2E_USERS.member, '/tasks/list');
  const me = await userId(page, E2E_USERS.member.username);
  const quickAdd = quickAddOf(page);
  const chips = chipsOf(page);

  // 中間的「明天」是標題的一部分
  const middle = `跟廠商確認明天的會議${stamp}`;
  await quickAdd.fill(middle);
  await expect(chips).toContainText('指派給我');
  await expect(chips.getByText('到期')).toHaveCount(0);
  await quickAdd.fill(`跟廠商確認 明天 的會議${stamp}`);
  await expect(chips.getByText('到期')).toHaveCount(0);
  await quickAdd.fill(middle);
  await quickAdd.press('Enter');
  await expect(quickAdd).toHaveValue('');
  const kept = await taskByTitle(page, middle);
  expect(kept.dueDate).toBeNull();
  expect(kept.assigneeId).toBe(me);

  // 結尾的日期 → 點掉：字留在標題，不設到期日
  const literal = `交報告${stamp} 下週五`;
  await quickAdd.fill(literal);
  await expect(chips).toContainText(/到期週五/);
  await panelOf(page)
    .getByRole('button', { name: /^移除：到期/ })
    .click();
  await expect(chips.getByText('到期')).toHaveCount(0);
  await expect(quickAdd).toHaveValue(literal);
  await expect(quickAdd).toBeFocused();
  await quickAdd.press('Enter');
  const literalTask = await taskByTitle(page, literal);
  expect(literalTask.dueDate).toBeNull();

  // 點掉「指派給 我」→ 未指派；連續新增時保持；可以再點回來
  await quickAdd.fill(`丟進池子${stamp}`);
  await panelOf(page).getByRole('button', { name: '移除：指派給 我' }).click();
  await expect(chips).toContainText('未指派');
  await quickAdd.press('Enter');
  expect((await taskByTitle(page, `丟進池子${stamp}`)).assigneeId).toBeNull();
  await expect(chips).toContainText('未指派');
  await quickAdd.fill(`再丟一件${stamp}`);
  await quickAdd.press('Enter');
  expect((await taskByTitle(page, `再丟一件${stamp}`)).assigneeId).toBeNull();
  await panelOf(page).getByRole('button', { name: '指派給我' }).click();
  await expect(chips).toContainText('指派給我');
  await expect(chips).not.toContainText('未指派');

  // 只有日期、沒有標題：不建立，請使用者補
  await quickAdd.fill('明天');
  await quickAdd.press('Enter');
  await expect(panelOf(page)).toContainText('請輸入任務標題');
  await expect(quickAdd).toHaveValue('明天');
  await quickAdd.press('Escape');
  await expect(panelOf(page)).toHaveCount(0);
  expect(errors.filter((e) => !/status of 401/.test(e))).toEqual([]);
});

test('@人 與 #專案：唯一就帶入，不唯一給候選、不猜；專案預設用篩選或上次使用的', async ({ page }) => {
  const errors = collectErrors(page);
  await loginViaUi(page, E2E_USERS.member, '/tasks/list');
  const peer = await userId(page, E2E_USERS.peer.username);
  const manager = await userId(page, E2E_USERS.manager.username);
  const quickAdd = quickAddOf(page);
  const panel = panelOf(page);
  const chips = chipsOf(page);

  // 開頭和結尾各有指令：全部帶入
  const full = `全部帶入${stamp}`;
  await quickAdd.fill(`後天 ${full} @peer #${PROJECT_PREFIX}甲`);
  await expect(chips).toContainText(/到期後天/);
  await expect(chips).toContainText(`指派給${E2E_USERS.peer.displayName}`);
  await expect(chips).toContainText(`專案${PROJECT_A}`);
  await quickAdd.press('Enter');
  const fullTask = await taskByTitle(page, full);
  expect(fullTask).toMatchObject({ dueDate: localDate(2), assigneeId: peer, projectId: projectIds.a });

  // 上次使用的專案成為預設
  await expect(chips).toContainText(`專案${PROJECT_A}`);
  await quickAdd.fill(`沿用專案${stamp}`);
  await quickAdd.press('Enter');
  expect((await taskByTitle(page, `沿用專案${stamp}`)).projectId).toBe(projectIds.a);

  // @管理：管理員、管理者都符合 → 給候選；直接按 Enter 不建立
  const amb = `要選人${stamp}`;
  await quickAdd.fill(`${amb} @管理`);
  const who = panel.getByRole('group', { name: '「@管理」是哪一位？' });
  await expect(who.getByRole('button', { name: E2E_USERS.admin.displayName, exact: true })).toBeVisible();
  await expect(who.getByRole('button', { name: E2E_USERS.manager.displayName, exact: true })).toBeVisible();
  await expect(chips.getByText('指派給')).toHaveCount(0);
  await quickAdd.press('Enter');
  await expect(panel).toContainText('符合好幾位成員，請先點選一個');
  await expect(quickAdd).toHaveValue(`${amb} @管理`);
  expect((await tasksOf(page, `?q=${encodeURIComponent(amb)}`)).length).toBe(0);
  await who.getByRole('button', { name: E2E_USERS.manager.displayName, exact: true }).click();
  await expect(chips).toContainText(`指派給${E2E_USERS.manager.displayName}`);
  await expect(panel).not.toContainText('請先點選一個');
  await expect(quickAdd).toBeFocused();
  await quickAdd.press('Enter');
  expect((await taskByTitle(page, amb)).assigneeId).toBe(manager);

  // #前綴不唯一 → 候選；點選後帶入
  const ambProject = `要選專案${stamp}`;
  await quickAdd.fill(`#${PROJECT_PREFIX} ${ambProject}`);
  const which = panel.getByRole('group', { name: `「#${PROJECT_PREFIX}」是哪個專案？` });
  await which.getByRole('button', { name: PROJECT_B, exact: true }).click();
  await expect(chips).toContainText(`專案${PROJECT_B}`);
  await quickAdd.press('Enter');
  expect((await taskByTitle(page, ambProject)).projectId).toBe(projectIds.b);

  // 對不到的人：留在標題並提示
  const unknown = `找不到人${stamp} @查無此人`;
  await quickAdd.fill(unknown);
  await expect(panel).toContainText('找不到成員「查無此人」');
  await quickAdd.press('Enter');
  await taskByTitle(page, unknown);
  await quickAdd.press('Escape');

  // 頁面有專案篩選時用篩選的專案（優先於上次使用的乙案）
  await page.goto(`/tasks/list?project=${projectIds.a}`);
  await quickAddOf(page).click();
  await expect(chipsOf(page)).toContainText(`專案${PROJECT_A}`);
  await quickAddOf(page).fill(`照篩選${stamp}`);
  await quickAddOf(page).press('Enter');
  expect((await taskByTitle(page, `照篩選${stamp}`)).projectId).toBe(projectIds.a);
  // 點掉預設專案 → 改用系統預設專案（不是甲案）
  await quickAddOf(page).fill(`不照篩選${stamp}`);
  await panelOf(page)
    .getByRole('button', { name: `移除：專案 ${PROJECT_A}` })
    .click();
  await expect(chipsOf(page)).not.toContainText(PROJECT_A);
  await quickAddOf(page).press('Enter');
  expect((await taskByTitle(page, `不照篩選${stamp}`)).projectId).not.toBe(projectIds.a);
  await expect(panelOf(page)).toContainText('已建立，但不在目前篩選範圍');
  expect(errors.filter((e) => !/status of 401/.test(e))).toEqual([]);
});

test('中文輸入法組字中按 Enter 不送出', async ({ page }) => {
  const errors = collectErrors(page);
  await loginViaUi(page, E2E_USERS.member, '/tasks/list');
  const title = `組字中${stamp}`;
  const quickAdd = quickAddOf(page);
  await quickAdd.fill(title);

  const count = async () => (await tasksOf(page, `?q=${encodeURIComponent(title)}`)).length;
  const dispatch = (init: Record<string, unknown>, composition?: 'compositionstart' | 'compositionend') =>
    quickAdd.evaluate(
      (el, [keyInit, comp]) => {
        if (comp) el.dispatchEvent(new CompositionEvent(comp, { bubbles: true }));
        if (keyInit)
          el.dispatchEvent(
            new KeyboardEvent('keydown', {
              key: 'Enter',
              code: 'Enter',
              bubbles: true,
              cancelable: true,
              ...keyInit,
            }),
          );
      },
      [init, composition] as const,
    );

  // 組字中（isComposing）、Safari 的 keyCode 229、以及 compositionstart 之後還沒結束
  await dispatch({ isComposing: true });
  await dispatch({ keyCode: 229 });
  await dispatch({}, 'compositionstart');
  await page.waitForTimeout(400);
  await expect(quickAdd).toHaveValue(title);
  expect(await count()).toBe(0);

  // 組字結束後的 Enter 才送出
  await quickAdd.evaluate((el) =>
    el.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true })),
  );
  await quickAdd.press('Enter');
  await expect(quickAdd).toHaveValue('');
  await taskByTitle(page, title);
  expect(await count()).toBe(1);
  expect(errors.filter((e) => !/status of 401/.test(e))).toEqual([]);
});

test('鍵盤可以操作標籤；面板不被詳情抽屜蓋住；390 寬改用底部新增面板、不超出畫面', async ({ page }) => {
  const errors = collectErrors(page);
  await loginViaUi(page, E2E_USERS.member, '/tasks/list');
  const seed = await page.request.post('/api/tasks', { data: { title: `抽屜用${stamp}` } });
  expect(seed.ok()).toBeTruthy();
  const seedId = ((await seed.json()) as ApiTask).id;

  // 抽屜開著時按 N：面板要在抽屜上面
  await page.goto(`/tasks/list?task=${seedId}`);
  await expect(page.locator('aside.task-drawer')).toBeVisible();
  const quickAdd = quickAddOf(page);
  await quickAdd.click();
  await quickAdd.fill(`鍵盤操作${stamp} 明天`);
  const panel = panelOf(page);
  await expect(chipsOf(page)).toContainText(/到期明天/);
  const onTop = await panel.evaluate((el) => {
    const r = el.getBoundingClientRect();
    const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
    return !!hit && el.contains(hit);
  });
  expect(onTop).toBe(true);

  // Tab 進面板 → 第一個是「移除：到期」→ Enter 點掉 → 焦點回輸入框
  await quickAdd.press('Tab');
  const removeDue = panel.getByRole('button', { name: /^移除：到期/ });
  await expect(removeDue).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(chipsOf(page).getByText('到期')).toHaveCount(0);
  await expect(quickAdd).toBeFocused();
  await expect(quickAdd).toHaveValue(`鍵盤操作${stamp} 明天`);
  // 面板裡按 Esc 回到輸入框，不清空
  await quickAdd.press('Tab');
  await page.keyboard.press('Escape');
  await expect(quickAdd).toBeFocused();
  await expect(quickAdd).toHaveValue(`鍵盤操作${stamp} 明天`);
  await quickAdd.press('Escape');
  await expect(panel).toHaveCount(0);

  // 390 寬（docs/design/ui-b-p4.md）：頂欄沒有快速新增框，按底部的「＋」開新增面板；
  // 同一套解析，標籤排在輸入框下方，面板在畫面內、沒有水平捲軸
  await page.setViewportSize({ width: 390, height: 780 });
  await page.goto('/me');
  await expect(quickAddOf(page)).toHaveCount(0);
  const sheetInput = await openAddSheet(page);
  await sheetInput.fill(`明天 交週報 @peer #${PROJECT_PREFIX}甲`);
  const sheetChips = addSheet(page).getByRole('group', { name: '會建立的任務' });
  await expect(sheetChips).toContainText(/到期明天/);
  await expect(sheetChips).toContainText('指派給晴恩');
  await expect(sheetChips).toContainText(`專案${PROJECT_A}`);
  const box = (await addSheet(page).boundingBox())!;
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width).toBeLessThanOrEqual(390);
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow).toBeLessThanOrEqual(0);
  await sheetInput.press('Escape');
  await expect(addSheet(page)).toBeHidden();
  expect(errors.filter((e) => !/status of 401/.test(e))).toEqual([]);
});

test('命令面板（Ctrl+K）的新增任務用同一套解析；不唯一的 @ 不猜、留在標題', async ({ page }) => {
  const errors = collectErrors(page);
  await loginViaUi(page, E2E_USERS.member, '/tasks/list');
  const me = await userId(page, E2E_USERS.member.username);
  const palette = page.getByRole('dialog', { name: '搜尋或跳到' });
  const selected = palette.locator('[role="option"][aria-selected="true"]');

  const title = `面板交週報${stamp}`;
  await page.keyboard.press('Control+k');
  await page.keyboard.type(`明天 ${title}`);
  await expect(palette.getByText('沒有符合的任務')).toBeVisible();
  const tomorrow = localDate(1);
  await expect(selected).toHaveAccessibleName(
    `新增任務「${title}」，到期 明天 ${tomorrow.slice(5, 7)}/${tomorrow.slice(8, 10)}，指派給我`,
  );
  await page.keyboard.press('Enter');
  await expect(palette).toBeHidden();
  const task = await taskByTitle(page, title);
  expect(task).toMatchObject({ dueDate: localDate(1), assigneeId: me });

  // @人、#專案唯一：帶入並寫在選項上
  const full = `面板全帶${stamp}`;
  await page.keyboard.press('Control+k');
  await page.keyboard.type(`${full} @peer #${PROJECT_PREFIX}甲`);
  await expect(palette.getByText('沒有符合的任務')).toBeVisible();
  await expect(selected).toHaveAccessibleName(
    `新增任務「${full}」，指派給 ${E2E_USERS.peer.displayName}，專案 ${PROJECT_A}`,
  );
  await page.keyboard.press('Enter');
  await expect(palette).toBeHidden();
  const peer = await userId(page, E2E_USERS.peer.username);
  expect(await taskByTitle(page, full)).toMatchObject({
    assigneeId: peer,
    projectId: projectIds.a,
    dueDate: null,
  });

  // @管理 符合兩個人：面板沒有候選可點，所以留在標題、指派給自己
  const amb = `面板${stamp} @管理`;
  await page.keyboard.press('Control+k');
  await page.keyboard.type(amb);
  await expect(palette.getByText('沒有符合的任務')).toBeVisible();
  await expect(selected).toHaveAccessibleName(`新增任務「${amb}」，指派給我`);
  await page.keyboard.press('Enter');
  await expect(palette).toBeHidden();
  expect((await taskByTitle(page, amb)).assigneeId).toBe(me);
  expect(errors.filter((e) => !/status of 401/.test(e))).toEqual([]);
});
