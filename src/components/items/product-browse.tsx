"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { cn } from "@/lib/utils";
import { ListSkeleton, StaleNotice } from "@/components/workspace/feedback";
import { Button } from "@/components/ui/button";
import { useAuth } from "@/hooks/use-auth";
import { useCachedLoad } from "@/hooks/use-cached-load";
import { fetchProductBrowse, type ProductBrowse as BrowseData } from "@/lib/actions/product-info-actions";
import { browseFacets, filterBrowse, isCategory, isForm, type BrowseItem, type BrowsePick, type ProductInfo } from "@/lib/products/info";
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

function Chips({ label, options, picked, onPick }: { label: string; options: { value: string; count: number }[]; picked: string | null; onPick: (value: string | null) => void }) {
  return (
    <div className="flex items-start gap-2">
      <span className="mt-1 w-8 shrink-0 text-xs font-semibold text-muted-foreground">{label}</span>
      <div className="flex min-w-0 flex-1 flex-wrap gap-1.5">
        {options.map((o) => (
          <button
            key={o.value}
            type="button"
            aria-pressed={picked === o.value}
            onClick={() => onPick(picked === o.value ? null : o.value)}
            className={cn("rounded-full px-3 py-1 text-xs font-semibold", picked === o.value ? "bg-primary text-primary-foreground" : "bg-muted text-muted-foreground hover:text-foreground")}
          >
            {o.value} <span className="tabular-nums opacity-80">{o.count.toLocaleString("ko-KR")}</span>
          </button>
        ))}
      </div>
    </div>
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

  const items = useMemo(() => data?.items ?? [], [data]);
  const facets = useMemo(() => browseFacets(items, pick), [items, pick]);
  const list = useMemo(() => (pick.category || pick.form ? filterBrowse(items, pick) : []), [items, pick]);
  const unverified = list.filter((i) => !i.verified).length;

  const choose = (next: BrowsePick) => {
    setPick(next);
    setShown(PAGE);
    // 주소만 바꾼다 (화면은 이미 바뀌었다 — 서버를 다시 다녀오지 않는다)
    const params = new URLSearchParams();
    if (next.category) params.set("cat", next.category);
    if (next.form) params.set("form", next.form);
    const query = params.toString();
    window.history.replaceState(null, "", query ? `${window.location.pathname}?${query}` : window.location.pathname);
  };

  if (!data) return <ListSkeleton rows={3} />;
  // 설명이 하나도 없으면(SQL 실행 전이거나 아직 채우지 않음) 둘러볼 것이 없다
  if (items.length === 0) return null;

  return (
    <section data-product-browse className="space-y-3">
      {stale && <StaleNotice />}
      <div className="space-y-2.5 rounded-xl bg-card p-4 ring-1 ring-border">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h3 className="text-[13px] font-semibold text-subtle-foreground">분류로 둘러보기</h3>
          {(pick.category || pick.form) && (
            <button type="button" onClick={() => choose({ category: null, form: null })} className="text-xs font-semibold text-primary hover:underline">
              고른 것 지우기
            </button>
          )}
        </div>
        <Chips label="분류" options={facets.categories} picked={pick.category} onPick={(category) => choose({ ...pick, category })} />
        <Chips label="제형" options={facets.forms} picked={pick.form} onPick={(form) => choose({ ...pick, form })} />
        {data.missing > 0 && (
          <p className="text-xs text-muted-foreground">
            설명이 아직 없는 품목 {data.missing.toLocaleString("ko-KR")}개는 여기에 나오지 않아요.{" "}
            <Link href="/items/info" className="underline underline-offset-2 hover:text-foreground">
              약품 설명에서 채우기
            </Link>
          </p>
        )}
      </div>

      {(pick.category || pick.form) && (
        <div className="overflow-hidden rounded-xl bg-card ring-1 ring-border">
          <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1 border-b border-border bg-muted px-4 py-2.5">
            <h3 className="text-[13px] font-semibold text-subtle-foreground">
              {[pick.category, pick.form].filter(Boolean).join(" · ")} {list.length.toLocaleString("ko-KR")}개
            </h3>
            <span className="text-xs text-muted-foreground">
              같은 성분끼리 모아서 · 가격은 가장 싼 업체(할인후)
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
            list.slice(0, shown).map((item, i) => <ProductRow key={item.key} item={item} first={i === 0} hide={{ category: !!pick.category, form: !!pick.form }} />)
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
