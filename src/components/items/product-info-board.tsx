"use client";

import { useMemo, useRef, useState } from "react";
import Link from "next/link";
import { Ban, Check, Globe, Pencil, Search, Sparkles, Square } from "lucide-react";
import { cn } from "@/lib/utils";
import { PageHeader } from "@/components/page-header";
import { BackButton } from "@/components/back-button";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { EmptyState, ListSkeleton, StaleNotice } from "@/components/workspace/feedback";
import { useAuth } from "@/hooks/use-auth";
import { useCachedLoad } from "@/hooks/use-cached-load";
import { confirmProductInfos, fetchProductInfoBoard, fillProductInfo, logProductInfoRun, saveProductInfo, searchProductInfo, type ProductInfoBoard as BoardData } from "@/lib/actions/product-info-actions";
import { CATEGORIES, FORMS, INFO_LIMITS, NOT_PRODUCT, UNKNOWN, countCatalog, looksLikeNonProduct, lowestPrice, needsReview, searchCatalog, type CatalogEntry, type InfoFields, type ProductInfo } from "@/lib/products/info";
import { screenKey } from "@/lib/utils/screen-cache";

/**
 * 약품 설명 (관리자): 품목마다 성분 · 분류 · 제형 · 한 줄 설명.
 * AI 가 초안을 채우고(모르는 것만 웹 검색), 사람이 훑어보고 확인한다. 한 번 채운 설명은 저장돼 다시 찾지 않는다.
 */

type Filter = "review" | "draft" | "confirmed" | "empty" | "all" | "suggest" | "none";
/** optional: 해당하는 줄이 있을 때만 단추가 나온다 */
const FILTERS: { key: Filter; label: string; optional?: boolean }[] = [
  { key: "review", label: "확인 필요" },
  { key: "draft", label: "확인 전" },
  { key: "confirmed", label: "확인함" },
  { key: "empty", label: "설명 없음" },
  { key: "all", label: "전체" },
  { key: "suggest", label: "품목이 아닌 것 같음", optional: true },
  { key: "none", label: "품목 아님", optional: true },
];
/** 물건이 아닌 줄로 표시할 때 넣는 값 */
const NOT_PRODUCT_FIELDS: InfoFields = { ingredient: "", category: NOT_PRODUCT, form: "기타", summary: "물건이 아닌 줄 (할인·운임·적립 등)" };
/** 이름으로 보아 물건이 아닌 것 같은데 아직 그렇게 표시하지 않은 줄 */
const isSuggested = (e: CatalogEntry) => looksLikeNonProduct(e.name) && e.info?.category !== NOT_PRODUCT;
const PAGE = 60;
const SOURCE_LABEL: Record<ProductInfo["source"], string> = { ai: "AI 초안", web: "웹 검색", manual: "직접 입력" };
const won = (n: number) => `${n.toLocaleString("ko-KR")}원`;
const host = (u: string) => {
  try {
    return new URL(u).hostname.replace(/^www\./, "");
  } catch {
    return "출처";
  }
};

function matches(e: CatalogEntry, f: Filter): boolean {
  if (f === "all") return true;
  if (f === "suggest") return isSuggested(e);
  if (f === "none") return e.info?.category === NOT_PRODUCT;
  if (f === "empty") return !e.info;
  if (!e.info) return false;
  if (f === "confirmed") return e.info.status === "confirmed";
  if (f === "draft") return e.info.status !== "confirmed";
  return needsReview(e.info);
}

const blank: InfoFields = { ingredient: "", category: UNKNOWN, form: UNKNOWN, summary: "" };
const fieldsOf = (i: ProductInfo | null): InfoFields => (i ? { ingredient: i.ingredient, category: i.category || UNKNOWN, form: i.form || UNKNOWN, summary: i.summary } : blank);

/** 화면이 부르는 서버 호출 (시험 화면에서 바꿔 끼울 수 있게 한 묶음으로 둔다) */
const serverApi = { load: fetchProductInfoBoard, fill: fillProductInfo, search: searchProductInfo, save: saveProductInfo, confirm: confirmProductInfos, log: logProductInfoRun };
export type ProductInfoApi = typeof serverApi;

export function ProductInfoBoard({ initialQuery, api = serverApi }: { initialQuery: string; api?: ProductInfoApi }) {
  const { userId } = useAuth();
  const { data, error, stale, loading, reload } = useCachedLoad<BoardData>(screenKey("product-info", userId), api.load);
  /** 방금 고치거나 확인한 것 — 전체를 다시 읽지 않고 화면에만 먼저 반영한다 (다시 읽으면 비운다) */
  const [patches, setPatches] = useState<Map<string, ProductInfo>>(new Map());
  const [filter, setFilter] = useState<Filter | null>(initialQuery ? "all" : null);
  const [q, setQ] = useState(initialQuery);
  const [shown, setShown] = useState(PAGE);
  const [editing, setEditing] = useState<{ key: string; fields: InfoFields } | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [failed, setFailed] = useState("");
  const [notice, setNotice] = useState("");
  const [run, setRun] = useState<{ kind: "fill" | "search"; done: number; left: number } | null>(null);
  const [confirmAll, setConfirmAll] = useState(false);
  const [markAll, setMarkAll] = useState(false);
  const stop = useRef(false);

  const entries = useMemo(() => (data ? data.entries.map((e) => (patches.has(e.key) ? { ...e, info: patches.get(e.key)! } : e)) : []), [data, patches]);
  const counts = useMemo(() => countCatalog(entries), [entries]);
  const extra = useMemo(() => ({ suggest: entries.filter(isSuggested).length, none: entries.filter((e) => e.info?.category === NOT_PRODUCT).length }), [entries]);
  const active: Filter = filter ?? (counts.review > 0 ? "review" : "all");
  const list = useMemo(() => {
    const base = q.trim() ? searchCatalog(entries, { keywords: [q] }) : entries;
    return base.filter((e) => matches(e, active));
  }, [entries, q, active]);
  const visible = list.slice(0, shown);
  const visibleDrafts = visible.filter((e) => e.info && e.info.status !== "confirmed" && e.info.id);

  /** 무언가를 하기 시작하면 지금 보는 거르기를 붙잡아 둔다 (숫자가 바뀌어도 목록이 저절로 다른 거르기로 넘어가지 않게) */
  const pin = () => setFilter(active);

  const refresh = async () => {
    await reload();
    setPatches(new Map());
  };

  const patch = (key: string, info: ProductInfo) => setPatches((prev) => new Map(prev).set(key, info));

  /** 한 품목 저장(고친 글 또는 그대로) — confirm 이면 확인까지 */
  const save = async (e: CatalogEntry, fields: InfoFields, confirm: boolean) => {
    if (busy || run) return;
    pin();
    setBusy(e.key);
    setFailed("");
    try {
      const res = await api.save(e.key, fields, confirm);
      if (!res.ok) {
        setFailed(res.error);
        return;
      }
      const old = e.info;
      const changed = !old || old.ingredient !== fields.ingredient.trim() || old.category !== fields.category || old.form !== fields.form || old.summary !== fields.summary.trim();
      patch(e.key, {
        id: old?.id ?? "",
        ...fields,
        ingredient: fields.ingredient.trim(),
        summary: fields.summary.trim(),
        confidence: changed ? "high" : (old?.confidence ?? "high"),
        source: changed ? "manual" : (old?.source ?? "manual"),
        sourceUrls: old?.sourceUrls ?? [],
        searchState: changed || confirm ? "none" : (old?.searchState ?? "none"),
        status: confirm || old?.status === "confirmed" ? "confirmed" : "draft",
        updatedAt: old?.updatedAt ?? "",
      });
      setEditing(null);
    } catch {
      setFailed("저장하지 못했어요. 잠시 뒤 다시 눌러 주세요.");
    } finally {
      setBusy(null);
    }
  };

  const researchOne = async (e: CatalogEntry) => {
    if (busy || run || !e.info?.id) return;
    pin();
    setBusy(e.key);
    setFailed("");
    setNotice("");
    try {
      const res = await api.search(e.info.id);
      if (!res.ok) setFailed(res.error);
      else setNotice(res.found > 0 ? `"${e.name}" 설명을 웹 검색 결과로 고쳤어요.` : `"${e.name}"은(는) 웹에서 확인할 자료를 찾지 못했어요.`);
      await refresh();
    } catch {
      setFailed("찾지 못했어요. 잠시 뒤 다시 눌러 주세요.");
    } finally {
      setBusy(null);
    }
  };

  /** 보이는 줄을 모두 "품목 아님"으로 표시하고 확인한다 (마일리지·배송비·할인 같은 줄) */
  const markVisibleNot = async () => {
    if (busy || run) return;
    pin();
    setBusy("all");
    setFailed("");
    let done = 0;
    try {
      for (const e of visible) {
        const res = await api.save(e.key, NOT_PRODUCT_FIELDS, true);
        if (!res.ok) {
          setFailed(res.error);
          break;
        }
        done += 1;
      }
      if (done > 0) setNotice(`${done}개를 품목 아님으로 표시했어요. 둘러보기와 물어보기에서 빠져요.`);
      await refresh();
    } catch {
      setFailed("표시하지 못했어요. 잠시 뒤 다시 눌러 주세요.");
    } finally {
      setBusy(null);
      setMarkAll(false);
    }
  };

  const confirmVisible = async () => {
    if (busy || run) return;
    pin();
    setBusy("all");
    setFailed("");
    try {
      const res = await api.confirm(visibleDrafts.map((e) => e.info!.id));
      if (!res.ok) setFailed(res.error);
      else setNotice(`${res.confirmed}개를 확인했어요.`);
      await refresh();
    } catch {
      setFailed("확인하지 못했어요. 잠시 뒤 다시 눌러 주세요.");
    } finally {
      setBusy(null);
      setConfirmAll(false);
    }
  };

  /** 남은 것이 없을 때까지(또는 멈춤을 누를 때까지) 한 묶음씩 되풀이한다 */
  const runAll = async (kind: "fill" | "search") => {
    if (busy || run) return;
    pin();
    stop.current = false;
    setFailed("");
    setNotice("");
    let done = 0;
    setRun({ kind, done: 0, left: kind === "fill" ? counts.empty : counts.searchNeeded });
    try {
      for (;;) {
        if (kind === "fill") {
          const res = await api.fill();
          if (!res.ok) {
            setFailed(res.error);
            break;
          }
          done += res.filled;
          setRun({ kind, done, left: res.remaining });
          if (res.remaining === 0 || res.filled === 0) break;
        } else {
          const res = await api.search();
          if (!res.ok) {
            setFailed(res.error);
            break;
          }
          done += res.found + res.notFound;
          setRun({ kind, done, left: res.remaining });
          if (res.remaining === 0 || res.found + res.notFound === 0) break;
        }
        if (stop.current) break;
      }
    } catch {
      setFailed("중간에 멈췄어요. 채운 데까지는 저장돼 있어요. 다시 누르면 이어서 해요.");
    } finally {
      // 새로 읽은 뒤에 끝났다고 알린다 (안내가 먼저 뜨면 숫자·목록이 잠깐 예전 것으로 보인다)
      await refresh().catch(() => {});
      setRun(null);
      if (done > 0) {
        setNotice(kind === "fill" ? `${done}개 품목의 설명 초안을 채웠어요.` : `${done}개 품목을 웹에서 찾아봤어요.`);
        void api.log(kind, done).catch(() => {});
      }
    }
  };

  return (
    <>
      <PageHeader title="약품 설명" description={<span className="hidden sm:inline">성분 · 분류 · 제형</span>} leading={<BackButton fallbackHref="/items" />} />
      <div className="mx-auto max-w-md space-y-3 p-4 md:max-w-2xl lg:max-w-5xl lg:px-6">
        {stale && data && <StaleNotice />}
        {failed && (
          <p role="alert" className="rounded-xl bg-status-late-bg px-4 py-3 text-[13px] font-medium text-status-late">
            {failed}
          </p>
        )}
        {notice && !failed && (
          <p role="status" className="rounded-xl bg-status-done-bg px-4 py-3 text-[13px] font-medium text-status-done">
            {notice}
          </p>
        )}

        {!data ? (
          loading ? (
            <ListSkeleton rows={8} />
          ) : (
            <div className="rounded-xl bg-card ring-1 ring-border">
              <EmptyState title="불러오지 못했어요" description={error || "잠시 뒤 다시 열어 주세요."} />
            </div>
          )
        ) : (
          <>
            {!data.ready && (
              <p className="rounded-xl bg-status-ask-bg px-4 py-3 text-[13px] leading-5 text-status-ask">
                <b className="font-semibold">약품 설명을 아직 켜지 않았어요.</b> Supabase SQL Editor에서 <code className="font-mono">supabase/migrate-product-info.sql</code>을 실행하면 설명을 채울 수 있어요. 지금은 품목 목록만 보여요.
              </p>
            )}

            {/* 채우기 */}
            {data.ready && (
              <section data-info-run className="space-y-2.5 rounded-xl bg-card p-4 ring-1 ring-border">
                <p className="text-[13px] leading-5 text-muted-foreground">
                  품목 {counts.total.toLocaleString("ko-KR")}개 중 설명 있음 <b className="font-semibold text-foreground">{counts.filled.toLocaleString("ko-KR")}</b> · 확인함{" "}
                  <b className="font-semibold text-foreground">{counts.confirmed.toLocaleString("ko-KR")}</b>. 한 번 채운 설명은 저장돼서 다시 찾지 않아요. &quot;물어보기&quot;는 확인 전 설명도 쓰되 확인 전이라고 알려요.
                </p>
                {run ? (
                  <div className="flex flex-wrap items-center gap-3">
                    <p data-info-progress className="text-sm font-semibold">
                      {run.kind === "fill" ? "AI 가 설명을 채우는 중" : "웹에서 찾는 중"} · {run.done.toLocaleString("ko-KR")}개 끝남 · {run.left.toLocaleString("ko-KR")}개 남음
                    </p>
                    <Button size="sm" variant="outline" onClick={() => (stop.current = true)}>
                      <Square className="size-3.5" /> 이 묶음까지만 하고 멈추기
                    </Button>
                    <p className="w-full text-xs text-muted-foreground">이 화면을 열어 두세요. 닫으면 멈추고, 다시 누르면 이어서 해요.</p>
                  </div>
                ) : !data.aiReady ? (
                  <p className="text-[13px] text-status-ask">AI 키가 없어 자동으로 채울 수 없어요. 품목마다 &quot;고치기&quot;로 직접 적을 수는 있어요.</p>
                ) : (
                  <div className="flex flex-wrap items-center gap-2">
                    <Button size="sm" disabled={counts.empty === 0 || !!busy} onClick={() => void runAll("fill")}>
                      <Sparkles className="size-3.5" /> 설명 없는 {counts.empty.toLocaleString("ko-KR")}개 AI 로 채우기
                    </Button>
                    <Button size="sm" variant="outline" disabled={counts.searchNeeded === 0 || !!busy} onClick={() => void runAll("search")}>
                      <Globe className="size-3.5" /> AI 가 잘 모르는 {counts.searchNeeded.toLocaleString("ko-KR")}개 웹에서 찾기
                    </Button>
                    <p className="w-full text-xs text-muted-foreground">둘 다 AI 사용료가 들어요. 웹에서 찾기는 품목마다 검색 요금이 더 붙어요. 채운 뒤에는 요금이 들지 않아요.</p>
                  </div>
                )}
              </section>
            )}

            {/* 찾기 · 거르기 */}
            <div className="flex flex-wrap items-center gap-2">
              <div className="flex gap-1.5 overflow-x-auto">
                {FILTERS.map((f) => {
                  const n =
                    f.key === "all" ? counts.total : f.key === "empty" ? counts.empty : f.key === "confirmed" ? counts.confirmed : f.key === "draft" ? counts.draft : f.key === "suggest" ? extra.suggest : f.key === "none" ? extra.none : counts.review;
                  if (f.optional && n === 0 && active !== f.key) return null;
                  return (
                    <button
                      key={f.key}
                      type="button"
                      aria-pressed={active === f.key}
                      onClick={() => {
                        setFilter(f.key);
                        setShown(PAGE);
                        setConfirmAll(false);
                        setMarkAll(false);
                      }}
                      className={cn("shrink-0 rounded-full px-3 py-1 text-xs font-semibold", active === f.key ? "bg-primary text-primary-foreground" : "bg-muted text-muted-foreground")}
                    >
                      {f.label} <span className="tabular-nums">{n.toLocaleString("ko-KR")}</span>
                    </button>
                  );
                })}
              </div>
              <div className="relative min-w-40 flex-1">
                <Search className="pointer-events-none absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
                <Input
                  value={q}
                  onChange={(e) => {
                    setQ(e.target.value);
                    setShown(PAGE);
                    setConfirmAll(false);
                  }}
                  placeholder="이름 · 성분 · 분류 · 제형으로 찾기 (예: 안연고)"
                  aria-label="약품 설명 찾기"
                  className="h-9 pl-8"
                />
              </div>
            </div>

            <p className="text-xs text-muted-foreground">줄 오른쪽의 가격은 가격표에서 가장 싼 값이에요 (할인후).</p>

            {active === "suggest" && visible.length > 0 && !run && (
              <div className="flex flex-col gap-2 rounded-xl bg-status-ask-bg px-4 py-3 text-[13px] text-status-ask sm:flex-row sm:items-center">
                <span className="min-w-0 sm:flex-1">
                  이름으로 보아 마일리지·배송비·할인처럼 물건이 아닌 것 같은 줄이에요. &quot;품목 아님&quot;으로 표시하면 둘러보기·물어보기에서 빠지고 분류별 지출에서는 따로 모여요. 명세서와 원장의 금액은 그대로예요.
                </span>
                {markAll ? (
                  <span className="flex shrink-0 gap-2">
                    <Button size="sm" disabled={!!busy} onClick={() => void markVisibleNot()}>
                      {busy === "all" ? "표시하는 중…" : `${visible.length}개 모두 표시`}
                    </Button>
                    <Button size="sm" variant="ghost" onClick={() => setMarkAll(false)}>
                      취소
                    </Button>
                  </span>
                ) : (
                  <Button size="sm" variant="outline" className="shrink-0 self-start sm:self-auto" disabled={!!busy} onClick={() => setMarkAll(true)}>
                    <Ban className="size-3.5" /> 보이는 {visible.length}개 모두 품목 아님으로
                  </Button>
                )}
              </div>
            )}

            {active !== "suggest" && visibleDrafts.length > 0 && !run && (
              <div className="flex flex-wrap items-center justify-end gap-2 text-[13px]">
                {confirmAll ? (
                  <>
                    <span className="text-muted-foreground">아래에 보이는 확인 전 {visibleDrafts.length}개를 고치지 않고 그대로 확인할까요?</span>
                    <Button size="sm" disabled={!!busy} onClick={() => void confirmVisible()}>
                      {busy === "all" ? "확인하는 중…" : "모두 확인"}
                    </Button>
                    <Button size="sm" variant="ghost" onClick={() => setConfirmAll(false)}>
                      취소
                    </Button>
                  </>
                ) : (
                  <Button size="sm" variant="outline" disabled={!!busy} onClick={() => setConfirmAll(true)}>
                    <Check className="size-3.5" /> 보이는 {visibleDrafts.length}개 모두 확인
                  </Button>
                )}
              </div>
            )}

            {list.length === 0 ? (
              <div className="rounded-xl bg-card ring-1 ring-border">
                <EmptyState icon={Search} title={q.trim() ? "맞는 품목이 없어요" : "여기에 해당하는 품목이 없어요"} description={q.trim() ? "다른 낱말로 찾아보거나 위의 '전체'를 눌러 보세요." : undefined} />
              </div>
            ) : (
              <ul className="space-y-2">
                {visible.map((e) => (
                  <li key={e.key} data-info-row className="rounded-xl bg-card p-4 ring-1 ring-border">
                    <Row
                      entry={e}
                      editing={editing?.key === e.key ? editing.fields : null}
                      busy={busy === e.key}
                      locked={!!busy || !!run}
                      ready={data.ready}
                      aiReady={data.aiReady}
                      onEdit={() => setEditing({ key: e.key, fields: fieldsOf(e.info) })}
                      onChange={(fields) => setEditing({ key: e.key, fields })}
                      onCancel={() => setEditing(null)}
                      onSave={(fields, confirm) => void save(e, fields, confirm)}
                      onSearch={() => void researchOne(e)}
                      onMarkNot={active === "suggest" ? () => void save(e, NOT_PRODUCT_FIELDS, true) : undefined}
                    />
                  </li>
                ))}
              </ul>
            )}
            {list.length > shown && (
              <div className="text-center">
                <Button variant="outline" size="sm" onClick={() => setShown((n) => n + PAGE)}>
                  더 보기 ({(list.length - shown).toLocaleString("ko-KR")}개 남음)
                </Button>
              </div>
            )}
          </>
        )}
      </div>
    </>
  );
}

const selectClass = "h-9 w-full rounded-md border border-input bg-background px-2 text-sm outline-none focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50";

function Row({
  entry: e,
  editing,
  busy,
  locked,
  ready,
  aiReady,
  onEdit,
  onChange,
  onCancel,
  onSave,
  onSearch,
  onMarkNot,
}: {
  entry: CatalogEntry;
  editing: InfoFields | null;
  busy: boolean;
  locked: boolean;
  ready: boolean;
  aiReady: boolean;
  onEdit: () => void;
  onChange: (fields: InfoFields) => void;
  onCancel: () => void;
  onSave: (fields: InfoFields, confirm: boolean) => void;
  onSearch: () => void;
  /** 있으면 "품목 아님" 단추를 보여 준다 */
  onMarkNot?: () => void;
}) {
  const info = e.info;
  const low = lowestPrice(e);
  const confirmed = info?.status === "confirmed";

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
        {e.kind === "standard" ? (
          <Link href={`/items?product=${e.id}`} className="break-all text-[15px] font-bold hover:underline">
            {e.name}
          </Link>
        ) : (
          <span className="break-all text-[15px] font-bold">{e.name}</span>
        )}
        {!info ? (
          <span className="rounded-full bg-muted px-2 py-0.5 text-xs font-semibold text-muted-foreground">설명 없음</span>
        ) : confirmed ? (
          <span className="rounded-full bg-status-done-bg px-2 py-0.5 text-xs font-semibold text-status-done">확인함</span>
        ) : needsReview(info) ? (
          <span className="rounded-full bg-status-late-bg px-2 py-0.5 text-xs font-semibold text-status-late">확인 필요</span>
        ) : (
          <span className="rounded-full bg-status-ask-bg px-2 py-0.5 text-xs font-semibold text-status-ask">확인 전</span>
        )}
        {e.kind === "vendor" && <span className="rounded-full bg-muted px-2 py-0.5 text-xs text-subtle-foreground">가격 비교표 밖{e.vendor ? ` · ${e.vendor}` : ""}</span>}
        <span className="ml-auto text-xs tabular-nums text-muted-foreground">{low ? `${won(low.won)}${e.kind === "standard" && low.vendor ? ` · ${low.vendor}` : ""}` : "가격 없음"}</span>
      </div>

      {editing ? (
        <div className="space-y-2">
          <div className="grid gap-2 sm:grid-cols-2">
            <label className="space-y-1 text-xs font-semibold text-muted-foreground sm:col-span-2">
              성분
              <Input value={editing.ingredient} maxLength={INFO_LIMITS.ingredient} onChange={(ev) => onChange({ ...editing, ingredient: ev.target.value })} placeholder="예: 오플록사신(ofloxacin). 약이 아니면 비워 두세요" className="h-9 font-normal text-foreground" />
            </label>
            <label className="space-y-1 text-xs font-semibold text-muted-foreground">
              분류
              <select value={editing.category} onChange={(ev) => onChange({ ...editing, category: ev.target.value })} className={cn(selectClass, "font-normal text-foreground")}>
                {CATEGORIES.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </label>
            <label className="space-y-1 text-xs font-semibold text-muted-foreground">
              제형
              <select value={editing.form} onChange={(ev) => onChange({ ...editing, form: ev.target.value })} className={cn(selectClass, "font-normal text-foreground")}>
                {FORMS.map((f) => (
                  <option key={f} value={f}>
                    {f}
                  </option>
                ))}
              </select>
            </label>
            <label className="space-y-1 text-xs font-semibold text-muted-foreground sm:col-span-2">
              한 줄 설명 <span className="font-normal tabular-nums">{editing.summary.length}/{INFO_LIMITS.summary}</span>
              <textarea
                value={editing.summary}
                maxLength={INFO_LIMITS.summary}
                rows={2}
                onChange={(ev) => onChange({ ...editing, summary: ev.target.value })}
                placeholder="무엇에 쓰는지 한 문장"
                className="w-full rounded-md border border-input bg-background px-2 py-1.5 text-sm font-normal text-foreground outline-none focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50"
              />
            </label>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button size="sm" disabled={busy} onClick={() => onSave(editing, true)}>
              <Check className="size-3.5" /> {busy ? "저장하는 중…" : "저장하고 확인"}
            </Button>
            {!confirmed && (
              <Button size="sm" variant="outline" disabled={busy} onClick={() => onSave(editing, false)}>
                저장만
              </Button>
            )}
            <Button size="sm" variant="ghost" disabled={busy} onClick={onCancel}>
              취소
            </Button>
          </div>
        </div>
      ) : (
        <>
          {info && (
            <div className="space-y-1">
              <p className="flex flex-wrap items-center gap-1.5 text-[13px]">
                <span className={cn("rounded-md px-1.5 py-0.5 font-semibold", info.category === UNKNOWN ? "bg-muted text-muted-foreground" : "bg-status-doing-bg text-status-doing")}>{info.category || UNKNOWN}</span>
                <span className={cn("rounded-md px-1.5 py-0.5 font-semibold", info.form === UNKNOWN ? "bg-muted text-muted-foreground" : "bg-muted text-foreground")}>{info.form || UNKNOWN}</span>
                {info.ingredient && <span className="min-w-0 break-words text-foreground">{info.ingredient}</span>}
              </p>
              {info.summary && <p className="text-[13px] leading-5 text-subtle-foreground">{info.summary}</p>}
              <p className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-muted-foreground">
                <span>{SOURCE_LABEL[info.source]}</span>
                {info.searchState === "needed" && !confirmed && <span>· 웹 검색 대기</span>}
                {info.searchState === "failed" && <span>· 웹에서 못 찾음</span>}
                {info.sourceUrls.map((u) => (
                  <a key={u} href={u} target="_blank" rel="noopener noreferrer" className="underline underline-offset-2 hover:text-foreground">
                    {host(u)}
                  </a>
                ))}
              </p>
            </div>
          )}
          {ready && (
            <div className="flex flex-wrap gap-2">
              {onMarkNot && (
                <Button size="sm" variant="outline" disabled={locked} onClick={onMarkNot}>
                  <Ban className="size-3.5" /> 품목 아님
                </Button>
              )}
              {info && !confirmed && !onMarkNot && (
                <Button size="sm" variant="outline" disabled={locked} onClick={() => onSave(fieldsOf(info), true)}>
                  <Check className="size-3.5" /> {busy ? "처리하는 중…" : "확인"}
                </Button>
              )}
              <Button size="sm" variant="ghost" disabled={locked} onClick={onEdit}>
                <Pencil className="size-3.5" /> {info ? "고치기" : "직접 적기"}
              </Button>
              {info && !confirmed && info.id && aiReady && (
                <Button size="sm" variant="ghost" disabled={locked} onClick={onSearch}>
                  <Globe className="size-3.5" /> 웹에서 찾기
                </Button>
              )}
            </div>
          )}
        </>
      )}
    </div>
  );
}
