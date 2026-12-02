import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test, type APIRequestContext, type Browser, type Page } from '@playwright/test';
import { collectErrors, E2E_USERS, loginViaUi, mainNav } from '../helpers/e2e.ts';
import { useDataHygiene } from '../helpers/hygiene.ts';
import {
  addSheet,
  bottomNav,
  bottomTab,
  expectInViewportWidth,
  expectNoHorizontalScroll,
  expectTouchTarget,
  loginMobile,
  mobileDrawer,
  moreDrawer,
  openAddSheet,
  openMore,
  PHONE,
  settledBox,
} from '../helpers/mobile.ts';

useDataHygiene();

/*
 * 介面大更新（方向 B）第 4 期：手機外殼（docs/design/ui-b-p4.md）。
 * 390 × 844：底部分頁列、頂欄、「更多」選單（依權限）、＋ 新增面板、我的工作一次點擊完成、清單卡片、
 * 全螢幕任務詳情與大狀態鈕、頁籤列的「⋯」、月曆的未排程提醒、討論區高度。
 * 最後以 1280 寬確認桌面版沒有變。截圖於設定 MOBILE_SHOTS（輸出資料夾）時輸出。
 */
test.describe.configure({ mode: 'serial' });

const stamp = Date.now().toString(36);
const P = `手機-${stamp}`;
const SYNC = { timeout: 10_000 };
const SHOTS = process.env.MOBILE_SHOTS;

const pad = (n: number) => String(n).padStart(2, '0');
function day(offset: number): string {
  const d = new Date();
  d.setDate(d.getDate() + offset);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

type ApiTask = {
  id: number;
  title: string;
  statusId: number;
  projectId: number;
  assigneeId: number | null;
  dueDate: string | null;
  startDate: string | null;
};
type ApiStatus = { id: number; name: string; category: string; sortOrder: number };
type PlaywrightApi = { request: { newContext: (o: { baseURL: string }) => Promise<APIRequestContext> } };

const toasts = (page: Page) => page.getByRole('region', { name: '通知' });
const card = (page: Page, id: number) => page.locator(`.lc-card[data-task-id="${id}"]`);

async function apiAs(
  playwright: PlaywrightApi,
  baseURL: string,
  user: { username: string; password: string },
) {
  const ctx = await playwright.request.newContext({ baseURL });
  const res = await ctx.post('/api/auth/login', {
    data: { username: user.username, password: user.password },
  });
  expect(res.ok()).toBeTruthy();
  return ctx;
}

async function createTask(req: APIRequestContext, data: Record<string, unknown>): Promise<ApiTask> {
  const res = await req.post('/api/tasks', { data });
  expect(res.ok(), await res.text()).toBeTruthy();
  return (await res.json()) as ApiTask;
}

async function getTask(req: APIRequestContext, id: number): Promise<ApiTask> {
  return (await (await req.get(`/api/tasks/${id}`)).json()) as ApiTask;
}

async function statusesOf(req: APIRequestContext): Promise<ApiStatus[]> {
  const list = (await (await req.get('/api/statuses')).json()) as ApiStatus[];
  return [...list].sort((a, b) => a.sortOrder - b.sortOrder);
}

async function meId(req: APIRequestContext): Promise<number> {
  return ((await (await req.get('/api/auth/me')).json()) as { user: { id: number } }).user.id;
}

/** 畫面上 (x, y) 這一點是不是任務詳情（全螢幕時頂欄與底部分頁列都被它蓋住） */
const coveredByDrawer = (page: Page, x: number, y: number) =>
  page.evaluate(([px, py]) => !!document.elementFromPoint(px!, py!)?.closest('aside.task-drawer'), [
    x,
    y,
  ] as const);

/** 截圖用的示範專案（結束時封存，不影響後面的 spec） */
const demoProjectIds: number[] = [];

/**
 * 設計文件截圖（docs/design/ui-b/p4-*.png）：放幾筆看得懂的示範資料，截 390 與 1280 兩種寬度。
 * 只在設定 MOBILE_SHOTS 時執行，而且排在這個 spec 的最前面（資料庫裡還沒有其他測試建立的任務）。
 * 示範任務截完就刪掉，示範專案在 afterAll 封存。
 */
async function designShots(browser: Browser, playwright: PlaywrightApi, baseURL: string) {
  const dir = SHOTS!;
  mkdirSync(dir, { recursive: true });
  const admin = await apiAs(playwright, baseURL, E2E_USERS.admin);
  const users = (await (await admin.get('/api/users')).json()) as { id: number; username: string }[];
  const uid = (name: string) => users.find((u) => u.username === name)!.id;
  const member = uid(E2E_USERS.member.username);
  const statuses = await statusesOf(admin);
  const doing = statuses.find((s) => s.name === '進行中')!.id;
  const projects: Record<string, number> = {};
  for (const [name, color] of [
    ['感測資料平台', 'teal'],
    ['國科會期末報告', 'purple'],
    ['實驗室日常', 'orange'],
  ] as const) {
    const res = await admin.post('/api/projects', { data: { name, color } });
    expect(res.ok(), await res.text()).toBeTruthy();
    projects[name] = ((await res.json()) as { id: number }).id;
    demoProjectIds.push(projects[name]);
  }
  const taskIds: number[] = [];
  const mk = async (title: string, project: string, extra: Record<string, unknown> = {}) => {
    const t = await createTask(admin, { title, projectId: projects[project], assigneeId: member, ...extra });
    taskIds.push(t.id);
    return t;
  };
  await mk('專利申請資料補件', '國科會期末報告', { dueDate: day(-1) });
  const sensor = await mk('溫濕度感測器校正', '感測資料平台', { dueDate: day(0), statusId: doing });
  await mk('第二章：研究方法', '國科會期末報告', { dueDate: day(1), statusId: doing });
  await mk('訓練 6D 姿態估測模型 v1，並整理比較表', '感測資料平台', { dueDate: day(3) });
  await mk('夾爪治具 3D 列印與組裝', '感測資料平台', {
    dueDate: day(-3),
    statusId: doing,
    assigneeId: uid(E2E_USERS.peer.username),
  });
  await mk('訂購標籤機色帶', '實驗室日常');
  await mk('跟廠商確認夾爪交期', '感測資料平台', { assigneeId: null });
  await mk('經費核銷明細', '國科會期末報告', { assigneeId: uid(E2E_USERS.manager.username) });
  expect(
    (
      await admin.post(`/api/tasks/${sensor.id}/comments`, {
        data: { body: '校正用的標準品已經到了，放在乾燥箱第二層。' },
      })
    ).ok(),
  ).toBeTruthy();

  const snap = async (page: Page, name: string) => {
    // 等進場動畫、字型與提示訊息穩定
    await page.waitForTimeout(450);
    await page.screenshot({ path: join(dir, `p4-${name}.png`) });
  };

  // ── 390 寬（一般成員） ──
  const phoneCtx = await browser.newContext({ viewport: PHONE });
  const phone = await phoneCtx.newPage();
  await loginMobile(phone, E2E_USERS.member, '/me');
  const todo = await phone.request.post('/api/personal', {
    data: { title: '回覆廠商關於相機交期的 email', dueDate: day(0) },
  });
  expect(todo.ok()).toBeTruthy();
  const todoId = ((await todo.json()) as { id: number }).id;
  await phone.reload();
  await expect(phone.getByRole('button', { name: '開啟任務：溫濕度感測器校正' })).toBeVisible();
  await snap(phone, 'mywork-390');

  await bottomTab(phone, '任務').click();
  await expect(phone.getByTestId('list-cards')).toBeVisible();
  await snap(phone, 'list-390');

  await phone.getByRole('button', { name: '開啟任務：溫濕度感測器校正' }).click();
  await expect(
    mobileDrawer(phone)
      .locator('section.disc')
      .getByText(/標準品/),
  ).toBeVisible();
  await snap(phone, 'detail-390');
  await phone.getByTestId('drawer-back').click();
  await expect(mobileDrawer(phone)).toHaveCount(0);

  const input = await openAddSheet(phone);
  await input.fill('明天 交週報');
  await expect(addSheet(phone).getByRole('group', { name: '會建立的任務' })).toContainText(/到期明天/);
  await snap(phone, 'add-390');
  await phone.keyboard.press('Escape');

  await phone.getByTestId('filter-toggle').click();
  await snap(phone, 'filter-390');
  await phone.getByTestId('filter-toggle').click();

  await phone.goto('/tasks/calendar');
  await expect(phone.getByTestId('tc-remind')).toBeVisible();
  await snap(phone, 'calendar-390');
  await phone.getByTestId('tc-remind').click();
  await snap(phone, 'calendar-open-390');

  await phone.goto('/tasks/gantt');
  await phone.getByTestId('view-tabs-more').click();
  await expect(phone.getByTestId('gantt-delay-link')).toBeVisible();
  await snap(phone, 'viewtabs-more-390');
  await phoneCtx.close();

  // 「更多」選單：用超級管理員，管理區展開
  const adminCtx = await browser.newContext({ viewport: PHONE });
  const adminPhone = await adminCtx.newPage();
  await loginMobile(adminPhone, E2E_USERS.admin, '/me');
  await (await openMore(adminPhone)).getByRole('button', { name: '管理', exact: true }).click();
  await snap(adminPhone, 'more-390');
  await adminCtx.close();

  // ── 1280 寬對照（同一位成員、同一批資料） ──
  const deskCtx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const desk = await deskCtx.newPage();
  await loginViaUi(desk, E2E_USERS.member, '/me');
  await expect(desk.getByRole('button', { name: '開啟任務：溫濕度感測器校正' })).toBeVisible();
  await snap(desk, 'mywork-1280');
  await desk.goto('/tasks/list');
  await expect(desk.getByRole('grid')).toBeVisible();
  await snap(desk, 'list-1280');
  await desk.goto(`/tasks/list?task=${sensor.id}`);
  await expect(desk.locator('section.disc').getByText(/標準品/)).toBeVisible();
  await snap(desk, 'detail-1280');
  await desk.goto('/tasks/calendar');
  await expect(desk.getByRole('complementary', { name: '未排程任務' })).toBeVisible();
  await snap(desk, 'calendar-1280');
  // 個人待辦是成員自己的，用成員的登入刪掉
  await desk.request.delete(`/api/personal/${todoId}`);
  await deskCtx.close();

  for (const id of taskIds) await admin.delete(`/api/tasks/${id}`);
  await admin.dispose();
}

test.afterAll(async ({ playwright }, testInfo) => {
  if (!demoProjectIds.length) return;
  const admin = await apiAs(playwright, String(testInfo.project.use.baseURL), E2E_USERS.admin);
  for (const id of demoProjectIds) await admin.patch(`/api/projects/${id}`, { data: { isArchived: true } });
  await admin.dispose();
});

test.describe('手機 390 × 844', () => {
  test.use({ viewport: PHONE });

  test('底部分頁列五格導航正確、有選中態；頂欄只留標題、鈴鐺、頭像；點擊區 44px', async ({
    page,
    browser,
    playwright,
  }, testInfo) => {
    if (SHOTS) {
      test.setTimeout(180_000);
      await designShots(browser, playwright, String(testInfo.project.use.baseURL));
    }
    const errors = collectErrors(page);
    await loginMobile(page, E2E_USERS.member, '/');
    // 登入後的首頁是我的工作
    await expect(page).toHaveURL(/\/me$/);
    await expect(bottomTab(page, '我的')).toHaveAttribute('aria-current', 'page');

    // 頂欄：標題、鈴鐺、頭像；沒有漢堡選單、快速新增框、搜尋鈕、側欄
    const header = page.locator('header.header');
    await expect(header.getByRole('heading', { level: 1, name: '我的工作' })).toBeVisible();
    const bell = header.getByRole('button', { name: /^通知（/ });
    const avatar = header.getByRole('button', { name: /^使用者選單/ });
    await expect(bell).toBeVisible();
    await expect(avatar).toBeVisible();
    await expect(page.getByRole('button', { name: '開啟導覽選單' })).toHaveCount(0);
    await expect(page.getByRole('textbox', { name: '快速新增任務' })).toHaveCount(0);
    await expect(header.getByRole('button', { name: '搜尋或跳到…' })).toHaveCount(0);
    await expect(header.getByRole('group', { name: '復原與重做' }).getByRole('button')).toHaveCount(0);
    await expect(mainNav(page)).toHaveCount(0);
    await expectTouchTarget(bell);
    await expectTouchTarget(avatar);

    // 五格都在畫面內、點擊區 44px 以上
    for (const name of ['我的', '任務', '新增任務', '通知', '更多'] as const) {
      await expectInViewportWidth(bottomTab(page, name));
      await expectTouchTarget(bottomTab(page, name));
    }
    // 分頁列貼在視窗底部
    const navBox = (await bottomNav(page).boundingBox())!;
    expect(Math.round(navBox.y + navBox.height)).toBe(PHONE.height);
    await expectNoHorizontalScroll(page);

    // 任務：第一次進清單；換到看板後離開再回來，回到看板（記住上次的檢視）
    await bottomTab(page, '任務').click();
    await expect(page).toHaveURL(/\/tasks\/list$/);
    await expect(bottomTab(page, '任務')).toHaveAttribute('aria-current', 'page');
    await expect(bottomTab(page, '我的')).not.toHaveAttribute('aria-current', 'page');
    await expect(header.getByRole('heading', { level: 1, name: '任務' })).toBeVisible();
    await page.getByRole('navigation', { name: '任務檢視' }).getByRole('link', { name: '看板' }).click();
    await expect(page).toHaveURL(/\/tasks\/kanban$/);
    await bottomTab(page, '我的').click();
    await expect(page).toHaveURL(/\/me$/);
    await bottomTab(page, '任務').click();
    await expect(page).toHaveURL(/\/tasks\/kanban$/);

    // 通知：/inbox，選中；未讀數與頂欄鈴鐺一致
    expect((await page.request.post('/api/inbox/read', { data: { all: true } })).ok()).toBeTruthy();
    await bottomTab(page, '通知').click();
    await expect(page).toHaveURL(/\/inbox$/);
    await expect(bottomTab(page, '通知')).toHaveAttribute('aria-current', 'page');
    await expect(page.getByTestId('bottom-nav-badge')).toHaveCount(0, SYNC);
    const admin = await apiAs(playwright, String(testInfo.project.use.baseURL), E2E_USERS.admin);
    await createTask(admin, { title: `${P} 指派通知`, assigneeId: await meId(page.request) });
    await admin.dispose();
    await expect(page.getByTestId('bottom-nav-badge')).toHaveText('1', SYNC);
    await expect(bottomTab(page, '通知')).toHaveAccessibleName('通知（1 則未讀）');
    await expect(header.getByTestId('inbox-badge')).toHaveText('1');
    await expect(page.getByRole('region', { name: '通知中心' })).toContainText(`${P} 指派通知`);

    // 內容區沒有被分頁列蓋住：捲到底時最後一個元素在分頁列上方
    await expectNoHorizontalScroll(page);
    expect(errors.filter((e) => !/status of 401/.test(e))).toEqual([]);
  });

  test('更多選單：內容依權限顯示，搜尋與個人設定在裡面；Esc、點背景、再點一次都能收', async ({
    page,
    browser,
  }) => {
    await loginMobile(page, E2E_USERS.member, '/me');
    const drawer = await openMore(page);
    await expect(bottomTab(page, '更多')).toHaveAttribute('aria-expanded', 'true');
    // 一般成員：團隊近況、回報箱、工程追蹤、自動化、個人設定；沒有管理區，也不重複列分頁列上已有的頁面
    const links = drawer.getByRole('link');
    await expect(links).toHaveText(['團隊近況', '回報箱', '工程追蹤', '自動化', '個人設定']);
    await expect(drawer.getByRole('button', { name: '管理', exact: true })).toHaveCount(0);
    await expect(drawer.getByRole('button', { name: /搜尋/ })).toBeVisible();
    for (const link of await links.all()) await expectTouchTarget(link);
    // 選單在畫面內、沒有蓋住分頁列
    await expectInViewportWidth(drawer);
    const dBox = await settledBox(drawer);
    const nBox = (await bottomNav(page).boundingBox())!;
    expect(dBox.y + dBox.height).toBeLessThanOrEqual(nBox.y + 0.5);

    // Esc 關閉，焦點回到「更多」
    await page.keyboard.press('Escape');
    await expect(moreDrawer(page)).toHaveCount(0);
    await expect(bottomTab(page, '更多')).toBeFocused();
    // 點背景關閉
    await openMore(page);
    await page.mouse.click(20, 300);
    await expect(moreDrawer(page)).toHaveCount(0);
    // 再點一次「更多」關閉
    await openMore(page);
    await bottomTab(page, '更多').click();
    await expect(moreDrawer(page)).toHaveCount(0);

    // 點一項：換頁、選單收起、「更多」變成選中的那一格
    await (await openMore(page)).getByRole('link', { name: '團隊近況' }).click();
    await expect(page).toHaveURL(/\/team$/);
    await expect(moreDrawer(page)).toHaveCount(0);
    await expect(bottomTab(page, '更多')).toHaveAttribute('data-current', 'true');
    await expect(page.locator('header.header').getByRole('heading', { level: 1 })).toHaveText('團隊近況');

    // 搜尋：開命令面板
    await (await openMore(page)).getByRole('button', { name: /搜尋/ }).click();
    await expect(moreDrawer(page)).toHaveCount(0);
    const palette = page.locator('dialog[data-command-palette]');
    await expect(palette).toBeVisible();
    await expectInViewportWidth(palette);
    await page.keyboard.press('Escape');
    await expect(palette).toBeHidden();

    // 個人設定
    await (await openMore(page)).getByRole('link', { name: '個人設定' }).click();
    await expect(page).toHaveURL(/\/settings$/);

    // 選單開著時直接點別的分頁：換頁並收起
    await openMore(page);
    await bottomTab(page, '我的').click();
    await expect(page).toHaveURL(/\/me$/);
    await expect(moreDrawer(page)).toHaveCount(0);

    // 超級管理員：多一個「管理」區，預設收起，展開後六項都在；點一項進得去
    const ctx = await browser.newContext({ viewport: PHONE });
    const adminPage = await ctx.newPage();
    await loginMobile(adminPage, E2E_USERS.admin, '/me');
    const adminDrawer = await openMore(adminPage);
    const toggle = adminDrawer.getByRole('button', { name: '管理', exact: true });
    await expect(toggle).toHaveAttribute('aria-expanded', 'false');
    await expectTouchTarget(toggle);
    await toggle.click();
    await expect(adminDrawer.getByRole('group', { name: '管理' }).getByRole('link')).toHaveText([
      '成員管理',
      '資料管理',
      '資料同步',
      '稽核紀錄',
      '權限設定',
      '通知與串聯',
    ]);
    await adminDrawer.getByRole('link', { name: '成員管理' }).click();
    await expect(adminPage).toHaveURL(/\/admin\/users$/);
    await expect(moreDrawer(adminPage)).toHaveCount(0);
    await expect(bottomTab(adminPage, '更多')).toHaveAttribute('data-current', 'true');
    await ctx.close();
  });

  test('＋ 新增面板：全寬輸入框、「明天 交週報」解析、預設指派給自己、可改選專案；關閉、Esc、點背景都能收', async ({
    page,
  }) => {
    const errors = collectErrors(page);
    await loginMobile(page, E2E_USERS.member, '/me');
    const me = await meId(page.request);
    const sheet = addSheet(page);
    const title = `交週報-${stamp}`;

    let input = await openAddSheet(page);
    await expect(sheet).toBeVisible();
    // 面板貼著畫面底部、輸入框是整個螢幕寬（左右各留 16px）
    const sBox = await settledBox(sheet);
    expect(Math.round(sBox.x)).toBe(0);
    expect(Math.round(sBox.width)).toBe(PHONE.width);
    expect(Math.round(sBox.y + sBox.height)).toBe(PHONE.height);
    const iBox = (await input.boundingBox())!;
    expect(iBox.width).toBeGreaterThanOrEqual(PHONE.width - 32 - 1);
    expect(iBox.height).toBeGreaterThanOrEqual(44);

    // 還沒打字：預設「指派給 我」＋專案，建立鈕不能按
    const chips = sheet.getByRole('group', { name: '會建立的任務' });
    await expect(chips).toContainText('指派給我');
    const submit = sheet.getByRole('button', { name: '建立', exact: true });
    await expect(submit).toBeDisabled();
    await expectTouchTarget(submit);

    // 解析「明天 交週報」
    await input.fill(`明天 ${title}`);
    await expect(chips).toContainText(/到期明天/);
    await expect(submit).toBeEnabled();

    // Esc 收起，焦點回到「＋」；重開是空的
    await page.keyboard.press('Escape');
    await expect(sheet).toBeHidden();
    await expect(bottomTab(page, '新增任務')).toBeFocused();
    input = await openAddSheet(page);
    await expect(input).toHaveValue('');
    // ✕ 收起
    await sheet.getByRole('button', { name: '關閉新增面板' }).click();
    await expect(sheet).toBeHidden();
    // 點背景收起
    await openAddSheet(page);
    await page.mouse.click(195, 120);
    await expect(sheet).toBeHidden();

    // 建立：按「建立」，面板收起、跳出提示；到期日是明天、負責人是自己
    input = await openAddSheet(page);
    await input.fill(`明天 ${title}`);
    await submit.click();
    await expect(sheet).toBeHidden();
    await expect(toasts(page)).toContainText('已建立');
    await expect
      .poll(async () => {
        const list = (await (
          await page.request.get(`/api/tasks?q=${encodeURIComponent(title)}`)
        ).json()) as ApiTask[];
        return list.map((t) => [t.title, t.dueDate, t.assigneeId]);
      })
      .toEqual([[title, day(1), me]]);
    // 新任務出現在我的工作
    await expect(page.getByRole('button', { name: `開啟任務：${title}` })).toBeVisible();

    // 鍵盤的 Enter（手機鍵盤的「完成」）也能送出；專案標籤可以點開改選
    const projects = (
      (await (await page.request.get('/api/projects')).json()) as {
        id: number;
        name: string;
        isArchived: boolean;
        sortOrder: number;
      }[]
    )
      .filter((p) => !p.isArchived)
      .sort((a, b) => a.sortOrder - b.sortOrder);
    input = await openAddSheet(page);
    const chip = sheet.getByTestId('qa-project-chip');
    await expect(chip).toBeVisible();
    await chip.click();
    const picker = sheet.getByRole('group', { name: '選擇專案' });
    await expect(picker.getByRole('button')).toHaveCount(projects.length);
    const target = projects[projects.length - 1]!;
    await expectTouchTarget(picker.getByRole('button', { name: target.name, exact: true }));
    await picker.getByRole('button', { name: target.name, exact: true }).click();
    await expect(picker).toHaveCount(0);
    await expect(chip).toContainText(target.name);
    await expect(input).toBeFocused();
    const title2 = `買色帶-${stamp}`;
    await input.fill(title2);
    await page.keyboard.press('Enter');
    await expect(sheet).toBeHidden();
    await expect
      .poll(async () => {
        const list = (await (
          await page.request.get(`/api/tasks?q=${encodeURIComponent(title2)}`)
        ).json()) as ApiTask[];
        return list.map((t) => [t.projectId, t.assigneeId, t.dueDate]);
      })
      .toEqual([[target.id, me, null]]);

    // 快捷鍵 N（外接鍵盤）與各頁「新增任務」按鈕走同一個入口：也是打開這個面板
    await page.locator('main#main').focus();
    await page.keyboard.press('n');
    await expect(sheet).toBeVisible();
    await expect(sheet.getByRole('textbox', { name: '任務標題' })).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(sheet).toBeHidden();
    // 關閉後不會自己再彈出來
    await page.waitForTimeout(300);
    await expect(sheet).toBeHidden();

    // 各頁空畫面的「新增任務」按鈕（lib/quickAddFocus.ts）：手機也是打開這個面板，關閉後焦點回到按鈕。
    // 這裡把任務清單的回應換成空的，讓月曆顯示「還沒有任務」的空畫面
    const emptyList = /\/api\/tasks(\?[^/]*)?$/;
    await page.route(emptyList, (route) =>
      route.request().method() === 'GET' ? route.fulfill({ json: [] }) : route.fallback(),
    );
    await page.goto('/tasks/calendar');
    const emptyAdd = page.getByTestId('empty-add-task');
    await expect(page.getByTestId('no-tasks-yet')).toBeVisible();
    await emptyAdd.click();
    await expect(sheet).toBeVisible();
    await expect(sheet.getByRole('textbox', { name: '任務標題' })).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(sheet).toBeHidden();
    await expect(emptyAdd).toBeFocused();
    await page.unroute(emptyList);

    expect(errors.filter((e) => !/status of 401/.test(e))).toEqual([]);
  });

  test('我的工作：一次點擊完成任務，提示上可以復原', async ({ page }) => {
    await loginMobile(page, E2E_USERS.member, '/me');
    const me = await meId(page.request);
    const title = `${P} 一鍵完成`;
    const task = await createTask(page.request, { title, assigneeId: me, dueDate: day(0) });
    const statuses = await statusesOf(page.request);
    const row = page.locator(`.mw-row[data-task-id="${task.id}"]`);
    await expect(row).toBeVisible(SYNC);

    const check = row.getByRole('button', { name: `完成任務：${title}` });
    await expectTouchTarget(check);
    // 就這一下
    await check.click();
    await expect(row).toHaveCount(0);
    await expect
      .poll(async () => {
        const now = await getTask(page.request, task.id);
        return statuses.find((s) => s.id === now.statusId)?.category;
      })
      .toBe('done');
    // 提示在底部分頁列上方（沒有被蓋住），按「復原」回到原本的狀態
    const toast = toasts(page).getByText(`已完成『${title}』`);
    await expect(toast).toBeVisible();
    const tBox = (await toasts(page).locator('.ui-toast').first().boundingBox())!;
    const nBox = (await bottomNav(page).boundingBox())!;
    expect(tBox.y + tBox.height).toBeLessThanOrEqual(nBox.y);
    await toasts(page).getByRole('button', { name: '復原' }).click();
    await expect(row).toBeVisible();
    await expect.poll(async () => (await getTask(page.request, task.id)).statusId).toBe(task.statusId);
  });

  test('任務清單是卡片列：看得到狀態、到期日、負責人、專案；點完成圈直接完成並可復原；點卡片開全螢幕詳情', async ({
    page,
  }) => {
    const errors = collectErrors(page);
    await loginMobile(page, E2E_USERS.member, '/me');
    const req = page.request;
    const me = await meId(req);
    const statuses = await statusesOf(req);
    const todo = statuses.find((s) => s.category === 'todo')!;
    const doing = statuses.find((s) => s.name === '進行中')!;
    const done = statuses.find((s) => s.category === 'done')!;
    const a = await createTask(req, { title: `${P} 卡片甲`, assigneeId: me, dueDate: day(-1) });
    const b = await createTask(req, { title: `${P} 卡片乙 沒有負責人也沒有日期` });
    const project = ((await (await req.get('/api/projects')).json()) as { id: number; name: string }[]).find(
      (p) => p.id === a.projectId,
    )!;

    await page.goto(`/tasks/list?q=${encodeURIComponent(`${P} 卡片`)}`);
    const cards = page.getByTestId('list-cards');
    await expect(cards).toBeVisible();
    // 不是表格
    await expect(page.getByRole('grid')).toHaveCount(0);
    await expect(cards.locator('.lc-card')).toHaveCount(2);

    // 卡片甲：完成圈、標題、狀態、到期日（逾期）、負責人、專案
    const cardA = card(page, a.id);
    await expect(cardA.getByRole('button', { name: `開啟任務：${a.title}` })).toBeVisible();
    await expect(cardA.locator('.lc-status')).toHaveText(todo.name);
    await expect(cardA.locator('.lc-due .ui-due')).toHaveAttribute('data-due', 'overdue');
    await expect(cardA.locator('.lc-assignee .lc-ellipsis')).toHaveText(E2E_USERS.member.displayName);
    await expect(cardA.locator('.lc-project .lc-ellipsis')).toHaveText(project.name);
    // 卡片乙：未指派、沒有到期日
    await expect(card(page, b.id).locator('.lc-assignee .lc-ellipsis')).toHaveText('未指派');
    await expect(card(page, b.id).locator('.lc-due')).toHaveCount(0);
    for (const c of [cardA, card(page, b.id)]) await expectInViewportWidth(c);
    await expectNoHorizontalScroll(page);

    // 點完成圈：直接完成（卡片移到完成那一組、圓圈打勾），提示上可以復原
    const check = cardA.getByRole('button', { name: `完成任務：${a.title}` });
    await expectTouchTarget(check);
    await check.click();
    await expect(cardA).toHaveAttribute('data-done', 'true');
    await expect(cardA.locator('.lc-status')).toHaveText(done.name);
    await expect.poll(async () => (await getTask(req, a.id)).statusId).toBe(done.id);
    await expect(toasts(page)).toContainText(`已完成『${a.title}』`);
    await toasts(page).getByRole('button', { name: '復原' }).click();
    await expect(cardA).not.toHaveAttribute('data-done', 'true');
    await expect.poll(async () => (await getTask(req, a.id)).statusId).toBe(todo.id);

    // 點卡片（第 1 次點擊）：詳情佔滿整個螢幕，蓋住頂欄與底部分頁列
    await cardA.getByRole('button', { name: `開啟任務：${a.title}` }).click();
    const drawer = mobileDrawer(page);
    await expect(drawer).toBeVisible();
    await expect(page).toHaveURL(new RegExp(`task=${a.id}`));
    // 進場動畫結束後量位置
    await expect
      .poll(async () => {
        const box = (await drawer.boundingBox())!;
        return [Math.round(box.x), Math.round(box.y), Math.round(box.width), Math.round(box.height)];
      })
      .toEqual([0, 0, PHONE.width, PHONE.height]);
    // 底部分頁列與頂欄被詳情蓋住（畫面上那兩個位置點到的都是詳情）
    expect(await coveredByDrawer(page, PHONE.width / 2, PHONE.height - 20)).toBe(true);
    expect(await coveredByDrawer(page, PHONE.width - 30, 26)).toBe(true);

    // 左上角「返回」取代 ✕
    const back = page.getByTestId('drawer-back');
    await expect(back).toHaveText('返回');
    await expect(back).toBeFocused();
    await expectTouchTarget(back);
    const backBox = (await back.boundingBox())!;
    expect(backBox.x).toBeLessThan(40);
    expect(backBox.y).toBeLessThan(40);
    await expect(drawer.getByRole('button', { name: '關閉任務詳情' })).toHaveCount(0);

    // 狀態是一排大按鈕；點一下（第 2 次點擊）就改好
    const seg = drawer.getByTestId('drawer-status-seg');
    await expect(seg.getByRole('button')).toHaveText(statuses.map((s) => s.name));
    await expect(seg.getByRole('button', { name: todo.name })).toHaveAttribute('aria-pressed', 'true');
    for (const btn of await seg.getByRole('button').all()) {
      await expectTouchTarget(btn);
      await expectInViewportWidth(btn);
    }
    await seg.getByRole('button', { name: doing.name }).click();
    await expect(seg.getByRole('button', { name: doing.name })).toHaveAttribute('aria-pressed', 'true');
    await expect(seg.getByRole('button', { name: todo.name })).toHaveAttribute('aria-pressed', 'false');
    await expect.poll(async () => (await getTask(req, a.id)).statusId).toBe(doing.id);

    // 內部結構沿用桌面版：三列屬性、更多屬性、描述、更多
    await expect(drawer.getByTestId('drawer-more-props')).toBeVisible();
    await expect(drawer.getByRole('textbox', { name: '描述' })).toBeVisible();
    for (const el of [
      drawer.getByTestId('drawer-more-props'),
      drawer.getByRole('button', { name: '更多動作' }),
    ])
      await expectTouchTarget(el);

    // 返回：回到清單，搜尋條件還在，分頁列回來，卡片上的狀態已更新
    await back.click();
    await expect(mobileDrawer(page)).toHaveCount(0);
    await expect(page).not.toHaveURL(/task=/);
    await expect(page).toHaveURL(/[?&]q=/);
    expect(await coveredByDrawer(page, PHONE.width / 2, PHONE.height - 20)).toBe(false);
    await expect(bottomNav(page)).toBeVisible();
    await expect(cardA.locator('.lc-status')).toHaveText(doing.name);

    // 瀏覽器（手機）的返回鍵也能關閉詳情
    await cardA.getByRole('button', { name: `開啟任務：${a.title}` }).click();
    await expect(mobileDrawer(page)).toBeVisible();
    await page.goBack();
    await expect(mobileDrawer(page)).toHaveCount(0);
    await expect(cards).toBeVisible();

    expect(errors.filter((e) => !/status of 401/.test(e))).toEqual([]);
  });

  test('頁籤列右側的控制項收進「⋯」，不用橫向捲動：清單的分組、甘特圖的延遲鏈入口', async ({ page }) => {
    await loginMobile(page, E2E_USERS.member, '/me');
    const q = encodeURIComponent(`${P} 卡片`);

    // 清單：⋯ 在畫面內；點開有「分組」，改成依負責人分組，卡片跟著重新分組
    await page.goto(`/tasks/list?q=${q}`);
    await expect(page.getByTestId('list-cards')).toBeVisible();
    const more = page.getByTestId('view-tabs-more');
    await expectInViewportWidth(more);
    await expectTouchTarget(more);
    const panel = page.getByRole('group', { name: '檢視選項' });
    await expect(panel).toBeHidden();
    await more.click();
    await expect(panel).toBeVisible();
    await expectInViewportWidth(panel);
    const group = panel.getByRole('button', { name: '分組' });
    await expectTouchTarget(group);
    await group.click();
    await page.getByRole('option', { name: '負責人' }).click();
    await expect(page).toHaveURL(/group=assignee/);
    await expect(page.locator('.lc-group')).toHaveCount(2);
    await expect(page.locator('.lc-group-toggle').first()).toContainText(E2E_USERS.member.displayName);
    // 卡片列沒有「欄位」按鈕
    await expect(panel.getByRole('button', { name: '欄位', exact: true })).toHaveCount(0);
    // 點外面收起
    await page.locator('header.header h1').click();
    await expect(panel).toBeHidden();

    // 群組可以收合
    const firstToggle = page.locator('.lc-group-toggle').first();
    await expectTouchTarget(firstToggle);
    await firstToggle.click();
    await expect(firstToggle).toHaveAttribute('aria-expanded', 'false');
    await firstToggle.click();
    await expect(firstToggle).toHaveAttribute('aria-expanded', 'true');

    // 四個檢視頁籤都點得到
    const tabs = page.getByRole('navigation', { name: '任務檢視' });
    for (const name of ['清單', '看板', '月曆', '甘特圖']) {
      await expectInViewportWidth(tabs.getByRole('link', { name }));
      await expectTouchTarget(tabs.getByRole('link', { name }));
    }

    // 甘特圖：延遲鏈入口在「⋯」裡，點了過得去、帶著篩選
    await tabs.getByRole('link', { name: '甘特圖' }).click();
    await expect(page).toHaveURL(/\/tasks\/gantt/);
    await expect(panel).toBeHidden();
    await expectInViewportWidth(more);
    await more.click();
    const entry = page.getByTestId('gantt-delay-link');
    await expectInViewportWidth(entry);
    await expectTouchTarget(entry);
    await entry.click();
    await expect(page).toHaveURL(/\/tasks\/delay-link\?/);
    await expect(page).toHaveURL(/[?&]q=/);
    await expect(panel).toBeHidden();
    // 延遲鏈頁：頁籤多一段「› 延遲鏈」，⋯ 仍然在畫面內
    await expectInViewportWidth(more);
    await expectNoHorizontalScroll(page);
  });

  test('篩選列收成一列：搜尋框＋「篩選」；點開才展開，已套用條件時預設展開並標示項數', async ({ page }) => {
    await loginMobile(page, E2E_USERS.member, '/me');
    const me = await meId(page.request);
    await page.goto(`/tasks/list?q=${encodeURIComponent(`${P} 卡片`)}`);
    await expect(page.getByTestId('list-cards')).toBeVisible();
    const bar = page.getByRole('search', { name: '篩選任務' });
    const toggle = page.getByTestId('filter-toggle');
    const search = bar.getByRole('textbox', { name: '搜尋任務' });
    // 只有搜尋條件：下拉收著，搜尋框、篩選鈕、結果數在同一列
    await expect(toggle).toHaveAttribute('aria-expanded', 'false');
    await expect(toggle).toHaveAccessibleName('篩選');
    await expect(bar.getByRole('button', { name: /^負責人/ })).toBeHidden();
    await expect(bar).toContainText('共 2 筆');
    await expectTouchTarget(toggle);
    await expectTouchTarget(search);
    const sBox = await settledBox(search);
    const tBox = await settledBox(toggle);
    expect(Math.abs(sBox.y - tBox.y)).toBeLessThan(2);
    const barHeight = (await settledBox(bar)).height;
    expect(barHeight).toBeLessThanOrEqual(64);

    // 點開：四個條件都在、都在畫面內、點擊區 44px
    await toggle.click();
    await expect(toggle).toHaveAttribute('aria-expanded', 'true');
    for (const name of [/^專案/, /^負責人/, /^狀態/, '只看']) {
      const control = bar.getByRole('button', { name });
      await expectInViewportWidth(control);
      await expectTouchTarget(control);
    }
    // 選「負責人 = 自己」：卡片剩一張，按鈕標示套用了 1 項；收起後仍然看得出來
    await bar.getByRole('button', { name: /^負責人/ }).click();
    await page.getByRole('option', { name: E2E_USERS.member.displayName }).click();
    await page.keyboard.press('Escape');
    await expect(page).toHaveURL(new RegExp(`assignee=${me}`));
    await expect(page.locator('.lc-card')).toHaveCount(1);
    await expect(toggle).toHaveAccessibleName('篩選（已套用 1 項）');
    await toggle.click();
    await expect(bar.getByRole('button', { name: /^負責人/ })).toBeHidden();
    await expect(toggle).toHaveText(/篩選 1/);
    // 帶著條件重新整理：預設展開
    await page.reload();
    await expect(page.getByTestId('filter-toggle')).toHaveAttribute('aria-expanded', 'true');
    await expect(bar.getByRole('button', { name: /^負責人/ })).toBeVisible();
    // 清除篩選
    await bar.getByRole('button', { name: '清除篩選' }).click();
    await expect(page).not.toHaveURL(/assignee=|[?&]q=/);
    await expect(page.getByTestId('filter-toggle')).toHaveAccessibleName('篩選');
    await expectNoHorizontalScroll(page);
  });

  test('月曆：上方提醒「還有 N 件沒排日期」，點開可看清單並用「排入日期」設定日期', async ({ page }) => {
    const errors = collectErrors(page);
    await loginMobile(page, E2E_USERS.member, '/me');
    const req = page.request;
    const me = await meId(req);
    const Q = `${P} 月曆`;
    const t1 = await createTask(req, { title: `${Q} 沒日期甲`, assigneeId: me });
    const t2 = await createTask(req, { title: `${Q} 沒日期乙` });
    await createTask(req, { title: `${Q} 有日期`, assigneeId: me, dueDate: day(0) });

    await page.goto(`/tasks/calendar?q=${encodeURIComponent(Q)}`);
    const remind = page.getByTestId('tc-remind');
    await expect(remind).toBeVisible();
    await expect(remind).toContainText('還有 2 件沒排日期');
    await expectTouchTarget(remind);
    await expectInViewportWidth(remind);
    // 提醒在月曆上方
    const rBox = (await remind.boundingBox())!;
    const cBox = (await page.getByRole('region', { name: '任務月曆' }).boundingBox())!;
    expect(rBox.y + rBox.height).toBeLessThanOrEqual(cBox.y);
    // 手機沒有桌面版的側欄與「未排程」按鈕
    await expect(page.locator('aside.tc-side')).toHaveCount(0);

    // 點開：清單與「排入日期」按鈕
    await expect(remind).toHaveAttribute('aria-expanded', 'false');
    await remind.click();
    await expect(remind).toHaveAttribute('aria-expanded', 'true');
    const item1 = page.getByTestId(`tc-remind-item-${t1.id}`);
    const item2 = page.getByTestId(`tc-remind-item-${t2.id}`);
    await expect(item1).toContainText(t1.title);
    await expect(item2).toContainText(t2.title);
    const schedule = item1.getByRole('button', { name: `排入日期：${t1.title}` });
    await expect(schedule).toHaveText('排入日期');
    await expectTouchTarget(schedule);
    await expectInViewportWidth(schedule);

    // 排入日期：預填今天，按儲存
    await schedule.click();
    const pop = page.getByRole('dialog', { name: `設定「${t1.title}」的日期` });
    await expect(pop).toBeVisible();
    await expectInViewportWidth(pop);
    await pop.getByRole('button', { name: '儲存' }).click();
    await expect(pop).toHaveCount(0);
    await expect(item1).toHaveCount(0);
    await expect(remind).toContainText('還有 1 件沒排日期');
    await expect.poll(async () => (await getTask(req, t1.id)).dueDate).toBe(day(0));
    await expect(page.getByTestId(`tc-bar-${t1.id}`).first()).toBeVisible();
    // 提示上可以復原
    await expect(toasts(page)).toContainText('已排入');
    await toasts(page).getByRole('button', { name: '復原' }).click();
    await expect(remind).toContainText('還有 2 件沒排日期');
    await expect.poll(async () => (await getTask(req, t1.id)).dueDate).toBeNull();

    // 點清單上的任務開詳情
    await item2.getByRole('button', { name: new RegExp(`^開啟任務：${t2.title}`) }).click();
    await expect(mobileDrawer(page)).toBeVisible();
    await page.getByTestId('drawer-back').click();
    await expect(mobileDrawer(page)).toHaveCount(0);

    // 都排了日期之後提醒消失
    for (const t of [t1, t2]) {
      await page.getByRole('button', { name: `排入日期：${t.title}` }).click();
      await page
        .getByRole('dialog', { name: `設定「${t.title}」的日期` })
        .getByRole('button', { name: '儲存' })
        .click();
      await expect(page.getByTestId(`tc-remind-item-${t.id}`)).toHaveCount(0);
    }
    await expect(remind).toHaveCount(0);
    await expect.poll(async () => (await getTask(req, t2.id)).dueDate).toBe(day(0));

    expect(errors.filter((e) => !/status of 401/.test(e))).toEqual([]);
  });

  test('全螢幕詳情的討論區：留言少時跟著內容變矮，輸入框在畫面內', async ({ page }) => {
    await loginMobile(page, E2E_USERS.member, '/me');
    const req = page.request;
    const t = await createTask(req, { title: `${P} 討論高度` });
    expect((await req.post(`/api/tasks/${t.id}/comments`, { data: { body: '只有這一則留言' } })).ok()).toBe(
      true,
    );
    await page.goto(`/tasks/list?q=${encodeURIComponent(t.title)}&task=${t.id}`);
    const drawer = mobileDrawer(page);
    const disc = drawer.locator('section.disc');
    await expect(disc.getByText('只有這一則留言')).toBeVisible();
    const cap = Math.min(460, Math.max(240, PHONE.height * 0.42));
    const one = (await disc.boundingBox())!.height;
    // 一則留言：遠低於上限（上限 354px）
    expect(one).toBeLessThan(cap - 80);
    // 內容區因此有足夠的高度，描述在首屏
    const body = (await drawer.locator('.task-drawer-body').boundingBox())!.height;
    expect(body).toBeGreaterThan(PHONE.height * 0.5);
    await expect(drawer.getByRole('textbox', { name: '描述' })).toBeInViewport();
    const composer = disc.getByRole('combobox', { name: '討論區訊息' });
    await expect(composer).toBeInViewport();
    await expectInViewportWidth(composer);

    // 留言多了：長到上限為止，內部捲動
    for (let i = 0; i < 12; i++)
      expect(
        (await req.post(`/api/tasks/${t.id}/comments`, { data: { body: `第 ${i + 2} 則留言` } })).ok(),
      ).toBe(true);
    await expect(disc.getByText('第 13 則留言')).toBeVisible(SYNC);
    await expect.poll(async () => Math.round((await disc.boundingBox())!.height)).toBe(Math.round(cap));
    expect(await disc.locator('.disc-scroll').evaluate((el) => el.scrollHeight > el.clientHeight)).toBe(true);
    await expect(composer).toBeInViewport();
  });
});

test.describe('手機：螢幕鍵盤彈出', () => {
  test.use({ viewport: PHONE });

  test('模擬鍵盤（visual viewport 變矮）：分頁列收起，新增面板與詳情的輸入框墊到鍵盤上方', async ({
    page,
  }) => {
    const KEYBOARD = 336;
    // headless 瀏覽器沒有螢幕鍵盤：換掉 visualViewport，用 __setKeyboard(px) 模擬「看得到的範圍變矮」
    await page.addInitScript(() => {
      let covered = 0;
      const fake = new EventTarget();
      Object.defineProperties(fake, {
        height: { get: () => window.innerHeight - covered },
        width: { get: () => window.innerWidth },
        offsetTop: { get: () => 0 },
        offsetLeft: { get: () => 0 },
        pageTop: { get: () => 0 },
        pageLeft: { get: () => 0 },
        scale: { get: () => 1 },
      });
      Object.defineProperty(window, 'visualViewport', { configurable: true, get: () => fake });
      (window as unknown as { __setKeyboard: (px: number) => void }).__setKeyboard = (px) => {
        covered = px;
        fake.dispatchEvent(new Event('resize'));
      };
    });
    const setKeyboard = (px: number) =>
      page.evaluate(
        (v) => (window as unknown as { __setKeyboard: (px: number) => void }).__setKeyboard(v),
        px,
      );
    const visibleBottom = PHONE.height - KEYBOARD;

    await loginMobile(page, E2E_USERS.member, '/me');
    const t = await createTask(page.request, { title: `${P} 鍵盤` });
    expect(
      (await page.request.post(`/api/tasks/${t.id}/comments`, { data: { body: '鍵盤測試的留言' } })).ok(),
    ).toBe(true);
    const html = page.locator('html');
    await expect(html).not.toHaveAttribute('data-kb', 'open');
    await expect(bottomNav(page)).toBeVisible();

    // 新增面板：鍵盤彈出後面板底部貼在鍵盤上緣，輸入框與建立鈕都在看得到的範圍內
    const input = await openAddSheet(page);
    await setKeyboard(KEYBOARD);
    await expect(html).toHaveAttribute('data-kb', 'open');
    const sheetBox = await settledBox(addSheet(page));
    expect(Math.round(sheetBox.y + sheetBox.height)).toBe(visibleBottom);
    for (const el of [input, addSheet(page).getByRole('button', { name: '建立', exact: true })]) {
      const box = await settledBox(el);
      expect(box.y).toBeGreaterThanOrEqual(0);
      expect(box.y + box.height).toBeLessThanOrEqual(visibleBottom);
    }
    // 分頁列收起，不佔鍵盤上方的空間
    await expect(bottomNav(page)).toBeHidden();
    // 鍵盤收起：一切復原
    await page.keyboard.press('Escape');
    await setKeyboard(0);
    await expect(html).not.toHaveAttribute('data-kb', 'open');
    await expect(bottomNav(page)).toBeVisible();

    // 全螢幕詳情：在討論區打字時，輸入框在鍵盤上方
    await page.goto(`/tasks/list?q=${encodeURIComponent(t.title)}&task=${t.id}`);
    const drawer = mobileDrawer(page);
    const composer = drawer.locator('section.disc').getByRole('combobox', { name: '討論區訊息' });
    await composer.click();
    await setKeyboard(KEYBOARD);
    await expect(html).toHaveAttribute('data-kb', 'open');
    const drawerBox = await settledBox(drawer);
    expect(Math.round(drawerBox.y + drawerBox.height)).toBe(visibleBottom);
    const cBox = await settledBox(composer);
    expect(cBox.y).toBeGreaterThanOrEqual(0);
    expect(cBox.y + cBox.height).toBeLessThanOrEqual(visibleBottom);
    await setKeyboard(0);
    await page.getByTestId('drawer-back').click();
    await expect(mobileDrawer(page)).toHaveCount(0);

    // 頁面上的輸入框（篩選列的搜尋）：內容區的底部讓出鍵盤的高度，提示訊息也移到鍵盤上方
    await page.getByRole('textbox', { name: '搜尋任務' }).click();
    await setKeyboard(KEYBOARD);
    await expect(bottomNav(page)).toBeHidden();
    const mainBox = await settledBox(page.locator('main#main'));
    expect(Math.round(mainBox.y + mainBox.height)).toBe(visibleBottom);
    await setKeyboard(0);
    await expect(bottomNav(page)).toBeVisible();
  });
});

test('桌面版（1280 寬）沒有變：側欄、頂欄快速新增、清單表格、右側抽屜、月曆的未排程側欄', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  const errors = collectErrors(page);
  await loginViaUi(page, E2E_USERS.member, '/me');
  const req = page.request;
  const me = await meId(req);
  const Q = `${P} 桌面`;
  const t = await createTask(req, { title: `${Q} 甲`, assigneeId: me });
  expect((await req.post(`/api/tasks/${t.id}/comments`, { data: { body: '桌面版的一則留言' } })).ok()).toBe(
    true,
  );

  // 外殼：側欄在、沒有底部分頁列，頂欄有搜尋鈕、快速新增、復原鈕
  await expect(mainNav(page)).toBeVisible();
  await expect(bottomNav(page)).toHaveCount(0);
  await expect(page.getByTestId('add-sheet')).toHaveCount(0);
  const header = page.locator('header.header');
  await expect(header.getByRole('button', { name: '搜尋或跳到…' })).toBeVisible();
  await expect(header.getByRole('textbox', { name: '快速新增任務' })).toBeVisible();
  await expect(header.getByRole('group', { name: '復原與重做' }).getByRole('button')).toHaveCount(2);

  // 清單是表格，不是卡片；頁籤列右側的控制項直接排開，沒有「⋯」
  await page.goto(`/tasks/list?q=${encodeURIComponent(Q)}`);
  await expect(page.getByRole('grid')).toBeVisible();
  await expect(page.getByTestId('list-cards')).toHaveCount(0);
  await expect(page.getByTestId('view-tabs-more')).toHaveCount(0);
  await expect(page.getByRole('button', { name: '分組' })).toBeVisible();
  await expect(page.getByRole('button', { name: '欄位', exact: true })).toBeVisible();
  await expect(page.locator('.view-tab > svg').first()).toBeVisible();

  // 任務詳情：右側 480px 的抽屜、✕ 關閉、狀態是下拉徽章
  await page.goto(`/tasks/list?q=${encodeURIComponent(Q)}&task=${t.id}`);
  const drawer = page.locator('aside.task-drawer:not([data-leaving])');
  await expect(drawer.getByRole('button', { name: '關閉任務詳情' })).toBeVisible();
  await expect(page.getByTestId('drawer-back')).toHaveCount(0);
  await expect(drawer.getByTestId('drawer-status-seg')).toHaveCount(0);
  await expect(drawer.getByRole('button', { name: /^狀態：/ })).toBeVisible();
  await expect
    .poll(async () => {
      const box = (await drawer.boundingBox())!;
      return [Math.round(box.x), Math.round(box.y), Math.round(box.width)];
    })
    .toEqual([800, 52, 480]);
  // 討論區：只有一則留言時比上限（800 高 → 336px）矮，留言區不留一大片空白
  const disc = drawer.locator('section.disc');
  await expect(disc.getByText('桌面版的一則留言')).toBeVisible();
  const discHeight = (await disc.boundingBox())!.height;
  expect(discHeight).toBeLessThan(336 - 80);
  expect(discHeight).toBeGreaterThan(120);
  await drawer.getByRole('button', { name: '關閉任務詳情' }).click();
  await expect(drawer).toHaveCount(0);

  // 月曆：未排程是右側欄、預設展開；沒有手機的提醒條
  await page.goto(`/tasks/calendar?q=${encodeURIComponent(Q)}`);
  await expect(page.getByRole('complementary', { name: '未排程任務' })).toBeVisible();
  await expect(page.getByTestId(`tc-unscheduled-${t.id}`)).toBeVisible();
  await expect(page.getByTestId('tc-remind')).toHaveCount(0);

  // 768 寬（平板）仍是桌面外殼：收合的側欄，沒有底部分頁列
  await page.setViewportSize({ width: 768, height: 900 });
  await expect(mainNav(page)).toBeVisible();
  await expect(bottomNav(page)).toHaveCount(0);
  // 拉窄到 767：換成手機外殼；拉回來再換回去（同一頁不用重新整理）
  await page.setViewportSize({ width: 767, height: 900 });
  await expect(bottomNav(page)).toBeVisible();
  await expect(mainNav(page)).toHaveCount(0);
  await expect(page.getByTestId('tc-remind')).toBeVisible();
  await page.setViewportSize({ width: 1280, height: 800 });
  await expect(bottomNav(page)).toHaveCount(0);
  await expect(mainNav(page)).toBeVisible();

  expect(errors.filter((e) => !/status of 401/.test(e))).toEqual([]);
});
