import type { SupabaseClient } from "@supabase/supabase-js";
import type { Order, OrderStatus } from "@/lib/types/order";

/**
 * 내 현황(일반 직원 첫 화면)의 자료.
 *
 * 화면이 브라우저용 Supabase 로 직접 읽는다(2026-12-03 속도 개선) — 서버 호출(Server Action)은 한 번에 하나씩
 * 차례로 처리돼서, 같은 화면의 다른 호출(오늘의 공부합시다 카드) 뒤에 줄을 서느라 0.2~3초 늦게 떴다.
 * 주문은 로그인한 직원 누구나 읽을 수 있는 자료(RLS)이고, 여기서는 읽기만 한다.
 */
export interface MyOrdersData {
  counts: Partial<Record<OrderStatus, number>>;
  activeOrders: Order[];
  recentCompleted: Order[];
}

const ACTIVE_STATUSES: OrderStatus[] = ["pending", "ordered", "out_of_stock", "return_requested", "return_pending"];

export async function readMyOrders(supabase: SupabaseClient, userId: string): Promise<MyOrdersData> {
  const [activeResult, completedResult] = await Promise.all([
    // 내가 관련된 진행중 주문 (요청 또는 반품신청)
    supabase
      .from("orders")
      .select("*")
      .or(`requester_id.eq.${userId},return_requested_by.eq.${userId}`)
      .in("status", ACTIVE_STATUSES)
      .order("is_urgent", { ascending: false })
      .order("created_at", { ascending: false })
      .limit(100),
    // 최근 검수완료 (내가 요청한 건)
    supabase
      .from("orders")
      .select("*")
      .eq("requester_id", userId)
      .eq("status", "inspecting")
      .order("inspected_at", { ascending: false })
      .limit(5),
  ]);

  if (activeResult.error) throw new Error(activeResult.error.message);
  if (completedResult.error) throw new Error(completedResult.error.message);

  return summarizeMyOrders((activeResult.data ?? []) as Order[], (completedResult.data ?? []) as Order[], userId);
}

/** 조회 결과 → 화면 자료 (순수 함수) */
export function summarizeMyOrders(allActive: Order[], recentCompleted: Order[], userId: string): MyOrdersData {
  const activeOrders = allActive.filter((o) =>
    o.requester_id === userId
      ? ["pending", "ordered", "out_of_stock"].includes(o.status)
      : o.return_requested_by === userId && ["return_requested", "return_pending"].includes(o.status),
  );

  // 상태별 카운트 계산
  const counts: Partial<Record<OrderStatus, number>> = {};
  for (const order of activeOrders) {
    counts[order.status] = (counts[order.status] ?? 0) + 1;
  }
  if (recentCompleted.length > 0) {
    counts.inspecting = recentCompleted.length;
  }

  return { counts, activeOrders, recentCompleted };
}
