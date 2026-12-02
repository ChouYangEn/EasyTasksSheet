import { describe, expect, it } from 'vitest';
import type { NavEntry } from '../../shell/nav.ts';
import { NAV_ENTRIES } from '../../shell/nav.ts';
import { gotoRows, keysText, parseKeys, shortcutSections } from './helpModel.ts';
import {
  dueHint,
  fold,
  gotoHint,
  highlight,
  isMacPlatform,
  matchScore,
  matchesHelp,
  modKeyLabel,
  navPages,
  normalizeQuery,
  rankPages,
  rankTasks,
  scoreTask,
  taskIdQuery,
  type SearchableTask,
} from './model.ts';

const task = (id: number, title: string, extra: Partial<SearchableTask> = {}): SearchableTask => ({
  id,
  title,
  statusId: 1,
  assigneeId: null,
  updatedAt: 1000 + id,
  ...extra,
});

describe('文字正規化', () => {
  it('fold：全形英數轉半形、大寫轉小寫，長度不變', () => {
    expect(fold('ＰＣＢ 夾爪 V2')).toBe('pcb 夾爪 v2');
    expect(fold('ＡBc').length).toBe(3);
    expect(fold(null)).toBe('');
  });

  it('normalizeQuery：去頭尾、合併空白（含全形空白）', () => {
    expect(normalizeQuery('  夾爪　 PCB  ')).toBe('夾爪 pcb');
    expect(normalizeQuery('')).toBe('');
    expect(normalizeQuery('   ')).toBe('');
    expect(normalizeQuery(undefined)).toBe('');
  });
});

describe('matchScore（越小越前面）', () => {
  it('空字串不符合任何東西', () => {
    expect(matchScore('夾爪治具', '')).toBeNull();
    expect(matchScore('夾爪治具', '   ')).toBeNull();
    expect(matchScore('', '夾爪')).toBeNull();
    expect(matchScore(null, '夾爪')).toBeNull();
  });

  it('完全相同 0、開頭 1、詞的開頭 2、部分字 3', () => {
    expect(matchScore('夾爪', '夾爪')).toBe(0);
    expect(matchScore('夾爪治具 3D 列印與組裝', '夾爪')).toBe(1);
    expect(matchScore('跟廠商確認 夾爪交期', '夾爪')).toBe(2);
    expect(matchScore('跟廠商確認夾爪交期', '夾爪')).toBe(3);
    expect(matchScore('跟廠商確認夾爪交期', '爪交')).toBe(3);
    expect(matchScore('跟廠商確認夾爪交期', '馬達')).toBeNull();
  });

  it('中英混合：不分大小寫、全半形，中文與英數的交界算詞的開頭', () => {
    expect(matchScore('夾爪PCB改版', 'pcb')).toBe(2);
    expect(matchScore('夾爪PCB改版', 'ＰＣＢ')).toBe(2);
    expect(matchScore('夾爪PCB改版', 'cb')).toBe(3);
    expect(matchScore('Review PR #42 文件', 'pr')).toBe(2);
    expect(matchScore('Review PR #42 文件', 'REVIEW')).toBe(1);
    expect(matchScore('API v2 文件', '文件')).toBe(2);
    expect(matchScore('UR5手臂校正', '手臂')).toBe(2);
  });

  it('多個詞：每個詞都出現才算（4），順序不拘', () => {
    expect(matchScore('夾爪治具 3D 列印與組裝', '組裝 夾爪')).toBe(4);
    expect(matchScore('夾爪治具 3D 列印與組裝', '夾爪 3d')).toBe(4);
    expect(matchScore('夾爪治具 3D 列印與組裝', '夾爪 馬達')).toBeNull();
  });

  it('中文縮寫：字不連續但順序相同（5）；英文不做，避免亂中', () => {
    expect(matchScore('夾爪治具 3D 列印與組裝', '夾組')).toBe(5);
    expect(matchScore('夾爪治具 3D 列印與組裝', '組夾')).toBeNull();
    expect(matchScore('夾爪治具', '夾')).toBe(1);
    expect(matchScore('release checklist', 'rct')).toBeNull();
  });
});

describe('highlight', () => {
  it('標出連續相符的部分（保留原本的大小寫）', () => {
    expect(highlight('夾爪PCB改版', 'pcb')).toEqual([
      { text: '夾爪', hit: false },
      { text: 'PCB', hit: true },
      { text: '改版', hit: false },
    ]);
  });

  it('多個詞各自標出；空字串整段不標', () => {
    expect(highlight('夾爪治具 3D 列印', '列印 夾爪')).toEqual([
      { text: '夾爪', hit: true },
      { text: '治具 3D ', hit: false },
      { text: '列印', hit: true },
    ]);
    expect(highlight('夾爪治具', '')).toEqual([{ text: '夾爪治具', hit: false }]);
    expect(highlight('夾爪治具', '馬達')).toEqual([{ text: '夾爪治具', hit: false }]);
  });

  it('中文縮寫逐字標；相鄰的命中合併', () => {
    expect(highlight('夾爪治具組裝', '夾組')).toEqual([
      { text: '夾', hit: true },
      { text: '爪治具', hit: false },
      { text: '組', hit: true },
      { text: '裝', hit: false },
    ]);
    expect(
      highlight('夾爪組裝', '夾 爪')
        .filter((s) => s.hit)
        .map((s) => s.text),
    ).toEqual(['夾爪']);
  });
});

describe('任務搜尋與排序', () => {
  it('taskIdQuery：#12 或 12', () => {
    expect(taskIdQuery('#12')).toBe(12);
    expect(taskIdQuery(' 12 ')).toBe(12);
    expect(taskIdQuery('＃１２')).toBe(12);
    expect(taskIdQuery('12a')).toBeNull();
    expect(taskIdQuery('0')).toBeNull();
    expect(taskIdQuery('')).toBeNull();
  });

  it('空字串沒有結果', () => {
    expect(rankTasks([task(1, '夾爪')], '')).toEqual({ items: [], total: 0 });
    expect(rankTasks([task(1, '夾爪')], '  ')).toEqual({ items: [], total: 0 });
    expect(rankTasks(undefined, '夾爪')).toEqual({ items: [], total: 0 });
  });

  it('依分數排序：完全相同 → 開頭 → 詞的開頭 → 部分字', () => {
    const list = [
      task(1, '跟廠商確認夾爪交期'),
      task(2, '夾爪治具 3D 列印'),
      task(3, '夾爪'),
      task(4, '訂購 夾爪零件'),
      task(5, '馬達測試'),
    ];
    const r = rankTasks(list, '夾爪');
    expect(r.items.map((t) => t.id)).toEqual([3, 2, 4, 1]);
    expect(r.total).toBe(4);
  });

  it('編號完全相同排最前面（#編號或純數字），標題含該數字的排後面', () => {
    const list = [task(7, '第 12 版電路圖'), task(12, '馬達測試'), task(120, '12 月報告')];
    expect(rankTasks(list, '#12').items.map((t) => t.id)).toEqual([12]);
    expect(rankTasks(list, '12').items.map((t) => t.id)).toEqual([12, 120, 7]);
  });

  it('同分：未完成優先 → 自己負責的優先 → 最近更新的優先', () => {
    const list = [
      task(1, '夾爪 A', { statusId: 9, assigneeId: 5, updatedAt: 500 }),
      task(2, '夾爪 B', { assigneeId: 8, updatedAt: 400 }),
      task(3, '夾爪 C', { assigneeId: 5, updatedAt: 100 }),
      task(4, '夾爪 D', { assigneeId: 8, updatedAt: 900 }),
    ];
    const r = rankTasks(list, '夾爪', { doneStatusIds: new Set([9]), meId: 5 });
    expect(r.items.map((t) => t.id)).toEqual([3, 4, 2, 1]);
  });

  it('已刪除與樂觀新增中的暫時列不列；limit 只影響 items，total 是全部', () => {
    const list = [
      task(-1, '夾爪 暫時'),
      task(1, '夾爪 已刪除', { deletedAt: 123 }),
      ...Array.from({ length: 12 }, (_, i) => task(i + 2, `夾爪 ${i}`)),
    ];
    const r = rankTasks(list, '夾爪', { limit: 8 });
    expect(r.items).toHaveLength(8);
    expect(r.total).toBe(12);
    expect(r.items.every((t) => t.id > 1)).toBe(true);
  });

  it('多個詞可跨欄位（標題 + 負責人 / 專案 / 狀態），但至少一個詞要在標題裡', () => {
    const extra = (t: SearchableTask) => (t.id === 1 ? '李承恩 機構組 進行中' : '未指派 電控組 待辦');
    const a = task(1, '夾爪治具組裝');
    const b = task(2, '跟廠商確認夾爪交期');
    expect(scoreTask(a, '夾爪 承恩', extra)).toBe(6);
    expect(scoreTask(b, '夾爪 承恩', extra)).toBeNull();
    // 只打負責人名字不會列出他全部的任務
    expect(scoreTask(a, '承恩', extra)).toBeNull();
    expect(scoreTask(a, '承恩 機構組', extra)).toBeNull();
    expect(rankTasks([b, a], '夾爪 承恩', { extraText: extra }).items.map((t) => t.id)).toEqual([1]);
  });
});

describe('dueHint', () => {
  const today = '2026-12-02';
  it('逾期、今天、明天、幾天後、較遠的日期', () => {
    expect(dueHint('2026-11-29', false, today)).toEqual({ text: '逾期 3 天', tone: 'overdue' });
    expect(dueHint('2026-12-02', false, today)).toEqual({ text: '今天到期', tone: 'today' });
    expect(dueHint('2026-12-03', false, today)).toEqual({ text: '明天到期', tone: 'normal' });
    expect(dueHint('2026-12-07', false, today)).toEqual({ text: '5 天後到期', tone: 'normal' });
    expect(dueHint('2026-12-20', false, today)?.text).toBe('12/20 到期');
  });
  it('已完成或沒設到期日不提示', () => {
    expect(dueHint('2026-11-29', true, today)).toBeNull();
    expect(dueHint(null, false, today)).toBeNull();
  });
});

describe('前往（頁面）', () => {
  const entries: NavEntry[] = [
    { key: 'me', label: '我的工作', to: '/me', icon: 'user' },
    {
      key: 'tasks',
      label: '任務',
      to: '/tasks',
      icon: 'listCheck',
      children: [
        { key: 'list', label: '清單', to: '/tasks/list' },
        { key: 'kanban', label: '看板', to: '/tasks/kanban' },
      ],
    },
    { key: 'admin', label: '成員管理', to: '/admin/users', icon: 'usersCog', capability: 'members.manage' },
    {
      key: 'admin-sync',
      label: '資料同步',
      to: '/admin/data/sync',
      icon: 'refresh',
      capability: 'sync.resolve',
      anyOf: ['sync.manage', 'sync.resolve'],
    },
  ];

  it('依權限過濾；有子項目的群組只列子項目並帶群組名稱', () => {
    const member = navPages(entries, new Set(), []);
    expect(member.map((p) => p.label)).toEqual(['我的工作', '清單', '看板']);
    expect(member[1]).toMatchObject({ group: '任務', to: '/tasks/list', icon: 'listCheck' });
    const manager = navPages(entries, new Set(['members.manage', 'sync.manage']), []);
    expect(manager.map((p) => p.label)).toEqual(['我的工作', '清單', '看板', '成員管理', '資料同步']);
  });

  it('帶上既有的 G 序列提示；導覽以外補上「延遲鏈」（甘特圖底下）與「個人設定」', () => {
    const pages = navPages(entries, new Set());
    expect(pages.find((p) => p.to === '/tasks/kanban')?.hint).toBe('G K');
    expect(pages.find((p) => p.to === '/me')?.hint).toBe('G M');
    expect(pages[pages.length - 1]).toMatchObject({ label: '個人設定', to: '/settings' });
    expect(pages.find((p) => p.to === '/tasks/delay-link')).toMatchObject({
      label: '延遲鏈',
      group: '甘特圖',
    });
    expect(gotoHint('/nowhere')).toBeUndefined();
  });

  it('實際的導覽設定：每個頁面路徑唯一，一般成員看不到管理頁', () => {
    const member = navPages(NAV_ENTRIES, new Set());
    expect(new Set(member.map((p) => p.to)).size).toBe(member.length);
    expect(member.some((p) => p.to.startsWith('/admin'))).toBe(false);
    expect(member.some((p) => p.to === '/tasks/kanban')).toBe(true);
    const root = navPages(NAV_ENTRIES, new Set(['members.manage']));
    expect(root.some((p) => p.to === '/admin/users')).toBe(true);
  });

  it('rankPages：空字串回傳全部；可用名稱、群組名稱或英文路徑找', () => {
    const pages = navPages(entries, new Set(['members.manage']), []);
    expect(rankPages(pages, '').items).toHaveLength(pages.length);
    expect(rankPages(pages, '看板')).toMatchObject({ best: 0 });
    expect(rankPages(pages, '看板').items[0]?.to).toBe('/tasks/kanban');
    expect(rankPages(pages, 'kanban').items.map((p) => p.label)).toEqual(['看板']);
    expect(rankPages(pages, 'KANBAN').best).toBe(3);
    expect(rankPages(pages, '任務').items.map((p) => p.label)).toEqual(['清單', '看板']);
    expect(rankPages(pages, '成員').items.map((p) => p.label)).toEqual(['成員管理']);
    expect(rankPages(pages, '馬達')).toEqual({ items: [], best: null });
  });
});

describe('快捷鍵說明表', () => {
  it('parseKeys / keysText：同時按、依序按、任一種', () => {
    expect(parseKeys('Mod+K', 'Ctrl')).toEqual([{ steps: [['Ctrl', 'K']] }]);
    expect(parseKeys('G K', 'Ctrl')).toEqual([{ steps: [['G'], ['K']] }]);
    expect(parseKeys('/', 'Ctrl')).toEqual([{ steps: [['/']] }]);
    expect(keysText('Mod+Shift+Z / Mod+Y', '⌘')).toBe('⌘+Shift+Z 或 ⌘+Y');
    expect(keysText('G K', 'Ctrl')).toBe('G 然後 K');
    expect(keysText('↑ / ↓', 'Ctrl')).toBe('↑ 或 ↓');
  });

  it('跳頁列只列登入者看得到的頁面，名稱來自導覽', () => {
    const rows = gotoRows(
      [
        { to: '/tasks/kanban', label: '看板' },
        { to: '/me', label: '我的工作' },
      ],
      { k: '/tasks/kanban', m: '/me', x: '/hidden' },
    );
    expect(rows).toEqual([
      { keys: 'G K', desc: '看板' },
      { keys: 'G M', desc: '我的工作' },
    ]);
  });

  it('說明表包含全站、跳頁與各頁的區塊，且每列都有按鍵與說明', () => {
    const sections = shortcutSections(navPages(NAV_ENTRIES, new Set()));
    expect(sections.map((s) => s.key)).toEqual(
      expect.arrayContaining(['global', 'goto', 'list', 'kanban', 'gantt', 'calendar', 'feedback', 'drawer']),
    );
    const global = sections.find((s) => s.key === 'global')!;
    expect(global.rows.map((r) => r.keys)).toEqual(
      expect.arrayContaining(['Mod+K', '?', 'N', '/', '[', 'Mod+Z']),
    );
    for (const s of sections) for (const r of s.rows) expect(r.keys && r.desc).toBeTruthy();
    // 沒有可跳的頁面時不顯示「跳頁」
    expect(shortcutSections([]).some((s) => s.key === 'goto')).toBe(false);
  });
});

describe('其他', () => {
  it('matchesHelp：空字串、?、快捷鍵、shortcut 都找得到說明', () => {
    expect(matchesHelp('')).toBe(true);
    expect(matchesHelp('?')).toBe(true);
    expect(matchesHelp('？')).toBe(true);
    expect(matchesHelp('快捷鍵')).toBe(true);
    expect(matchesHelp('Shortcut')).toBe(true);
    expect(matchesHelp('夾爪')).toBe(false);
    // 單一字母不算（否則打 s、k、h 都會跳出說明）
    expect(matchesHelp('s')).toBe(false);
    expect(matchesHelp('說明書怎麼寫')).toBe(false);
  });

  it('Mac 顯示 ⌘，其他顯示 Ctrl', () => {
    expect(isMacPlatform({ platform: 'MacIntel' })).toBe(true);
    expect(modKeyLabel({ platform: 'MacIntel' })).toBe('⌘');
    expect(modKeyLabel({ platform: 'Win32', userAgent: 'Mozilla/5.0 (Windows NT 10.0)' })).toBe('Ctrl');
    expect(modKeyLabel(null)).toBe('Ctrl');
  });
});
