import {
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ClipboardEvent,
  type CSSProperties,
  type FocusEvent,
  type KeyboardEvent,
  type ReactNode,
  type RefObject,
} from 'react';
import { createPortal } from 'react-dom';
import type { Task, TaskCreateInput } from '../../../shared/tasks.ts';
import { useCurrentUser } from '../../lib/auth.ts';
import { notifyError } from '../../lib/errorToast.ts';
import { todayString } from '../../lib/format.ts';
import { useProjects, useStatuses, useUsers } from '../../lib/hooks.ts';
import { openTask } from '../../lib/openTask.ts';
import { dueChipText, parseQuickAdd, pickDefaultProject, type QuickMatch } from '../../lib/quickParse.ts';
import { GLOBAL_QUICKADD_ATTR } from '../../lib/shortcuts.ts';
import { notifyTaskCreated } from '../../lib/toast.ts';
import { useTaskFilters } from '../../lib/useTaskFilters.ts';
import { Button, Icon, Input, Kbd } from '../../ui/index.ts';
import { useOptimisticCreate } from './data.ts';
import { parseTitle, TITLE_MAX } from './model.ts';
import { rememberLastProject, useLastProject } from './quickAddPrefs.ts';
import './quickadd.css';

export type QuickAddProps = {
  /** 建立時一併帶入的欄位（如 statusId、projectId、assigneeId、sortOrder） */
  defaults?: Omit<Partial<TaskCreateInput>, 'title'>;
  /** 滿寬（Header 以外的引用處） */
  fullWidth?: boolean;
  placeholder?: string;
  /** Header 的全域實例（快捷鍵 N 聚焦此實例；只應有一個） */
  global?: boolean;
  /**
   * 聰明模式（docs/design/ui-b-p1.md）：預設指派給自己、看得懂開頭或結尾的日期 / @人 / #專案，
   * 並在輸入框下方以標籤顯示「會建立成什麼」。預設只有全域實例開啟；
   * 清單插入列、看板欄尾維持「照所在群組 / 欄帶入」的原行為。
   */
  smart?: boolean;
  /** 建立成功後的回呼 */
  onCreated?: (task: Task) => void;
  className?: string;
  /** 無邊框的插入列外觀（List 群組底部） */
  bare?: boolean;
  /** 輸入框內 Esc 時的回呼（插入列回到列 focus）；未提供則清空並失焦 */
  onEscape?: () => void;
  /** 無障礙名稱（預設：全域實例「快速新增任務」，其餘同 placeholder） */
  label?: string;
  /**
   * 手機底部新增面板用（docs/design/ui-b-p4.md §3）：聰明模式，標籤面板直接排在輸入框下方（不浮動、一直顯示），
   * 多一顆「建立」按鈕，專案標籤可以點開改選。送出後呼叫 onSubmitted（面板據此關閉）。
   */
  sheet?: boolean;
  /** 送出被接受（通過檢查、已開始建立）時的回呼 */
  onSubmitted?: () => void;
};

type Notice = { kind: 'outside'; id: number } | { kind: 'error'; message: string } | null;

/** 一次輸入的內容：文字、使用者點掉的那幾段字（留在標題）、從候選點選的對象 */
type Draft = { text: string; literal: string[]; picks: { assignee?: number; project?: number } };
const EMPTY_DRAFT: Draft = { text: '', literal: [], picks: {} };

const PANEL_MAX_WIDTH = 560;
const PANEL_MARGIN = 12;
/** 候選最多列幾個（再多就請使用者多打幾個字） */
const MAX_CANDIDATES = 6;

/**
 * 插槽：快速新增任務。
 * Enter → 立即樂觀插入（清單末端出現暫時列）並清空輸入、保持 focus，可連續新增；
 * 失敗則移除暫時列、還原輸入內容並顯示錯誤。新任務不在目前篩選範圍時提示並可開啟。
 * 專案預設：頁面的專案篩選 → 上次使用的專案 → 後端預設。貼上換行轉為空白。
 * 中文輸入法組字中的 Enter 不送出。聰明模式見 QuickAddProps.smart。
 */
export function QuickAdd({
  defaults,
  fullWidth,
  placeholder = '新增任務，按 Enter 建立',
  global,
  smart,
  onCreated,
  className = '',
  bare,
  onEscape,
  label,
  sheet,
  onSubmitted,
}: QuickAddProps) {
  const smartOn = smart ?? (!!global || !!sheet);
  const [draft, setDraft] = useState<Draft>(EMPTY_DRAFT);
  const [active, setActive] = useState(false);
  const [notice, setNotice] = useState<Notice>(null);
  const [pending, setPending] = useState(0);
  const [success, setSuccess] = useState(false);
  /** 使用者點掉「指派給 我」/ 預設專案：連續新增時保持，離開且輸入框是空的才恢復 */
  const [noSelf, setNoSelf] = useState(false);
  const [noProject, setNoProject] = useState(false);
  /** 底部新增面板：從專案標籤點選的專案（優先於預設專案，打了 #專案 時以打的為準） */
  const [pickedProject, setPickedProject] = useState<number | null>(null);
  const [pickingProject, setPickingProject] = useState(false);
  const create = useOptimisticCreate();
  const { filters } = useTaskFilters();
  const statuses = useStatuses().data;
  const projects = useProjects().data;
  const users = useUsers().data;
  const me = useCurrentUser();
  const lastProject = useLastProject();
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const panelRef = useRef<HTMLDivElement | null>(null);
  const composing = useRef(false);
  const msgId = useId();
  const chipsId = useId();

  useEffect(() => {
    if (!notice || notice.kind === 'error') return;
    const t = window.setTimeout(() => setNotice(null), 5000);
    return () => window.clearTimeout(t);
  }, [notice]);
  useEffect(() => {
    if (!success) return;
    const t = window.setTimeout(() => setSuccess(false), 1200);
    return () => window.clearTimeout(t);
  }, [success]);

  const today = todayString();
  const members = useMemo(() => (users ?? []).filter((u) => u.isActive), [users]);
  const liveProjects = useMemo(
    () => (projects ?? []).filter((p) => !p.isArchived).sort((a, b) => a.sortOrder - b.sortOrder),
    [projects],
  );
  const meId = me?.id ?? null;
  const parsed = useMemo(
    () =>
      smartOn
        ? parseQuickAdd(draft.text, {
            today,
            members,
            projects: liveProjects,
            meId,
            literal: draft.literal,
            picks: draft.picks,
          })
        : null,
    [smartOn, draft, today, members, liveProjects, meId],
  );

  // ── 這次會建立成什麼 ──
  const titleText = parsed ? parsed.title : draft.text;
  const tooLong = titleText.trim().length > TITLE_MAX;
  const dueDate = parsed?.date?.value;

  const typedAssignee = parsed?.assignee?.picked ?? null;
  const fixedAssignee = defaults?.assigneeId; // 呼叫端指定（含明確的 null = 未指派）
  const selfDefault = smartOn && fixedAssignee === undefined && !noSelf && meId != null;
  const assigneeId: number | null | undefined = typedAssignee
    ? typedAssignee.id
    : fixedAssignee !== undefined
      ? fixedAssignee
      : selfDefault
        ? meId
        : undefined;

  const typedProject = parsed?.project?.picked ?? null;
  const defaultProjectRaw = pickDefaultProject({
    contextProjectId: defaults?.projectId,
    filterProjectIds: filters.project,
    lastProjectId: lastProject,
    availableIds: projects ? new Set(liveProjects.map((p) => p.id)) : null,
  });
  const defaultProject = noProject && defaultProjectRaw?.source !== 'context' ? null : defaultProjectRaw;
  const chosenProject =
    pickedProject != null ? (liveProjects.find((p) => p.id === pickedProject) ?? null) : null;
  const projectId = typedProject?.id ?? chosenProject?.id ?? defaultProject?.id;
  const fallbackProject = liveProjects[0];
  /** 底部新增面板的專案標籤上顯示的專案（點選的 → 預設的 → 系統預設） */
  const sheetProject =
    chosenProject ?? liveProjects.find((p) => p.id === defaultProject?.id) ?? fallbackProject;

  /** 還沒決定的 @ / #（符合好幾個、尚未點選） */
  const unresolved: { kind: 'assignee' | 'project'; raw: string } | null =
    parsed?.assignee && !parsed.assignee.picked
      ? { kind: 'assignee', raw: parsed.assignee.raw }
      : parsed?.project && !parsed.project.picked
        ? { kind: 'project', raw: parsed.project.raw }
        : null;

  const clearError = () => setNotice((n) => (n?.kind === 'error' ? null : n));
  const focusInput = () => inputRef.current?.focus();

  const submit = () => {
    if (unresolved) {
      setNotice({
        kind: 'error',
        message: `「${unresolved.raw}」符合好幾${unresolved.kind === 'assignee' ? '位成員' : '個專案'}，請先點選一個`,
      });
      return;
    }
    const title = parseTitle(titleText);
    if (!title.ok) {
      // 整個是空的：不動作；只打了日期 / 人 / 專案、還沒有標題：請使用者補
      if (draft.text.trim())
        setNotice({ kind: 'error', message: titleText.trim() ? title.error : '請輸入任務標題' });
      return;
    }
    const input: TaskCreateInput = {
      ...defaults,
      ...(projectId !== undefined && { projectId }),
      ...(assigneeId !== undefined && { assigneeId }),
      ...(dueDate && { dueDate }),
      title: title.value,
    };
    const firstStatus = [...(statuses ?? [])].sort((a, b) => a.sortOrder - b.sortOrder)[0];
    const now = Date.now();
    const temp: Omit<Task, 'id'> = {
      projectId: input.projectId ?? fallbackProject?.id ?? 0,
      title: input.title,
      description: '',
      statusId: input.statusId ?? firstStatus?.id ?? 0,
      assigneeId: input.assigneeId ?? null,
      priority: input.priority ?? 'none',
      startDate: null,
      dueDate: input.dueDate ?? null,
      estimateHours: null,
      progress: 0,
      sortOrder: Number.MAX_SAFE_INTEGER,
      custom: {},
      createdBy: me?.id ?? null,
      updatedBy: me?.id ?? null,
      deletedAt: null,
      createdAt: now,
      updatedAt: now,
    };
    const typed = draft;
    setDraft(EMPTY_DRAFT);
    setNotice(null);
    setPending((n) => n + 1);
    focusInput();
    onSubmitted?.();
    // 「重試」以相同參數重送（toast 動作）
    const retry = (): Promise<unknown> =>
      create(input, temp, filters).then(
        ({ task }) => notifyTaskCreated(task, openTask),
        (err: unknown) => notifyError(err, retry),
      );
    create(input, temp, filters)
      .then(({ task, matches }) => {
        setSuccess(true);
        rememberLastProject(task.projectId);
        // 建立成功由 toast 告知（連續新增時合併）；不在篩選範圍時另於輸入框下方提示
        setNotice(matches ? null : { kind: 'outside', id: task.id });
        notifyTaskCreated(task, openTask);
        onCreated?.(task);
      })
      .catch((err: unknown) => {
        // 失敗：暫時列已移除；還原輸入內容（若使用者尚未輸入新內容），再出現 toast
        setDraft((cur) => (cur.text ? cur : typed));
        notifyError(err, retry);
      })
      .finally(() => setPending((n) => n - 1));
  };

  const resetAll = () => {
    setDraft(EMPTY_DRAFT);
    setNotice(null);
    setNoSelf(false);
    setNoProject(false);
    setPickedProject(null);
    setPickingProject(false);
  };

  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    e.stopPropagation();
    // 中文輸入法組字中：Enter 是「選字 / 確認組字」，不是送出。
    // isComposing 之外再看 keyCode 229（Safari 在 compositionend 之後才送出這個 keydown）與自己記的組字狀態。
    if (e.nativeEvent.isComposing || e.keyCode === 229 || composing.current) return;
    if (e.key === 'Enter') {
      e.preventDefault();
      submit();
    } else if (e.key === 'Escape') {
      e.preventDefault();
      resetAll();
      if (onEscape) onEscape();
      else inputRef.current?.blur();
    } else if (e.key === 'Tab' && !e.shiftKey && !sheet) {
      // 標籤面板在 body 底下（portal），Tab 順序接不到；手動把焦點送進去
      const first = panelRef.current?.querySelector<HTMLElement>('button');
      if (first) {
        e.preventDefault();
        first.focus();
      }
    }
  };

  const onPanelKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      focusInput();
      return;
    }
    // 底部新增面板的標籤就在輸入框後面，Tab 照文件順序走
    if (e.key !== 'Tab' || sheet) return;
    const buttons = [...(panelRef.current?.querySelectorAll<HTMLElement>('button') ?? [])];
    const index = buttons.indexOf(document.activeElement as HTMLElement);
    if (e.shiftKey && index === 0) {
      e.preventDefault();
      focusInput();
    } else if (!e.shiftKey && index === buttons.length - 1) {
      // 最後一個：先把焦點放回輸入框、不擋預設行為，瀏覽器會接著跳到輸入框之後的元件
      focusInput();
    }
  };

  const onPaste = (e: ClipboardEvent<HTMLInputElement>) => {
    const text = e.clipboardData.getData('text');
    if (!/[\r\n]/.test(text)) return;
    e.preventDefault();
    const el = e.currentTarget;
    const clean = text.replace(/\s*\r?\n\s*/g, ' ');
    const cur = draft.text;
    const start = el.selectionStart ?? cur.length;
    const end = el.selectionEnd ?? cur.length;
    setDraft({ ...draft, text: cur.slice(0, start) + clean + cur.slice(end) });
  };

  const onWrapBlur = (e: FocusEvent<HTMLDivElement>) => {
    const next = e.relatedTarget as Node | null;
    if (next && (wrapRef.current?.contains(next) || panelRef.current?.contains(next))) return;
    setActive(false);
    composing.current = false;
    if (!draft.text.trim()) {
      setNoSelf(false);
      setNoProject(false);
    }
  };

  // ── 標籤的動作（做完把焦點放回輸入框，可以直接按 Enter）──
  const makeLiteral = (raw: string) => {
    setDraft((d) => ({ ...d, literal: d.literal.includes(raw) ? d.literal : [...d.literal, raw] }));
    clearError();
    focusInput();
  };
  const pick = (kind: 'assignee' | 'project', id: number) => {
    setDraft((d) => ({ ...d, picks: { ...d.picks, [kind]: id } }));
    clearError();
    focusInput();
  };
  const setSelf = (on: boolean) => {
    setNoSelf(!on);
    focusInput();
  };
  const dropDefaultProject = () => {
    setNoProject(true);
    focusInput();
  };

  const isError = notice?.kind === 'error' || tooLong;
  const end = success ? (
    <span className="flex px-2" style={{ color: 'var(--color-success)' }}>
      <Icon name="check" />
    </span>
  ) : !active && global ? (
    <span className="flex px-2">
      <Kbd>N</Kbd>
    </span>
  ) : null;

  const message: ReactNode = tooLong ? (
    <span style={{ color: 'var(--color-danger-text)' }}>標題不可超過 {TITLE_MAX} 字</span>
  ) : notice?.kind === 'error' ? (
    <span style={{ color: 'var(--color-danger-text)' }}>{notice.message}</span>
  ) : notice?.kind === 'outside' ? (
    <span className="tl-outside-notice">
      已建立，但不在目前篩選範圍 ·{' '}
      <button
        type="button"
        className="tl-linkbtn"
        onMouseDown={(e) => e.preventDefault()}
        onClick={() => openTask(notice.id)}
      >
        開啟
      </button>
    </span>
  ) : null;

  // 底部新增面板：標籤一直顯示（不必等輸入框取得焦點），也不需要浮動定位
  const showing = active || !!sheet;
  const panelOpen = smartOn && (showing || message != null);
  const floatStyle = usePanelPosition(wrapRef, panelOpen && !sheet);

  let panel: ReactNode = null;
  if (parsed && panelOpen && (sheet || floatStyle)) {
    const assigneeName = (id: number) =>
      id === meId ? '我' : (members.find((m) => m.id === id)?.displayName ?? '成員');
    const projectName = (id: number) => liveProjects.find((p) => p.id === id)?.name;
    const defaultProjectName = defaultProject ? projectName(defaultProject.id) : undefined;
    panel = (
      <div
        ref={panelRef}
        className={`qa-panel${sheet ? ' qa-panel--sheet' : ''}`}
        style={sheet ? undefined : (floatStyle ?? undefined)}
        data-quickadd-panel=""
        // 點面板不讓輸入框失焦（點完標籤可以直接繼續打字 / 按 Enter）
        onMouseDown={(e) => e.preventDefault()}
        onKeyDown={onPanelKeyDown}
      >
        {showing && (
          <div id={chipsId} className="qa-chips" role="group" aria-label="會建立的任務">
            <span className="qa-lead">會建立：</span>
            {parsed.date && (
              <Chip
                name="到期"
                value={dueChipText(parsed.date.value, today)}
                title={parsed.date.value}
                removeLabel={`不要到期日，把「${parsed.date.raw}」留在標題`}
                onRemove={() => makeLiteral(parsed.date!.raw)}
              />
            )}
            {typedAssignee ? (
              <Chip
                name="指派給"
                value={assigneeName(typedAssignee.id)}
                removeLabel={`不要照這個指派，把「${parsed.assignee!.raw}」留在標題`}
                onRemove={() => makeLiteral(parsed.assignee!.raw)}
              />
            ) : unresolved?.kind === 'assignee' ? null : selfDefault ? (
              <Chip
                name="指派給"
                value="我"
                title="沒有寫 @人 時，預設指派給自己"
                removeLabel="不要指派給我（改成未指派）"
                onRemove={() => setSelf(false)}
              />
            ) : typeof assigneeId === 'number' ? (
              <Chip name="指派給" value={assigneeName(assigneeId)} neutral />
            ) : (
              <>
                <Chip name="" value="未指派" neutral />
                {noSelf && (
                  <button type="button" className="tl-linkbtn qa-link" onClick={() => setSelf(true)}>
                    指派給我
                  </button>
                )}
              </>
            )}
            {typedProject ? (
              <Chip
                name="專案"
                value={typedProject.name}
                removeLabel={`不要照這個專案，把「${parsed.project!.raw}」留在標題`}
                onRemove={() => makeLiteral(parsed.project!.raw)}
              />
            ) : unresolved?.kind === 'project' ? null : sheet && sheetProject ? (
              <button
                type="button"
                className="qa-chip qa-chip--neutral qa-chip--pick"
                aria-expanded={pickingProject}
                aria-label={`專案：${sheetProject.name}，點擊改選`}
                data-testid="qa-project-chip"
                onClick={() => setPickingProject((v) => !v)}
              >
                <span className="qa-chip-name">專案</span>
                <b className="qa-chip-value">{sheetProject.name}</b>
                <Icon name="chevronDown" size={12} />
              </button>
            ) : defaultProject && defaultProjectName ? (
              <Chip
                name="專案"
                value={defaultProjectName}
                title={
                  defaultProject.source === 'filter'
                    ? '目前頁面篩選的專案'
                    : defaultProject.source === 'last'
                      ? '上次使用的專案'
                      : undefined
                }
                removeLabel={
                  defaultProject.source === 'context' ? undefined : '不要用這個專案（改用預設專案）'
                }
                onRemove={defaultProject.source === 'context' ? undefined : dropDefaultProject}
              />
            ) : fallbackProject ? (
              <Chip name="專案" value={fallbackProject.name} title="預設專案（可以打 #專案 指定）" neutral />
            ) : null}
            {!sheet && (
              <span className="qa-enter">
                <Kbd>Enter</Kbd>
              </span>
            )}
          </div>
        )}
        {sheet && pickingProject && (
          <div className="qa-pick" role="group" aria-label="選擇專案">
            <span className="qa-pick-q">放進哪個專案？</span>
            {liveProjects.map((p) => (
              <button
                key={p.id}
                type="button"
                className="qa-cand"
                aria-pressed={p.id === sheetProject?.id}
                onClick={() => {
                  setPickedProject(p.id);
                  setPickingProject(false);
                  focusInput();
                }}
              >
                {p.name}
              </button>
            ))}
          </div>
        )}
        {showing && parsed.assignee && !parsed.assignee.picked && (
          <Candidates
            match={parsed.assignee}
            question={`「${parsed.assignee.raw}」是哪一位？`}
            unit="位"
            nameOf={(m) => m.displayName}
            detailOf={(m) => `@${m.username}`}
            onPick={(m) => pick('assignee', m.id)}
            onLiteral={() => makeLiteral(parsed.assignee!.raw)}
          />
        )}
        {showing && parsed.project && !parsed.project.picked && (
          <Candidates
            match={parsed.project}
            question={`「${parsed.project.raw}」是哪個專案？`}
            unit="個"
            nameOf={(p) => p.name}
            onPick={(p) => pick('project', p.id)}
            onLiteral={() => makeLiteral(parsed.project!.raw)}
          />
        )}
        {showing &&
          parsed.unmatched.map((u) => (
            <div key={u.raw} className="qa-hint">
              找不到{u.kind === 'assignee' ? '成員' : '專案'}「{u.raw.slice(1)}」，這幾個字會留在標題裡。
            </div>
          ))}
        {showing && !draft.text.trim() && (
          <div className="qa-hint">可以在開頭或結尾加上：明天、下週五、12/5、@人、#專案</div>
        )}
        <div id={msgId} role="status" aria-live="polite" className="qa-message">
          {message}
        </div>
        {sheet && (
          <Button
            variant="primary"
            size="lg"
            fullWidth
            className="qa-submit"
            disabled={!draft.text.trim()}
            onClick={submit}
          >
            建立
          </Button>
        )}
      </div>
    );
  }

  return (
    <div
      ref={wrapRef}
      className={`relative ${fullWidth ? 'w-full' : ''} ${bare ? 'tl-quickadd-bare' : ''} ${className}`}
      onFocus={() => setActive(true)}
      onBlur={onWrapBlur}
    >
      <Input
        ref={inputRef}
        icon={sheet ? undefined : 'plus'}
        size={sheet ? 'lg' : 'md'}
        enterKeyHint={sheet ? 'done' : undefined}
        end={end}
        value={draft.text}
        placeholder={placeholder}
        aria-label={label ?? (global ? '快速新增任務' : placeholder)}
        aria-describedby={smartOn ? `${chipsId} ${msgId}` : msgId}
        aria-busy={pending > 0 || undefined}
        className={`ui-input--keep-border${sheet ? ' qa-sheet-input' : ''}`}
        invalid={isError}
        onChange={(e) => {
          // 整個清空 = 重新開始：之前點掉的字、點選的候選都不再保留
          setDraft(
            e.target.value.trim()
              ? { ...draft, text: e.target.value }
              : { ...EMPTY_DRAFT, text: e.target.value },
          );
          if (notice?.kind === 'error') setNotice(null);
        }}
        onPaste={onPaste}
        onKeyDown={onKeyDown}
        onCompositionStart={() => {
          composing.current = true;
        }}
        onCompositionEnd={() => {
          composing.current = false;
        }}
        {...(global ? { [GLOBAL_QUICKADD_ATTR]: '' } : {})}
      />
      {smartOn ? (
        sheet ? (
          panel
        ) : (
          panel && createPortal(panel, document.body)
        )
      ) : (
        <div
          id={msgId}
          aria-live="polite"
          className="absolute left-0 top-full mt-1 text-xs whitespace-nowrap"
          style={{ zIndex: 'var(--z-popover)' }}
        >
          {message}
        </div>
      )}
    </div>
  );
}

/** 一個「會建立成什麼」的標籤；有 onRemove 才顯示 × */
function Chip({
  name,
  value,
  title,
  neutral,
  removeLabel,
  onRemove,
}: {
  name: string;
  value: string;
  title?: string;
  neutral?: boolean;
  removeLabel?: string;
  onRemove?: () => void;
}) {
  return (
    <span className={`qa-chip${neutral ? ' qa-chip--neutral' : ''}`} title={title}>
      {name && <span className="qa-chip-name">{name}</span>}
      <b className="qa-chip-value">{value}</b>
      {onRemove && (
        <button
          type="button"
          className="qa-chip-x"
          aria-label={`移除：${name ? `${name} ` : ''}${value}`}
          title={removeLabel}
          onClick={onRemove}
        >
          <Icon name="x" size={12} strokeWidth={2} />
        </button>
      )}
    </span>
  );
}

/** @ / # 符合好幾個時的候選：點一個就選定，不替使用者猜 */
function Candidates<T extends { id: number }>({
  match,
  question,
  unit,
  nameOf,
  detailOf,
  onPick,
  onLiteral,
}: {
  match: QuickMatch<T>;
  question: string;
  unit: string;
  nameOf: (item: T) => string;
  /** 名稱相同時用來區分的補充（例如帳號） */
  detailOf?: (item: T) => string;
  onPick: (item: T) => void;
  onLiteral: () => void;
}) {
  const shown = match.candidates.slice(0, MAX_CANDIDATES);
  const more = match.candidates.length - shown.length;
  const names = match.candidates.map(nameOf);
  const label = (item: T) => {
    const name = nameOf(item);
    return detailOf && names.filter((n) => n === name).length > 1 ? `${name}（${detailOf(item)}）` : name;
  };
  return (
    <div className="qa-pick" role="group" aria-label={question}>
      <span className="qa-pick-q">{question}</span>
      {shown.map((item) => (
        <button
          key={item.id}
          type="button"
          className="qa-cand"
          title={detailOf?.(item)}
          onClick={() => onPick(item)}
        >
          {label(item)}
        </button>
      ))}
      {more > 0 && (
        <span className="qa-pick-more">
          還有 {more} {unit}，多打幾個字可以縮小範圍
        </span>
      )}
      <button type="button" className="tl-linkbtn qa-link" onClick={onLiteral}>
        都不是，留在標題
      </button>
    </div>
  );
}

/**
 * 標籤面板的位置：以 portal 掛在 body、fixed 定位在輸入框下緣
 * （頂欄自成一個堆疊層，直接掛在頂欄裡會被任務詳情抽屜蓋住）。
 * 手機寬度：左右各留 12px 滿版；桌面：右側放不下時改靠輸入框右緣對齊。
 */
function usePanelPosition(anchor: RefObject<HTMLElement | null>, open: boolean): CSSProperties | null {
  const [style, setStyle] = useState<CSSProperties | null>(null);
  useLayoutEffect(() => {
    if (!open) return;
    const place = () => {
      const el = anchor.current;
      if (!el) return;
      const r = el.getBoundingClientRect();
      const vw = document.documentElement.clientWidth;
      const top = Math.round(r.bottom + 6);
      let next: CSSProperties;
      if (vw < 768) next = { top, left: PANEL_MARGIN, right: PANEL_MARGIN };
      else if (r.left + PANEL_MAX_WIDTH > vw - PANEL_MARGIN)
        next = {
          top,
          right: Math.max(PANEL_MARGIN, Math.round(vw - r.right)),
          minWidth: Math.round(r.width),
          maxWidth: PANEL_MAX_WIDTH,
        };
      else next = { top, left: Math.round(r.left), minWidth: Math.round(r.width), maxWidth: PANEL_MAX_WIDTH };
      setStyle((prev) => (prev && sameStyle(prev, next) ? prev : next));
    };
    place();
    window.addEventListener('resize', place);
    window.addEventListener('scroll', place, true);
    return () => {
      window.removeEventListener('resize', place);
      window.removeEventListener('scroll', place, true);
    };
  }, [anchor, open]);
  return open ? style : null;
}

function sameStyle(a: CSSProperties, b: CSSProperties): boolean {
  return (
    a.top === b.top &&
    a.left === b.left &&
    a.right === b.right &&
    a.minWidth === b.minWidth &&
    a.maxWidth === b.maxWidth
  );
}
