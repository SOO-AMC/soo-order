import { FIND_CATEGORIES, type FindCategory } from "./finder/sources";
import { addDays, isPastPublishTime, kstDate } from "./kst";

/**
 * 미리 찾기 계산 (순수 함수).
 *
 * 원장님이 월요일에 한 번 검수하면 한 주가 채워지도록, "검수 대기 + 승인했고 아직 안 나간 것"이
 * 7일 × 하루 건수보다 적으면 모자란 만큼 찾는다(2026-11-30 사용자 결정: 하루 1건이면 7건, 여유분 없음 —
 * 빼면 같은 분야 새 후보를 따로 찾는다). 한 번에 너무 오래 걸리지 않게 최대 건수가 있다.
 * 분야는 지금 가장 적은 분야부터 고르게 고른다.
 */
export const STOCK_DAYS = 7;
export const STOCK_SPARE = 0;
/** 한 번 누를 때 찾는 최대 건수 (1건에 30초 안팎 — 하루 2건이면 14건, 7분쯤) */
export const PREFIND_MAX_PER_RUN = 14;

export function stockTarget(perDay: number): number {
  return Math.max(1, perDay) * STOCK_DAYS + STOCK_SPARE;
}

/** 한 주기를 다시 채우는 요일 (월요일 — Aside 루틴 ①이 7건이 되도록 채운다) */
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
 * (그래서 늘 7건으로 채우는 stockTarget 을 날마다 쓰면 안 된다 — 매일 1건씩 새로 생긴다).
 */
export function shortageTarget(perDay: number, now: Date = new Date()): number {
  return Math.max(1, perDay) * daysToCover(now);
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
