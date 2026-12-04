import type { Metadata } from "next";
import { BackButton } from "@/components/back-button";
import { BloodListPage } from "@/components/blood/blood-list-page";

export const metadata: Metadata = {
  title: "혈액 대장",
};

export default function BloodPage() {
  // 기록은 화면이 뜬 뒤 브라우저가 읽는다 (여기서도 읽으면 같은 기록을 두 번 읽고 화면 이동이 멈춘다).
  // 상단바(PageHeader)는 수령/출고 건수가 필요해 BloodListPage 안에서 그린다
  return (
    <div className="mx-auto max-w-md md:max-w-2xl lg:max-w-full">
      <BloodListPage
        headerLeading={
          <div className="lg:hidden">
            <BackButton fallbackHref="/more" />
          </div>
        }
      />
    </div>
  );
}
