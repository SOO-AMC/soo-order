import type { Metadata } from "next";
import Link from "next/link";
import { issueDescription, issueTitle, publicMetadata } from "@/lib/briefing/public-meta";
import { notFound } from "next/navigation";
import { ChevronLeft } from "lucide-react";
import { PaperCard } from "@/components/briefing/paper-card";
import { FeedbackBox } from "@/components/briefing/feedback-box";
import { feedbackReady } from "@/lib/briefing/feedback-store";
import { fetchPublicIssue } from "@/lib/briefing/public-reader";
import { formatIssueDate } from "@/lib/briefing/kst";
import { progressLabel } from "@/lib/briefing/publish-rules";

export const dynamic = "force-dynamic";

export async function generateMetadata({ params }: { params: Promise<{ date: string }> }): Promise<Metadata> {
  const { date } = await params;
  const issue = await fetchPublicIssue(date).catch(() => null);
  if (!issue) return {};
  // 미리보기 예: "11.26 공부합시다" / "내과·외과·영상·응급 논문 4편"
  return publicMetadata(issueTitle(issue.date), issueDescription(issue.papers), { absoluteTitle: true });
}

/** 공개: 그날의 카드 전부 (논문 1건 = 카드 1장). 해설이 있는 카드는 "해설 보기"로 해설 페이지에 간다 */
export default async function PublicBriefingDayPage({ params }: { params: Promise<{ date: string }> }) {
  const { date } = await params;
  const [issue, canVote] = await Promise.all([fetchPublicIssue(date), feedbackReady()]);
  if (!issue) notFound();
  const label = formatIssueDate(issue.date);
  const total = issue.papers.length;
  return (
    <div>
      <Link href="/b" className="inline-flex items-center gap-1 text-[14px] font-semibold text-[var(--bf-slate-500)] hover:text-[var(--bf-ink)]">
        <ChevronLeft className="size-4" aria-hidden="true" /> 지난 논문
      </Link>
      <h1 className="mt-2 text-[22px] font-extrabold tabular-nums tracking-tight">{label}</h1>
      <p className="mt-1 text-[14px] text-[var(--bf-slate-500)]">논문 {total}건</p>
      <div className="mt-5 grid gap-6">
        {issue.papers.map((p, i) => (
          <div key={p.id} id={`p-${p.id}`} className="scroll-mt-4">
            <PaperCard card={p.card} variant="mobile" dateLabel={label} progress={progressLabel(i, total)} detailHref={`/b/paper/${p.id}`} className="lg:hidden" />
            <PaperCard card={p.card} variant="desktop" dateLabel={label} progress={progressLabel(i, total)} detailHref={`/b/paper/${p.id}`} className="hidden lg:block" />
            {/* 추천 / 비추천 — 단체방 링크는 이 화면으로 오므로 카드 바로 아래에 둔다 */}
            {canVote && <FeedbackBox paperId={p.id} mode="public" className="mt-3" />}
          </div>
        ))}
      </div>
    </div>
  );
}
