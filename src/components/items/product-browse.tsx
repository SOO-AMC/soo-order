"use client";

import { useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { ChevronDown, X } from "lucide-react";
import { cn } from "@/lib/utils";
import { ListSkeleton, StaleNotice } from "@/components/workspace/feedback";
import { Button } from "@/components/ui/button";
import { useAuth } from "@/hooks/use-auth";
import { useCachedLoad } from "@/hooks/use-cached-load";
import { fetchProductBrowse, type ProductBrowse as BrowseData } from "@/lib/actions/product-info-actions";
import { CATEGORY_GROUPS, browseFacets, filterBrowse, groupByIngredient, ingredientParts, isCategory, isForm, type BrowseItem, type BrowsePick, type ProductInfo } from "@/lib/products/info";
import { screenKey } from "@/lib/utils/screen-cache";

/**
 * 분류로 둘러보기 (약품 한눈에 보기 첫 화면).
 * 약품 설명(분류·제형)으로 품목을 걸러 가장 싼 가격과 함께 보여 준다. 설명이 하나도 없으면 아무것도 그리지 않는다.
 * 고른 분류·제형은 주소(?cat=…&form=…)에 적어 둔다 — 품목을 열었다가 뒤로 오면 보던 목록이 그대로 나온다.
 */

const PAGE = 80;
const won = (n: number) => `${Math.round(n).toLocaleString("ko-KR")}원`;

/** 품목을 여는 주소: 표준 품목은 id 로, 가격 비교표 밖 품목은 이름으로 */
export const itemHref = (i: Pick<BrowseItem, "kind" | "id" | "name">) => (i.kind === "standard" ? `/items?product=${i.id}` : `/items?name=${encodeURIComponent(i.name)}`);

export function ProductRow({ item, hide, first }: { item: BrowseItem; hide?: { category?: boolean; form?: boolean }; first?: boolean }) {
  return (
    <Link href={itemHref(item)} className={cn("grid grid-cols-[minmax(0,1fr)_auto] gap-x-3 gap-y-0.5 px-4 py-2.5 hover:bg-muted/60", !first && "border-t border-border")}>
      <span className="flex min-w-0 flex-wrap items-center gap-x-1.5 gap-y-1">
        <span className="min-w-0 break-all text-sm font-semibold">{item.name}</span>
        {!hide?.category && <span className="rounded-md bg-status-doing-bg px-1.5 py-0.5 text-xs font-semibold text-status-doing">{item.category}</span>}
        {!hide?.form && <span className="rounded-md bg-muted px-1.5 py-0.5 text-xs font-semibold">{item.form}</span>}
        {item.kind === "vendor" && <span className="rounded-full bg-muted px-2 py-0.5 text-xs text-subtle-foreground">가격 비교표 밖</span>}
        {item.review && <span className="rounded-full bg-status-late-bg px-2 py-0.5 text-xs font-semibold text-status-late">설명 확인 필요</span>}
      </span>
      <span className="row-span-2 text-right">
        <b className="block text-[15px] font-bold tabular-nums">{item.low ? won(item.low.won) : "가격 없음"}</b>
        {item.low && (
          <span className="text-xs text-muted-foreground">
            {item.low.vendor}
            {item.vendorCount > 1 ? ` 외 ${item.vendorCount - 1}곳` : ""}
          </span>
        )}
      </span>
      <span className="min-w-0 text-[13px] leading-5 text-muted-foreground">
        {item.ingredient && <span className="break-words text-subtle-foreground">{item.ingredient}</span>}
        {item.ingredient && item.summary && " · "}
        {item.summary}
      </span>
    </Link>
  );
}

/** 같은 성분 다른 제품 (약품 한눈에 보기의 품목 화면). 나란히 보여 주기만 한다 — 용량·포장이 달라 어느 쪽이 싼지는 말하지 않는다. */
export function SameIngredientSection({ info, items }: { info: ProductInfo | null; items: BrowseItem[] }) {
  if (!info || items.length === 0) return null;
  const unverified = info.status !== "confirmed" || items.some((x) => !x.verified);
  return (
    <section data-same-ingredient className="overflow-hidden rounded-xl bg-card ring-1 ring-border">
      <div className="border-b border-border bg-muted px-4 py-2.5">
        <h3 className="text-[13px] font-semibold text-subtle-foreground">같은 성분 다른 제품 · {items.length.toLocaleString("ko-KR")}개</h3>
        <p className="mt-0.5 text-xs text-muted-foreground">
          성분이 같은 품목이에요 ({info.form} 먼저). 용량·포장이 다를 수 있어 가격만으로 어느 쪽이 싸다고 볼 수는 없어요.
          {unverified && " 확인 전 설명으로 묶은 것이 있어요."}
        </p>
      </div>
      {items.map((item, i) => (
        <ProductRow key={item.key} item={item} first={i === 0} hide={{ category: true }} />
      ))}
    </section>
  );
}

/**
 * 대신 쓸 만한 후보 (품절일 때 찾아보는 용도): 같은 분류·제형인데 성분이 다른 품목을 성분마다 하나씩.
 * 바꿔 써도 된다는 뜻이 아니다 — 판단은 수의사가 한다.
 */
export function AlternativesSection({ info, items, total }: { info: ProductInfo | null; items: BrowseItem[]; total: number }) {
  if (!info || items.length === 0) return null;
  return (
    <section data-alternatives className="overflow-hidden rounded-xl bg-card ring-1 ring-border">
      <div className="border-b border-border bg-muted px-4 py-2.5">
        <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
          <h3 className="text-[13px] font-semibold text-subtle-foreground">
            같은 분류·제형의 다른 성분 · {info.category} {info.form}
          </h3>
          <Link href={`/items?cat=${encodeURIComponent(info.category)}&form=${encodeURIComponent(info.form)}`} className="text-xs font-semibold text-primary hover:underline">
            {total.toLocaleString("ko-KR")}개 모두 보기
          </Link>
        </div>
        <p className="mt-0.5 text-xs text-muted-foreground">품절일 때 찾아볼 후보예요. 성분이 달라서 대신 쓸 수 있는지는 수의사가 판단해 주세요. 성분마다 가장 싼 것 하나씩만 보여요.</p>
      </div>
      {items.map((item, i) => (
        <ProductRow key={item.key} item={item} first={i === 0} hide={{ category: true, form: true }} />
      ))}
    </section>
  );
}

/** 둥근 단추들. 휴대폰에서는 한 줄로 두고 옆으로 밀어 본다(오른쪽 끝을 흐리게 해서 더 있다는 것을 알린다). 넓은 화면에서는 줄을 바꾼다 */
function ChipScroller({ children }: { children: React.ReactNode }) {
  return (
    <div className="relative min-w-0 flex-1">
      <div className="flex gap-1.5 overflow-x-auto pr-8 [scrollbar-width:none] md:flex-wrap md:overflow-visible md:pr-0 [&::-webkit-scrollbar]:hidden">{children}</div>
      <span aria-hidden className="pointer-events-none absolute inset-y-0 right-0 w-10 bg-gradient-to-l from-card to-transparent md:hidden" />
    </div>
  );
}

function ChipRow({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex items-center gap-2 md:items-start">
      <span className="w-8 shrink-0 text-xs font-semibold text-muted-foreground md:mt-1.5">{label}</span>
      <ChipScroller>{children}</ChipScroller>
    </div>
  );
}

function Chip({ text, count, picked, onClick }: { text: string; count: number; picked: boolean; onClick: () => void }) {
  return (
    <button
      type="button"
      aria-pressed={picked}
      onClick={onClick}
      className={cn(
        "shrink-0 rounded-full px-3 py-1.5 text-xs font-semibold transition-colors",
        picked ? "bg-primary text-primary-foreground" : "bg-muted text-subtle-foreground hover:bg-muted/70 hover:text-foreground",
      )}
    >
      {text} <span className={cn("tabular-nums", picked ? "opacity-80" : "text-muted-foreground")}>{count.toLocaleString("ko-KR")}</span>
    </button>
  );
}

/** 분류 목차: 무리(감염·예방, 장기별 …)마다 분류를 세로로 늘어놓는다. 품목이 없는 분류·무리는 그리지 않는다 */
function CategoryDirectory({ counts, picked, onPick }: { counts: Map<string, number>; picked: string | null; onPick: (category: string) => void }) {
  const groups = CATEGORY_GROUPS.map((g) => ({ title: g.title, rows: g.categories.filter((c) => (counts.get(c) ?? 0) > 0 || c === picked) })).filter((g) => g.rows.length > 0);
  return (
    <div data-category-directory className="columns-2 gap-x-4 md:columns-3 lg:columns-4 lg:gap-x-6">
      {groups.map((g) => (
        <div key={g.title} className="mb-3 break-inside-avoid">
          <h4 className="mb-0.5 border-b border-border px-2 pb-1 text-[11px] font-bold text-muted-foreground">{g.title}</h4>
          <ul>
            {g.rows.map((c) => (
              <li key={c}>
                <button
                  type="button"
                  aria-pressed={picked === c}
                  onClick={() => onPick(c)}
                  className={cn(
                    "flex w-full items-baseline justify-between gap-2 rounded-lg px-2 py-1.5 text-left text-sm transition-colors lg:py-1",
                    picked === c ? "bg-primary/10 font-semibold text-primary" : "font-medium hover:bg-muted",
                  )}
                >
                  <span className="min-w-0 break-keep">{c}</span>
                  <span className={cn("shrink-0 text-xs tabular-nums", picked === c ? "text-primary" : "text-muted-foreground")}>{(counts.get(c) ?? 0).toLocaleString("ko-KR")}</span>
                </button>
              </li>
            ))}
          </ul>
        </div>
      ))}
    </div>
  );
}

/** 성분 이름 칸 (넓은 화면의 왼쪽 칸). 성분이 많은 복합제는 세 개까지만 적는다 */
function IngredientLabel({ ingredient, count }: { ingredient: string; count: number }) {
  const parts = ingredientParts(ingredient);
  const shown = parts.slice(0, 3);
  return (
    <div title={ingredient} className="text-[13px] leading-5">
      {shown.map((p, i) => (
        <p key={i} className="break-words">
          <span className="font-semibold text-foreground">{p.name}</span>
          {p.latin && <span className="text-muted-foreground"> {p.latin}</span>}
        </p>
      ))}
      {parts.length > shown.length && <p className="text-xs text-muted-foreground">외 {parts.length - shown.length}성분</p>}
      {count > 1 && <p className="mt-0.5 text-xs font-semibold text-primary">{count}개 제품</p>}
    </div>
  );
}

/** 목록 한 줄 (성분은 무리 머리에 적혀 있어 줄에는 적지 않는다) */
function BrowseRow({ item, hide, first }: { item: BrowseItem; hide: { category: boolean; form: boolean }; first: boolean }) {
  return (
    <Link href={itemHref(item)} className={cn("grid grid-cols-[minmax(0,1fr)_auto] items-start gap-x-3 px-4 py-2.5 hover:bg-muted/60", !first && "border-t border-border/60")}>
      <span className="min-w-0">
        <span className="flex min-w-0 flex-wrap items-center gap-x-1.5 gap-y-1">
          <span className="min-w-0 text-sm font-semibold [overflow-wrap:anywhere]">{item.name}</span>
          {!hide.category && <span className="rounded-md bg-status-doing-bg px-1.5 py-0.5 text-xs font-semibold text-status-doing">{item.category}</span>}
          {!hide.form && <span className="rounded-md bg-muted px-1.5 py-0.5 text-xs font-semibold">{item.form}</span>}
          {item.kind === "vendor" && <span className="rounded-full bg-muted px-2 py-0.5 text-xs text-subtle-foreground">가격 비교표 밖</span>}
          {item.review && <span className="rounded-full bg-status-late-bg px-2 py-0.5 text-xs font-semibold text-status-late">설명 확인 필요</span>}
        </span>
        {item.summary && <span className="mt-0.5 line-clamp-2 text-[13px] leading-5 text-muted-foreground lg:line-clamp-1">{item.summary}</span>}
      </span>
      <span className="text-right">
        <b className={cn("block text-[15px] tabular-nums", item.low ? "font-bold" : "text-[13px] font-medium text-muted-foreground")}>{item.low ? won(item.low.won) : "가격 없음"}</b>
        {item.low && (
          <span className="text-xs text-muted-foreground">
            {item.low.vendor}
            {item.vendorCount > 1 ? ` 외 ${item.vendorCount - 1}곳` : ""}
          </span>
        )}
      </span>
    </Link>
  );
}

/** 고른 목록: 같은 성분끼리 묶어, 성분은 무리마다 한 번만 적는다 (넓은 화면은 왼쪽 칸, 휴대폰은 무리 머리) */
function BrowseList({ items, hide }: { items: BrowseItem[]; hide: { category: boolean; form: boolean } }) {
  const groups = useMemo(() => groupByIngredient(items), [items]);
  // 성분이 하나도 없는 목록(소모품·기구)은 성분 칸을 두지 않는다
  const rail = items.some((i) => i.ingredient);
  return (
    <>
      {groups.map((g, gi) => (
        <div key={g.key} data-ingredient-group className={cn(gi > 0 && "border-t border-border", rail && "lg:grid lg:grid-cols-[14rem_minmax(0,1fr)]")}>
          {rail && (
            <div className={cn("lg:border-r lg:border-border lg:bg-muted/40 lg:px-4 lg:py-3", g.ingredient ? "bg-muted/50 px-4 py-1.5" : "hidden lg:block")}>
              {!g.ingredient && <p className="text-xs text-muted-foreground">성분 정보 없음</p>}
              {g.ingredient && (
                <>
                  <div className="hidden lg:block">
                    <IngredientLabel ingredient={g.ingredient} count={g.items.length} />
                  </div>
                  <p title={g.ingredient} className="flex items-baseline gap-2 text-xs lg:hidden">
                    <span className="min-w-0 truncate font-semibold text-subtle-foreground">
                      {ingredientParts(g.ingredient)
                        .map((p) => p.name)
                        .join(" + ")}
                    </span>
                    {g.items.length > 1 && <span className="shrink-0 font-semibold text-primary">{g.items.length}개 제품</span>}
                  </p>
                </>
              )}
            </div>
          )}
          <div className="min-w-0">
            {g.items.map((item, i) => (
              <BrowseRow key={item.key} item={item} hide={hide} first={i === 0} />
            ))}
          </div>
        </div>
      ))}
    </>
  );
}

export function ProductBrowse({ load = fetchProductBrowse }: { load?: () => Promise<BrowseData> }) {
  const { userId } = useAuth();
  const { data, stale } = useCachedLoad<BrowseData>(screenKey("product-browse", userId), load);
  // 고른 것은 지금 주소에서 읽는다. 서버 페이지가 넘겨준 값으로 시작하면 안 된다 — 단추를 누를 때 주소만 바꾸므로(replaceState)
  // 뒤로 왔을 때 서버가 기억한 것은 고르기 전의 화면이다.
  const params = useSearchParams();
  const [pick, setPick] = useState<BrowsePick>(() => {
    const category = params.get("cat");
    const form = params.get("form");
    return { category: isCategory(category) ? category : null, form: isForm(form) ? form : null };
  });
  const [shown, setShown] = useState(PAGE);
  // 고른 뒤에는 분류 목차를 접어 둔다 ("분류" 단추로 다시 편다)
  const [directoryOpen, setDirectoryOpen] = useState(false);
  const sectionRef = useRef<HTMLElement>(null);

  const items = useMemo(() => data?.items ?? [], [data]);
  const facets = useMemo(() => browseFacets(items, pick), [items, pick]);
  const categoryCounts = useMemo(() => new Map(facets.categories.map((c) => [c.value, c.count])), [facets]);
  const list = useMemo(() => (pick.category || pick.form ? filterBrowse(items, pick) : []), [items, pick]);
  const unverified = list.filter((i) => !i.verified).length;
  const picked = !!(pick.category || pick.form);
  // "전체" 단추에 적을 수: 고른 분류 안의 모든 제형 / 고른 제형 안의 모든 분류
  const inCategory = facets.forms.reduce((n, f) => n + f.count, 0);
  const inForm = facets.categories.reduce((n, c) => n + c.count, 0);

  const choose = (next: BrowsePick) => {
    setPick(next);
    setShown(PAGE);
    setDirectoryOpen(false);
    // 주소만 바꾼다 (화면은 이미 바뀌었다 — 서버를 다시 다녀오지 않는다)
    const params = new URLSearchParams();
    if (next.category) params.set("cat", next.category);
    if (next.form) params.set("form", next.form);
    const query = params.toString();
    window.history.replaceState(null, "", query ? `${window.location.pathname}?${query}` : window.location.pathname);
    // 목차가 접히면서 화면이 줄어든다 — 목록 머리가 화면 위로 넘어가 있으면 다시 보이게 올린다
    requestAnimationFrame(() => {
      const el = sectionRef.current;
      if (el && el.getBoundingClientRect().top < 0) el.scrollIntoView({ block: "start" });
    });
  };

  if (!data) return <ListSkeleton rows={3} />;
  // 설명이 하나도 없으면(SQL 실행 전이거나 아직 채우지 않음) 둘러볼 것이 없다
  if (items.length === 0) return null;

  const missingNote = data.missing > 0 && (
    <p className="text-xs text-muted-foreground">
      설명이 아직 없는 품목 {data.missing.toLocaleString("ko-KR")}개는 여기에 나오지 않아요.{" "}
      <Link href="/items/info" className="underline underline-offset-2 hover:text-foreground">
        약품 설명에서 채우기
      </Link>
    </p>
  );
  const formChips = facets.forms.map((f) => <Chip key={f.value} text={f.value} count={f.count} picked={pick.form === f.value} onClick={() => choose({ ...pick, form: pick.form === f.value ? null : f.value })} />);

  return (
    <section ref={sectionRef} data-product-browse className="scroll-mt-32 space-y-3">
      {stale && <StaleNotice />}
      {!picked ? (
        // 처음: 분류 목차 + 제형
        <div className="space-y-4 rounded-xl bg-card p-4 ring-1 ring-border lg:p-5">
          <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
            <h3 className="text-[15px] font-bold">분류로 둘러보기</h3>
            <span className="text-xs text-muted-foreground">설명이 있는 품목 {items.length.toLocaleString("ko-KR")}개</span>
          </div>
          <CategoryDirectory counts={categoryCounts} picked={null} onPick={(category) => choose({ ...pick, category })} />
          <div className="space-y-2 border-t border-border pt-3">
            <h4 className="text-xs font-semibold text-muted-foreground">제형으로 보기</h4>
            <ChipScroller>{formChips}</ChipScroller>
          </div>
          {missingNote}
        </div>
      ) : (
        // 고른 뒤: 한두 줄로 접는다
        <div className="space-y-3 rounded-xl bg-card p-4 ring-1 ring-border">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-2">
            <span className="w-8 shrink-0 text-xs font-semibold text-muted-foreground">분류</span>
            <button
              type="button"
              aria-expanded={directoryOpen}
              onClick={() => setDirectoryOpen((o) => !o)}
              className={cn(
                "inline-flex items-center gap-1 rounded-full py-1.5 pl-3 pr-2 text-xs font-semibold transition-colors",
                pick.category ? "bg-primary text-primary-foreground" : "bg-muted text-subtle-foreground hover:text-foreground",
              )}
            >
              {pick.category ?? "전체 분류"}
              <ChevronDown className={cn("size-3.5 transition-transform", directoryOpen && "rotate-180")} />
            </button>
            {pick.category && (
              <button type="button" onClick={() => choose({ ...pick, category: null })} aria-label={`${pick.category} 고른 것 풀기`} className="rounded-full p-1 text-muted-foreground hover:bg-muted hover:text-foreground">
                <X className="size-3.5" />
              </button>
            )}
            <span className="flex-1" />
            <button type="button" onClick={() => choose({ category: null, form: null })} className="text-xs font-semibold text-primary hover:underline">
              처음으로
            </button>
          </div>
          {directoryOpen && (
            <div className="rounded-lg bg-muted/40 p-3">
              <CategoryDirectory counts={categoryCounts} picked={pick.category} onPick={(category) => choose({ ...pick, category: pick.category === category ? null : category })} />
              {pick.form && <p className="mt-2 px-2 text-xs text-muted-foreground">숫자는 {pick.form} 안에서 센 것이에요 (모두 {inForm.toLocaleString("ko-KR")}개).</p>}
            </div>
          )}
          {(pick.form || facets.forms.length > 1) && (
            <ChipRow label="제형">
              <Chip text="전체" count={inCategory} picked={!pick.form} onClick={() => choose({ ...pick, form: null })} />
              {formChips}
            </ChipRow>
          )}
        </div>
      )}

      {picked && (
        <div className="overflow-hidden rounded-xl bg-card ring-1 ring-border">
          <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1 border-b border-border px-4 py-3">
            <h3 className="text-[15px] font-bold">
              {[pick.category, pick.form].filter(Boolean).join(" · ")} <span className="font-semibold text-muted-foreground">{list.length.toLocaleString("ko-KR")}개</span>
            </h3>
            <span className="text-xs text-muted-foreground">
              {list.some((i) => i.ingredient) && "같은 성분끼리 묶음 · "}가격은 가장 싼 업체(할인후)
              {unverified > 0 && (
                <>
                  {" · "}
                  <Link href="/items/info" className="underline underline-offset-2 hover:text-foreground">
                    설명 {unverified.toLocaleString("ko-KR")}개는 확인 전
                  </Link>
                </>
              )}
            </span>
          </div>
          {list.length === 0 ? (
            <p className="px-4 py-6 text-center text-sm text-muted-foreground">이 분류·제형에 해당하는 품목이 없어요.</p>
          ) : (
            <BrowseList items={list.slice(0, shown)} hide={{ category: !!pick.category || list.every((i) => i.category === list[0].category), form: !!pick.form || list.every((i) => i.form === list[0].form) }} />
          )}
          {list.length > shown && (
            <div className="border-t border-border p-3 text-center">
              <Button variant="outline" size="sm" onClick={() => setShown((n) => n + PAGE)}>
                더 보기 ({(list.length - shown).toLocaleString("ko-KR")}개 남음)
              </Button>
            </div>
          )}
        </div>
      )}
    </section>
  );
}
