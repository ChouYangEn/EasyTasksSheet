import { expect, test, type Browser, type Page } from '@playwright/test';
import { E2E_USERS, loginViaUi, mainNav, type E2EUser } from '../helpers/e2e.ts';
import { useDataHygiene } from '../helpers/hygiene.ts';
import { bottomNav, bottomTab, moreDrawer, openMore } from '../helpers/mobile.ts';

useDataHygiene();

// 介面大更新方向 B 第 5 期（docs/design/ui-b-p5.md）：側欄分組、預設首頁、團隊近況兩頁籤、舊網址轉址、
// 延遲鏈改由甘特圖進入、「可以接新任務」的位置與加入未滿 7 天的規則、通知頁。
test.describe.configure({ mode: 'serial' });

const stamp = Date.now();
const json = { 'Content-Type': 'application/json' };

async function openAs(browser: Browser, user: E2EUser, path = '/', width = 1280) {
  const context = await browser.newContext({ viewport: { width, height: 800 } });
  const page = await context.newPage();
  await loginViaUi(page, user, path);
  return page;
}

/** 側欄某一區（我的 / 團隊 / 工具 / 管理）裡的連結文字 */
const sectionLinks = (page: Page, name: string) =>
  mainNav(page).getByRole('group', { name, exact: true }).getByRole('link');

async function userId(page: Page, username: string): Promise<number> {
  const list = (await (await page.request.get('/api/users')).json()) as { id: number; username: string }[];
  return list.find((u) => u.username === username)!.id;
}

async function logout(page: Page) {
  await page.getByRole('button', { name: /使用者選單/ }).click();
  await page.getByRole('menuitem', { name: '登出' }).click();
  await expect(page).toHaveURL(/\/login$/);
}

test('側欄分三組；管理區依角色顯示、預設收起', async ({ browser }) => {
  // 一般成員：我的 / 團隊 / 工具，沒有管理區
  const member = await openAs(browser, E2E_USERS.member);
  await expect(sectionLinks(member, '我的')).toHaveText(['我的工作', /^通知/]);
  await expect(sectionLinks(member, '團隊')).toHaveText([
    '任務',
    '清單',
    '看板',
    '月曆',
    '甘特圖',
    '團隊近況',
    '回報箱',
  ]);
  await expect(sectionLinks(member, '工具')).toHaveText(['工程追蹤', '自動化']);
  await expect(mainNav(member).getByRole('button', { name: '管理', exact: true })).toHaveCount(0);
  // 「任務」底下那一行在任何頁面都能直接點；點「任務」留在目前的檢視
  await mainNav(member).getByRole('link', { name: '看板', exact: true }).click();
  await expect(member).toHaveURL(/\/tasks\/kanban$/);
  await mainNav(member).getByRole('link', { name: '月曆', exact: true }).click();
  await expect(member).toHaveURL(/\/tasks\/calendar$/);
  await expect(mainNav(member).getByRole('link', { name: '月曆', exact: true })).toHaveAttribute(
    'aria-current',
    'page',
  );
  await mainNav(member).getByRole('link', { name: '任務', exact: true }).click();
  await expect(member).toHaveURL(/\/tasks\/calendar$/);
  // 離開任務區再點「任務」：回到上次使用的檢視
  await mainNav(member).getByRole('link', { name: '回報箱' }).click();
  await expect(member).toHaveURL(/\/feedback$/);
  await mainNav(member).getByRole('link', { name: '任務', exact: true }).click();
  await expect(member).toHaveURL(/\/tasks\/calendar$/);
  // 改名 / 搬家後不該再出現的舊項目
  for (const old of ['總覽', '個人清單', '團隊排程', '延遲鏈'])
    await expect(mainNav(member).getByRole('link', { name: old, exact: true })).toHaveCount(0);
  await member.context().close();

  // 管理者：多一個「管理」區，預設收起；展開後是自己有權限的項目，重新整理後記得展開
  const manager = await openAs(browser, E2E_USERS.manager);
  const toggle = mainNav(manager).getByRole('button', { name: '管理', exact: true });
  await expect(toggle).toHaveAttribute('aria-expanded', 'false');
  await expect(mainNav(manager).getByRole('link', { name: '成員管理' })).toHaveCount(0);
  await toggle.click();
  await expect(toggle).toHaveAttribute('aria-expanded', 'true');
  await expect(sectionLinks(manager, '管理')).toHaveText(['成員管理', '資料管理', '資料同步', '稽核紀錄']);
  await manager.reload();
  await expect(sectionLinks(manager, '管理')).toHaveText(['成員管理', '資料管理', '資料同步', '稽核紀錄']);
  // 收起來也會記住
  await toggle.click();
  await expect(mainNav(manager).getByRole('link', { name: '成員管理' })).toHaveCount(0);
  await manager.reload();
  await expect(toggle).toHaveAttribute('aria-expanded', 'false');
  await manager.context().close();

  // 超級管理員：直接開管理頁時管理區自動展開，六個項目都在
  const root = await openAs(browser, E2E_USERS.admin, '/admin/audit');
  await expect(sectionLinks(root, '管理')).toHaveText([
    '成員管理',
    '資料管理',
    '資料同步',
    '稽核紀錄',
    '權限設定',
    '通知與串聯',
  ]);
  await expect(mainNav(root).getByRole('link', { name: '稽核紀錄' })).toHaveAttribute('aria-current', 'page');
  await root.context().close();
});

test('側欄收成圖示（1100 寬）與手機的底部分頁列＋「更多」選單（390 寬）都能用', async ({ browser }) => {
  // 1100：側欄只剩圖示，管理區是一個圖示，點一下浮出項目
  const mid = await openAs(browser, E2E_USERS.manager, '/me', 1100);
  await expect(mid.locator('.sidebar')).toHaveAttribute('data-collapsed', 'true');
  const adminIcon = mainNav(mid).getByRole('button', { name: '管理', exact: true });
  await adminIcon.click();
  await expect(adminIcon).toHaveAttribute('aria-expanded', 'true');
  await mainNav(mid).getByRole('group', { name: '管理' }).getByRole('link', { name: '稽核紀錄' }).click();
  await expect(mid).toHaveURL(/\/admin\/audit$/);
  await mid.context().close();

  // 390（第 4 期，docs/design/ui-b-p4.md）：沒有側欄與漢堡選單，改成底部分頁列；
  // 我的工作、通知、任務在分頁列上，其餘的頁面在「更多」選單裡（同一份導覽清單、同樣依權限顯示），
  // 點一項會換頁並收起選單。
  // （loginViaUi 以側欄出現判斷登入完成，所以先用桌面寬度登入再縮成手機寬度）
  const phone = await openAs(browser, E2E_USERS.manager, '/me');
  await phone.setViewportSize({ width: 390, height: 800 });
  await expect(mainNav(phone)).toHaveCount(0);
  await expect(phone.getByRole('button', { name: '開啟導覽選單' })).toHaveCount(0);
  await expect(bottomNav(phone).getByRole('link')).toHaveText(['我的', '任務', /^通知/]);
  await expect(bottomTab(phone, '我的')).toHaveAttribute('aria-current', 'page');
  const more = await openMore(phone);
  const moreLinks = (name: string) => more.getByRole('group', { name, exact: true }).getByRole('link');
  await expect(moreLinks('團隊')).toHaveText(['團隊近況', '回報箱']);
  await expect(moreLinks('工具')).toHaveText(['工程追蹤', '自動化']);
  // 管理區預設收起，展開後看得到管理者有權限的項目
  const adminToggle = more.getByRole('button', { name: '管理', exact: true });
  if ((await adminToggle.getAttribute('aria-expanded')) !== 'true') await adminToggle.click();
  await expect(more.getByRole('link', { name: '成員管理' })).toBeVisible();
  await more.getByRole('link', { name: '團隊近況' }).click();
  await expect(phone).toHaveURL(/\/team$/);
  await expect(moreDrawer(phone)).toHaveCount(0);
  await expect(phone.getByRole('navigation', { name: '團隊近況' })).toBeVisible();
  const overflow = await phone.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow).toBeLessThanOrEqual(0);
  await phone.context().close();
});

test('登入後與「/」都落在我的工作；管理者可以把首頁改成團隊近況', async ({ browser }) => {
  // 一般成員：登入落在我的工作，設定頁沒有首頁選項
  const member = await openAs(browser, E2E_USERS.member);
  await expect(member).toHaveURL(/\/me$/);
  await expect(member.getByRole('heading', { level: 1 })).toHaveText('我的工作');
  await expect(mainNav(member).getByRole('link', { name: '我的工作' })).toHaveAttribute(
    'aria-current',
    'page',
  );
  await member.goto('/');
  await expect(member).toHaveURL(/\/me$/);
  await member.goto('/settings');
  await expect(member.getByRole('heading', { name: '個人資料' })).toBeVisible();
  await expect(member.getByRole('heading', { name: '登入後的首頁' })).toHaveCount(0);
  // 就算 localStorage 被放了值，一般成員的首頁仍是我的工作
  const memberId = await userId(member, E2E_USERS.member.username);
  await member.evaluate((id) => localStorage.setItem(`ts.home.${id}`, 'team'), memberId);
  await member.goto('/');
  await expect(member).toHaveURL(/\/me$/);
  await member.context().close();

  // 管理者：預設也是我的工作
  const manager = await openAs(browser, E2E_USERS.manager);
  await expect(manager).toHaveURL(/\/me$/);
  // 團隊近況上有「設為我的首頁」→ 個人設定的首頁卡片
  await manager.goto('/team');
  await manager.getByRole('link', { name: '設為我的首頁' }).click();
  await expect(manager).toHaveURL(/\/settings#home$/);
  const group = manager.getByRole('radiogroup', { name: '登入後的首頁' });
  await expect(group.getByRole('radio', { name: /我的工作/ })).toBeChecked();
  await group.getByRole('radio', { name: /團隊近況/ }).check();
  await expect(manager.getByText('首頁已改成「團隊近況」')).toBeVisible();
  // 立刻生效：「/」到團隊近況；已設成首頁後不再顯示「設為我的首頁」
  await manager.goto('/');
  await expect(manager).toHaveURL(/\/team$/);
  await expect(manager.getByRole('heading', { level: 1 })).toHaveText('團隊近況');
  await expect(manager.getByRole('link', { name: '設為我的首頁' })).toHaveCount(0);
  // 404 的「回到首頁」也跟著走
  await manager.goto('/no-such-page');
  await manager.getByRole('button', { name: '回到首頁' }).click();
  await expect(manager).toHaveURL(/\/team$/);
  // 登出再登入：落在團隊近況（同一個瀏覽器記得）
  await logout(manager);
  await manager.getByLabel('帳號').fill(E2E_USERS.manager.username);
  await manager.getByLabel('密碼', { exact: true }).fill(E2E_USERS.manager.password);
  await manager.getByRole('button', { name: '登入' }).click();
  await expect(manager).toHaveURL(/\/team$/);
  // 指定了要去的頁面時不受首頁設定影響
  await manager.goto('/tasks/kanban');
  await expect(manager).toHaveURL(/\/tasks\/kanban$/);
  // 改回我的工作
  await manager.goto('/settings');
  await manager
    .getByRole('radiogroup', { name: '登入後的首頁' })
    .getByRole('radio', { name: /我的工作/ })
    .check();
  await expect(manager.getByText('首頁已改成「我的工作」')).toBeVisible();
  await manager.goto('/');
  await expect(manager).toHaveURL(/\/me$/);
  await manager.context().close();
});

test('團隊近況：兩個頁籤可切換、網址可分享；舊網址轉到對應頁籤', async ({ browser }) => {
  const page = await openAs(browser, E2E_USERS.manager, '/team');
  const tabs = page.getByRole('navigation', { name: '團隊近況' });
  await expect(tabs.getByRole('link')).toHaveText(['總覽', '團隊排程']);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('團隊近況');
  // 總覽頁籤：原本總覽的內容
  await expect(tabs.getByRole('link', { name: '總覽' })).toHaveAttribute('aria-current', 'page');
  await expect(page.getByTestId('stat-overdue')).toBeVisible();
  await expect(page.getByRole('heading', { name: '甘特圖進度' })).toBeVisible();
  // 切到團隊排程：原本 /insights 的內容
  await tabs.getByRole('link', { name: '團隊排程' }).click();
  await expect(page).toHaveURL(/\/team\/schedule$/);
  await expect(tabs.getByRole('link', { name: '團隊排程' })).toHaveAttribute('aria-current', 'page');
  await expect(tabs.getByRole('link', { name: '總覽' })).not.toHaveAttribute('aria-current', 'page');
  await expect(page.getByText('需要處理的任務與每個人接下來幾週大概的量。')).toBeVisible();
  await expect(page.getByTestId('stat-overdue')).toHaveCount(0);
  // 側欄在兩個頁籤都標示「團隊近況」
  await expect(mainNav(page).getByRole('link', { name: '團隊近況' })).toHaveAttribute('aria-current', 'page');
  // 切回總覽
  await tabs.getByRole('link', { name: '總覽' }).click();
  await expect(page).toHaveURL(/\/team$/);
  await expect(page.getByTestId('stat-overdue')).toBeVisible();
  await page.context().close();

  // 分享連結：沒登入的人打開 /team/schedule，登入後直接到那個頁籤
  const ctx = await browser.newContext();
  const shared = await ctx.newPage();
  await shared.goto('/team/schedule');
  await expect(shared).toHaveURL(/\/login\?next=%2Fteam%2Fschedule$/);
  await shared.getByLabel('帳號').fill(E2E_USERS.member.username);
  await shared.getByLabel('密碼', { exact: true }).fill(E2E_USERS.member.password);
  await shared.getByRole('button', { name: '登入' }).click();
  await expect(shared).toHaveURL(/\/team\/schedule$/);
  await expect(
    shared.getByRole('navigation', { name: '團隊近況' }).getByRole('link', { name: '團隊排程' }),
  ).toHaveAttribute('aria-current', 'page');

  // 舊網址：/insights → 團隊排程頁籤（query 保留）；/overview → 總覽頁籤；延遲鏈與任務區網址不變
  await shared.goto('/insights?from=old');
  await expect(shared).toHaveURL(/\/team\/schedule\?from=old$/);
  await shared.goto('/overview');
  await expect(shared).toHaveURL(/\/team$/);
  await shared.goto('/tasks/delay-link');
  await expect(shared).toHaveURL(/\/tasks\/delay-link$/);
  await expect(shared.getByRole('heading', { level: 1 })).toHaveText('任務');
  // 舊的首頁連結帶著 ?task=：轉到首頁時保留，任務照樣打開
  const task = (await (
    await shared.request.post('/api/tasks', { headers: json, data: { title: `導覽轉址-${stamp}` } })
  ).json()) as { id: number };
  await shared.goto(`/?task=${task.id}`);
  await expect(shared).toHaveURL(new RegExp(`/me\\?task=${task.id}$`));
  await expect(shared.locator('aside.task-drawer')).toBeVisible();
  // 回上一頁不會卡在轉址（replace）
  await shared.goto('/feedback');
  await shared.goto('/insights');
  await expect(shared).toHaveURL(/\/team\/schedule$/);
  await shared.goBack();
  await expect(shared).toHaveURL(/\/feedback$/);
  await ctx.close();
});

test('延遲鏈：不在頂層檢視頁籤，從甘特圖頁的入口進去；原網址可直接進入', async ({ browser }) => {
  const q = `延遲鏈入口-${stamp}`;
  const page = await openAs(browser, E2E_USERS.member, `/tasks/gantt?q=${encodeURIComponent(q)}`);
  const tabs = page.getByRole('navigation', { name: '任務檢視' });
  // 頂層檢視四個，順序與側欄一致，沒有延遲鏈
  await expect(tabs.getByRole('link')).toHaveText(['清單', '看板', '月曆', '甘特圖']);
  // 甘特圖頁右上的入口：帶著目前的篩選過去
  await page.getByTestId('gantt-delay-link').click();
  await expect(page).toHaveURL(new RegExp(`/tasks/delay-link\\?q=${encodeURIComponent(q)}$`));
  await expect(page.getByRole('checkbox', { name: '顯示已完成的前置任務' })).toBeVisible();
  // 在延遲鏈頁：頁籤列多一段「延遲鏈」，側欄仍標在甘特圖底下
  await expect(tabs.getByRole('link')).toHaveText(['清單', '看板', '月曆', '甘特圖', '延遲鏈']);
  await expect(tabs.getByRole('link', { name: '延遲鏈' })).toHaveAttribute('aria-current', 'page');
  await expect(mainNav(page).getByRole('link', { name: '甘特圖', exact: true })).toHaveAttribute(
    'aria-current',
    'true',
  );
  // 回甘特圖：篩選還在
  await tabs.getByRole('link', { name: '甘特圖' }).click();
  await expect(page).toHaveURL(new RegExp(`/tasks/gantt\\?q=${encodeURIComponent(q)}$`));
  await expect(tabs.getByRole('link')).toHaveText(['清單', '看板', '月曆', '甘特圖']);
  // 直接開網址仍可進入；之後點側欄「任務」回到上次的頂層檢視（甘特圖），不會停在延遲鏈
  await page.goto('/tasks/delay-link');
  await expect(page.getByRole('checkbox', { name: '顯示已完成的前置任務' })).toBeVisible();
  await mainNav(page).getByRole('link', { name: '任務', exact: true }).click();
  await expect(page).toHaveURL(/\/tasks\/gantt$/);
  await page.context().close();
});

test('可以接新任務：中性標示、排在進行中之後；加入未滿 7 天的成員不列', async ({ browser }) => {
  const admin = await openAs(browser, E2E_USERS.admin, '/team');
  const req = admin.request;
  const memberId = await userId(admin, E2E_USERS.member.username);
  const managerId = await userId(admin, E2E_USERS.manager.username);
  // 現建一位成員（加入 0 天）；固定帳號在 e2e_setup 是 14 天前加入
  const username = `p5new${stamp}`;
  const name = `剛來的人 ${stamp}`;
  const created = await req.post('/api/admin/users', {
    headers: json,
    data: { username, displayName: name },
  });
  expect(created.status()).toBe(201);
  const newId = ((await created.json()) as { user: { id: number } }).user.id;
  try {
    // manager 有一筆進行中（逾期），member 與新成員都沒有進行中的任務
    const t = await req.post('/api/tasks', {
      headers: json,
      data: { title: `近況進行中-${stamp}`, statusId: 2, assigneeId: managerId, dueDate: '2026-01-01' },
    });
    expect(t.status()).toBe(201);

    // API：成員帶建立時間，idle 的定義不變
    const overview = (await (await req.get('/api/overview')).json()) as {
      members: { user: { id: number; createdAt: number }; idle: boolean }[];
    };
    const byId = new Map(overview.members.map((m) => [m.user.id, m]));
    expect(byId.get(newId)!.idle).toBe(true);
    expect(Date.now() - byId.get(newId)!.user.createdAt).toBeLessThan(60 * 60_000);
    expect(Date.now() - byId.get(memberId)!.user.createdAt).toBeGreaterThan(7 * 86_400_000);

    await admin.reload();
    const available = admin.locator('#overview-available');
    const memberCard = admin.getByTestId(`member-card-${memberId}`);
    const managerCard = admin.getByTestId(`member-card-${managerId}`);
    const newCard = admin.getByTestId(`member-card-${newId}`);

    // 加入滿 7 天、沒有進行中任務 → 「可以接新任務」，中性色（不是琥珀色警示）
    await expect(available.getByRole('heading', { name: /可以接新任務/ })).toBeVisible();
    await expect(available.getByTestId(`member-card-${memberId}`)).toBeVisible();
    await expect(memberCard).toHaveAttribute('data-state', 'available');
    const badge = memberCard.getByText('可以接新任務', { exact: true });
    await expect(badge).toBeVisible();
    const colors = await admin.evaluate(() => {
      const root = getComputedStyle(document.documentElement);
      const probe = document.createElement('span');
      document.body.append(probe);
      const resolve = (v: string) => {
        probe.style.backgroundColor = root.getPropertyValue(v);
        return getComputedStyle(probe).backgroundColor;
      };
      const out = { warning: resolve('--color-warning-soft'), neutral: resolve('--color-surface-active') };
      probe.remove();
      return out;
    });
    const badgeBg = await badge.evaluate((el) => getComputedStyle(el).backgroundColor);
    expect(badgeBg).toBe(colors.neutral);
    expect(badgeBg).not.toBe(colors.warning);
    await expect(admin.getByText('目前無任務')).toHaveCount(0);

    // 加入未滿 7 天 → 不在「可以接新任務」，另外列在「剛加入」
    await expect(available.getByTestId(`member-card-${newId}`)).toHaveCount(0);
    await expect(newCard).toHaveAttribute('data-state', 'new');
    await expect(newCard.getByText('剛加入', { exact: true })).toBeVisible();
    await expect(newCard.getByText('可以接新任務')).toHaveCount(0);
    await expect(admin.getByText('加入未滿 7 天，先熟悉環境，不列在「可以接新任務」。')).toBeVisible();

    // 順序：進行中 → 可以接新任務 → 剛加入
    await expect(managerCard).toHaveAttribute('data-state', 'busy');
    const order = await admin
      .locator('[data-testid^="member-card-"]')
      .evaluateAll((els) => els.map((e) => e.getAttribute('data-testid')));
    const at = (id: number) => order.indexOf(`member-card-${id}`);
    expect(at(managerId)).toBeLessThan(at(memberId));
    expect(at(memberId)).toBeLessThan(at(newId));

    // 統計列：逾期在前，「可以接新任務」不排第一格；人數 = 該區卡片數（不含剛加入的人）
    const stats = await admin
      .locator('.ov-stats > [data-testid]')
      .evaluateAll((els) => els.map((e) => e.getAttribute('data-testid')));
    expect(stats.indexOf('stat-overdue')).toBe(0);
    expect(stats.indexOf('stat-available')).toBeGreaterThan(stats.indexOf('stat-overdue'));
    const stat = admin.getByTestId('stat-available');
    const cardCount = await available.locator('[data-testid^="member-card-"]').count();
    await expect(stat).toContainText('可以接新任務');
    await expect(stat).toContainText(`${cardCount} 人`);
    const statBg = await stat.evaluate((el) => getComputedStyle(el).backgroundColor);
    expect(statBg).not.toBe(colors.warning);
    // 點統計格捲到該區
    await stat.click();
    await expect(available).toBeFocused();

    // 新成員一旦有進行中的任務，就和其他人一樣列在「進行中」
    const mine = await req.post('/api/tasks', {
      headers: json,
      data: { title: `近況新成員-${stamp}`, statusId: 2, assigneeId: newId },
    });
    expect(mine.status()).toBe(201);
    await admin.reload();
    await expect(newCard).toHaveAttribute('data-state', 'busy');
    await expect(newCard.getByText('剛加入')).toHaveCount(0);
  } finally {
    // 還原：停用測試帳號（停用者不出現在總覽）
    await req.patch(`/api/admin/users/${newId}`, { headers: json, data: { isActive: false } });
    await admin.context().close();
  }
});

test('通知頁：側欄有未讀數，內容與鈴鐺同一份，點一則開任務並標為已讀', async ({ browser }) => {
  const P = `導覽通知-${stamp}`;
  const mem = await openAs(browser, E2E_USERS.member, '/me');
  expect((await mem.request.post('/api/inbox/read', { data: { all: true } })).ok()).toBeTruthy();
  const navBadge = mem.getByTestId('nav-badge-inbox');
  await expect(navBadge).toHaveCount(0, { timeout: 8_000 });
  await expect(mainNav(mem).getByRole('link', { name: '通知', exact: true })).toBeVisible();

  // 管理者指派一筆任務給成員 → 側欄「通知」出現未讀數（與鈴鐺一致）
  const mgr = await openAs(browser, E2E_USERS.manager, '/me');
  const memberId = await userId(mgr, E2E_USERS.member.username);
  const res = await mgr.request.post('/api/tasks', {
    headers: json,
    data: { title: `${P} 指派`, assigneeId: memberId },
  });
  expect(res.status()).toBe(201);
  const task = (await res.json()) as { id: number; title: string };
  await expect(navBadge).toHaveText('1', { timeout: 8_000 });
  await expect(mem.getByTestId('inbox-badge')).toHaveText('1');
  const link = mainNav(mem).getByRole('link', { name: '通知（1 則未讀）' });
  await link.click();
  await expect(mem).toHaveURL(/\/inbox$/);
  await expect(mem.getByRole('heading', { level: 1 })).toHaveText('通知');
  await expect(mainNav(mem).getByRole('link', { name: /^通知/ })).toHaveAttribute('aria-current', 'page');

  // 整頁版：同一則通知；點一則打開任務並標為已讀
  const region = mem.getByRole('region', { name: '通知中心' });
  const item = region.getByRole('button', { name: new RegExp(task.title) });
  await expect(item).toBeVisible();
  await item.click();
  await expect(mem).toHaveURL(new RegExp(`/inbox\\?task=${task.id}$`));
  await expect(mem.locator('.task-drawer h2')).toContainText(task.title);
  await expect(navBadge).toHaveCount(0, { timeout: 8_000 });
  await mem.keyboard.press('Escape');
  await expect(mem).toHaveURL(/\/inbox$/);
  // 通知留在清單裡（已讀），「通知設定」連到個人設定
  await expect(region.getByRole('button', { name: new RegExp(task.title) })).toBeVisible();
  await region.getByRole('button', { name: '通知設定' }).click();
  await expect(mem).toHaveURL(/\/settings#notifications$/);
  await mgr.context().close();
  await mem.context().close();
});

test('命令面板（Ctrl+K）找得到新的導覽項目：我的工作、通知、團隊近況、延遲鏈', async ({ browser }) => {
  const page = await openAs(browser, E2E_USERS.member, '/feedback');
  const palette = page.getByRole('dialog', { name: '搜尋或跳到' });
  const selected = palette.locator('[role="option"][aria-selected="true"]');
  const open = async () => {
    await page.locator('#main').click({ position: { x: 5, y: 300 } });
    await page.keyboard.press('Control+k');
    await expect(palette).toBeVisible();
  };

  // 空輸入：「前往」清單跟著側欄更新，舊名稱不再出現
  await open();
  for (const name of [
    /^前往 我的工作/,
    /^前往 通知/,
    /^前往 團隊近況/,
    /^前往 任務 › 月曆/,
    /^前往 甘特圖 › 延遲鏈/,
  ])
    await expect(palette.getByRole('option', { name })).toHaveCount(1);
  for (const old of [/^前往 總覽/, /^前往 個人清單/, /^前往 團隊排程/, /^前往 任務 › 延遲鏈/])
    await expect(palette.getByRole('option', { name: old })).toHaveCount(0);
  await page.keyboard.press('Escape');

  const jump = async (text: string, name: RegExp, url: RegExp) => {
    await open();
    await page.keyboard.type(text);
    await expect(selected).toHaveAccessibleName(name);
    await page.keyboard.press('Enter');
    await expect(palette).toBeHidden();
    await expect(page).toHaveURL(url);
  };
  await jump('團隊近況', /^前往 團隊近況/, /\/team$/);
  await jump('通知', /^前往 通知/, /\/inbox$/);
  await jump('我的工作', /^前往 我的工作/, /\/me$/);
  await jump('延遲鏈', /^前往 甘特圖 › 延遲鏈/, /\/tasks\/delay-link$/);
  // G O 到團隊近況（原本到總覽）
  await page.locator('#main').click({ position: { x: 5, y: 300 } });
  await page.keyboard.press('g');
  await page.keyboard.press('o');
  await expect(page).toHaveURL(/\/team$/);
  await page.context().close();
});
