import type { SupabaseClient } from "@supabase/supabase-js";
import { fetchAllPages } from "@/lib/supabase/paginate";
import { DRAFT_BATCH, draftInfos, searchInfo, type AiUsage } from "./info-ai";
import { canHaveAlternatives, cleanUrls, ingredientKeys, mergeSameName, needsReview, pickAlternatives, sameIngredient, targetKey, UNKNOWN, type BrowseItem, type CatalogEntry, type CatalogPrice, type InfoFields, type ProductInfo, type ProductTarget } from "./info";

/**
 * 약품 설명 읽고 쓰기 ("use server" 밖 — 서버에서만 부른다). **부르는 쪽이 관리자임을 먼저 확인한다.**
 *
 * 표가 아직 없을 수 있다(supabase/migrate-product-info.sql 실행 전): 읽기는 ready=false 로 넘기고 설명 없이 품목만 돌려준다.
 */
type Sb = SupabaseClient;
const TABLE = "product_info";

const isMissingTable = (e: { code?: string; message?: string } | null) => !!e && (e.code === "42P01" || e.code === "PGRST205" || (/product_info/.test(e.message ?? "") && /not exist|not find|schema cache/i.test(e.message ?? "")));

interface InfoRow {
  id: string;
  unified_product_id: string | null;
  vendor_product_id: string | null;
  name: string;
  ingredient: string;
  category: string;
  form: string;
  summary: string;
  confidence: string;
  source: string;
  source_urls: unknown;
  search_state: string;
  status: string;
  updated_at: string;
}
const COLS = "id, unified_product_id, vendor_product_id, name, ingredient, category, form, summary, confidence, source, source_urls, search_state, status, updated_at";

export function toInfo(r: InfoRow): ProductInfo {
  return {
    id: r.id,
    ingredient: r.ingredient ?? "",
    category: r.category ?? "",
    form: r.form ?? "",
    summary: r.summary ?? "",
    confidence: r.confidence === "high" ? "high" : "low",
    source: r.source === "web" || r.source === "manual" ? r.source : "ai",
    sourceUrls: cleanUrls(r.source_urls),
    searchState: r.search_state === "needed" || r.search_state === "done" || r.search_state === "failed" ? r.search_state : "none",
    status: r.status === "confirmed" ? "confirmed" : "draft",
    updatedAt: r.updated_at,
  };
}

export interface Catalog {
  /** false = 약품 설명 표가 아직 없다 (SQL 실행 전) */
  ready: boolean;
  entries: CatalogEntry[];
}

/**
 * 설명을 달 품목 전부 + 설명 + 지금 가격.
 * 품목 = 표준 품목 전부, 그리고 표준 품목에 아직 연결하지 않은 업체 가격표 품목(명세서로 새로 들어온 것).
 */
export async function loadCatalog(sb: Sb): Promise<Catalog> {
  const [unified, vendorProducts, vendorsRes, infoRes] = await Promise.all([
    fetchAllPages<{ id: string; name: string }>((from, to) => sb.from("unified_products").select("id, name").order("sort_order").order("id").range(from, to), { label: "표준 품목" }),
    fetchAllPages<{ id: string; product_name: string; unit_price: number | string | null; unified_product_id: string | null; vendor_id: string }>(
      (from, to) => sb.from("vendor_products").select("id, product_name, unit_price, unified_product_id, vendor_id").order("id").range(from, to),
      { label: "업체 가격표", ahead: 3 },
    ),
    sb.from("vendors").select("id, name"),
    fetchAllPages<InfoRow>((from, to) => sb.from(TABLE).select(COLS).order("id").range(from, to), { label: "약품 설명", ahead: 2 }).then(
      (rows) => ({ rows, ready: true }),
      (e: unknown) => {
        // 표가 없으면 설명 없이 품목만 보여 준다. 그 밖의 실패는 그대로 알린다
        if (/schema cache|does not exist|could not find/i.test(e instanceof Error ? e.message : "")) return { rows: [] as InfoRow[], ready: false };
        throw e;
      },
    ),
  ]);
  if (vendorsRes.error) throw new Error(`업체 목록을 불러오지 못했어요: ${vendorsRes.error.message}`);
  const vendorName = new Map(((vendorsRes.data ?? []) as { id: string; name: string }[]).map((v) => [v.id, v.name]));

  const byUnified = new Map<string, ProductInfo>();
  const byVendorProduct = new Map<string, ProductInfo>();
  for (const r of infoRes.rows) {
    if (r.unified_product_id) byUnified.set(r.unified_product_id, toInfo(r));
    else if (r.vendor_product_id) byVendorProduct.set(r.vendor_product_id, toInfo(r));
  }

  // 표준 품목별 지금 가격 (0원·빈 값 제외, 같은 업체·같은 값의 중복 줄은 한 번만, 싼 순)
  const prices = new Map<string, CatalogPrice[]>();
  const priceOf = (p: { unit_price: number | string | null; vendor_id: string }): CatalogPrice | null => {
    const won = p.unit_price == null ? 0 : Number(p.unit_price);
    return Number.isFinite(won) && won > 0 ? { vendor: vendorName.get(p.vendor_id) ?? "", won } : null;
  };
  for (const p of vendorProducts) {
    if (!p.unified_product_id) continue;
    const price = priceOf(p);
    if (!price) continue;
    const list = prices.get(p.unified_product_id) ?? [];
    if (!list.some((x) => x.vendor === price.vendor && x.won === price.won)) list.push(price);
    prices.set(p.unified_product_id, list);
  }
  for (const list of prices.values()) list.sort((a, b) => a.won - b.won);

  const entries: CatalogEntry[] = unified.map((u) => ({
    key: targetKey("standard", u.id),
    kind: "standard" as const,
    id: u.id,
    name: u.name,
    vendor: null,
    info: byUnified.get(u.id) ?? null,
    prices: prices.get(u.id) ?? [],
  }));
  const loose = vendorProducts
    .filter((p) => !p.unified_product_id && p.product_name?.trim())
    .sort((a, b) => a.product_name.localeCompare(b.product_name, "ko"));
  for (const p of loose) {
    const price = priceOf(p);
    entries.push({
      key: targetKey("vendor", p.id),
      kind: "vendor",
      id: p.id,
      name: p.product_name,
      vendor: vendorName.get(p.vendor_id) ?? null,
      info: byVendorProduct.get(p.id) ?? null,
      prices: price ? [price] : [],
    });
  }
  return { ready: infoRes.ready, entries };
}

/** 표준 품목 하나의 설명 (약품 한눈에 보기). 표가 없거나 설명이 없으면 null */
export async function readInfoForProduct(sb: Sb, unifiedProductId: string): Promise<ProductInfo | null> {
  const { data, error } = await sb.from(TABLE).select(COLS).eq("unified_product_id", unifiedProductId).maybeSingle();
  if (error || !data) return null;
  return toInfo(data as InfoRow);
}

/** 표준 품목에 연결 안 된 업체 품목의 설명을 이름으로 찾는다 (약품 한눈에 보기를 이름으로 열었을 때) */
export async function readInfoByVendorName(sb: Sb, name: string): Promise<ProductInfo | null> {
  const { data, error } = await sb.from(TABLE).select(COLS).not("vendor_product_id", "is", null).eq("name", name).limit(1);
  const row = ((data ?? []) as InfoRow[])[0];
  if (error || !row) return null;
  return toInfo(row);
}

/** 같은 성분으로 보여 주는 품목 수 상한 */
const SAME_MAX = 40;
/** 대체품 후보로 읽어 오는 품목 수 상한 · 화면에 보여 주는 수 */
const ALT_POOL = 60;
const ALT_SHOW = 8;

export interface RelatedProducts {
  /** 같은 성분의 다른 품목 (제형이 같은 것 먼저, 그 안에서 싼 순) */
  same: BrowseItem[];
  /** 같은 분류·제형의 다른 성분 — 성분마다 하나씩, 싼 순으로 몇 개만 */
  alternatives: BrowseItem[];
  /** 같은 분류·제형 품목 전체 수 (같은 성분·자신 포함 — 둘러보기에서 보이는 수) */
  alternativesTotal: number;
}

const NO_RELATED: RelatedProducts = { same: [], alternatives: [], alternativesTotal: 0 };

/**
 * 한 품목과 이어지는 다른 품목: 같은 성분 · 대체품 후보(같은 분류·제형의 다른 성분).
 * 성분 글자는 품목마다 조금씩 다르게 적혀 있어 열쇠(ingredientKeys)로 비교한다.
 * 이름이 같은 줄은 하나로 합치고(mergeSameName), 지금 보는 품목과 이름이 같은 줄(selfName)은 뺀다.
 * 참고용이라 읽다가 실패하면 빈 목록을 돌려준다(화면의 다른 부분은 그대로 보인다).
 */
export async function findRelated(sb: Sb, info: ProductInfo, selfName?: string): Promise<RelatedProducts> {
  const keys = ingredientKeys(info.ingredient);
  const hasKey = !!(keys.en || keys.ko);
  const wantAlt = canHaveAlternatives(info);
  if (!hasKey && !wantAlt) return NO_RELATED;
  try {
    const rows = await fetchAllPages<InfoRow>((from, to) => sb.from(TABLE).select(COLS).order("id").range(from, to), { label: "약품 설명" });
    const others = rows.filter((r) => r.id !== info.id);
    const sameRows = hasKey ? others.filter((r) => r.ingredient && sameIngredient(keys, ingredientKeys(r.ingredient))).slice(0, SAME_MAX) : [];
    const sameIds = new Set(sameRows.map((r) => r.id));
    const group = wantAlt ? rows.filter((r) => r.category === info.category && r.form === info.form) : [];
    const altRows = group.filter((r) => r.id !== info.id && !sameIds.has(r.id) && r.ingredient).slice(0, ALT_POOL);
    const hits = [...sameRows, ...altRows];
    if (hits.length === 0) return { ...NO_RELATED, alternativesTotal: group.length };

    const uIds = hits.flatMap((r) => (r.unified_product_id ? [r.unified_product_id] : []));
    const vIds = hits.flatMap((r) => (r.vendor_product_id ? [r.vendor_product_id] : []));
    type PriceRow = { id: string; product_name: string; unit_price: number | string | null; unified_product_id: string | null; vendors: { name: string } | null };
    const none = Promise.resolve({ data: [] as unknown[], error: null });
    const [uRes, upRes, vRes] = await Promise.all([
      uIds.length ? sb.from("unified_products").select("id, name").in("id", uIds) : none,
      uIds.length ? sb.from("vendor_products").select("id, product_name, unit_price, unified_product_id, vendors(name)").in("unified_product_id", uIds) : none,
      vIds.length ? sb.from("vendor_products").select("id, product_name, unit_price, unified_product_id, vendors(name)").in("id", vIds) : none,
    ]);
    if (uRes.error || upRes.error || vRes.error) return NO_RELATED;
    const priceOf = (p: PriceRow): CatalogPrice | null => {
      const won = p.unit_price == null ? 0 : Number(p.unit_price);
      return Number.isFinite(won) && won > 0 ? { vendor: p.vendors?.name ?? "", won } : null;
    };
    const unifiedName = new Map(((uRes.data ?? []) as { id: string; name: string }[]).map((u) => [u.id, u.name]));
    const unifiedPrices = new Map<string, CatalogPrice[]>();
    for (const p of (upRes.data ?? []) as unknown as PriceRow[]) {
      const price = priceOf(p);
      if (!price || !p.unified_product_id) continue;
      const list = unifiedPrices.get(p.unified_product_id) ?? [];
      if (!list.some((x) => x.vendor === price.vendor && x.won === price.won)) list.push(price);
      unifiedPrices.set(p.unified_product_id, list);
    }
    const vendorRow = new Map(((vRes.data ?? []) as unknown as PriceRow[]).map((p) => [p.id, p]));

    const toItems = (list: InfoRow[]): BrowseItem[] => {
      const items: BrowseItem[] = [];
      for (const r of list) {
        const i = toInfo(r);
        const base = { category: i.category || UNKNOWN, form: i.form || UNKNOWN, ingredient: i.ingredient, summary: i.summary, verified: i.status === "confirmed", review: needsReview(i) };
        if (r.unified_product_id) {
          const name = unifiedName.get(r.unified_product_id);
          if (!name) continue;
          const prices = (unifiedPrices.get(r.unified_product_id) ?? []).sort((a, b) => a.won - b.won);
          items.push({ ...base, key: targetKey("standard", r.unified_product_id), kind: "standard", id: r.unified_product_id, name, low: prices[0] ?? null, vendorCount: new Set(prices.map((p) => p.vendor)).size });
        } else if (r.vendor_product_id) {
          const p = vendorRow.get(r.vendor_product_id);
          // 그 사이 표준 품목에 연결된 업체 품목은 표준 품목 쪽에서 나온다
          if (!p || p.unified_product_id) continue;
          const price = priceOf(p);
          items.push({ ...base, key: targetKey("vendor", p.id), kind: "vendor", id: p.id, name: p.product_name, low: price, vendorCount: price ? 1 : 0 });
        }
      }
      return mergeSameName(items, selfName);
    };
    const rank = (x: BrowseItem) => (x.form === info.form ? 0 : 1);
    const same = toItems(sameRows).sort((a, b) => rank(a) - rank(b) || (a.low?.won ?? Infinity) - (b.low?.won ?? Infinity) || a.name.localeCompare(b.name, "ko"));
    return { same, alternatives: pickAlternatives(toItems(altRows), ALT_SHOW), alternativesTotal: group.length };
  } catch (e) {
    console.error("[product-info] 이어지는 품목 찾기 실패:", e instanceof Error ? e.message : e);
    return NO_RELATED;
  }
}

const targetCol = (t: Pick<ProductTarget, "kind">) => (t.kind === "standard" ? "unified_product_id" : "vendor_product_id");

export type FillResult = { ok: true; filled: number; remaining: number; searchNeeded: number } | { ok: false; error: string };

/**
 * 설명이 없는 품목을 한 묶음(20개) 채운다 — 검색 없이 AI 가 아는 것만.
 * onlyIfAtMost 를 주면 빈 품목이 그보다 많을 때는 아무것도 하지 않는다(처음 한꺼번에 채우기는 사람이 눌러서 한다).
 */
export async function fillMissing(sb: Sb, opts: { onlyIfAtMost?: number; usage?: AiUsage } = {}): Promise<FillResult> {
  const catalog = await loadCatalog(sb);
  if (!catalog.ready) return { ok: false, error: "약품 설명 표가 아직 없어요. supabase/migrate-product-info.sql 을 먼저 실행해 주세요." };
  const empty = catalog.entries.filter((e) => !e.info);
  const pendingSearch = () => catalog.entries.filter((e) => e.info?.searchState === "needed" && e.info.status !== "confirmed").length;
  if (empty.length === 0 || (opts.onlyIfAtMost != null && empty.length > opts.onlyIfAtMost)) return { ok: true, filled: 0, remaining: empty.length, searchNeeded: pendingSearch() };

  const batch = empty.slice(0, DRAFT_BATCH);
  let drafts;
  try {
    drafts = await draftInfos(batch.map((e) => e.name), { usage: opts.usage });
  } catch (e) {
    console.error("[product-info] 초안 실패:", e instanceof Error ? e.message : e);
    return { ok: false, error: aiErrorText(e) };
  }

  const rows = batch.flatMap((e, i) => {
    const d = drafts.get(i);
    if (!d) return [];
    return [{
      target: e,
      row: {
        name: e.name.slice(0, 300),
        ingredient: d.ingredient,
        category: d.category,
        form: d.form,
        summary: d.summary,
        confidence: d.sure ? "high" : "low",
        source: "ai",
        search_state: d.search ? "needed" : "none",
      },
    }];
  });
  let filled = 0;
  let searchAdded = 0;
  for (const kind of ["standard", "vendor"] as const) {
    const part = rows.filter((r) => r.target.kind === kind);
    if (part.length === 0) continue;
    const col = targetCol({ kind });
    // 그 사이 다른 창에서 채운 품목은 건드리지 않는다
    const { data, error } = await sb
      .from(TABLE)
      .upsert(part.map((r) => ({ ...r.row, [col]: r.target.id })), { onConflict: col, ignoreDuplicates: true })
      .select("id, search_state");
    if (error) return { ok: false, error: isMissingTable(error) ? "약품 설명 표가 아직 없어요." : "설명을 저장하지 못했어요. 잠시 뒤 다시 눌러 주세요." };
    filled += (data ?? []).length;
    searchAdded += ((data ?? []) as { search_state: string }[]).filter((r) => r.search_state === "needed").length;
  }
  // AI 가 한 줄도 돌려주지 않았으면 같은 묶음을 계속 다시 보내지 않게 알린다
  if (filled === 0) return { ok: false, error: "AI 가 이 묶음을 채우지 못했어요. 잠시 뒤 다시 눌러 주세요." };
  return { ok: true, filled, remaining: empty.length - filled, searchNeeded: pendingSearch() + searchAdded };
}

export type SearchResult = { ok: true; found: number; notFound: number; remaining: number } | { ok: false; error: string };

/** 한 번에 같이 찾는 품목 수 */
const SEARCH_PARALLEL = 3;

/** 웹 검색을 기다리는 품목을 몇 개 찾아 설명을 고친다. ids 를 주면 그 품목만(확인 전인 것) 다시 찾는다 */
export async function searchPending(sb: Sb, opts: { ids?: string[]; usage?: AiUsage } = {}): Promise<SearchResult> {
  let query = sb.from(TABLE).select("id, name").eq("status", "draft");
  query = opts.ids ? query.in("id", opts.ids.slice(0, SEARCH_PARALLEL)) : query.eq("search_state", "needed");
  const { data, error } = await query.order("id").limit(SEARCH_PARALLEL);
  if (error) return { ok: false, error: isMissingTable(error) ? "약품 설명 표가 아직 없어요." : "찾을 품목을 읽지 못했어요." };
  const targets = (data ?? []) as { id: string; name: string }[];

  let found = 0;
  let notFound = 0;
  let failure: unknown = null;
  await Promise.all(
    targets.map(async (t) => {
      try {
        const res = await searchInfo(t.name, { usage: opts.usage });
        const patch = res
          ? { ...res.fields, confidence: res.sure ? "high" : "low", source: "web", source_urls: res.urls, search_state: "done" }
          : { search_state: "failed" };
        // 그 사이 사람이 확인한 설명은 덮지 않는다
        const { error: saveError } = await sb.from(TABLE).update({ ...patch, updated_at: new Date().toISOString() }).eq("id", t.id).eq("status", "draft");
        if (saveError) throw new Error(saveError.message);
        if (res) found += 1;
        else notFound += 1;
      } catch (e) {
        failure = e;
      }
    }),
  );
  if (found + notFound === 0 && failure) {
    console.error("[product-info] 웹 검색 실패:", failure instanceof Error ? (failure as Error).message : failure);
    return { ok: false, error: aiErrorText(failure) };
  }
  const { count } = await sb.from(TABLE).select("id", { count: "exact", head: true }).eq("status", "draft").eq("search_state", "needed");
  return { ok: true, found, notFound, remaining: count ?? 0 };
}

function aiErrorText(e: unknown): string {
  const status = (e as { status?: number } | null)?.status;
  if (status === 401) return "AI 키가 올바르지 않아요.";
  if (status === 429 || status === 529) return "지금 AI 사용량이 많아요. 잠시 뒤 다시 눌러 주세요.";
  return "AI 가 설명을 만들지 못했어요. 잠시 뒤 다시 눌러 주세요.";
}

export type SaveResult = { ok: true } | { ok: false; error: string };

/** 사람이 고친 설명 저장. confirm 이면 확인까지 한다 */
export async function saveManualInfo(sb: Sb, target: ProductTarget, fields: InfoFields, opts: { confirm: boolean; userId: string }): Promise<SaveResult> {
  const col = targetCol(target);
  const now = new Date().toISOString();
  const { data: existing, error: readError } = await sb.from(TABLE).select("id, ingredient, category, form, summary, status").eq(col, target.id).maybeSingle();
  if (readError) return { ok: false, error: isMissingTable(readError) ? "약품 설명 표가 아직 없어요." : "설명을 읽지 못했어요." };
  const old = existing as (InfoFields & { id: string; status: string }) | null;
  const changed = !old || old.ingredient !== fields.ingredient || old.category !== fields.category || old.form !== fields.form || old.summary !== fields.summary;
  const confirmNow = opts.confirm && old?.status !== "confirmed";
  const patch: Record<string, unknown> = {
    ...fields,
    updated_at: now,
    // 사람이 글을 고쳤으면 그때부터 사람이 쓴 설명이다 (검색도 더 하지 않는다)
    ...(changed ? { source: "manual", confidence: "high", search_state: "none" } : {}),
    ...(confirmNow ? { status: "confirmed", confirmed_by: opts.userId, confirmed_at: now, search_state: "none" } : {}),
  };
  const res = old
    ? await sb.from(TABLE).update(patch).eq("id", old.id)
    : await sb.from(TABLE).insert({ ...patch, [col]: target.id, name: target.name.slice(0, 300), source: "manual", confidence: "high" });
  if (res.error) return { ok: false, error: "저장하지 못했어요. 잠시 뒤 다시 눌러 주세요." };
  return { ok: true };
}
