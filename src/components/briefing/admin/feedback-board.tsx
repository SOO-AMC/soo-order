"use client";

import { useState } from "react";
import Link from "next/link";
import { ThumbsDown, ThumbsUp, Trash2 } from "lucide-react";
import { cn } from "@/lib/utils";
import { PageHeader } from "@/components/page-header";
import { BackButton } from "@/components/back-button";
import { EmptyState, ListSkeleton, StaleNotice } from "@/components/workspace/feedback";
import { categoryInfo } from "@/components/briefing/reader/category";
import { useAuth } from "@/hooks/use-auth";
import { useCachedLoad } from "@/hooks/use-cached-load";
import { deleteFeedback, fetchFeedbackBoard, type FeedbackBoard as BoardData } from "@/lib/actions/briefing-feedback-actions";
import { formatIssueDate, formatKstDateTime } from "@/lib/briefing/kst";
import { screenKey } from "@/lib/utils/screen-cache";

/**
 * 공부합시다 — 논문 반응 모아 보기 (관리자).
 * 논문마다 추천·비추천 수와 비추천 사유를 보여 준다. 엉뚱한 기록은 지울 수 있다(지우면 AI 가 더는 참고하지 않는다).
 */
export function FeedbackBoard() {
  const { userId } = useAuth();
  const { data, error, stale, loading, reload } = useCachedLoad<BoardData>(screenKey("briefing-feedback", userId), fetchFeedbackBoard);
  /** 지우기를 한 번 눌러 확인을 기다리는 기록 */
  const [confirming, setConfirming] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [failed, setFailed] = useState("");

  const remove = async (id: string) => {
    if (busy) return;
    setBusy(id);
    setFailed("");
    try {
      const res = await deleteFeedback(id);
      if (!res.ok) setFailed(res.error);
      await reload();
    } catch {
      setFailed("지우지 못했어요. 잠시 뒤 다시 눌러 주세요.");
    } finally {
      setBusy(null);
      setConfirming(null);
    }
  };

  return (
    <>
      <PageHeader title="논문 반응" description={<span className="hidden sm:inline">추천·비추천과 사유</span>} leading={<BackButton fallbackHref="/briefing/admin" />} />
      <div className="mx-auto max-w-md space-y-4 p-4 md:max-w-2xl lg:max-w-4xl lg:px-6">
        {stale && data && <StaleNotice />}
        <p className="rounded-xl bg-status-doing-bg px-4 py-3 text-[13px] leading-5 text-status-doing">
          읽은 선생님들이 누른 추천·비추천이에요. 새 논문을 찾을 때 AI 가 이 기록(최근 120일)과 검수에서 뺀 사유를 참고해, 비추천 사유와 비슷한 논문은 뒤로 미루고 추천받은 논문과 비슷한 것을 먼저 골라요.
        </p>
        {failed && (
          <p role="alert" className="rounded-xl bg-status-late-bg px-4 py-3 text-[13px] font-medium text-status-late">
            {failed}
          </p>
        )}

        {!data ? (
          loading ? (
            <ListSkeleton rows={5} />
          ) : (
            <div className="rounded-xl bg-card ring-1 ring-border">
              <EmptyState title="불러오지 못했어요" description={error || "잠시 뒤 다시 열어 주세요."} />
            </div>
          )
        ) : !data.ready ? (
          <p className="rounded-xl bg-status-ask-bg px-4 py-3 text-[13px] leading-5 text-status-ask">
            <b className="font-semibold">추천·비추천 버튼을 아직 켜지 않았어요.</b> Supabase SQL Editor에서 <code className="font-mono">supabase/migrate-briefing-feedback.sql</code>을 실행하면 논문 화면에 버튼이 나오고, 여기에 기록이 모여요.
          </p>
        ) : data.items.length === 0 ? (
          <div className="rounded-xl bg-card ring-1 ring-border">
            <EmptyState icon={ThumbsUp} title="아직 받은 반응이 없어요" description="논문 화면 아래의 추천·비추천을 누르면 여기에 모여요." />
          </div>
        ) : (
          <>
            <p className="px-1 text-[13px] text-subtle-foreground">
              논문 <b className="font-semibold tabular-nums text-foreground">{data.items.length}</b>건 · 추천 <b className="font-semibold tabular-nums text-status-done">{data.up}</b> · 비추천{" "}
              <b className="font-semibold tabular-nums text-status-late">{data.down}</b>
              {data.truncated && " · 최근 500건까지만 보여요"}
            </p>
            <div className="space-y-3">
              {data.items.map((item) => {
                const { label } = categoryInfo(item.category);
                const reasons = item.entries.filter((e) => e.vote === "down");
                const ups = item.entries.filter((e) => e.vote === "up");
                return (
                  <section key={item.paperId} data-feedback-paper={item.paperId} className="overflow-hidden rounded-xl bg-card ring-1 ring-border">
                    <div className="flex items-start gap-3 px-4 py-3.5">
                      <span className="min-w-0 flex-1">
                        <span className="flex flex-wrap items-center gap-2 text-[13px] text-muted-foreground">
                          <span className="rounded-md bg-secondary px-1.5 py-0.5 text-xs font-bold text-subtle-foreground">{label}</span>
                          {item.date && <span className="tabular-nums">{formatIssueDate(item.date)}</span>}
                        </span>
                        <Link href={`/briefing/paper/${item.paperId}`} className="mt-1 block text-[15px] font-semibold leading-6 hover:underline">
                          {item.headline}
                        </Link>
                      </span>
                      <span className="flex shrink-0 items-center gap-2.5 pt-0.5 text-[14px] font-bold tabular-nums">
                        <span className="inline-flex items-center gap-1 text-status-done" aria-label={`추천 ${item.up}`}>
                          <ThumbsUp className="size-4" aria-hidden="true" /> {item.up}
                        </span>
                        <span className="inline-flex items-center gap-1 text-status-late" aria-label={`비추천 ${item.down}`}>
                          <ThumbsDown className="size-4" aria-hidden="true" /> {item.down}
                        </span>
                      </span>
                    </div>
                    {[...reasons, ...ups].map((e) => (
                      <div key={e.id} className="flex items-start gap-3 border-t border-border px-4 py-2.5">
                        {e.vote === "down" ? <ThumbsDown className="mt-0.5 size-4 shrink-0 text-status-late" aria-label="비추천" /> : <ThumbsUp className="mt-0.5 size-4 shrink-0 text-status-done" aria-label="추천" />}
                        <span className="min-w-0 flex-1">
                          <span className={cn("block text-[14px] leading-6 [overflow-wrap:anywhere]", !e.reason && "text-muted-foreground")}>{e.vote === "up" ? "추천" : (e.reason ?? "사유 없음")}</span>
                          <span className="block text-xs text-muted-foreground">
                            {e.who ?? "공개 링크"} · <span className="tabular-nums">{formatKstDateTime(e.at)}</span>
                          </span>
                        </span>
                        {confirming === e.id ? (
                          <span className="flex shrink-0 items-center gap-1.5">
                            <button type="button" disabled={busy === e.id} onClick={() => remove(e.id)} className="h-8 rounded-lg bg-destructive px-2.5 text-[13px] font-semibold text-white disabled:opacity-60">
                              {busy === e.id ? "지우는 중…" : "지우기"}
                            </button>
                            <button type="button" disabled={busy === e.id} onClick={() => setConfirming(null)} className="h-8 rounded-lg px-2 text-[13px] font-semibold text-subtle-foreground hover:bg-muted">
                              취소
                            </button>
                          </span>
                        ) : (
                          <button
                            type="button"
                            onClick={() => setConfirming(e.id)}
                            className="grid size-8 shrink-0 place-items-center rounded-lg text-muted-foreground hover:bg-muted hover:text-foreground"
                            aria-label="이 기록 지우기"
                            title="이 기록 지우기 (AI 가 더는 참고하지 않아요)"
                          >
                            <Trash2 className="size-4" />
                          </button>
                        )}
                      </div>
                    ))}
                  </section>
                );
              })}
            </div>
          </>
        )}
      </div>
    </>
  );
}
