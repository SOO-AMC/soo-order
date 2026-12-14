import { FIND_CATEGORIES } from "./finder/sources";
import { addDays, isPastPublishTime, kstDate, scheduledAtFor } from "./kst";
import { QUEUE_DATE } from "./types";

/**
 * 논문 브리핑 날짜 묶음 계산 (순수 함수 — DB·시각을 직접 보지 않는다).
 *
 * 모델:
 *  - 날짜가 고정된 논문(pinned — 사람이 날짜에 둔 것, 기본)은 그 자리에 있다. 앱이 옮기지 않는다. 옮기는 것은 시켰을 때뿐(moves).
 *    지워도 뒤 날짜의 고정 논문을 당겨 채우지 않고, 발행하지 못하고 지난 날의 고정 논문도 그 날짜에 그대로 있다.
 *  - 날짜가 고정되지 않은 논문(자동으로 찾은 것, 2026-11-30~): 검수 전·뺀 것은 날짜 미정에 있고,
 *    검수가 끝나면 "자리가 남은 가장 가까운 날"부터 들어간다 (capacity: 날짜별 건수, 없으면 하루 기본 건수).
 *    **분야가 돌아가며 나간다**(2026-12-14 사용자 결정 — 같은 분야가 이틀 연속 나가지 않게): 자리마다 앞 자리와 다른 분야 중
 *    남은 건수가 가장 많은 분야를 고르고(같으면 내과→외과→영상→응급 순서로 앞 자리 다음 분야), 그 분야에서 먼저 검수한 논문을 놓는다.
 *    매번 다시 채우므로 앞 날짜가 비면 당겨지고, 뒤에 다른 논문을 승인하면 이미 날짜가 잡힌 논문의 날짜가 바뀔 수 있다. 잠긴 날(발행됨·이미 보임)은 건너뛴다.
 *    capacity 를 안 주면 예전처럼 아무것도 자동으로 옮기지 않는다.
 *  - 그날의 논문이 1건 이상이고 전부 카드가 있고 검수돼 있으면 08:30 발행을 예약한다. (최소 건수 없음)
 *    08:30이 이미 지난 날짜는 예약하지 않는다 — "지금 발행"으로만 내보낸다.
 *  - 날짜 미정 = 날짜가 QUEUE_DATE 인 묶음 하나. 날짜에서 뺀 논문이 머무는 곳이고, 절대 발행되지 않는다.
 *  - 발행된 날, 이미 직원에게 보이는 날은 잠겨 있다 → 호출하는 쪽이 그 논문들을 넘기지 않는다.
 */

export type PlanPaper = {
  id: string;
  /** 지금 들어 있는 묶음의 날짜 (날짜 미정이면 QUEUE_DATE) */
  issueDate: string;
  order: number;
  reviewed: boolean;
  hasCard: boolean;
  /** 날짜 고정 (없으면 고정으로 본다) */
  pinned?: boolean;
  /** 검수한 시각 — 자동 배치 순서 */
  reviewedAt?: string | null;
  /** 검수에서 뺀 논문 (날짜 미정에 남고 발행되지 않는다) */
  rejected?: boolean;
  /** 진료 분야 (자동 배치가 분야를 돌아가며 놓는 데 쓴다. 없으면 검수한 순서대로) */
  category?: string | null;
};

/** 자동 배치에 쓰는 하루 건수: 날짜별 지정(counts) → 없으면 perDay. 0 = 그날은 쉼. lockedDates(발행됨·이미 보임)는 건너뛴다 */
export type PlanCapacity = {
  perDay: number;
  counts: Readonly<Record<string, number>>;
  lockedDates?: ReadonlySet<string>;
  /** 잠긴 날(이미 나간 날)에 실린 논문의 분야 — 그 다음 날에 같은 분야를 놓지 않으려고 본다 (날짜 → 실린 순서대로) */
  lockedFields?: Readonly<Record<string, readonly (string | null)[]>>;
};

export type PlanDay = {
  date: string;
  paperIds: string[];
  status: "draft" | "scheduled";
  scheduledAt: string | null;
  /** 예약되지 않은 이유 (예약됐으면 null). unreviewed = 검수(또는 카드)가 덜 됨, past-time = 08:30이 지남 */
  blocked: "unreviewed" | "past-time" | null;
};

export type PlanItem = { id: string; date: string; ord: number };

/** 논문을 다른 날짜(또는 같은 날짜의 다른 자리)로 옮기기. index 는 그 날짜 안에서의 자리(0부터), 없으면 맨 뒤 */
export type PlanMove = { id: string; date: string; index?: number };

export type Plan = {
  /** 논문이 있는 날짜 묶음 (날짜순, 날짜 미정 제외) */
  days: PlanDay[];
  /** 날짜 미정 논문 (순서대로) */
  queueIds: string[];
  /** 모든 논문의 최종 위치 */
  items: PlanItem[];
};

export function settlePlan(input: { papers: PlanPaper[]; now: Date; moves?: PlanMove[]; capacity?: PlanCapacity }): Plan {
  const byId = new Map(input.papers.map((p) => [p.id, p]));
  const moved = new Set((input.moves ?? []).map((m) => m.id));
  // 자동 배치 대상 = 날짜 고정이 아니고 이번에 옮기라고 시키지 않은 논문 (capacity 가 있을 때만)
  const floating = (p: PlanPaper) => !!input.capacity && p.pinned === false && !moved.has(p.id);
  const byDate = new Map<string, string[]>();
  for (const p of [...input.papers].sort((a, b) => (a.issueDate === b.issueDate ? a.order - b.order : a.issueDate < b.issueDate ? -1 : 1))) {
    const arr = byDate.get(p.issueDate) ?? [];
    arr.push(p.id);
    byDate.set(p.issueDate, arr);
  }

  for (const m of input.moves ?? []) {
    if (!byId.has(m.id)) continue;
    for (const ids of byDate.values()) {
      const at = ids.indexOf(m.id);
      if (at >= 0) ids.splice(at, 1);
    }
    const target = byDate.get(m.date) ?? [];
    const at = m.index === undefined ? target.length : Math.max(0, Math.min(Math.floor(m.index), target.length));
    target.splice(at, 0, m.id);
    byDate.set(m.date, target);
  }

  if (input.capacity) placeFloating(byDate, input.papers.filter(floating), input.capacity, input.now, (id) => byId.get(id)?.category ?? null);

  const days: PlanDay[] = [];
  const items: PlanItem[] = [];
  for (const date of [...byDate.keys()].sort()) {
    const ids = byDate.get(date)!;
    if (ids.length === 0) continue;
    ids.forEach((id, k) => items.push({ id, date, ord: k + 1 }));
    if (date === QUEUE_DATE) continue;
    const allReady = ids.every((id) => {
      const p = byId.get(id);
      return !!p && p.reviewed && p.hasCard;
    });
    const blocked: PlanDay["blocked"] = !allReady ? "unreviewed" : isPastPublishTime(date, input.now) ? "past-time" : null;
    days.push({ date, paperIds: ids, status: blocked ? "draft" : "scheduled", scheduledAt: blocked ? null : scheduledAtFor(date), blocked });
  }
  return { days, queueIds: byDate.get(QUEUE_DATE) ?? [], items };
}

/** 자동 배치를 시작하는 날: 오늘 08:30 전이면 오늘, 지났으면 내일 */
export function firstAutoDate(now: Date): string {
  const today = kstDate(now);
  return isPastPublishTime(today, now) ? addDays(today, 1) : today;
}

const FIELD_ORDER: readonly string[] = FIND_CATEGORIES;

/**
 * 다음 자리에 놓을 논문 고르기 (ready 는 검수한 순서). 앞 자리(prev)와 다른 분야 중 남은 건수가 가장 많은 분야 →
 * 같으면 내과→외과→영상→응급 순서로 prev 다음에 오는 분야 → 그 분야에서 가장 먼저 검수한 논문.
 * 남은 게 전부 prev 와 같은 분야면 어쩔 수 없이 그 분야를 놓는다. 분야가 없는 논문끼리는 예전처럼 검수한 순서.
 */
function pickNextIndex(ready: PlanPaper[], prev: string | null): number {
  const left = new Map<string, number>();
  for (const p of ready) left.set(p.category ?? "", (left.get(p.category ?? "") ?? 0) + 1);
  const others = [...left.keys()].filter((f) => f !== (prev ?? ""));
  const fields = others.length > 0 ? others : [...left.keys()];
  const n = FIELD_ORDER.length;
  const from = prev ? FIELD_ORDER.indexOf(prev) : -1;
  // prev 바로 다음 분야가 0, 순서에 없는 분야는 맨 뒤
  const turn = (f: string) => (FIELD_ORDER.includes(f) ? (FIELD_ORDER.indexOf(f) - from - 1 + 2 * n) % n : n);
  fields.sort((a, b) => (left.get(b) ?? 0) - (left.get(a) ?? 0) || turn(a) - turn(b));
  return ready.findIndex((p) => (p.category ?? "") === fields[0]);
}

/** 날짜 고정이 아닌 논문을 다시 놓는다: 검수 전·뺀 것은 날짜 미정 맨 뒤, 검수 끝난 것은 가장 가까운 빈자리부터 분야를 돌아가며 */
function placeFloating(byDate: Map<string, string[]>, floats: PlanPaper[], cap: PlanCapacity, now: Date, fieldOf: (id: string) => string | null) {
  if (floats.length === 0) return;
  const ids = new Set(floats.map((p) => p.id));
  for (const [date, list] of byDate) byDate.set(date, list.filter((id) => !ids.has(id)));

  const ready = floats.filter((p) => p.reviewed && p.hasCard && !p.rejected);
  const readyIds = new Set(ready.map((p) => p.id));
  const waiting = floats.filter((p) => !readyIds.has(p.id));
  byDate.set(QUEUE_DATE, [...(byDate.get(QUEUE_DATE) ?? []), ...waiting.map((p) => p.id)]);

  ready.sort((a, b) => (a.reviewedAt ?? "").localeCompare(b.reviewedAt ?? "") || (a.issueDate === b.issueDate ? a.order - b.order : a.issueDate < b.issueDate ? -1 : 1));
  let date = firstAutoDate(now);
  // 첫 자리 앞에 나간(나갈) 논문의 분야: 전날이 잠긴 날이면 그날 실린 것, 아니면 그날에 놓여 있는 것
  const before = addDays(date, -1);
  let prev: string | null = cap.lockedFields?.[before]?.at(-1) ?? lastField(byDate.get(before), fieldOf);
  for (let guard = 0; guard < 3660 && ready.length > 0; guard++, date = addDays(date, 1)) {
    if (cap.lockedDates?.has(date)) {
      prev = cap.lockedFields?.[date]?.at(-1) ?? prev;
      continue;
    }
    const want = Math.max(0, cap.counts[date] ?? cap.perDay);
    const list = byDate.get(date) ?? [];
    prev = lastField(list, fieldOf) ?? prev;
    while (list.length < want && ready.length > 0) {
      const [next] = ready.splice(pickNextIndex(ready, prev), 1);
      list.push(next.id);
      prev = next.category ?? null;
    }
    byDate.set(date, list);
  }
}

const lastField = (ids: string[] | undefined, fieldOf: (id: string) => string | null): string | null => (ids && ids.length > 0 ? fieldOf(ids[ids.length - 1]) : null);

export type CurrentIssue = { date: string; status: "draft" | "scheduled"; scheduledAt: string | null };

/**
 * 지금 상태와 비교해서 실제로 바꿀 것만 고른다 (바꿀 게 없으면 DB를 부르지 않는다).
 * 논문이 0건이 된 날의 예약은 초안으로 되돌린다.
 */
export function planChanges(papers: PlanPaper[], issues: CurrentIssue[], plan: Plan): { items: PlanItem[]; days: { date: string; status: "draft" | "scheduled"; scheduled_at: string | null }[] } {
  const now = new Map(papers.map((p) => [p.id, p]));
  const items = plan.items.filter((it) => {
    const p = now.get(it.id);
    return !p || p.issueDate !== it.date || p.order !== it.ord;
  });

  const current = new Map(issues.map((i) => [i.date, i]));
  const sameTime = (a: string | null, b: string | null) => (a === null || b === null ? a === b : new Date(a).getTime() === new Date(b).getTime());
  const days: { date: string; status: "draft" | "scheduled"; scheduled_at: string | null }[] = [];
  const planned = new Set<string>();
  for (const d of plan.days) {
    planned.add(d.date);
    const cur = current.get(d.date);
    if (!cur || cur.status !== d.status || !sameTime(cur.scheduledAt, d.scheduledAt)) days.push({ date: d.date, status: d.status, scheduled_at: d.scheduledAt });
  }
  // 날짜 미정 묶음이 아직 없는데 그리로 갈 논문이 있으면 만든다
  if (plan.items.some((it) => it.date === QUEUE_DATE) && !current.has(QUEUE_DATE)) days.push({ date: QUEUE_DATE, status: "draft", scheduled_at: null });
  for (const i of issues) {
    if (i.date === QUEUE_DATE || planned.has(i.date)) continue;
    if (i.status === "scheduled" || i.scheduledAt !== null) days.push({ date: i.date, status: "draft", scheduled_at: null });
  }
  return { items, days };
}

/** start 부터 taken 에 없는 첫 날짜 — 올리기 화면의 기본 날짜(다음 빈 날짜)에 쓴다 */
export function nextFreeDate(start: string, taken: ReadonlySet<string>): string {
  let date = start;
  for (let guard = 0; guard < 3660 && taken.has(date); guard++) date = addDays(date, 1);
  return date;
}

/** 예약된 날 수 = 앞으로 며칠치가 준비됐나 */
export function stockDays(days: Pick<PlanDay, "status">[]): number {
  return days.filter((d) => d.status === "scheduled").length;
}

// ── 한 칸에 여러 건을 붙여넣었을 때 ──────────────────────────────────────

/** 구분선(---, ===, ***, ___ 를 세 개 이상) 한 줄로 요약을 나눈다. 빈 덩어리는 버린다. */
export function splitSummaries(text: string): string[] {
  return text
    .replace(/\r\n/g, "\n")
    .split(/^[ \t]*(?:-{3,}|={3,}|\*{3,}|_{3,})[ \t]*$/m)
    .map((part) => part.trim())
    .filter((part) => part.length > 0);
}

// ── 중복 올림 찾기 ────────────────────────────────────────────────────────

export function extractDois(text: string | null | undefined): string[] {
  if (!text) return [];
  const found = text.match(/10\.\d{4,9}\/[^\s"'<>]+/g) ?? [];
  return [...new Set(found.map((d) => d.replace(/[.,;:)\]]+$/, "").toLowerCase()))];
}

const titleKey = (s: string | null | undefined) => (s ?? "").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");

export type DupItem = { id: string; hash: string | null; dois: string[]; headline: string | null; /** 사람이 읽는 위치, 예: "11.13 발행분" */ where: string };
export type DupHit = { otherId: string; where: string; reason: "same-text" | "same-doi" | "same-title" };

/** target 과 같아 보이는 다른 논문 하나 (없으면 null). 같은 글 > 같은 DOI > 같은 제목 순으로 본다 */
export function findDuplicate(target: DupItem, others: DupItem[]): DupHit | null {
  const rest = others.filter((o) => o.id !== target.id);
  const text = target.hash ? rest.find((o) => o.hash && o.hash === target.hash) : undefined;
  if (text) return { otherId: text.id, where: text.where, reason: "same-text" };
  const doi = target.dois.length > 0 ? rest.find((o) => o.dois.some((d) => target.dois.includes(d))) : undefined;
  if (doi) return { otherId: doi.id, where: doi.where, reason: "same-doi" };
  const key = titleKey(target.headline);
  // 너무 짧은 제목은 우연히 같을 수 있어 비교하지 않는다
  const title = key.length >= 12 ? rest.find((o) => titleKey(o.headline) === key) : undefined;
  if (title) return { otherId: title.id, where: title.where, reason: "same-title" };
  return null;
}

export const DUP_REASON_LABEL: Record<DupHit["reason"], string> = {
  "same-text": "같은 글",
  "same-doi": "같은 DOI",
  "same-title": "같은 제목",
};
