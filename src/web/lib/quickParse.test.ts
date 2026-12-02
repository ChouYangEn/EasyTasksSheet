import { describe, expect, it } from 'vitest';
import {
  dueChipText,
  matchMembers,
  matchProjects,
  parseQuickAdd,
  parseQuickDate,
  parseStoredProjectId,
  pickDefaultProject,
  planQuickCreate,
  type QuickParseContext,
} from './quickParse.ts';

// 2026-12-01 是週二
const TODAY = '2026-12-01';

const MEMBERS = [
  { id: 1, username: 'admin', displayName: '管理員' },
  { id: 2, username: 'manager', displayName: '管理者' },
  { id: 3, username: 'peer', displayName: '張晴恩' },
  { id: 4, username: 'bohan', displayName: '陳柏翰' },
  { id: 5, username: 'yijun', displayName: '陳怡君' },
  { id: 6, username: 'alice', displayName: 'Alice Chen' },
];
const PROJECTS = [
  { id: 10, name: '實驗室日常' },
  { id: 11, name: '國科會期末報告' },
  { id: 12, name: '國科會期中報告' },
  { id: 13, name: '感測資料平台' },
  { id: 14, name: '視覺抓取機械手臂' },
  { id: 15, name: 'Lab Ops' },
];

const ctx = (extra: Partial<QuickParseContext> = {}): QuickParseContext => ({
  today: TODAY,
  members: MEMBERS,
  projects: PROJECTS,
  meId: 4,
  ...extra,
});
const parse = (raw: string, extra: Partial<QuickParseContext> = {}) => parseQuickAdd(raw, ctx(extra));

describe('parseQuickAdd：日期', () => {
  it('開頭的日期', () => {
    const r = parse('明天 交週報');
    expect(r.title).toBe('交週報');
    expect(r.date).toEqual({ raw: '明天', value: '2026-12-02' });
    expect(r.assignee).toBeNull();
    expect(r.project).toBeNull();
  });

  it('結尾的日期', () => {
    expect(parse('交週報 明天')).toMatchObject({ title: '交週報', date: { value: '2026-12-02' } });
    expect(parse('交週報 今天').date?.value).toBe('2026-12-01');
    expect(parse('交週報 後天').date?.value).toBe('2026-12-03');
    expect(parse('交週報 下週五').date?.value).toBe('2026-12-11');
    // 週三：本週那天（12/2）
    expect(parse('交週報 週三').date?.value).toBe('2026-12-02');
    // 週一已過 → 下週一
    expect(parse('交週報 週一').date?.value).toBe('2026-12-07');
    expect(parse('交週報 +3').date?.value).toBe('2026-12-04');
    expect(parse('交週報 12/5').date?.value).toBe('2026-12-05');
    expect(parse('交週報 12月5日').date?.value).toBe('2026-12-05');
    expect(parse('交週報 2027-01-15').date?.value).toBe('2027-01-15');
    expect(parse('交週報 月底').date?.value).toBe('2026-12-31');
    expect(parse('report tomorrow').date?.value).toBe('2026-12-02');
  });

  it('標題中間的字不解析', () => {
    for (const raw of [
      '跟廠商確認明天的會議',
      '跟廠商確認 明天 的會議',
      '確認 12/5 的場地',
      '問 @peer 的意見 再說',
    ]) {
      const r = parse(raw);
      expect(r.title).toBe(raw);
      expect(r.date).toBeNull();
      expect(r.assignee).toBeNull();
      expect(r.project).toBeNull();
    }
  });

  it('沒有空白隔開就不算（黏在標題上的「明天」是標題的一部分）', () => {
    expect(parse('明天交週報')).toMatchObject({ title: '明天交週報', date: null });
    expect(parse('交週報明天')).toMatchObject({ title: '交週報明天', date: null });
  });

  it('同一端的第二個日期留在標題', () => {
    expect(parse('明天 後天 交週報')).toMatchObject({ title: '後天 交週報', date: { value: '2026-12-02' } });
    // 開頭先取；結尾的同類留在標題
    expect(parse('明天 交週報 12/5')).toMatchObject({ title: '交週報 12/5', date: { value: '2026-12-02' } });
  });

  it('容易誤判的寫法不當成日期', () => {
    for (const raw of [
      '版本 3.5',
      '章節 3-1',
      '溫度 -2',
      'plan t',
      '補紀錄 昨天',
      '回顧 3天前',
      '任務 1',
      '買 5',
    ]) {
      expect(parse(raw)).toMatchObject({ title: raw, date: null });
    }
  });

  it('沒寫年份、已過去很久的月日當作明年', () => {
    expect(parseQuickDate('1/5', TODAY)).toBe('2027-01-05');
    expect(parseQuickDate('1月5日', TODAY)).toBe('2027-01-05');
    // 最近才過的日期維持今年（補登已經逾期的事）
    expect(parseQuickDate('11/28', TODAY)).toBe('2026-11-28');
    // 有寫年份就照寫的
    expect(parseQuickDate('2026/1/5', TODAY)).toBe('2026-01-05');
    expect(parseQuickDate('2/30', TODAY)).toBeNull();
  });

  it('只有日期：標題是空的（畫面會請使用者補標題）', () => {
    expect(parse('明天')).toMatchObject({ title: '', date: { value: '2026-12-02' } });
    expect(parse('   ')).toMatchObject({ title: '', date: null });
    expect(parse('')).toMatchObject({ title: '', date: null });
  });
});

describe('parseQuickAdd：@人', () => {
  it('帳號或顯示名稱，唯一就直接選定', () => {
    expect(parse('交週報 @peer').assignee).toMatchObject({ raw: '@peer', picked: { id: 3 } });
    expect(parse('交週報 @晴恩')).toMatchObject({ title: '交週報', assignee: { picked: { id: 3 } } });
    expect(parse('@張晴恩 交週報')).toMatchObject({ title: '交週報', assignee: { picked: { id: 3 } } });
    expect(parse('交週報 @ALICE').assignee?.picked?.id).toBe(6);
  });

  it('@我 / @me 是自己', () => {
    expect(parse('交週報 @我').assignee?.picked?.id).toBe(4);
    expect(parse('交週報 @me').assignee?.picked?.id).toBe(4);
    expect(parse('交週報 @自己').assignee?.picked?.id).toBe(4);
  });

  it('不唯一：給候選、不猜', () => {
    const r = parse('交週報 @陳');
    expect(r.title).toBe('交週報');
    expect(r.assignee?.picked).toBeNull();
    expect(r.assignee?.candidates.map((m) => m.id)).toEqual([4, 5]);
    // 「管理」同時是兩個人名字的開頭
    expect(parse('@管理 交週報').assignee?.candidates.map((m) => m.id)).toEqual([1, 2]);
  });

  it('不唯一時，使用者點選的候選生效；點的人不在候選裡就不算', () => {
    expect(parse('交週報 @陳', { picks: { assignee: 5 } }).assignee?.picked?.id).toBe(5);
    expect(parse('交週報 @陳', { picks: { assignee: 3 } }).assignee?.picked).toBeNull();
    // 改成打得更完整就不需要點選
    expect(parse('交週報 @陳怡', { picks: { assignee: 4 } }).assignee?.picked?.id).toBe(5);
  });

  it('完全相同優先於開頭相同', () => {
    const members = [...MEMBERS, { id: 7, username: 'chen', displayName: '陳' }];
    expect(parse('交週報 @陳', { members }).assignee?.picked?.id).toBe(7);
  });

  it('對不到任何人：留在標題並回報', () => {
    const r = parse('交週報 @不存在');
    expect(r.title).toBe('交週報 @不存在');
    expect(r.assignee).toBeNull();
    expect(r.unmatched).toEqual([{ kind: 'assignee', raw: '@不存在', query: '不存在' }]);
    // 只有一段時不重複回報
    expect(parse('@不存在').unmatched).toHaveLength(1);
  });

  it('單獨的 @ 與信箱不解析', () => {
    expect(parse('交週報 @')).toMatchObject({ title: '交週報 @', assignee: null, unmatched: [] });
    expect(parse('寄給 a@peer')).toMatchObject({ title: '寄給 a@peer', assignee: null, unmatched: [] });
  });
});

describe('parseQuickAdd：#專案', () => {
  it('專案名稱前綴，唯一就選定', () => {
    expect(parse('交週報 #感測')).toMatchObject({ title: '交週報', project: { picked: { id: 13 } } });
    expect(parse('#lab 交週報')).toMatchObject({ title: '交週報', project: { picked: { id: 15 } } });
    expect(parse('交週報 #國科會期末').project?.picked?.id).toBe(11);
  });

  it('前綴不唯一：給候選；點選後生效', () => {
    const r = parse('交週報 #國科會');
    expect(r.project?.picked).toBeNull();
    expect(r.project?.candidates.map((p) => p.id)).toEqual([11, 12]);
    expect(parse('交週報 #國科會', { picks: { project: 12 } }).project?.picked?.id).toBe(12);
  });

  it('前綴優先於包含；沒有前綴符合時才用包含', () => {
    const projects = [...PROJECTS, { id: 16, name: '報告範本' }];
    expect(matchProjects('報告', projects).map((p) => p.id)).toEqual([16]);
    expect(matchProjects('期末', PROJECTS).map((p) => p.id)).toEqual([11]);
  });

  it('對不到專案：留在標題（例如 issue 編號）', () => {
    const r = parse('修 bug #3');
    expect(r).toMatchObject({ title: '修 bug #3', project: null });
    expect(r.unmatched).toEqual([{ kind: 'project', raw: '#3', query: '3' }]);
  });
});

describe('parseQuickAdd：多個指令、空白與全形符號', () => {
  it('開頭和結尾可以各有好幾個', () => {
    const r = parse('明天 交週報 @晴恩 #感測');
    expect(r).toMatchObject({
      title: '交週報',
      date: { value: '2026-12-02' },
      assignee: { picked: { id: 3 } },
      project: { picked: { id: 13 } },
    });
    expect(parse('#感測 @peer 下週五 交週報')).toMatchObject({
      title: '交週報',
      date: { value: '2026-12-11' },
      assignee: { picked: { id: 3 } },
      project: { picked: { id: 13 } },
    });
    expect(parse('交週報 #感測 +3 @peer')).toMatchObject({
      title: '交週報',
      date: { value: '2026-12-04' },
      assignee: { picked: { id: 3 } },
      project: { picked: { id: 13 } },
    });
  });

  it('同類的第二個留在標題', () => {
    expect(parse('交週報 @peer @alice')).toMatchObject({
      title: '交週報 @peer',
      assignee: { picked: { id: 6 } },
    });
  });

  it('遇到對不到的就停，裡面的不再往內剝', () => {
    expect(parse('交週報 明天 @不存在')).toMatchObject({ title: '交週報 明天 @不存在', date: null });
    expect(parse('交週報 @不存在 明天')).toMatchObject({
      title: '交週報 @不存在',
      date: { value: '2026-12-02' },
    });
  });

  it('前後多餘空白、全形空白、標題內的空白', () => {
    expect(parse('   明天   交 週報   ')).toMatchObject({ title: '交 週報', date: { value: '2026-12-02' } });
    expect(parse('明天　交週報　＠晴恩')).toMatchObject({
      title: '交週報',
      date: { value: '2026-12-02' },
      assignee: { raw: '＠晴恩', picked: { id: 3 } },
    });
  });

  it('全形符號與全形數字', () => {
    expect(parse('交週報 ＃感測').project?.picked?.id).toBe(13);
    expect(parse('交週報 ＋３').date?.value).toBe('2026-12-04');
    expect(parse('交週報 １２／５').date?.value).toBe('2026-12-05');
  });

  it('使用者點掉的那段字留在標題；之後再打別的仍會解析', () => {
    expect(parse('明天 交週報 @peer', { literal: ['明天'] })).toMatchObject({
      title: '明天 交週報',
      date: null,
      assignee: { picked: { id: 3 } },
    });
    expect(parse('交週報 @peer #感測', { literal: ['@peer'] })).toMatchObject({
      title: '交週報 @peer',
      assignee: null,
      project: { picked: { id: 13 } },
    });
    expect(parse('交週報 #感測', { literal: ['#感測'] })).toMatchObject({
      title: '交週報 #感測',
      project: null,
    });
    // 點掉結尾的「下週五」之後又補了一個日期：新的那個照常解析
    expect(parse('交報告 下週五 12/5', { literal: ['下週五'] })).toMatchObject({
      title: '交報告 下週五',
      date: { value: '2026-12-05' },
    });
    // 開頭的被點掉後，結尾的同類接手
    expect(parse('明天 交報告 下週五', { literal: ['明天'] })).toMatchObject({
      title: '明天 交報告',
      date: { value: '2026-12-11' },
    });
    expect(parse('明天 交報告 下週五', { literal: ['明天', '下週五'] })).toMatchObject({
      title: '明天 交報告 下週五',
      date: null,
    });
  });
});

describe('planQuickCreate（命令面板：沒有候選可點）', () => {
  const plan = (raw: string) => planQuickCreate(raw, ctx());
  it('唯一的指令照常帶入', () => {
    expect(plan('明天 交週報')).toEqual({
      title: '交週報',
      dueDate: '2026-12-02',
      assignee: null,
      project: null,
    });
    expect(plan('交週報 @晴恩 #感測 下週五')).toMatchObject({
      title: '交週報',
      dueDate: '2026-12-11',
      assignee: { id: 3 },
      project: { id: 13 },
    });
  });
  it('不唯一的 @ / # 不猜，留在標題；其餘照常', () => {
    expect(plan('交週報 @陳')).toEqual({ title: '交週報 @陳', dueDate: null, assignee: null, project: null });
    expect(plan('明天 交週報 #國科會')).toMatchObject({
      title: '交週報 #國科會',
      dueDate: '2026-12-02',
      project: null,
    });
    expect(plan('交週報 @陳 #國科會')).toMatchObject({
      title: '交週報 @陳 #國科會',
      assignee: null,
      project: null,
    });
    // 留在標題的那一段擋在外面，裡面的不再往內剝
    expect(plan('交週報 明天 @陳')).toMatchObject({ title: '交週報 明天 @陳', dueDate: null });
  });
  it('只有指令、沒有標題：整句當標題', () => {
    expect(plan('明天')).toEqual({ title: '明天', dueDate: null, assignee: null, project: null });
    expect(plan(' 12/5 @peer ')).toEqual({
      title: '12/5 @peer',
      dueDate: null,
      assignee: null,
      project: null,
    });
  });
  it('中間的字不動', () => {
    expect(plan('跟廠商確認明天的會議')).toMatchObject({ title: '跟廠商確認明天的會議', dueDate: null });
  });
});

describe('matchMembers', () => {
  it('空字串不比對；沒有目前使用者時「我」照一般名稱比對', () => {
    expect(matchMembers('', MEMBERS, 4)).toEqual([]);
    expect(matchMembers('我', MEMBERS, null)).toEqual([]);
  });
  it('包含比對：名字的後半也找得到', () => {
    expect(matchMembers('柏翰', MEMBERS).map((m) => m.id)).toEqual([4]);
    expect(matchMembers('chen', MEMBERS).map((m) => m.id)).toEqual([6]);
  });
});

describe('dueChipText', () => {
  it('近的用今天 / 明天 / 後天，其餘用星期', () => {
    expect(dueChipText('2026-12-01', TODAY)).toBe('今天 12/01');
    expect(dueChipText('2026-12-02', TODAY)).toBe('明天 12/02');
    expect(dueChipText('2026-12-03', TODAY)).toBe('後天 12/03');
    expect(dueChipText('2026-12-11', TODAY)).toBe('週五 12/11');
    expect(dueChipText('2026-11-30', TODAY)).toBe('昨天 11/30');
    expect(dueChipText('2027-01-05', TODAY)).toBe('週二 2027/01/05');
  });
});

describe('pickDefaultProject', () => {
  const available = new Set([10, 11, 12]);
  it('呼叫端指定的優先', () => {
    expect(
      pickDefaultProject({
        contextProjectId: 12,
        filterProjectIds: [10],
        lastProjectId: 11,
        availableIds: available,
      }),
    ).toEqual({ id: 12, source: 'context' });
  });
  it('頁面有專案篩選就用它', () => {
    expect(
      pickDefaultProject({ filterProjectIds: [10], lastProjectId: 11, availableIds: available }),
    ).toEqual({
      id: 10,
      source: 'filter',
    });
    // 篩選選了好幾個：其中有上次用的就用它，否則第一個
    expect(
      pickDefaultProject({ filterProjectIds: [10, 11], lastProjectId: 11, availableIds: available }),
    ).toEqual({
      id: 11,
      source: 'filter',
    });
    expect(
      pickDefaultProject({ filterProjectIds: [10, 12], lastProjectId: 11, availableIds: available }),
    ).toEqual({
      id: 10,
      source: 'filter',
    });
  });
  it('沒有篩選時用上次使用的專案；已封存 / 刪除的不算', () => {
    expect(pickDefaultProject({ filterProjectIds: [], lastProjectId: 11, availableIds: available })).toEqual({
      id: 11,
      source: 'last',
    });
    expect(
      pickDefaultProject({ filterProjectIds: [], lastProjectId: 99, availableIds: available }),
    ).toBeNull();
    expect(pickDefaultProject({ filterProjectIds: [], lastProjectId: 99, availableIds: null })).toEqual({
      id: 99,
      source: 'last',
    });
  });
  it('都沒有：交給後端預設', () => {
    expect(
      pickDefaultProject({ filterProjectIds: [], lastProjectId: null, availableIds: available }),
    ).toBeNull();
  });
});

describe('parseStoredProjectId', () => {
  it('只接受正整數', () => {
    expect(parseStoredProjectId('12')).toBe(12);
    expect(parseStoredProjectId(null)).toBeNull();
    expect(parseStoredProjectId('')).toBeNull();
    expect(parseStoredProjectId('0')).toBeNull();
    expect(parseStoredProjectId('abc')).toBeNull();
    expect(parseStoredProjectId('1.5')).toBeNull();
  });
});
