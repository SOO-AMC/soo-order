import type { Metadata } from "next";
import { InspectionList } from "@/components/inspection/inspection-list";

export const metadata: Metadata = {
  title: "검수",
};

export default async function InspectionPage({ searchParams }: { searchParams: Promise<{ view?: string }> }) {
  const { view } = await searchParams;

  // 목록은 화면이 뜬 뒤 브라우저가 읽는다 (여기서도 읽으면 같은 목록을 두 번 읽고, 그동안 화면 이동이 멈춘다).
  // 상단바(PageHeader)는 탭 건수가 필요해 InspectionList 안에서 그린다
  return (
    <div className="mx-auto max-w-md md:max-w-2xl lg:max-w-full">
      <InspectionList initialView={view} />
    </div>
  );
}
