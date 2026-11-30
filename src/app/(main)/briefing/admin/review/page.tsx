import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { getSessionProfile } from "@/lib/supabase/server";
import { PageHeader } from "@/components/page-header";
import { BackButton } from "@/components/back-button";
import { ReviewBoard } from "@/components/briefing/review/review-board";

export const metadata: Metadata = { title: "공부합시다 검수" };
export const dynamic = "force-dynamic";
/** 빼면 같은 분야 새 후보를 응답 뒤(after)에 찾는다 — 30초 안팎 */
export const maxDuration = 120;

/**
 * 관리자용 검수·일정 화면 — 검수 링크 화면과 같은 것을 관리자 권한으로.
 * 관리 탭 목록에서 오면 ?paper=논문 (그 논문부터), &edit=1 (바로 고치는 상태로).
 */
export default async function BriefingAdminReviewPage({ searchParams }: { searchParams: Promise<{ paper?: string; edit?: string }> }) {
  const { isAdmin } = await getSessionProfile();
  if (!isAdmin) redirect("/dashboard");
  const { paper, edit } = await searchParams;
  const paperId = typeof paper === "string" && /^[0-9a-f-]{36}$/i.test(paper) ? paper : null;
  return (
    <>
      <PageHeader title="공부합시다 검수" description="승인한 것만 나가요" leading={<BackButton fallbackHref="/briefing/admin" />} />
      {/* 따라오는 왼쪽 칸이 위쪽 고정 머리줄 밑에 붙게 */}
      <div className="mx-auto max-w-md p-4 md:max-w-2xl lg:max-w-6xl lg:px-6" style={{ "--review-sticky-top": "calc(var(--page-top, 0px) + 4.75rem)" } as React.CSSProperties}>
        <ReviewBoard key={`${paperId}-${edit}`} token={null} initialPaperId={paperId} initialEdit={edit === "1" && !!paperId} />
      </div>
    </>
  );
}
