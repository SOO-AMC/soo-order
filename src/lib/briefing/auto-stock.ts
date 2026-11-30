import { FIND_CATEGORIES, type FindCategory } from "./finder/sources";

/**
 * 미리 찾기 계산 (순수 함수).
 *
 * 원장님이 월요일에 한 번 검수하면 한 주가 채워지도록, "검수 대기 + 승인했고 아직 안 나간 것"이
 * 7일 × 하루 건수 + 여유분(뺄 것 대비)보다 적으면 모자란 만큼 찾는다. 한 번에 너무 오래 걸리지 않게 최대 건수가 있다.
 * 분야는 지금 가장 적은 분야부터 고르게 고른다.
 */
export const STOCK_DAYS = 7;
export const STOCK_SPARE = 2;
/** 매일 아침 한 번에 찾는 최대 건수 (1건에 30초 안팎) */
export const PREFIND_MAX_PER_RUN = 4;

export function stockTarget(perDay: number): number {
  return Math.max(1, perDay) * STOCK_DAYS + STOCK_SPARE;
}

export function prefindPlan(input: { perDay: number; total: number; byCategory: Partial<Record<FindCategory, number>>; max?: number }): FindCategory[] {
  const need = Math.min(input.max ?? PREFIND_MAX_PER_RUN, Math.max(0, stockTarget(input.perDay) - input.total));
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
