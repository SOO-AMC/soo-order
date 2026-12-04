import type { Metadata } from "next";
import { ArchiveScreen } from "@/components/briefing/reader/reader-screens";

export const metadata: Metadata = { title: "지난 논문" };

/** 지난 브리핑 · 검색 (전 직원). 자료는 화면이 뜬 뒤 읽는다(reader-screens.tsx) */
export default function BriefingArchivePage() {
  return <ArchiveScreen />;
}
