import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test, type Browser, type Page } from '@playwright/test';
import { E2E_USERS, loginViaUi, type E2EUser } from '../helpers/e2e.ts';
import { useDataHygiene } from '../helpers/hygiene.ts';

useDataHygiene();

// 站內通知中心（docs/design/notifications.md §15）：A 指派 / @ B → B 的鈴鐺即時出現未讀 → 點開跳到任務、未讀歸零
test.describe.configure({ mode: 'serial' });

type ApiTask = { id: number; title: string };

/** 設定 SHOTS_DIR=<資料夾> 時輸出截圖（人工檢查版面用） */
const SHOTS = process.env.SHOTS_DIR;
async function shot(page: Page, name: string) {
  if (!SHOTS) return;
  mkdirSync(SHOTS, { recursive: true });
  await page.waitForTimeout(250);
  await page.screenshot({ path: join(SHOTS, `inbox-${name}.png`) });
}

const SYNC = { timeout: 8_000 };

async function openAs(browser: Browser, user: E2EUser, path: string, width = 1280) {
  const context = await browser.newContext({ viewport: { width, height: 800 } });
  const page = await context.newPage();
  await loginViaUi(page, user, path);
  return page;
}

async function userId(page: Page, username: string): Promise<number> {
  const list = (await (await page.request.get('/api/users')).json()) as { id: number; username: string }[];
  return list.find((u) => u.username === username)!.id;
}

const bell = (page: Page) => page.getByRole('button', { name: /^通知（/ });
const badge = (page: Page) => page.getByTestId('inbox-badge');
const panel = (page: Page) => page.getByRole('dialog', { name: '通知' });

test('指派與 @提及：鈴鐺即時出現未讀 → 點開跳到任務並歸零', async ({ browser }) => {
  test.setTimeout(120_000);
  const P = `INBOX-${Date.now()}`;
  const mem = await openAs(browser, E2E_USERS.member, '/');
  // 先清掉之前其他 spec 留下的未讀
  expect((await mem.request.post('/api/inbox/read', { data: { all: true } })).ok()).toBeTruthy();
  await expect(badge(mem)).toHaveCount(0, SYNC);
  await expect(bell(mem)).toHaveAccessibleName('通知（沒有未讀）');

  // 空的面板
  await bell(mem).click();
  await expect(panel(mem)).toBeVisible();
  await panel(mem).getByRole('radio', { name: /未讀/ }).click();
  await expect(panel(mem).getByText('沒有未讀的通知')).toBeVisible();
  await panel(mem).getByRole('radio', { name: '全部' }).click();
  await mem.keyboard.press('Escape');
  await expect(panel(mem)).toHaveCount(0);

  // A（管理者）建立任務並指派給 B（成員）
  const mgr = await openAs(browser, E2E_USERS.manager, `/tasks/list?q=${P}`);
  const memberId = await userId(mgr, E2E_USERS.member.username);
  const res = await mgr.request.post('/api/tasks', {
    data: { title: `${P} 整理實驗數據`, assigneeId: memberId },
  });
  expect(res.ok(), await res.text()).toBeTruthy();
  const task = (await res.json()) as ApiTask;

  // B 不用重新整理：鈴鐺即時出現未讀 1
  await expect(badge(mem)).toHaveText('1', SYNC);
  await expect(bell(mem)).toHaveAccessibleName('通知（1 則未讀）');
  await bell(mem).click();
  const item = panel(mem).getByRole('button', { name: new RegExp(task.title) });
  await expect(item).toContainText('管理者 建立了這個任務並指派給你');
  await expect(item).toHaveAttribute('data-unread', 'true');
  await shot(mem, '1280-panel');
  await item.click();
  // 跳到任務抽屜、面板關閉、未讀歸零
  await expect(mem).toHaveURL(new RegExp(`[?&]task=${task.id}`));
  await expect(mem.locator('.task-drawer h2')).toContainText(task.title);
  await expect(panel(mem)).toHaveCount(0);
  await expect(badge(mem)).toHaveCount(0, SYNC);

  // B 關掉抽屜、回到首頁；A 在留言中 @ B
  await mem.goto('/');
  const c = await mgr.request.post(`/api/tasks/${task.id}/comments`, {
    data: { body: `@${E2E_USERS.member.username} 請看一下數據` },
  });
  expect(c.ok(), await c.text()).toBeTruthy();
  await expect(badge(mem)).toHaveText('1', SYNC);
  await bell(mem).click();
  const mention = panel(mem).getByRole('button', { name: /在留言中提到你/ });
  await expect(mention).toContainText(task.title);
  await expect(mention).toContainText('請看一下數據');
  // 已讀的指派通知仍在清單（未讀篩選時不出現）
  await expect(panel(mem).getByRole('button', { name: /建立了這個任務並指派給你/ })).toBeVisible();
  await panel(mem).getByRole('radio', { name: /未讀/ }).click();
  await expect(panel(mem).getByRole('button', { name: /建立了這個任務並指派給你/ })).toHaveCount(0);
  await mention.click();
  await expect(mem).toHaveURL(new RegExp(`[?&]task=${task.id}`));
  await expect(badge(mem)).toHaveCount(0, SYNC);

  // 再兩則：「全部標為已讀」一次清掉
  for (const t of ['二', '三']) {
    const r = await mgr.request.post('/api/tasks', {
      data: { title: `${P} 任務${t}`, assigneeId: memberId },
    });
    expect(r.ok()).toBeTruthy();
  }
  await expect(badge(mem)).toHaveText('2', SYNC);
  await bell(mem).click();
  await panel(mem).getByRole('button', { name: '全部標為已讀' }).click();
  await expect(badge(mem)).toHaveCount(0, SYNC);
  await expect(panel(mem).locator('.ib-item[data-unread]')).toHaveCount(0);
  await mem.keyboard.press('Escape');

  // 動作者本人不會收到自己的通知
  const own = (await (await mgr.request.get('/api/inbox?limit=100')).json()) as {
    items: { taskId: number }[];
  };
  expect(own.items.filter((i) => i.taskId === task.id)).toHaveLength(0);

  await mgr.context().close();
  await mem.context().close();
});

test('個人設定：每類事件分別選站內 / Email，手機寬度也不會橫向捲動', async ({ browser }) => {
  const mem = await openAs(browser, E2E_USERS.member, '/settings');
  const card = mem.locator('section#notifications');
  await expect(card.getByRole('heading', { name: '通知方式' })).toBeVisible();
  const inboxBox = card.getByRole('checkbox', { name: '我建立或負責的任務被改成完成：站內通知' });
  await expect(inboxBox).not.toBeChecked(); // 完成類預設關
  await expect(card.getByRole('checkbox', { name: '有人把任務指派給我：站內通知' })).toBeChecked();
  await inboxBox.check();
  await card.getByRole('button', { name: '儲存通知設定' }).click();
  await expect(mem.getByRole('region', { name: '通知' }).getByText('通知設定已儲存')).toBeVisible();
  const prefs = (await (await mem.request.get('/api/notifications/prefs')).json()) as {
    inboxEvents: Record<string, boolean>;
  };
  expect(prefs.inboxEvents.completed).toBe(true);
  // 還原
  await mem.request.patch('/api/notifications/prefs', { data: { inboxEvents: { completed: false } } });
  // 桌面通知：測試瀏覽器是 http://localhost（安全連線）→ 顯示開關
  await expect(card.getByRole('group', { name: '桌面通知' })).toBeVisible();
  await shot(mem, '1280-settings');

  await mem.setViewportSize({ width: 375, height: 800 });
  await mem.reload();
  await expect(card.getByRole('heading', { name: '通知方式' })).toBeVisible();
  const overflow = await mem.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(overflow).toBeLessThanOrEqual(0);
  // 頂欄多了鈴鐺，使用者選單仍完整在畫面內
  for (const el of [bell(mem), mem.getByRole('button', { name: /^使用者選單/ })]) {
    const b = (await el.boundingBox())!;
    expect(b.x).toBeGreaterThanOrEqual(0);
    expect(b.x + b.width).toBeLessThanOrEqual(375);
  }
  await bell(mem).click();
  const box = (await panel(mem).boundingBox())!;
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width).toBeLessThanOrEqual(375);
  await shot(mem, '375-panel');
  await mem.context().close();
});
