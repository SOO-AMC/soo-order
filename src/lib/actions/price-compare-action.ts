"use server";

import { requireAdmin, requireUser } from "@/lib/supabase/server";
import { fetchAllPages } from "@/lib/supabase/paginate";
import type { Vendor, VendorProduct, UnifiedProduct, ItemNameAlias } from "@/lib/types/price-compare";

const VENDOR_ORDER = ["우리엔팜", "화영", "VS팜", "서수약품"];

/**
 * 표 하나를 끝까지 읽는다. 가격표(업체 품목)는 3,000줄이 넘어 여러 쪽이다 →
 * 첫 쪽 다음부터는 세 쪽씩 같이 읽는다(네 번 오가던 것이 두 번).
 * 쪽 순서가 흔들리지 않게 id 를 둘째 정렬로 붙이고, 읽다가 실패하면 일부만 돌려주지 않고 오류를 낸다.
 */
async function fetchAll<T>(
  supabase: Awaited<ReturnType<typeof requireUser>>["supabase"],
  table: string,
  order: string,
  label: string,
): Promise<T[]> {
  return fetchAllPages<T>((from, to) => supabase.from(table).select("*").order(order).order("id").range(from, to), { label, ahead: 3 });
}

/** 가격표 전체 — 일반 직원에게는 가격을 보여주지 않으므로 관리자만 */
export async function fetchPriceCompareData(opts?: { kinds?: boolean }) {
  const { supabase } = await requireAdmin();

  const [vendors, vendorProductData, unifiedProducts, itemAliases, productKinds] = await Promise.all([
    fetchAll<Vendor>(supabase, "vendors", "name", "업체 목록"),
    fetchAll<VendorProduct>(supabase, "vendor_products", "product_name", "업체 가격표"),
    fetchAll<UnifiedProduct>(supabase, "unified_products", "sort_order", "표준 품목"),
    fetchAll<ItemNameAlias>(supabase, "item_name_aliases", "item_name", "품목 매칭"),
    // 약/소모품 나눠 보기는 가격 비교 화면만 쓴다 — 주문 화면·명세서 스캔이 부를 때는 읽지 않는다
    opts?.kinds === true ? readProductKinds(supabase) : Promise.resolve({} as Record<string, { category: string; form: string }>),
  ]);

  const countByVendor = new Map<string, number>();
  for (const p of vendorProductData) {
    countByVendor.set(p.vendor_id, (countByVendor.get(p.vendor_id) ?? 0) + 1);
  }

  const sortedVendors = vendors
    .map((v) => ({
      ...v,
      product_count: countByVendor.get(v.id) ?? 0,
    }))
    .sort((a, b) => {
      const ai = VENDOR_ORDER.indexOf(a.name);
      const bi = VENDOR_ORDER.indexOf(b.name);
      return (ai === -1 ? 999 : ai) - (bi === -1 ? 999 : bi);
    });

  return {
    vendors: sortedVendors,
    vendorProducts: vendorProductData,
    unifiedProducts,
    itemAliases,
    productKinds,
  };
}

/**
 * 품목마다 약품 설명의 분류·제형 ("u:표준 품목 id" / "v:업체 품목 id") — 가격 비교표·정리함의 약/소모품 나눠 보기용.
 * 약품 설명 표가 없거나 읽지 못하면 빈 값 (나눠 보기 단추만 안 나온다).
 */
async function readProductKinds(supabase: Awaited<ReturnType<typeof requireUser>>["supabase"]): Promise<Record<string, { category: string; form: string }>> {
  try {
    const rows = await fetchAllPages<{ category: string; form: string; unified_product_id: string | null; vendor_product_id: string | null }>(
      (from, to) => supabase.from("product_info").select("category, form, unified_product_id, vendor_product_id").order("id").range(from, to),
      { label: "약품 설명" },
    );
    const out: Record<string, { category: string; form: string }> = {};
    for (const r of rows) {
      const key = r.unified_product_id ? `u:${r.unified_product_id}` : r.vendor_product_id ? `v:${r.vendor_product_id}` : null;
      if (key) out[key] = { category: r.category, form: r.form };
    }
    return out;
  } catch {
    return {};
  }
}
