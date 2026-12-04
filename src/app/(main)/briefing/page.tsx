import type { Metadata } from "next";
import { TodayScreen } from "@/components/briefing/reader/reader-screens";

export const metadata: Metadata = { title: "공부합시다" };

/** 오늘의 논문 브리핑 (전 직원) — 발행된 것만. 자료는 화면이 뜬 뒤 읽는다(reader-screens.tsx) */
export default function BriefingTodayPage() {
  return <TodayScreen />;
}
