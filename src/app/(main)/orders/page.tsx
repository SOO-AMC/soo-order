import type { Metadata } from "next";
import Link from "next/link";
import { Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { OrderList } from "@/components/orders/order-list";

export const metadata: Metadata = {
  title: "주문",
};

export default async function OrdersPage({ searchParams }: { searchParams: Promise<{ view?: string }> }) {
  const { view } = await searchParams;

  // 목록·"품목별 최근 업체" 힌트는 화면이 뜬 뒤 브라우저가 읽는다(2026-12-03 속도 개선).
  // 여기서도 읽으면 같은 목록을 두 번 읽고, 서버가 답할 때까지 화면 이동이 멈춘다(1~2초 걸렸다).
  // 가격비교 데이터도 팝업 열 때만 필요해서 vendor-price-popover 가 뒤에서 미리 받는다.
  // 상단바(PageHeader)는 탭·건수가 목록 상태에 달려 있어 OrderList가 그린다
  return (
    <div className="mx-auto max-w-md md:max-w-2xl lg:max-w-full">
      <OrderList
        initialView={view}
        headerAction={
          <Button asChild className="h-10 rounded-lg px-3 text-[13px] lg:h-9">
            <Link href="/orders/new">
              <Plus className="h-4 w-4" /> 주문 등록
            </Link>
          </Button>
        }
      />
    </div>
  );
}
