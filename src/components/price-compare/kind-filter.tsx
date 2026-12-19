"use client";

import { cn } from "@/lib/utils";
import { KIND_LABEL, productKind, type ProductKind } from "@/lib/products/info";

/** 품목 열쇠("u:표준 품목 id" / "v:업체 품목 id") → 약품 설명의 분류·제형 */
export type KindMap = Record<string, { category: string; form: string }>;
export type KindPick = "all" | ProductKind;

export const kindOf = (kinds: KindMap | undefined, key: string): ProductKind => productKind(kinds?.[key] ?? null);

const ORDER: ProductKind[] = ["drug", "supply", "none", "unknown"];

/**
 * 약 / 소모품·기구로 나눠 보기 (가격 비교표 · 정리함). 구분은 약품 설명의 분류·제형에서 온다.
 * 약품 설명이 하나도 없으면(표가 없거나 아직 안 채움) 아무것도 그리지 않는다.
 */
export function KindFilter({ kinds, keys, value, onChange }: { kinds: KindMap | undefined; keys: string[]; value: KindPick; onChange: (v: KindPick) => void }) {
  if (!kinds || Object.keys(kinds).length === 0) return null;
  const counts: Record<ProductKind, number> = { drug: 0, supply: 0, none: 0, unknown: 0 };
  for (const k of keys) counts[kindOf(kinds, k)] += 1;
  const pill = (v: KindPick, label: string, n: number) => (
    <button
      key={v}
      type="button"
      aria-pressed={value === v}
      onClick={() => onChange(v)}
      className={cn("shrink-0 rounded-full px-3 py-1 text-xs font-semibold", value === v ? "bg-primary text-primary-foreground" : "bg-muted text-muted-foreground hover:text-foreground")}
    >
      {label} <span className="tabular-nums opacity-80">{n.toLocaleString("ko-KR")}</span>
    </button>
  );
  return (
    <div data-kind-filter className="flex items-center gap-1.5 overflow-x-auto" role="group" aria-label="약·소모품 나눠 보기">
      <span className="shrink-0 text-xs font-semibold text-muted-foreground">종류</span>
      {pill("all", "전체", keys.length)}
      {ORDER.filter((k) => counts[k] > 0 || value === k).map((k) => pill(k, KIND_LABEL[k], counts[k]))}
    </div>
  );
}
