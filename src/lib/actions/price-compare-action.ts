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
export async function fetchPriceCompareData() {
  const { supabase } = await requireAdmin();

  const [vendors, vendorProductData, unifiedProducts, itemAliases] = await Promise.all([
    fetchAll<Vendor>(supabase, "vendors", "name", "업체 목록"),
    fetchAll<VendorProduct>(supabase, "vendor_products", "product_name", "업체 가격표"),
    fetchAll<UnifiedProduct>(supabase, "unified_products", "sort_order", "표준 품목"),
    fetchAll<ItemNameAlias>(supabase, "item_name_aliases", "item_name", "품목 매칭"),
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
  };
}
