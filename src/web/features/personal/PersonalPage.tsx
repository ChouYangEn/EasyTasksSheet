import { useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { useCurrentUser } from '../../lib/auth.ts';
import { useUsers } from '../../lib/hooks.ts';
import {
  Alert,
  Avatar,
  Button,
  EmptyState,
  ErrorState,
  Select,
  Spinner,
  type SelectOption,
} from '../../ui/index.ts';
import { AgendaSection } from './AgendaSection.tsx';
import { useAgenda } from './api.ts';
import { ReportDialog } from './ReportDialog.tsx';
import { readTodoParam, sectionText, summaryText, todayHeading } from './model.ts';
import { AwaitingReplyCard, PinnedCard } from './SideCards.tsx';
import { TodoSection } from './TodoSection.tsx';
import './personal.css';

const USER_PARAM = 'user';

/**
 * 我的工作（/me，docs/design/ui-b-p2.md；原「個人清單」，docs/design/personal.md）：
 * 一行摘要 → 任務與個人待辦依時間分組的清單 → 個人待辦卡片；右側「等我回覆」「我標記的」。
 * `?user=<id>` 唯讀檢視其他成員的工作；各區各自載入與報錯。
 */
export function PersonalPage() {
  const me = useCurrentUser();
  const [sp, setSp] = useSearchParams();
  const users = useUsers();
  const raw = sp.get(USER_PARAM);
  const requested = raw != null && /^\d+$/.test(raw) ? Number(raw) : raw == null ? null : NaN;

  const options = useMemo<SelectOption<number>[]>(() => {
    if (!me) return [];
    const others = (users.data ?? [])
      .filter((u) => u.isActive && u.id !== me.id)
      .sort((a, b) => a.displayName.localeCompare(b.displayName, 'zh-Hant'));
    return [
      { value: me.id, label: '我自己', leading: <Avatar user={me} size="xs" tooltip={false} /> },
      ...others.map((u) => ({
        value: u.id,
        label: u.displayName,
        leading: <Avatar user={u} size="xs" tooltip={false} />,
      })),
    ];
  }, [me, users.data]);

  if (!me) return null;

  const viewingId = requested ?? me.id;
  const isSelf = viewingId === me.id;
  const target = isSelf ? me : users.data?.find((u) => u.id === viewingId);
  const notFound = !isSelf && (Number.isNaN(viewingId) || (users.data && (!target || !target.isActive)));

  const switchTo = (id: number) =>
    setSp((prev) => {
      const next = new URLSearchParams(prev);
      next.delete('todo');
      if (id === me.id) next.delete(USER_PARAM);
      else next.set(USER_PARAM, String(id));
      return next;
    });

  if (notFound) {
    return (
      <div className="pl-page">
        <EmptyState
          icon="user"
          title="找不到這位成員"
          action={
            <Button variant="secondary" onClick={() => switchTo(me.id)}>
              回到我的工作
            </Button>
          }
        />
      </div>
    );
  }

  // 檢視他人時先確認成員存在再查詢（避免對不存在的成員發出請求）
  if (!isSelf && !target) {
    if (users.isError) return <ErrorState error={users.error} onRetry={() => void users.refetch()} />;
    return (
      <div className="pl-page" aria-busy="true">
        <Spinner size={20} label="載入中" />
      </div>
    );
  }

  return (
    <MyWork
      key={viewingId}
      viewingId={viewingId}
      name={isSelf ? null : (target?.displayName ?? '成員')}
      inspector={readTodoParam(sp) != null}
      options={options}
      onSwitch={switchTo}
    />
  );
}

function MyWork({
  viewingId,
  name,
  inspector,
  options,
  onSwitch,
}: {
  viewingId: number;
  /** 檢視其他成員時的名字；null = 自己 */
  name: string | null;
  inspector: boolean;
  options: SelectOption<number>[];
  onSwitch: (id: number) => void;
}) {
  const [reportOpen, setReportOpen] = useState(false);
  const agenda = useAgenda(viewingId);
  const isSelf = name == null;
  const t = sectionText(name);

  return (
    <div className="pl-page" data-inspector={inspector || undefined}>
      {!isSelf && (
        <Alert
          tone="info"
          className="pl-readonly"
          action={
            <Link to="/me" className="pl-link">
              回到我的工作
            </Link>
          }
        >
          正在檢視 {name} 的工作（唯讀）：看得到內容，不能修改
        </Alert>
      )}
      <div className="pl-head">
        <div className="mw-lede">
          <p className="mw-today">{todayHeading(agenda.today)}</p>
          <p className="mw-summary" data-testid="mw-summary" aria-live="polite" aria-busy={!agenda.ready}>
            {agenda.ready ? summaryText(agenda.counts, name) : ' '}
          </p>
        </div>
        <div className="pl-head-actions">
          <Button variant="secondary" icon="list" onClick={() => setReportOpen(true)}>
            產生匯報報告
          </Button>
          <div className="pl-switch">
            <span className="pl-switch-label" aria-hidden="true">
              檢視：
            </span>
            <Select
              aria-label="檢視成員的工作"
              className="pl-switch-select"
              align="end"
              placeholder={name ?? '我自己'}
              options={options}
              value={viewingId}
              onChange={onSwitch}
            />
          </div>
        </div>
      </div>
      <ReportDialog
        open={reportOpen}
        onClose={() => setReportOpen(false)}
        userId={viewingId}
        memberName={name}
      />
      <div className="pl-grid">
        <div className="pl-col">
          <AgendaSection agenda={agenda} readOnly={!isSelf} text={{ title: t.work, empty: t.workEmpty }} />
          <TodoSection
            userId={viewingId}
            readOnly={!isSelf}
            text={{
              title: t.todos,
              empty: t.todosEmpty,
              note: isSelf ? '其他成員看得到、不能修改' : '你只能看，不能修改',
            }}
          />
        </div>
        <div className="pl-col mw-side">
          {isSelf && <AwaitingReplyCard />}
          <PinnedCard
            userId={viewingId}
            text={{
              title: t.pinned,
              empty: t.pinnedEmpty,
              emptyDesc: isSelf ? '在任務上點書籤圖示即可加入' : undefined,
            }}
          />
        </div>
      </div>
    </div>
  );
}
