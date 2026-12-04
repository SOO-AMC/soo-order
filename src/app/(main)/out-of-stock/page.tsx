import type { Metadata } from "next";
import { OutOfStockList } from "@/components/out-of-stock/out-of-stock-list";
import { AdminOutOfStockCreateDialog } from "@/components/out-of-stock/admin-out-of-stock-create-dialog";

export const metadata: Metadata = {
  title: "품절",
};

export default function OutOfStockPage() {
  // 목록은 화면이 뜬 뒤 브라우저가 읽는다 (여기서도 읽으면 같은 목록을 두 번 읽고 화면 이동이 멈춘다).
  // 상단바(PageHeader)는 탭 건수가 필요해 OutOfStockList 안에서 그린다
  return (
    <div className="mx-auto max-w-md md:max-w-2xl lg:max-w-full">
      <OutOfStockList headerAction={<AdminOutOfStockCreateDialog />} />
    </div>
  );
}
