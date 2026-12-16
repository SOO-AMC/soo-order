import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { getSessionProfile } from "@/lib/supabase/server";
import { FeedbackBoard } from "@/components/briefing/admin/feedback-board";

export const metadata: Metadata = { title: "공부합시다 논문 반응" };

/** 관리자: 논문 추천·비추천 모아 보기. 자료는 화면이 뜬 뒤 한 번만 읽는다 */
export default async function BriefingFeedbackPage() {
  const { isAdmin } = await getSessionProfile();
  if (!isAdmin) redirect("/dashboard");
  return <FeedbackBoard />;
}
