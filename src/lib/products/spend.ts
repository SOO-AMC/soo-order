/**
 * 분류별 지출 — 명세서 줄을 약품 설명의 분류로 묶는다 (순수 함수).
 *
 * 명세서 줄에는 분류가 없다. 줄 → 설명을 이 순서로 찾는다:
 *   ⓪ 이름이 마일리지·할인·배송비 → "품목 아님" (설명에 아직 그렇게 표시하지 않았어도. 안 그러면 "기타"가 음수가 된다)
 *   ① 표준 품목 id  ② 이름이 같음(띄어쓰기·대소문자 무시)  ③ 설명이 없는데 금액이 음수 → "품목 아님"
 *   ④ 이름이 아주 비슷함(로트 번호·포장 표기만 다른 것)  ⑤ 못 찾음 → "분류 없음"
 * 설명이 있는 품목의 음수 금액(반품)은 그 분류에서 뺀다.
 * ④는 용량이 다른 같은 약에도 걸리지만 분류는 같으므로 괜찮다 (단가를 다룰 때는 이렇게 묶으면 안 된다).
 */
import { similarity, tokenize } from "@/lib/utils/item-match";
import { NOT_PRODUCT, looksLikeNonProduct } from "./info";

export const NO_CATEGORY = "분류 없음";
/** 이름이 이만큼 비슷하면 같은 분류로 본다 */
const FUZZY_MIN = 0.8;
const TOP_ITEMS = 5;

export interface SpendLine {
  unifiedProductId: string | null;
  itemName: string;
  amount: number;
  inA: boolean;
  inB: boolean;
}

export interface SpendInfo {
  unifiedProductId: string | null;
  name: string;
  category: string;
  verified: boolean;
}

export interface CategorySpendRow {
  category: string;
  a: number;
  b: number;
  /** 기간 B 에 많이 산 품목 (금액 큰 순) */
  top: { name: string; amount: number }[];
}

export interface CategorySpend {
  rows: CategorySpendRow[];
  totalA: number;
  totalB: number;
  /** 분류를 정한 설명 가운데 사람이 확인하지 않은 것이 있다 */
  hasUnverified: boolean;
  /** 이름이 비슷해서 분류를 붙인 금액 (기간 B) — 정확히 연결된 것이 아니다 */
  fuzzyB: number;
}

const nameKey = (s: string) => (s ?? "").toLowerCase().replace(/\s+/g, "");

export function buildCategorySpend(lines: SpendLine[], infos: SpendInfo[]): CategorySpend {
  const byUnified = new Map<string, SpendInfo>();
  const byName = new Map<string, SpendInfo>();
  for (const i of infos) {
    if (i.unifiedProductId) byUnified.set(i.unifiedProductId, i);
    const k = nameKey(i.name);
    // 같은 이름이 둘이면 표준 품목 쪽을 쓴다
    if (k && (!byName.has(k) || i.unifiedProductId)) byName.set(k, i);
  }
  const tokens = infos.map((i) => {
    const t = tokenize(i.name);
    return { info: i, t, norm: t.join("") };
  });
  const fuzzyCache = new Map<string, SpendInfo | null>();
  const fuzzy = (name: string): SpendInfo | null => {
    const k = nameKey(name);
    if (fuzzyCache.has(k)) return fuzzyCache.get(k)!;
    const at = tokenize(name);
    const aNorm = at.join("");
    let best: { info: SpendInfo; score: number } | null = null;
    for (const c of tokens) {
      const score = similarity(at, aNorm, c.t, c.norm);
      if (score > (best?.score ?? 0)) best = { info: c.info, score };
    }
    const hit = best && best.score >= FUZZY_MIN ? best.info : null;
    fuzzyCache.set(k, hit);
    return hit;
  };

  const groups = new Map<string, { a: number; b: number; items: Map<string, number> }>();
  let hasUnverified = false;
  let fuzzyB = 0;
  let totalA = 0;
  let totalB = 0;
  for (const l of lines) {
    if (!l.inA && !l.inB) continue;
    const nonProduct = looksLikeNonProduct(l.itemName);
    let info = nonProduct ? null : ((l.unifiedProductId ? byUnified.get(l.unifiedProductId) : undefined) ?? byName.get(nameKey(l.itemName)) ?? null);
    let category: string;
    if (nonProduct) category = NOT_PRODUCT;
    else if (info) category = info.category || NO_CATEGORY;
    else if (l.amount < 0) category = NOT_PRODUCT;
    else {
      info = fuzzy(l.itemName);
      category = info ? info.category || NO_CATEGORY : NO_CATEGORY;
      if (info && l.inB) fuzzyB += l.amount;
    }
    if (category === "알 수 없음") category = NO_CATEGORY;
    if (info && !info.verified && category !== NO_CATEGORY) hasUnverified = true;
    let g = groups.get(category);
    if (!g) {
      g = { a: 0, b: 0, items: new Map() };
      groups.set(category, g);
    }
    if (l.inA) {
      g.a += l.amount;
      totalA += l.amount;
    }
    if (l.inB) {
      g.b += l.amount;
      totalB += l.amount;
      g.items.set(l.itemName, (g.items.get(l.itemName) ?? 0) + l.amount);
    }
  }

  const last = (c: string) => (c === NO_CATEGORY ? 1 : c === NOT_PRODUCT ? 2 : 0);
  const rows = [...groups.entries()]
    .map(([category, g]) => ({
      category,
      a: Math.round(g.a),
      b: Math.round(g.b),
      top: [...g.items.entries()]
        .sort((x, y) => Math.abs(y[1]) - Math.abs(x[1]))
        .slice(0, TOP_ITEMS)
        .map(([name, amount]) => ({ name, amount: Math.round(amount) })),
    }))
    // 많이 쓴 순. "분류 없음"·"품목 아님"은 맨 뒤
    .sort((x, y) => last(x.category) - last(y.category) || Math.max(y.a, y.b) - Math.max(x.a, x.b));
  return { rows, totalA: Math.round(totalA), totalB: Math.round(totalB), hasUnverified, fuzzyB: Math.round(fuzzyB) };
}
