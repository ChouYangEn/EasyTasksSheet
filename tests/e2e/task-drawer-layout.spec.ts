import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test, type Page, type PlaywrightWorkerArgs } from '@playwright/test';
import {
  discussionRow,
  drawerSection,
  focusDiscussion,
  openDrawerMoreProps,
  openDrawerSection,
} from '../helpers/drawer.ts';
import { firstScreenInteractive, isOnFirstScreen } from '../helpers/drawerMetrics.ts';
import { collectErrors, E2E_USERS, loginViaUi } from '../helpers/e2e.ts';
import { useDataHygiene } from '../helpers/hygiene.ts';

useDataHygiene();

// 任務詳情減量（UI 大更新方向 B 第 3 期，docs/design/ui-b-p3.md）：
// 屬性只留三列 +「更多屬性」、描述與待辦清單上移、少用的區塊收進「更多」（有內容自動展開並顯示數量）、
// 沒有留言時討論區縮成一列輸入框。
test.describe.configure({ mode: 'serial' });

const SYNC = { timeout: 8_000 };
/** 首屏與整個抽屜的可操作元件上限（提案的驗收條件） */
const MAX_INTERACTIVE = 30;
const DESCRIPTION = '.task-drawer textarea[aria-label="描述"]';

/** 設定 DRAWER_SHOTS=<資料夾> 時輸出設計文件用的截圖（檔名加 p3-after- 前綴） */
const SHOTS = process.env.DRAWER_SHOTS;
async function shot(page: Page, name: string) {
  if (!SHOTS) return;
  mkdirSync(SHOTS, { recursive: true });
  await page.mouse.move(0, 0);
  await page.waitForTimeout(400);
  await page.screenshot({ path: join(SHOTS, `p3-after-${name}.png`) });
}

type ApiTask = { id: number; title: string };

async function post<T>(page: Page, url: string, data: unknown): Promise<T> {
  const res = await page.request.post(url, { data });
  expect(res.ok(), `${url} ${await res.text()}`).toBeTruthy();
  return (await res.json()) as T;
}
const createTask = (page: Page, data: Record<string, unknown>) => post<ApiTask>(page, '/api/tasks', data);

const drawerOf = (page: Page) => page.locator('aside.task-drawer');

/**
 * 以管理者（manager）的身分用 API 留一則言。留言有每人每分鐘 30 則的上限，而排在本檔前面的
 * task-discussion spec 會把 admin 的額度用完，所以本檔的留言一律由 manager 來寫。
 */
async function commentAsManager(
  playwright: PlaywrightWorkerArgs['playwright'],
  taskId: number,
  body: string,
) {
  const api = await playwright.request.newContext({ baseURL: test.info().project.use.baseURL });
  try {
    const { username, password } = E2E_USERS.manager;
    expect((await api.post('/api/auth/login', { data: { username, password } })).ok()).toBeTruthy();
    const res = await api.post(`/api/tasks/${taskId}/comments`, { data: { body } });
    expect(res.ok(), await res.text()).toBeTruthy();
  } finally {
    await api.dispose();
  }
}

/** 開啟任務抽屜並等到詳情與「更多」三個區塊的數量都載入完 */
async function openDrawer(page: Page, q: string, taskId: number) {
  await page.goto(`/tasks/list?q=${q}&task=${taskId}`);
  const drawer = drawerOf(page);
  await expect(drawer.getByText('建立於')).toBeVisible();
  for (const name of ['deps', 'relations', 'automations'] as const)
    await expect(drawerSection(page, name)).toHaveAttribute('data-count', /^\d+$/);
  await expect(drawer.locator('[aria-busy="true"]')).toHaveCount(0);
  return drawer;
}

/** 有依賴（前置 1 + 後續 1）、相關任務 1、自動化規則 1、待辦 3、一則留言的任務 */
async function seedRichTask(page: Page, playwright: PlaywrightWorkerArgs['playwright'], P: string) {
  const me = (await (await page.request.get('/api/auth/me')).json()) as { user: { id: number } };
  const statuses = (await (await page.request.get('/api/statuses')).json()) as {
    id: number;
    category: string;
  }[];
  const doneId = statuses.find((s) => s.category === 'done')!.id;
  const pre = await createTask(page, { title: `${P} 資料集標註完成` });
  const next = await createTask(page, { title: `${P} 誤差分析報告` });
  const other = await createTask(page, { title: `${P} 夾爪治具 3D 列印` });
  const rich = await createTask(page, {
    title: `${P} 訓練 6D 姿態估測模型 v1`,
    assigneeId: me.user.id,
    priority: 'high',
    startDate: '2026-11-24',
    dueDate: '2026-12-04',
    estimateHours: 24,
    progress: 60,
    description: '用新標註的 800 組資料重訓一次。\n完成後更新誤差分析報告。',
  });
  for (const text of ['整理資料集', '跑第一輪訓練', '比較 baseline'])
    await post(page, `/api/tasks/${rich.id}/checklist`, { text });
  await post(page, `/api/tasks/${rich.id}/dependencies`, { direction: 'blocked_by', targetId: pre.id });
  await post(page, `/api/tasks/${rich.id}/dependencies`, { direction: 'blocks', targetId: next.id });
  await post(page, `/api/tasks/${rich.id}/relations`, { targetId: other.id });
  await post(page, '/api/automations', {
    name: '前置完成時完成本任務',
    scope: 'task',
    taskId: rich.id,
    trigger: {
      type: 'status_changed',
      taskId: pre.id,
      fromStatusId: null,
      toStatusId: null,
      toCategory: 'done',
    },
    conditions: {},
    actions: [{ type: 'set_status', target: 'task', taskId: rich.id, statusId: doneId }],
  });
  await commentAsManager(playwright, rich.id, '要不要先把遮擋嚴重的那 80 組拿掉再訓一次？');
  return { rich, pre, next, other };
}

test('新任務：首屏看得到描述、可操作元件 30 個以下、少用的都收著；390 寬不破版', async ({ page }) => {
  test.setTimeout(90_000);
  const errors = collectErrors(page);
  const P = `抽屜A-${Date.now() % 1e6}`;
  // admin 看得到所有區塊（描述鎖定、活動歷史…），元件數是各角色中最多的
  await page.setViewportSize({ width: 1280, height: 900 });
  await loginViaUi(page, E2E_USERS.admin, `/tasks/list?q=${P}`);
  const task = await createTask(page, { title: `${P} 整理抓取失敗的 log` });

  for (const [width, height] of [
    [1280, 900],
    [1280, 720],
    [390, 844],
  ] as const) {
    await page.setViewportSize({ width, height });
    const drawer = await openDrawer(page, P, task.id);
    await page.mouse.move(0, 0);

    // 首屏就看得到描述輸入區
    expect(await isOnFirstScreen(page, DESCRIPTION), `${width}×${height} 描述在首屏`).toBe(true);
    // 可操作元件：首屏與整個抽屜都在 30 個以下（改版前：首屏 22、整個抽屜 32，且描述不在首屏）
    const m = await firstScreenInteractive(page);
    console.log(`[p3] 新任務 ${width}×${height}：首屏可操作元件 ${m.count}、整個抽屜 ${m.total}`);
    expect(m.count, m.labels.join(' | ')).toBeLessThanOrEqual(MAX_INTERACTIVE);
    expect(m.total).toBeLessThanOrEqual(MAX_INTERACTIVE);

    // 屬性區只有三列，其餘在「更多屬性」裡（收合時列出裡面有什麼）
    await expect(drawer.locator('.td-props .task-field-label')).toHaveText(['負責人', '到期日', '專案']);
    const more = drawer.getByTestId('drawer-more-props');
    await expect(more).toHaveAttribute('aria-expanded', 'false');
    await expect(more).toContainText('優先度、開始日、預估工時、進度、自訂欄位');
    await expect(drawer.getByLabel('優先度')).toHaveCount(0);

    // 順序：屬性 → 描述 → 待辦清單 → 更多
    const y = async (selector: string) => (await drawer.locator(selector).boundingBox())!.y;
    const order = [
      await y('.td-props'),
      await y('textarea[aria-label="描述"]'),
      await y('[data-testid="checklist"]'),
      await y('.td-more'),
    ];
    expect(order).toEqual([...order].sort((a, b) => a - b));

    // 少用的區塊沒有內容：各收成一列、沒有數量
    for (const name of ['deps', 'relations', 'automations'] as const) {
      await expect(drawerSection(page, name)).toHaveAttribute('data-count', '0');
      await expect(drawerSection(page, name).locator(':scope > button')).toHaveAttribute(
        'aria-expanded',
        'false',
      );
      await expect(drawerSection(page, name).getByTestId('drawer-sec-count')).toHaveCount(0);
    }
    await expect(drawer.getByTestId('dep-section')).toHaveCount(0);
    await expect(drawer.getByTestId('related-tasks')).toHaveCount(0);
    await expect(drawer.getByTestId('auto-section')).toHaveCount(0);

    // 沒有留言：討論區只有一列輸入框
    await expect(discussionRow(page).getByPlaceholder('寫下想法、疑問或筆記…')).toBeVisible();
    await expect(drawer.locator('section.disc')).toHaveCount(0);
    expect((await discussionRow(page).boundingBox())!.height).toBeLessThanOrEqual(60);

    // 不破版：抽屜在視窗內、內容沒有水平捲動
    expect((await drawer.boundingBox())!.x).toBeGreaterThanOrEqual(0);
    // 右緣貼齊視窗（進場滑入動畫結束後）
    await expect
      .poll(async () => {
        const box = (await drawer.boundingBox())!;
        return box.x + box.width;
      })
      .toBeLessThanOrEqual(width + 0.5);
    const overflow = await drawer
      .locator('.task-drawer-body')
      .evaluate((el) => el.scrollWidth - el.clientWidth);
    expect(overflow).toBeLessThanOrEqual(0);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBe(0);
    if (height !== 720) await shot(page, `new-${width}`);
  }
  expect(errors.filter((e) => !/status of 401/.test(e))).toEqual([]);
});

test('更多屬性：展開後可編輯，收合時摘要看得出有填的屬性，展開狀態會記住', async ({ page }) => {
  test.setTimeout(90_000);
  const P = `抽屜B-${Date.now() % 1e6}`;
  await page.setViewportSize({ width: 1280, height: 900 });
  await loginViaUi(page, E2E_USERS.admin, `/tasks/list?q=${P}`);
  const task = await createTask(page, { title: `${P} 校正溫濕度感測器`, startDate: '2026-11-24' });
  const drawer = await openDrawer(page, P, task.id);
  const more = drawer.getByTestId('drawer-more-props');

  // 收合：摘要只列有填的（開始日），沒填的不列
  await expect(drawer.getByTestId('drawer-more-props-summary')).toHaveText('開始 11/24');

  // 展開 → 四個內建屬性與自訂欄位都在，改優先度
  await openDrawerMoreProps(page);
  await expect(drawer.locator('.td-more-props .task-field-label')).toHaveText([
    '優先度',
    '開始日',
    '預估工時',
    '進度',
  ]);
  await expect(drawer.getByText('尚未建立自訂欄位')).toBeVisible();
  await expect(drawer.getByRole('button', { name: '新增欄位' })).toBeVisible();
  await drawer.getByLabel('優先度').click();
  await page.getByRole('option', { name: '高', exact: true }).click();
  await expect(drawer.getByLabel('優先度')).toContainText('高');
  await drawer.locator('.task-drawer-body').evaluate((el) => el.scrollTo(0, 0));
  await shot(page, 'props-open-1280');

  // 展開狀態記在瀏覽器：重新整理仍展開
  await page.reload();
  await expect(more).toHaveAttribute('aria-expanded', 'true');
  await expect(drawer.getByLabel('優先度')).toContainText('高');

  // 收合 → 摘要多了優先度；重新整理仍收合
  await more.click();
  await expect(more).toHaveAttribute('aria-expanded', 'false');
  await expect(drawer.getByTestId('drawer-more-props-summary')).toHaveText('優先度 高 · 開始 11/24');
  await expect(drawer.getByLabel('優先度')).toHaveCount(0);
  await page.reload();
  await expect(more).toHaveAttribute('aria-expanded', 'false');
  await expect(drawer.getByTestId('drawer-more-props-summary')).toHaveText('優先度 高 · 開始 11/24');
});

test('有依賴 / 相關任務 / 自動化的任務：打開就展開並顯示數量；空的區塊可以記住常開', async ({
  page,
  playwright,
}) => {
  test.setTimeout(120_000);
  const errors = collectErrors(page);
  const P = `抽屜C-${Date.now() % 1e6}`;
  await page.setViewportSize({ width: 1280, height: 900 });
  await loginViaUi(page, E2E_USERS.admin, `/tasks/list?q=${P}`);
  const { rich, pre, next, other } = await seedRichTask(page, playwright, P);
  const emptyA = await createTask(page, { title: `${P} 空的甲` });
  const emptyB = await createTask(page, { title: `${P} 空的乙` });

  // ── 有內容：自動展開、標題有數量、內容看得到 ──
  const drawer = await openDrawer(page, P, rich.id);
  const deps = drawerSection(page, 'deps');
  const relations = drawerSection(page, 'relations');
  const autos = drawerSection(page, 'automations');
  for (const [section, count] of [
    [deps, '2'],
    [relations, '1'],
    [autos, '1'],
  ] as const) {
    await expect(section.locator(':scope > button')).toHaveAttribute('aria-expanded', 'true');
    await expect(section.getByTestId('drawer-sec-count')).toHaveText(count);
  }
  await expect(deps.getByTestId('dep-section').getByText(pre.title)).toBeVisible();
  await expect(deps.getByTestId('dep-section').getByText(next.title)).toBeVisible();
  await expect(relations.getByTestId('related-tasks').getByText(other.title)).toBeVisible();
  await expect(autos.getByTestId('auto-section').getByTestId('auto-rule')).toHaveCount(1);
  // 自動化的「新增」仍可用（移到收合列右端）
  await expect(autos.getByRole('button', { name: '新增自動化規則' })).toBeVisible();
  // 收合時摘要列出有填的屬性；有留言所以討論區是完整的
  await expect(drawer.getByTestId('drawer-more-props-summary')).toHaveText(
    '優先度 高 · 開始 11/24 · 工時 24 小時 · 進度 60%',
  );
  await expect(drawer.locator('section.disc')).toBeVisible();
  await expect(discussionRow(page)).toHaveCount(0);
  const rm = await firstScreenInteractive(page);
  console.log(`[p3] 內容多的任務 1280×900：首屏可操作元件 ${rm.count}、整個抽屜 ${rm.total}`);
  expect(rm.count).toBeLessThanOrEqual(MAX_INTERACTIVE);
  await shot(page, 'rich-1280');
  if (SHOTS) {
    // 設計文件用：收起討論區，捲到「更多」看自動展開的區塊
    await drawer.locator('section.disc').getByRole('button', { name: /^討論/ }).click();
    await drawer.locator('.td-more').evaluate((el) => el.scrollIntoView({ block: 'start' }));
    await shot(page, 'rich-more-1280');
    await page.setViewportSize({ width: 390, height: 844 });
    await shot(page, 'rich-more-390');
    await drawer.locator('section.disc').getByRole('button', { name: /^討論/ }).click();
    await drawer.locator('.task-drawer-body').evaluate((el) => el.scrollTo(0, 0));
    await shot(page, 'rich-390');
    await page.setViewportSize({ width: 1280, height: 900 });
  }

  // 有內容的區塊收起來只影響這一次：數量還在，重新整理後照樣自動展開
  await deps.locator(':scope > button').click();
  await expect(deps.getByTestId('dep-section')).toHaveCount(0);
  await expect(deps.getByTestId('drawer-sec-count')).toHaveText('2');
  await page.reload();
  await expect(deps.locator(':scope > button')).toHaveAttribute('aria-expanded', 'true', SYNC);
  await expect(deps.getByTestId('dep-section').getByText(pre.title)).toBeVisible();

  // ── 沒內容：收著；展開後記住「空的也常開」，換一個空任務仍展開；收合就取消 ──
  await openDrawer(page, P, emptyA.id);
  await expect(deps.locator(':scope > button')).toHaveAttribute('aria-expanded', 'false');
  await openDrawerSection(page, 'deps');
  await expect(deps.getByTestId('dep-section').getByText('沒有前置任務')).toBeVisible();
  await openDrawer(page, P, emptyB.id);
  await expect(deps.locator(':scope > button')).toHaveAttribute('aria-expanded', 'true');
  await expect(relations.locator(':scope > button')).toHaveAttribute('aria-expanded', 'false');
  await deps.locator(':scope > button').click();
  await page.reload();
  await expect(deps).toHaveAttribute('data-count', '0');
  await expect(deps.locator(':scope > button')).toHaveAttribute('aria-expanded', 'false');

  // ── 開著抽屜時從別處（這裡用 API）加了依賴：區塊自己展開並出現數量（不用重新整理） ──
  await post(page, `/api/tasks/${emptyB.id}/dependencies`, { direction: 'blocked_by', targetId: pre.id });
  await expect(deps.getByTestId('drawer-sec-count')).toHaveText('1', SYNC);
  await expect(deps.getByTestId('dep-section').getByText(pre.title)).toBeVisible();
  expect(errors.filter((e) => !/status of 401/.test(e))).toEqual([]);
});

test('移除最後一筆依賴：區塊留在原地、復原提示不會不見（清單重抓比依賴慢時也一樣）', async ({ page }) => {
  test.setTimeout(90_000);
  const P = `抽屜F-${Date.now() % 1e6}`;
  await page.setViewportSize({ width: 1280, height: 900 });
  await loginViaUi(page, E2E_USERS.admin, `/tasks/list?q=${P}`);
  const task = await createTask(page, { title: `${P} 等前置` });
  const pre = await createTask(page, { title: `${P} 前置` });
  await post(page, `/api/tasks/${task.id}/dependencies`, { direction: 'blocked_by', targetId: pre.id });
  await openDrawer(page, P, task.id);
  const deps = drawerSection(page, 'deps');
  const toggle = deps.locator(':scope > button');
  const row = deps.getByTestId('dep-row');
  await expect(row).toHaveCount(1);

  // 讓任務清單的重抓比依賴慢（任務多的正式環境就是這樣）：以前這時「已移除」的復原提示會不見
  const slowList = /\/api\/tasks\?/;
  await page.route(slowList, async (route) => {
    if (route.request().method() === 'GET') await new Promise((r) => setTimeout(r, 700));
    await route.continue();
  });
  await row.hover();
  await row.getByRole('button', { name: /移除依賴/ }).click();
  await expect(row).toHaveCount(0);
  // 區塊沒有因為變空就收走：仍展開、顯示空狀態、數量消失，可以接著新增
  await expect(toggle).toHaveAttribute('aria-expanded', 'true');
  await expect(deps.getByText('沒有前置任務')).toBeVisible();
  await expect(deps.getByTestId('drawer-sec-count')).toHaveCount(0);
  await expect(deps.getByRole('button', { name: '新增前置任務' })).toBeVisible();
  // 復原提示還在，按下去依賴回來
  await page.getByRole('button', { name: '復原', exact: true }).click();
  await expect(row).toHaveCount(1, SYNC);
  await expect(deps.getByTestId('drawer-sec-count')).toHaveText('1');
  await page.unroute(slowList);

  // 再移除一次後重新整理：沒有內容、也沒有記住常開 → 收成一列
  await row.hover();
  await row.getByRole('button', { name: /移除依賴/ }).click();
  await expect(row).toHaveCount(0);
  await expect(toggle).toHaveAttribute('aria-expanded', 'true');
  await page.reload();
  await expect(deps).toHaveAttribute('data-count', '0');
  await expect(toggle).toHaveAttribute('aria-expanded', 'false');
});

test('討論區：沒有留言只佔一列（不查詢討論串），聚焦後展開完整輸入框；草稿與留言會直接展開', async ({
  page,
}) => {
  test.setTimeout(90_000);
  const P = `抽屜D-${Date.now() % 1e6}`;
  await page.setViewportSize({ width: 1280, height: 900 });
  // 用 manager：admin 的留言額度可能已被前一個 spec 用完（見 commentAsManager）
  await loginViaUi(page, E2E_USERS.manager, `/tasks/list?q=${P}`);
  const task = await createTask(page, { title: `${P} 沒有留言` });
  const draft = await createTask(page, { title: `${P} 只有草稿` });

  const commentRequests: string[] = [];
  page.on('request', (r) => {
    const path = new URL(r.url()).pathname;
    if (/^\/api\/tasks\/\d+\/comments/.test(path)) commentRequests.push(`${r.method()} ${path}`);
  });

  const drawer = await openDrawer(page, P, task.id);
  const bodyBefore = (await drawer.locator('.task-drawer-body').boundingBox())!.height;
  await expect(discussionRow(page)).toBeVisible();
  await page.waitForTimeout(500);
  // 收成一列時不需要討論串資料
  expect(commentRequests).toEqual([]);

  // 聚焦 → 完整討論區（標題列、篩選、送出鈕），焦點在輸入框，可以直接打字
  const input = await focusDiscussion(page);
  const disc = drawer.locator('section.disc');
  await expect(disc).toHaveAttribute('data-mode', 'normal');
  await expect(discussionRow(page)).toHaveCount(0);
  await expect(disc.getByText('還沒有討論')).toBeVisible();
  await expect(disc.getByRole('button', { name: '送出' })).toBeVisible();
  expect((await drawer.locator('.task-drawer-body').boundingBox())!.height).toBeLessThan(bodyBefore);
  await shot(page, 'disc-open-1280');
  await page.keyboard.type('先記一筆：log 在 nas 的 raw/2026-12');
  await expect(input).toHaveValue('先記一筆：log 在 nas 的 raw/2026-12');
  await input.press('Enter');
  await expect(disc.locator('.disc-body').filter({ hasText: '先記一筆' })).toBeVisible();
  await expect(disc.getByText('傳送中…')).toHaveCount(0, SYNC);

  // 有留言：重新整理後直接是完整討論區
  await page.reload();
  await expect(disc.locator('.disc-body').filter({ hasText: '先記一筆' })).toBeVisible();
  await expect(discussionRow(page)).toHaveCount(0);

  // 沒送出的草稿：重新整理後也直接展開，草稿還在（不會藏在一列輸入框後面）
  await openDrawer(page, P, draft.id);
  const draftInput = await focusDiscussion(page);
  await draftInput.fill('還沒寫完的想法');
  await page.reload();
  await expect(drawer.locator('section.disc').getByRole('combobox', { name: '討論區訊息' })).toHaveValue(
    '還沒寫完的想法',
  );
  await expect(discussionRow(page)).toHaveCount(0);
  // 清掉草稿（草稿存在瀏覽器，不影響其他測試；這裡順手驗證清空後下次回到一列）
  await drawer.locator('section.disc').getByRole('combobox', { name: '討論區訊息' }).fill('');
  await page.reload();
  await expect(discussionRow(page)).toBeVisible();
});

test('刪除「更多」全展開的任務：抽屜離場時不重抓子資源（沒有 404）', async ({ page, playwright }) => {
  test.setTimeout(90_000);
  const errors = collectErrors(page);
  const P = `抽屜E-${Date.now() % 1e6}`;
  await page.setViewportSize({ width: 1280, height: 900 });
  await loginViaUi(page, E2E_USERS.admin, `/tasks/list?q=${P}`);
  const { rich } = await seedRichTask(page, playwright, P);
  const drawer = await openDrawer(page, P, rich.id);
  await expect(drawerSection(page, 'deps').getByTestId('dep-section')).toBeVisible();
  await drawer.getByRole('button', { name: '活動歷史' }).click();
  await expect(drawer.getByRole('list', { name: '活動歷史' })).toBeVisible();

  const notFound: string[] = [];
  page.on('response', (r) => {
    if (r.status() === 404) notFound.push(new URL(r.url()).pathname);
  });
  await drawer.getByRole('button', { name: '更多動作' }).click();
  await page.getByRole('menuitem', { name: '刪除任務' }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: '刪除', exact: true }).click();
  await expect(page.locator('.task-drawer')).toHaveCount(0);
  await page.waitForTimeout(1000);
  expect(notFound).toEqual([]);
  expect(errors.filter((e) => !/status of 401/.test(e))).toEqual([]);
});
