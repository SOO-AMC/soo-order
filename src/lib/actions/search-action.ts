"use server";

import { requireUser } from "@/lib/supabase/server";

// 주문 조회(목록)는 화면이 브라우저용 Supabase 로 직접 읽는다 — lib/queries/search-orders.ts (2026-12-04 속도 개선)

export async function fetchPersonNames(): Promise<string[]> {
  const { supabase } = await requireUser();
  const { data: profiles } = await supabase
    .from("profiles")
    .select("full_name")
    .eq("is_active", true)
    .order("full_name");

  return (profiles ?? [])
    .map((p) => p.full_name)
    .filter(Boolean) as string[];
}
