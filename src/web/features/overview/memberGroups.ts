import type { MemberSummary } from '../../../shared/overview.ts';

/*
 * 總覽成員分組（docs/design/ui-b-p5.md §3）：
 * 原本的「目前無任務」改成中性的「可以接新任務」，排在進行中之後；
 * 加入未滿 7 天的成員還在熟悉環境，不列進「可以接新任務」，另外放在「剛加入」。
 */

/** 加入未滿幾天算新成員 */
export const NEW_MEMBER_DAYS = 7;
const DAY_MS = 86_400_000;

/** 加入未滿 7 天（以帳號建立時間計）。沒有建立時間就當作不是新成員 */
export function isNewMember(createdAt: number | null | undefined, now: number): boolean {
  return createdAt != null && now - createdAt < NEW_MEMBER_DAYS * DAY_MS;
}

type GroupableMember = Pick<MemberSummary, 'idle'> & { user: Pick<MemberSummary['user'], 'createdAt'> };

export type MemberGroups<T> = {
  /** 有進行中任務的成員（不論加入多久） */
  busy: T[];
  /** 沒有進行中任務、加入滿 7 天：可以接新任務 */
  available: T[];
  /** 沒有進行中任務、加入未滿 7 天：剛加入 */
  newcomers: T[];
};

/** 依「有沒有進行中任務」與「是不是剛加入」分三組；各組內維持傳入的順序 */
export function groupMembers<T extends GroupableMember>(members: readonly T[], now: number): MemberGroups<T> {
  const out: MemberGroups<T> = { busy: [], available: [], newcomers: [] };
  for (const m of members) {
    if (!m.idle) out.busy.push(m);
    else if (isNewMember(m.user.createdAt, now)) out.newcomers.push(m);
    else out.available.push(m);
  }
  return out;
}
