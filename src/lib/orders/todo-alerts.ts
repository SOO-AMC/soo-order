import type { SupabaseClient } from "@supabase/supabase-js";
import { computeAlerts, type AlertOrderRow } from "@/lib/utils/dashboard-extras";
import type { AlertsData } from "@/lib/types/dashboard";

/**
 * 처리할 일(관리자 모바일 첫 화면)의 "밀린 일": 대시보드 "챙겨야 할 것"과 같은 계산.
 * 3일+ 미발주 · 7일+ 입고 안 됨 · 3일+ 반품 처리 안 됨 · 긴급인데 미처리.
 *
 * 화면이 브라우저용 Supabase 로 직접 읽는다(2026-12-04 속도 개선) — 서버 호출(Server Action)은 다른 호출 뒤에 줄을 서고
 * 서버가 쉬다 깨어나면 1초 넘게 걸렸다. 주문은 로그인한 직원 누구나 읽을 수 있는 자료(RLS)이고, 여기서는 읽기만 한다.
 */
export async function readTodoAlerts(supabase: SupabaseClient): Promise<AlertsData> {
  const { data, error } = await supabase
    .from("orders")
    .select(
      "id, status, item_name, quantity, unit, is_urgent, vendor_name, created_at, dispatched_at, updated_at, return_requested_at, requester:profiles!requester_id(full_name)",
    )
    .in("status", ["pending", "ordered", "return_requested"]);
  if (error) throw new Error("처리할 일을 불러오지 못했습니다.");
  return computeAlerts((data ?? []) as unknown as AlertOrderRow[]);
}
