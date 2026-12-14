import { FIND_CATEGORIES, type FindCategory } from "./finder/sources";
import { addDays, isPastPublishTime, kstDate } from "./kst";

/**
 * 미리 찾기 계산 (순수 함수).
 *
 * 원장님이 월요일에 한 번 검수하면 한 주가 채워지도록, "검수 대기 + 승인했고 아직 안 나간 것"이
 * 7일 × 하루 건수보다 적으면 모자란 만큼 찾는다(2026-11-30 사용자 결정: 하루 1건이면 7건, 여유분 없음 —
 * 빼면 같은 분야 새 후보를 따로 찾는다. 12-06: 그날 08:30 전에 채울 때는 오늘 나갈 몫을 더해 8건 — weekTarget).
 * 한 번에 너무 오래 걸리지 않게 최대 건수가 있다.
 * 분야는 지금 가장 적은 분야부터 고르게 고른다.
 */
export const STOCK_DAYS = 7;
export const STOCK_SPARE = 0;
/** 한 번 누를 때 찾는 최대 건수 (1건에 30초 안팎 — 하루 2건이면 14건, 7분쯤) */
export const PREFIND_MAX_PER_RUN = 14;

export function stockTarget(perDay: number): number {
  return Math.max(1, perDay) * STOCK_DAYS + STOCK_SPARE;
}

/**
 * "모자란 만큼 채우기"(월요일 새벽 루틴 ①)의 목표 (2026-12-06 사용자 결정): 오늘 08:30 에 나갈 몫이 아직 안 나갔으면 그 몫까지 더한다
 * — 월요일 새벽이면 8건(오늘 아침 1건 + 화요일 ~ 다음 월요일 7건). 월요일에 승인한 논문은 화요일부터 들어가므로 다음 월요일 것까지 있어야 한다.
 * 7건으로만 채우면 08:30 에 1건이 나간 뒤 6건이 남아, 그날 오후 "빠진 만큼 채우기"(목표 7)가 1건을 더 넣고 원장님께 알림이 한 번 더 갔다.
 * 08:30 이 지난 뒤에 누르면 예전처럼 7일치.
 */
export function weekTarget(perDay: number, now: Date = new Date()): number {
  return stockTarget(perDay) + (isPastPublishTime(kstDate(now), now) ? 0 : Math.max(1, perDay));
}

/** 한 주기를 다시 채우는 요일 (월요일 — Aside 루틴 ①이 weekTarget 만큼 채운다) */
export const REFILL_WEEKDAY = 1;

/**
 * 이번 주기에 아직 나가야 할 날 수: 다음에 나갈 날(오늘 08:30 전이면 오늘, 지났으면 내일)부터 다음 월요일까지.
 * 월요일에 채워 승인한 논문은 화요일 ~ 다음 월요일에 나간다 → 월요일 오후 7 · 화요일 오후 6 · … · 일요일 오후 1.
 */
export function daysToCover(now: Date = new Date()): number {
  const today = kstDate(now);
  const first = isPastPublishTime(today, now) ? addDays(today, 1) : today;
  const weekday = new Date(`${first}T00:00:00Z`).getUTCDay();
  return ((REFILL_WEEKDAY - weekday + 7) % 7) + 1;
}

/**
 * 빠진 만큼 채우기의 목표 (2026-12-04 사용자 결정): 원장님이 빼서 "검수 대기 + 승인했고 안 나간 것"이
 * 이번 주기에 남은 날 수보다 적어지면 그 차이만큼 다시 찾는다. 날마다 1건씩 나가며 줄어드는 것은 모자란 게 아니다
 * (그래서 늘 7일치로 채우는 weekTarget 을 날마다 쓰면 안 된다 — 매일 1건씩 새로 생긴다).
 */
export function shortageTarget(perDay: number, now: Date = new Date()): number {
  return Math.max(1, perDay) * daysToCover(now);
}

/**
 * 이번 주기가 시작한 월요일: 가장 최근에 나간 날(오늘 08:30 이 지났으면 오늘, 아니면 어제)이 속한 주의 월요일.
 * 월요일 새벽에 8건(월요일 + 화~다음 월요일)을 분야마다 2건씩 채우므로, 한 주기에 나간 것 + 남은 것은 분야마다 같아야 한다.
 * "빠진 만큼 채우기"는 이 날부터 나간 논문의 분야를 재고에 더해 센다 — 재고만 세면 이미 나간 분야가 적어 보여,
 * 영상을 뺐는데 내과를 찾는 일이 생긴다(2026-12-14 사용자 결정: 삭제·반려로 빠진 분야를 그대로 다시 채운다).
 */
export function cycleStart(now: Date = new Date()): string {
  const today = kstDate(now);
  const lastOut = isPastPublishTime(today, now) ? today : addDays(today, -1);
  const weekday = new Date(`${lastOut}T00:00:00Z`).getUTCDay();
  return addDays(lastOut, -((weekday - REFILL_WEEKDAY + 7) % 7));
}

/** 다음에 나갈 날 몫(하루 건수)도 없으면 그만큼은 분야를 가리지 않고 채워야 한다 — 날을 비우지 않으려고 (fill 의 마지막 수단) */
export function urgentNeed(perDay: number, have: number): number {
  return Math.max(0, Math.max(1, perDay) - have);
}

export function prefindPlan(input: { perDay: number; total: number; byCategory: Partial<Record<FindCategory, number>>; max?: number; /** 목표 건수 (없으면 7일치) */ target?: number }): FindCategory[] {
  const need = Math.min(input.max ?? PREFIND_MAX_PER_RUN, Math.max(0, (input.target ?? stockTarget(input.perDay)) - input.total));
  const counts = new Map(FIND_CATEGORIES.map((c) => [c, input.byCategory[c] ?? 0]));
  const out: FindCategory[] = [];
  for (let i = 0; i < need; i++) {
    let pick: FindCategory = FIND_CATEGORIES[0];
    for (const c of FIND_CATEGORIES) if ((counts.get(c) ?? 0) < (counts.get(pick) ?? 0)) pick = c;
    out.push(pick);
    counts.set(pick, (counts.get(pick) ?? 0) + 1);
  }
  return out;
}

/**
 * 한 자리를 다른 분야로 채워야 할 때 찾아볼 분야 순서: 계획한 분야 먼저, 거기서 못 찾으면 지금 가장 적은 다른 분야부터. 이번에 이미 못 찾은 분야(skip)는 뺀다.
 * 2026-12-07 에는 못 찾으면 바로 다른 분야로 채웠다(다음 월요일 자리가 비어서). 12-14 사용자 결정으로 바뀜 — 네 분야가 골고루 나가는 게 먼저다:
 * 못 찾은 분야는 비워 두고 다음 채우기 때 같은 분야로 다시 찾는다. **다른 분야로 채우는 것은 다음에 나갈 날 몫도 없을 때뿐**(urgentNeed).
 */
export function fillOrder(planned: FindCategory, byCategory: Partial<Record<FindCategory, number>>, skip: readonly FindCategory[] = []): FindCategory[] {
  const others = FIND_CATEGORIES.filter((c) => c !== planned).sort((a, b) => (byCategory[a] ?? 0) - (byCategory[b] ?? 0));
  return [planned, ...others].filter((c) => !skip.includes(c));
}
