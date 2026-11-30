import type { SupabaseClient } from "@supabase/supabase-js";
import { parseAutoMemo, type FindCategory } from "./finder/sources";
import { kstDate } from "./kst";
import { isIssueVisible } from "./publish-rules";
import type { BriefingIssue } from "./types";

/**
 * 공부합시다 검수 현황 ("use server" 밖 — 모자란 만큼 채우기 버튼과 알림 메시지 페이지가 같이 쓴다).
 * 자동화는 크론이 아니라 Aside 루틴이 한다(2026-11-30 사용자 결정): 루틴이 관리 화면의 "모자란 만큼 채우기"를 누르고,
 * 알림 메시지 페이지(/briefing/admin/review/message)의 글을 네이버웍스로 보낸다.
 */

export type StockState = { pending: number; approved: number; byCategory: Partial<Record<FindCategory, number>>; scheduledDays: number };

/** 검수 대기(뺀 것 제외) · 승인했고 아직 안 나간 것 · 분야별 수 · 예약된 날 수 */
export async function readStock(sb: SupabaseClient, now = new Date()): Promise<StockState> {
  const today = kstDate(now);
  const { data: issueRows } = await sb.from("briefing_issues").select("id, issue_date, status, scheduled_at").or(`status.neq.published,issue_date.gte.${today}`);
  const issues = (issueRows as Pick<BriefingIssue, "id" | "issue_date" | "status" | "scheduled_at">[] | null) ?? [];
  const open = issues.filter((i) => !isIssueVisible(i, now));
  const scheduledDays = open.filter((i) => i.status === "scheduled" && i.issue_date >= today).length;
  if (open.length === 0) return { pending: 0, approved: 0, byCategory: {}, scheduledDays };
  const { data: rows } = await sb.from("briefing_papers").select("review_status, rejected_at, admin_memo, category").in("issue_id", open.map((i) => i.id));
  const papers = ((rows as { review_status: string; rejected_at: string | null; admin_memo: string | null; category: string | null }[] | null) ?? []).filter((p) => !p.rejected_at);
  const byCategory: Partial<Record<FindCategory, number>> = {};
  for (const p of papers) {
    const c = parseAutoMemo(p.admin_memo)?.category ?? (p.category as FindCategory | null);
    if (c) byCategory[c] = (byCategory[c] ?? 0) + 1;
  }
  const pending = papers.filter((p) => p.review_status !== "reviewed").length;
  return { pending, approved: papers.length - pending, byCategory, scheduledDays };
}

/** 검수 알림 메시지 (네이버웍스로 그대로 붙여넣는다). 보낼 게 없으면 null */
export function buildReviewMessage(s: Pick<StockState, "pending" | "scheduledDays">, link: string): string | null {
  if (s.pending === 0) return null;
  return [
    `[공부합시다] 검수할 논문 ${s.pending}건이 있어요.`,
    s.scheduledDays > 0 ? `지금 앞으로 ${s.scheduledDays}일치가 예약돼 있어요.` : "지금 예약된 날이 없어요. 승인한 논문부터 가까운 날에 들어가요.",
    "승인한 논문만 직원에게 나가요.",
    "",
    `👉 검수하러 가기\n${link}`,
  ].join("\n");
}
