import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { PaperCard } from "@/components/briefing/paper-card";
import { PaperDetail } from "@/components/briefing/paper-detail";
import { CopyLinkButton } from "@/components/briefing/copy-link-button";
import { FeedbackBox } from "@/components/briefing/feedback-box";
import { feedbackReady } from "@/lib/briefing/feedback-store";
import { fetchPublicPaper } from "@/lib/briefing/public-reader";
import { PUBLIC_SITE_TITLE, publicMetadata } from "@/lib/briefing/public-meta";
import { formatIssueDate } from "@/lib/briefing/kst";
import { progressLabel } from "@/lib/briefing/publish-rules";

export const dynamic = "force-dynamic";

export async function generateMetadata({ params }: { params: Promise<{ paperId: string }> }): Promise<Metadata> {
  const { paperId } = await params;
  const found = await fetchPublicPaper(paperId).catch(() => null);
  if (!found) return {};
  const summary = found.paper.card.blocks.find((b) => b.kind === "keyPoint");
  const text = summary && "text" in summary ? summary.text : (found.paper.card.lead ?? "");
  return publicMetadata(found.paper.headline, `${formatIssueDate(found.date)} ${PUBLIC_SITE_TITLE} · ${text}`);
}

/** 공개: 논문 1건 — 카드 + 해설(긴 해설·임상적 의미·출처·원제·근거 수준·교신저자) */
export default async function PublicPaperPage({ params }: { params: Promise<{ paperId: string }> }) {
  const { paperId } = await params;
  const [found, canVote] = await Promise.all([fetchPublicPaper(paperId), feedbackReady()]);
  if (!found) notFound();
  const { paper, date, index, total, prev, next } = found;
  const label = formatIssueDate(date);
  return (
    <div>
      <Link href={`/b/${date}`} className="inline-flex items-center gap-1 text-[14px] font-semibold text-[var(--bf-slate-500)] hover:text-[var(--bf-ink)]">
        <ChevronLeft className="size-4" aria-hidden="true" /> {label} 논문
      </Link>
      <div className="mt-3">
        <PaperCard card={paper.card} variant="mobile" dateLabel={label} progress={progressLabel(index, total)} className="lg:hidden" />
        <PaperCard card={paper.card} variant="desktop" dateLabel={label} progress={progressLabel(index, total)} className="hidden lg:block" />
      </div>
      {/* 닫기 → 그날 브리핑의 이 카드 자리로 (QR·링크로 바로 들어왔어도 갈 곳이 있다) */}
      <PaperDetail card={paper.card} id="detail" closeHref={`/b/${date}#p-${paper.id}`} className="mt-4" />
      {/* 추천 / 비추천 — 로그인 없이 누른다. 누른 것은 이 브라우저만 기억한다 */}
      {canVote && <FeedbackBox paperId={paper.id} mode="public" className="mt-4" />}
      <div className="mt-4 flex flex-wrap gap-2">
        <CopyLinkButton
          path={`/b/paper/${paper.id}`}
          className="inline-flex h-11 items-center gap-1.5 rounded-xl bg-white px-4 text-[14px] font-semibold ring-1 ring-[var(--bf-line)] hover:bg-[var(--bf-ivory-50)]"
        />
      </div>
      {(prev || next) && (
        <nav className="mt-4 grid grid-cols-2 gap-2" aria-label="같은 날 다른 논문">
          {[prev, next].map((p, i) =>
            p ? (
              <Link
                key={p.id}
                href={`/b/paper/${p.id}`}
                className={`flex min-h-[60px] min-w-0 items-center gap-2 rounded-2xl bg-white px-3.5 py-2.5 ring-1 ring-[var(--bf-line)] hover:bg-[var(--bf-ivory-50)] ${i === 1 ? "flex-row-reverse text-right" : ""}`}
              >
                {i === 1 ? <ChevronRight className="size-5 shrink-0 text-[var(--bf-slate-500)]" /> : <ChevronLeft className="size-5 shrink-0 text-[var(--bf-slate-500)]" />}
                <span className="min-w-0 flex-1">
                  <span className="block text-xs font-semibold text-[var(--bf-slate-500)]">{i === 1 ? "다음 논문" : "이전 논문"}</span>
                  <span className="block truncate text-sm font-semibold">{p.headline}</span>
                </span>
              </Link>
            ) : (
              <span key={i} />
            )
          )}
        </nav>
      )}
    </div>
  );
}
