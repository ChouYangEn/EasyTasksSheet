import { createHmac } from 'node:crypto';
import http from 'node:http';
import net, { type AddressInfo } from 'node:net';
import { expect, test, type Browser, type Page } from '@playwright/test';
import { collectErrors, E2E_USERS, loginViaUi, type E2EUser } from '../helpers/e2e.ts';
import { useDataHygiene } from '../helpers/hygiene.ts';

useDataHygiene();

// 通知串聯（docs/design/notifications.md）：
// 1. 管理員在「通知與串聯」設定 SMTP（指向測試自己開的本機假 SMTP 伺服器）→ 寄測試信 → 成員在個人設定填 Email
//    → 把任務指派給成員 → 背景迴圈真的用 smtplib 寄到假伺服器 → 發送紀錄顯示「已寄出」。
// 2. 新增通用 JSON webhook 頻道（指向本機接收端，E2E 設 NOTIFY_WEBHOOK_ALLOW_PRIVATE=true）→ 發測試訊息（驗證簽章）
//    → 用對話框建立全域規則「任務完成時貼到頻道」→ 完成任務 → 接收端收到內容。
test.describe.configure({ mode: 'serial' });

const shots = process.env.SHOTS_DIR;
async function shoot(page: Page, name: string) {
  if (!shots) return;
  for (const width of [1440, 768]) {
    await page.setViewportSize({ width, height: 900 });
    await page.mouse.move(0, 0);
    await page.waitForTimeout(200);
    await page.screenshot({ path: `${shots}/${name}-${width}.png`, fullPage: true });
  }
  await page.setViewportSize({ width: 1280, height: 720 });
}

// ── 本機假 SMTP 伺服器（不加密、不需登入；只收信不轉寄）──

type Mail = { from: string; to: string[]; data: string };

function startFakeSmtp(): Promise<{ port: number; mails: Mail[]; close: () => void }> {
  const mails: Mail[] = [];
  const server = net.createServer((sock) => {
    sock.setEncoding('latin1');
    let buf = '';
    let inData = false;
    let cur: Mail = { from: '', to: [], data: '' };
    const reply = (s: string) => sock.write(`${s}\r\n`);
    reply('220 fake.local ESMTP');
    sock.on('data', (chunk: string) => {
      buf += chunk;
      for (;;) {
        if (inData) {
          const end = buf.indexOf('\r\n.\r\n');
          if (end < 0) return;
          cur.data = buf.slice(0, end);
          buf = buf.slice(end + 5);
          inData = false;
          mails.push(cur);
          cur = { from: '', to: [], data: '' };
          reply('250 2.0.0 queued');
          continue;
        }
        const nl = buf.indexOf('\r\n');
        if (nl < 0) return;
        const line = buf.slice(0, nl);
        buf = buf.slice(nl + 2);
        const cmd = line.slice(0, 4).toUpperCase();
        if (cmd === 'EHLO') {
          sock.write('250-fake.local\r\n250 8BITMIME\r\n');
        } else if (cmd === 'HELO' || cmd === 'RSET' || cmd === 'NOOP') reply('250 OK');
        else if (cmd === 'MAIL') {
          cur.from = line;
          reply('250 OK');
        } else if (cmd === 'RCPT') {
          cur.to.push(line.replace(/^RCPT TO:\s*<?([^>]*)>?.*$/i, '$1').toLowerCase());
          reply('250 OK');
        } else if (cmd === 'DATA') {
          inData = true;
          reply('354 End data with <CR><LF>.<CR><LF>');
        } else if (cmd === 'QUIT') {
          reply('221 bye');
          sock.end();
          return;
        } else reply('502 not implemented');
      }
    });
    sock.on('error', () => undefined);
  });
  return new Promise((resolve) =>
    server.listen(0, '127.0.0.1', () =>
      resolve({ port: (server.address() as AddressInfo).port, mails, close: () => server.close() }),
    ),
  );
}

/** RFC 2047 encoded-word（=?utf-8?b?…?=）解碼，供比對主旨 */
function decodeHeader(raw: string): string {
  return raw
    .replace(/\r\n[ \t]+/g, ' ')
    .replace(/\?=\s+=\?/g, '?==?')
    .replace(/=\?utf-8\?([bq])\?([^?]*)\?=/gi, (_, enc: string, text: string) =>
      enc.toLowerCase() === 'b'
        ? Buffer.from(text, 'base64').toString('utf8')
        : Buffer.from(
            text
              .replace(/_/g, ' ')
              .replace(/=([0-9A-F]{2})/gi, (_m, h: string) => String.fromCharCode(parseInt(h, 16))),
            'latin1',
          ).toString('utf8'),
    );
}

function header(data: string, name: string): string {
  const m = new RegExp(`^${name}:([^\\r\\n]*(?:\\r\\n[ \\t][^\\r\\n]*)*)`, 'im').exec(data);
  return m ? decodeHeader(m[1]!.trim()) : '';
}

// ── 本機 webhook 接收端 ──

type Hook = { headers: http.IncomingHttpHeaders; raw: string; body: Record<string, unknown> };

function startReceiver(): Promise<{ port: number; hooks: Hook[]; close: () => void }> {
  const hooks: Hook[] = [];
  const server = http.createServer((req, res) => {
    let raw = '';
    req.setEncoding('utf8');
    req.on('data', (c: string) => (raw += c));
    req.on('end', () => {
      hooks.push({ headers: req.headers, raw, body: JSON.parse(raw) as Record<string, unknown> });
      res.writeHead(204).end();
    });
  });
  return new Promise((resolve) =>
    server.listen(0, '127.0.0.1', () =>
      resolve({ port: (server.address() as AddressInfo).port, hooks, close: () => server.close() }),
    ),
  );
}

async function openAs(browser: Browser, user: E2EUser, path: string) {
  const context = await browser.newContext();
  const page = await context.newPage();
  const errors = collectErrors(page);
  await loginViaUi(page, user, path);
  return { page, errors };
}

const toasts = (page: Page) => page.getByRole('region', { name: '通知' });

test('設定 SMTP → 寄測試信 → 成員被指派任務時收到 Email', async ({ browser }) => {
  test.setTimeout(120_000);
  const smtp = await startFakeSmtp();
  const P = `通知-${Date.now()}`;
  const a = await openAs(browser, E2E_USERS.admin, '/admin/integrations');
  try {
    // 側欄入口（只有超級管理員）
    await expect(
      a.page.getByRole('navigation', { name: '主要導覽' }).getByRole('link', { name: '通知與串聯' }),
    ).toBeVisible();
    await expect(a.page.getByRole('heading', { name: '寄信設定（SMTP）' })).toBeVisible();
    // 預設是 Gmail（smtp.gmail.com:587 STARTTLS）
    await expect(a.page.getByLabel('SMTP 主機')).toHaveValue('smtp.gmail.com');
    await expect(a.page.getByText('16 碼「應用程式密碼」')).toBeVisible();
    await shoot(a.page, 'integrations-empty');

    // ── 改成本機假 SMTP（不加密、不登入）──
    const form = a.page.getByRole('form', { name: '寄信設定' });
    await form.getByRole('button', { name: '自訂' }).click();
    await a.page.getByLabel('SMTP 主機').fill('127.0.0.1');
    await a.page.getByLabel('連接埠').fill(String(smtp.port));
    await form.getByRole('button', { name: '加密方式' }).click();
    await a.page.getByRole('option', { name: /不加密/ }).click();
    await a.page.getByLabel('寄件地址').fill('lab.notify@example.com');
    await form.getByRole('button', { name: '儲存寄信設定' }).click();
    await expect(toasts(a.page).getByText('寄信設定已儲存')).toBeVisible();
    await expect(form.getByText('啟用中')).toBeVisible();

    // ── 寄測試信 ──
    await a.page.getByLabel('寄測試信到').fill('boss@example.com');
    await a.page.getByRole('button', { name: '寄測試信', exact: true }).click();
    await expect(a.page.getByText('已寄出測試信到 boss@example.com')).toBeVisible();
    await expect.poll(() => smtp.mails.filter((m) => m.to.includes('boss@example.com')).length).toBe(1);
    const testMail = smtp.mails.find((m) => m.to.includes('boss@example.com'))!;
    expect(header(testMail.data, 'Subject')).toBe('[EasyTasks] 測試信');
    expect(header(testMail.data, 'From')).toContain('lab.notify@example.com');

    // ── 成員在個人設定填 Email ──
    const m = await openAs(browser, E2E_USERS.member, '/settings');
    await expect(m.page.getByRole('heading', { name: 'Email 通知' })).toBeVisible();
    await m.page.getByLabel('Email', { exact: true }).fill('Member@Example.com');
    await m.page.getByRole('button', { name: '儲存通知設定' }).click();
    await expect(toasts(m.page).getByText('通知設定已儲存')).toBeVisible();
    await expect(m.page.getByLabel('Email', { exact: true })).toHaveValue('member@example.com');
    await shoot(m.page, 'settings-notifications');

    // ── 管理員把任務指派給成員 → 背景迴圈寄出 ──
    const users = (await (await a.page.request.get('/api/users')).json()) as {
      id: number;
      username: string;
    }[];
    const memberId = users.find((u) => u.username === 'member')!.id;
    const created = await a.page.request.post('/api/tasks', {
      data: { title: `${P} 整理實驗數據`, assigneeId: memberId },
    });
    expect(created.ok()).toBeTruthy();
    const task = (await created.json()) as { id: number; title: string };
    await expect
      .poll(() => smtp.mails.filter((x) => x.to.includes('member@example.com')).length, { timeout: 30_000 })
      .toBe(1);
    const mail = smtp.mails.find((x) => x.to.includes('member@example.com'))!;
    expect(header(mail.data, 'Subject')).toBe(`[EasyTasks] 管理員把「${task.title}」指派給你`);
    expect(header(mail.data, 'References')).toBe(`<task-${task.id}@easytasks>`);
    expect(header(mail.data, 'Auto-Submitted')).toBe('auto-generated');

    // ── 發送紀錄 ──
    await a.page.reload();
    const log = a.page.getByRole('table', { name: '發送紀錄' });
    const row = log.getByRole('row').filter({ hasText: task.title });
    await expect(row).toContainText('已寄出');
    await expect(row).toContainText('被指派');
    await expect(row).toContainText('一般成員');
    await shoot(a.page, 'integrations-configured');

    // 成員看不到這個頁面
    await m.page.goto('/admin/integrations');
    await expect(m.page.getByText('此頁面僅限超級管理員使用')).toBeVisible();
    // 登入前的 /api/auth/me 401 屬正常
    expect(a.errors.filter((e) => !/status of 401/.test(e))).toEqual([]);
    expect(m.errors.filter((e) => !/status of 401/.test(e))).toEqual([]);
  } finally {
    // 清理：停用寄信（之後的 spec 不再產生通知）、清掉成員的 Email
    await a.page.request.put('/api/admin/integrations/email', {
      data: {
        host: '127.0.0.1',
        port: smtp.port,
        security: 'none',
        username: '',
        fromAddress: 'lab.notify@example.com',
        fromName: '',
        enabled: false,
      },
    });
    const ctx = await browser.newContext();
    const mp = await ctx.newPage();
    await loginViaUi(mp, E2E_USERS.member, '/settings');
    await mp.request.patch('/api/notifications/prefs', { data: { email: null } });
    smtp.close();
  }
});

test('通用 webhook 頻道：測試訊息帶簽章，任務完成時由自動化規則貼到頻道', async ({ browser }) => {
  test.setTimeout(120_000);
  const recv = await startReceiver();
  const P = `頻道-${Date.now()}`;
  const a = await openAs(browser, E2E_USERS.admin, '/admin/integrations');
  let ruleId: number | null = null;
  let channelId: number | null = null;
  try {
    // ── 新增頻道 ──
    await a.page.getByRole('button', { name: '新增頻道' }).click();
    const dlg = a.page.getByRole('dialog', { name: '新增頻道' });
    await dlg.getByRole('button', { name: '頻道種類' }).click();
    await a.page.getByRole('option', { name: '通用 JSON webhook' }).click();
    await dlg.getByLabel('名稱').fill(`${P} n8n`);
    await dlg.getByLabel('Webhook 網址').fill(`http://127.0.0.1:${recv.port}/hook`);
    await dlg.getByRole('button', { name: '隨機產生' }).click();
    const secret = await dlg.getByLabel('簽章密鑰').inputValue();
    expect(secret).toMatch(/^whsec_/);
    await dlg.getByRole('button', { name: '新增' }).click();
    await expect(dlg).toBeHidden();
    const item = a.page
      .getByRole('list', { name: '頻道' })
      .getByRole('listitem')
      .filter({ hasText: `${P} n8n` });
    await expect(item).toContainText('通用 JSON webhook');
    await expect(item).toContainText(`127.0.0.1/…hook`);

    // ── 發測試訊息：接收端收到，簽章可驗證 ──
    await item.getByRole('button', { name: '發測試訊息' }).click();
    await expect(item.getByText('測試訊息已送出')).toBeVisible();
    await expect.poll(() => recv.hooks.length).toBe(1);
    const h = recv.hooks[0]!;
    expect(h.body.type).toBe('test');
    const key = Buffer.from(secret.slice(6), 'base64');
    const expectSig =
      'v1,' +
      createHmac('sha256', key)
        .update(`${String(h.headers['webhook-id'])}.${String(h.headers['webhook-timestamp'])}.${h.raw}`)
        .digest('base64');
    expect(h.headers['webhook-signature']).toBe(expectSig);
    const channels = (await (await a.page.request.get('/api/notifications/channels')).json()) as {
      id: number;
      name: string;
    }[];
    channelId = channels.find((c) => c.name === `${P} n8n`)!.id;
    await shoot(a.page, 'integrations-channel');

    // ── 全域規則：任務完成時貼到頻道 ──
    await a.page.goto('/automations');
    await a.page.getByRole('button', { name: '新增全域規則' }).click();
    const rd = a.page.getByRole('dialog', { name: '新增全域自動化規則' });
    await rd.getByRole('button', { name: '動作 1 的類型' }).click();
    await a.page.getByRole('option', { name: '貼到頻道' }).click();
    await rd.getByRole('button', { name: '貼到哪個頻道' }).click();
    await a.page.getByRole('option', { name: new RegExp(`${P} n8n`) }).click();
    await rd.getByRole('textbox', { name: '頻道訊息' }).fill('{task} 完成了');
    await expect(rd.getByTestId('auto-preview')).toHaveText(`當任何任務變成完成，就貼到頻道「${P} n8n」`);
    await rd.getByLabel('名稱').fill(`${P} 完成貼頻道`);
    await rd.getByRole('button', { name: '建立規則' }).click();
    await expect(rd).toBeHidden();
    const ruleRow = a.page.getByTestId('auto-rule').filter({ hasText: `${P} 完成貼頻道` });
    await expect(ruleRow).toBeVisible();
    ruleId = Number(await ruleRow.getAttribute('data-rule-id'));

    // ── 完成任務 → 接收端收到 ──
    const statuses = (await (await a.page.request.get('/api/statuses')).json()) as {
      id: number;
      category: string;
    }[];
    const doneId = statuses.find((s) => s.category === 'done')!.id;
    const task = (await (
      await a.page.request.post('/api/tasks', { data: { title: `${P} 上線` } })
    ).json()) as {
      id: number;
      title: string;
    };
    expect(
      (await a.page.request.patch(`/api/tasks/${task.id}`, { data: { statusId: doneId } })).ok(),
    ).toBeTruthy();
    await expect.poll(() => recv.hooks.length, { timeout: 30_000 }).toBe(2);
    const got = recv.hooks[1]!.body as {
      type: string;
      data: { task: { id: number; title: string; status: string }; events: { text: string }[] };
    };
    expect(got.type).toBe('task.rule');
    expect(got.data.task).toMatchObject({ id: task.id, title: task.title, status: '完成' });
    expect(got.data.events[0]!.text).toBe(`自動化「${P} 完成貼頻道」：${task.title} 完成了`);
    expect(recv.hooks[1]!.headers['webhook-signature']).toMatch(/^v1,/);

    // 執行紀錄
    const runs = (await (await a.page.request.get(`/api/automations/${ruleId}/runs`)).json()) as {
      message: string;
    }[];
    expect(runs[0]!.message).toBe(`已排入貼到頻道『${P} n8n』`);
    expect(a.errors.filter((e) => !/status of 401/.test(e))).toEqual([]);
  } finally {
    if (ruleId) await a.page.request.delete(`/api/automations/${ruleId}`);
    if (channelId) await a.page.request.delete(`/api/admin/integrations/channels/${channelId}`);
    recv.close();
  }
});
