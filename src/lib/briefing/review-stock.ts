import type { SupabaseClient } from "@supabase/supabase-js";
import { isFindCategory, parseAutoMemo, type FindCategory } from "./finder/sources";
import { kstDate } from "./kst";
import { isIssueVisible } from "./publish-rules";
import type { BriefingIssue } from "./types";

/**
 * 공부합시다 검수 현황 ("use server" 밖 — 모자란 만큼 채우기 버튼과 알림 메시지 페이지가 같이 쓴다).
 * 자동화는 크론이 아니라 Aside 루틴이 한다(2026-11-30 사용자 결정): 루틴이 관리 화면의 "모자란 만큼 채우기"를 누르고,
 * 알림 메시지 페이지(/briefing/admin/review/message)의 글을 네이버웍스로 보낸다.
 */

export type StockState = {
  pending: number;
  approved: number;
  byCategory: Partial<Record<FindCategory, number>>;
  scheduledDays: number;
  /** since 뒤에 새로 들어온 검수 대기 수 (since 를 안 주면 0) */
  added: number;
};

/** 검수 대기(뺀 것 제외) · 승인했고 아직 안 나간 것 · 분야별 수 · 예약된 날 수 · (since 를 주면) 그 뒤에 새로 들어온 검수 대기 수 */
export async function readStock(sb: SupabaseClient, now = new Date(), since?: string | null): Promise<StockState> {
  const today = kstDate(now);
  const { data: issueRows } = await sb.from("briefing_issues").select("id, issue_date, status, scheduled_at").or(`status.neq.published,issue_date.gte.${today}`);
  const issues = (issueRows as Pick<BriefingIssue, "id" | "issue_date" | "status" | "scheduled_at">[] | null) ?? [];
  const open = issues.filter((i) => !isIssueVisible(i, now));
  const scheduledDays = open.filter((i) => i.status === "scheduled" && i.issue_date >= today).length;
  if (open.length === 0) return { pending: 0, approved: 0, byCategory: {}, scheduledDays, added: 0 };
  const { data: rows } = await sb.from("briefing_papers").select("review_status, rejected_at, admin_memo, category, created_at").in("issue_id", open.map((i) => i.id));
  const papers = ((rows as { review_status: string; rejected_at: string | null; admin_memo: string | null; category: string | null; created_at: string }[] | null) ?? []).filter((p) => !p.rejected_at);
  const byCategory: Partial<Record<FindCategory, number>> = {};
  for (const p of papers) {
    const c = parseAutoMemo(p.admin_memo)?.category ?? (p.category as FindCategory | null);
    if (c) byCategory[c] = (byCategory[c] ?? 0) + 1;
  }
  const waiting = papers.filter((p) => p.review_status !== "reviewed");
  const sinceMs = since ? new Date(since).getTime() : NaN;
  const added = Number.isNaN(sinceMs) ? 0 : waiting.filter((p) => new Date(p.created_at).getTime() > sinceMs).length;
  return { pending: waiting.length, approved: papers.length - waiting.length, byCategory, scheduledDays, added };
}

/**
 * since(날짜) 부터 지금까지 이미 나간 논문의 분야별 수. "빠진 만큼 채우기"가 이번 주기(auto-stock.ts cycleStart)에 나간 것까지 더해
 * 어느 분야가 모자란지 세는 데 쓴다.
 */
export async function readPublishedByCategory(sb: SupabaseClient, since: string, now = new Date()): Promise<Partial<Record<FindCategory, number>>> {
  const out: Partial<Record<FindCategory, number>> = {};
  const { data: issueRows } = await sb.from("briefing_issues").select("id, issue_date, status, scheduled_at").gte("issue_date", since).lte("issue_date", kstDate(now));
  const visible = ((issueRows as Pick<BriefingIssue, "id" | "issue_date" | "status" | "scheduled_at">[] | null) ?? []).filter((i) => isIssueVisible(i, now));
  if (visible.length === 0) return out;
  const { data: rows } = await sb.from("briefing_papers").select("review_status, rejected_at, admin_memo, category").in("issue_id", visible.map((i) => i.id));
  for (const p of (rows as { review_status: string; rejected_at: string | null; admin_memo: string | null; category: string | null }[] | null) ?? []) {
    if (p.rejected_at || p.review_status !== "reviewed") continue;
    const c = parseAutoMemo(p.admin_memo)?.category ?? p.category;
    if (isFindCategory(c)) out[c] = (out[c] ?? 0) + 1;
  }
  return out;
}

const scheduledLine = (days: number) => (days > 0 ? `지금 앞으로 ${days}일치가 예약돼 있어요.` : "지금 예약된 날이 없어요. 승인한 논문부터 가까운 날에 들어가요.");

/** 검수 알림 메시지 (네이버웍스로 그대로 붙여넣는다). 보낼 게 없으면 null */
export function buildReviewMessage(s: Pick<StockState, "pending" | "scheduledDays">, link: string): string | null {
  if (s.pending === 0) return null;
  return [
    `[공부합시다] 검수할 논문 ${s.pending}건이 있어요.`,
    scheduledLine(s.scheduledDays),
    "승인한 논문만 직원에게 나가요.",
    "",
    `👉 검수하러 가기\n${link}`,
  ].join("\n");
}

/**
 * 다시 채움 알림 메시지: 지난 알림 뒤에 새로 들어온 검수 대기 논문이 있을 때만 (빼신 논문 대신 찾은 것 · 모자라서 채운 것).
 * 새로 들어온 게 없으면 null — 루틴은 보내지 않는다.
 */
export function buildRefillMessage(s: Pick<StockState, "pending" | "scheduledDays" | "added">, link: string): string | null {
  if (s.added === 0 || s.pending === 0) return null;
  return [
    `[공부합시다] 부족한 만큼 논문 ${s.added}건을 새로 넣었어요.`,
    `지금 검수할 논문은 모두 ${s.pending}건이에요.`,
    scheduledLine(s.scheduledDays),
    "승인한 논문만 직원에게 나가요.",
    "",
    `👉 검수하러 가기\n${link}`,
  ].join("\n");
}
