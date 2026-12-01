import type { AutomationAction } from '../../../shared/automations.ts';

/*
 * 動作類型註冊表（純邏輯；表單欄位在 ActionEditors.tsx 的 ACTION_EDITORS）。docs/design/automations.md「擴充動作」
 *
 * 新增一種動作（例如寄 Email、發 webhook）：
 * 1. 後端 server/app/automations.py 寫 ActionHandler 子類別並 register_action()
 * 2. 這裡在 ACTION_DEFS 加一個項目（label、預設值、描述句、檢查）
 * 3. ActionEditors.tsx 的 ACTION_EDITORS 加對應的表單欄位元件
 * 沒有「目標任務」的動作（通知類）把 hasTarget 設為 false，畫面就不顯示「對哪個任務」。
 */

/** 描述句需要查名稱時用（找不到時回傳後備文字） */
export type Lookups = {
  statusName: (id: number | null | undefined) => string;
  userName: (id: number | null | undefined) => string;
  projectName: (id: number) => string;
  /** 任務標題（已刪除或不存在時帶註記） */
  taskTitle: (id: number | null | undefined) => string;
  propertyName: (id: number) => string;
  optionLabel: (propertyId: number, optionId: string) => string;
};

export type ActionDef = {
  type: string;
  /** 選單上的名稱 */
  label: string;
  /** 是否需要選「對哪個任務」 */
  hasTarget: boolean;
  /** 新增此動作時的預設設定（不含 type / target / taskId） */
  defaults: (env: { doneStatusId: number | null }) => Record<string, unknown>;
  /** 動詞片語，target 為已組好的目標文字（例如「本任務」「觸發的任務」「『審查』」） */
  describe: (action: AutomationAction, target: string, lk: Lookups) => string;
  /** 設定不完整時回傳提示（給表單顯示）；完整時 null */
  validate: (action: AutomationAction) => string | null;
};

const num = (v: unknown): number | null => (typeof v === 'number' ? v : null);

export const ACTION_DEFS: ActionDef[] = [
  {
    type: 'set_status',
    label: '改狀態',
    hasTarget: true,
    defaults: ({ doneStatusId }) => ({ statusId: doneStatusId }),
    describe: (a, target, lk) => `把${target}設為「${lk.statusName(num(a.statusId))}」`,
    validate: (a) => (num(a.statusId) == null ? '請選擇要改成的狀態' : null),
  },
  {
    type: 'set_assignee',
    label: '改負責人',
    hasTarget: true,
    defaults: () => ({ assigneeId: null }),
    describe: (a, target, lk) =>
      num(a.assigneeId) == null
        ? `取消${target}的負責人`
        : `把${target}指派給 ${lk.userName(num(a.assigneeId))}`,
    validate: () => null,
  },
  {
    type: 'add_comment',
    label: '在討論區留言',
    hasTarget: true,
    defaults: () => ({ body: '' }),
    describe: (a, target) => {
      const body = typeof a.body === 'string' ? a.body.trim() : '';
      const short = body.length > 30 ? `${body.slice(0, 29)}…` : body;
      return `在${target}的討論區留言「${short}」`;
    },
    validate: (a) =>
      typeof a.body !== 'string' || !a.body.trim()
        ? '請輸入留言內容'
        : a.body.length > 2000
          ? '留言內容最多 2000 字'
          : null,
  },
];

export const ACTION_BY_TYPE: ReadonlyMap<string, ActionDef> = new Map(ACTION_DEFS.map((d) => [d.type, d]));

/** 未登錄的動作類型（例如較新版本的伺服器建立的）：只顯示類型代碼 */
export function actionDef(type: string): ActionDef {
  return (
    ACTION_BY_TYPE.get(type) ?? {
      type,
      label: type,
      hasTarget: false,
      defaults: () => ({}),
      describe: () => `執行「${type}」`,
      validate: () => null,
    }
  );
}
