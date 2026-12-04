import type { Metadata } from "next";
import { BookmarksScreen } from "@/components/briefing/reader/reader-screens";

export const metadata: Metadata = { title: "북마크한 논문" };

/** 내 북마크 (전 직원, 본인 것만). 자료는 화면이 뜬 뒤 읽는다(reader-screens.tsx) */
export default function BriefingBookmarksPage() {
  return <BookmarksScreen />;
}
