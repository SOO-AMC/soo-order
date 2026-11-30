import type { Metadata } from "next";
import { ReviewBoard } from "@/components/briefing/review/review-board";

/**
 * 공부합시다 검수 — 검수 링크로 연다(수오더 계정 없이, 2026-11-30 사용자 결정).
 * 주소의 비밀값을 서버가 확인한 뒤에만 검수 대기·일정을 보여 주고 바꿀 수 있다(lib/briefing/review-access.ts).
 * 비밀값이 원문 링크 등으로 새지 않게 referrer 를 보내지 않는다.
 */
export const dynamic = "force-dynamic";
/** 빼면 같은 분야 새 후보를 응답 뒤(after)에 찾는다 — 30초 안팎 */
export const maxDuration = 120;
export const metadata: Metadata = {
  title: "검수",
  referrer: "no-referrer",
  robots: { index: false, follow: false },
  openGraph: null,
};

export default async function ReviewLinkPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  // data-wide: 공개 레이아웃이 이 화면만 넓게 쓴다(PC 2단)
  return (
    <div data-wide>
      <h1 className="text-[22px] font-extrabold tracking-tight">공부합시다 검수</h1>
      <p className="mb-4 mt-1 text-[14px] text-[var(--bf-slate-500)]">승인한 논문만 직원에게 나가요. 날짜를 안 고르면 비어 있는 가장 가까운 날 08:30에 나가요.</p>
      <ReviewBoard token={token} />
    </div>
  );
}
