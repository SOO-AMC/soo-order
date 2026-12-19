"use server";

import { requireAdmin } from "@/lib/supabase/server";
import { chunk } from "@/lib/supabase/paginate";
import { logActivity } from "@/lib/utils/activity-log";
import { cleanInfoFields, countCatalog, mergeSameName, NOT_PRODUCT, parseTargetKey, toBrowseItem, type BrowseItem, type CatalogCounts, type CatalogEntry, type InfoFields, type ProductInfo } from "@/lib/products/info";
import { infoAiReady } from "@/lib/products/info-ai";
import { fillMissing, loadCatalog, saveManualInfo, searchPending, type FillResult, type SaveResult, type SearchResult } from "@/lib/products/info-store";

/**
 * 약품 설명 (관리자 전용): 성분 · 분류 · 제형 · 한 줄 설명.
 * AI 가 초안을 쓰고(모르는 것만 웹 검색), 관리자가 확인한다. 저장한 설명은 "물어보기"와 약품 한눈에 보기가 읽는다.
 * 가격표와 같은 범위라 전부 requireAdmin().
 */

export interface ProductInfoBoard {
  /** false = supabase/migrate-product-info.sql 실행 전 */
  ready: boolean;
  /** false = AI 키가 없어 채우기를 쓸 수 없다 (직접 적는 것은 된다) */
  aiReady: boolean;
  entries: CatalogEntry[];
  counts: CatalogCounts;
}

export async function fetchProductInfoBoard(): Promise<ProductInfoBoard> {
  const { supabase } = await requireAdmin();
  const catalog = await loadCatalog(supabase);
  return { ready: catalog.ready, aiReady: infoAiReady(), entries: catalog.entries, counts: countCatalog(catalog.entries) };
}

export interface ProductBrowse {
  /** false = 약품 설명 표가 아직 없다 */
  ready: boolean;
  /** 설명이 있는 품목만 (분류·제형으로 거르려면 설명이 있어야 한다) */
  items: BrowseItem[];
  /** 설명이 아직 없는 품목 수 */
  missing: number;
}

/** 약품 한눈에 보기의 "분류로 둘러보기" — 설명이 있는 품목 전부와 가장 싼 가격 */
export async function fetchProductBrowse(): Promise<ProductBrowse> {
  const { supabase } = await requireAdmin();
  const catalog = await loadCatalog(supabase);
  const described = catalog.entries.filter((e): e is CatalogEntry & { info: ProductInfo } => e.info !== null);
  // 물건이 아닌 줄(마일리지·할인)은 둘러보기에 내놓지 않는다
  const products = described.filter((e) => e.info.category !== NOT_PRODUCT);
  return { ready: catalog.ready, items: mergeSameName(products.map(toBrowseItem)), missing: catalog.entries.length - described.length };
}

/** 설명이 없는 품목 한 묶음(20개)을 AI 로 채운다. 화면이 남은 것이 없을 때까지 되풀이해 부른다 */
export async function fillProductInfo(): Promise<FillResult> {
  const { supabase } = await requireAdmin();
  if (!infoAiReady()) return { ok: false, error: "AI 키가 설정되지 않았어요. (ANTHROPIC_API_KEY)" };
  return fillMissing(supabase);
}

/** 웹 검색을 기다리는 품목을 몇 개 찾는다. id 를 주면 그 품목 하나만 다시 찾는다 */
export async function searchProductInfo(infoId?: string): Promise<SearchResult> {
  const { supabase } = await requireAdmin();
  if (!infoAiReady()) return { ok: false, error: "AI 키가 설정되지 않았어요. (ANTHROPIC_API_KEY)" };
  if (infoId !== undefined && !/^[0-9a-f-]{36}$/i.test(infoId)) return { ok: false, error: "품목을 찾지 못했어요." };
  return searchPending(supabase, infoId ? { ids: [infoId] } : {});
}

/** 채우기·검색을 한 차례 돌린 뒤 한 줄만 남긴다 (묶음마다 남기면 로그가 수십 줄이 된다) */
export async function logProductInfoRun(kind: "fill" | "search", done: number): Promise<void> {
  const admin = await requireAdmin();
  const n = Math.max(0, Math.min(5000, Math.floor(Number(done) || 0)));
  if (n === 0) return;
  void logActivity({
    userId: admin.userId,
    userName: admin.userName,
    category: "price",
    action: kind === "fill" ? "product_info_fill" : "product_info_search",
    description: kind === "fill" ? `약품 설명 AI 초안 ${n}개` : `약품 설명 웹 검색 ${n}개`,
  });
}

/** 설명 고치기. confirm 이면 저장하면서 확인한다 */
export async function saveProductInfo(key: string, raw: Partial<Record<keyof InfoFields, unknown>>, confirm: boolean): Promise<SaveResult> {
  const admin = await requireAdmin();
  const parsed = parseTargetKey(key);
  if (!parsed) return { ok: false, error: "품목을 찾지 못했어요." };
  // 품목이 실제로 있는지, 이름이 무엇인지는 서버가 읽는다
  const found =
    parsed.kind === "standard"
      ? await admin.supabase.from("unified_products").select("id, name").eq("id", parsed.id).maybeSingle()
      : await admin.supabase.from("vendor_products").select("id, name:product_name").eq("id", parsed.id).maybeSingle();
  const row = found.data as { id: string; name: string } | null;
  if (found.error || !row) return { ok: false, error: "품목을 찾지 못했어요." };

  const res = await saveManualInfo(admin.supabase, { key, kind: parsed.kind, id: row.id, name: row.name, vendor: null }, cleanInfoFields(raw), { confirm: confirm === true, userId: admin.userId });
  if (res.ok) {
    void logActivity({
      userId: admin.userId,
      userName: admin.userName,
      category: "price",
      action: confirm ? "product_info_confirm" : "product_info_edit",
      description: `약품 설명 ${confirm ? "확인" : "수정"}: ${row.name.slice(0, 60)}`,
    });
  }
  return res;
}

/** 여러 개를 그대로 확인 (글은 고치지 않는다) */
export async function confirmProductInfos(ids: string[]): Promise<{ ok: true; confirmed: number } | { ok: false; error: string }> {
  const admin = await requireAdmin();
  const clean = [...new Set((Array.isArray(ids) ? ids : []).filter((id): id is string => typeof id === "string" && /^[0-9a-f-]{36}$/i.test(id)))].slice(0, 2000);
  if (clean.length === 0) return { ok: false, error: "확인할 품목이 없어요." };
  const now = new Date().toISOString();
  let confirmed = 0;
  for (const part of chunk(clean, 100)) {
    const { data, error } = await admin.supabase
      .from("product_info")
      .update({ status: "confirmed", confirmed_by: admin.userId, confirmed_at: now, search_state: "none", updated_at: now })
      .in("id", part)
      .eq("status", "draft")
      .select("id");
    if (error) return { ok: false, error: confirmed > 0 ? `${confirmed}개만 확인했어요. 나머지는 다시 눌러 주세요.` : "확인하지 못했어요. 잠시 뒤 다시 눌러 주세요." };
    confirmed += (data ?? []).length;
  }
  void logActivity({ userId: admin.userId, userName: admin.userName, category: "price", action: "product_info_confirm", description: `약품 설명 ${confirmed}개 확인` });
  return { ok: true, confirmed };
}
