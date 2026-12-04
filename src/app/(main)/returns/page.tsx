import type { Metadata } from "next";
import { BackButton } from "@/components/back-button";
import { ReturnList } from "@/components/returns/return-list";
import { AdminReturnCreateDialog } from "@/components/returns/admin-return-create-dialog";

export const metadata: Metadata = {
  title: "반품",
};

export default function ReturnsPage() {
  // 목록은 화면이 뜬 뒤 브라우저가 읽는다 (여기서도 읽으면 같은 목록을 두 번 읽고 화면 이동이 멈춘다).
  // 상단바(PageHeader)는 탭 건수가 필요해 ReturnList 안에서 그린다
  return (
    <div className="mx-auto max-w-md md:max-w-2xl lg:max-w-full">
      <ReturnList
        headerLeading={
          <div className="lg:hidden">
            <BackButton fallbackHref="/more" />
          </div>
        }
        headerAction={<AdminReturnCreateDialog />}
      />
    </div>
  );
}
