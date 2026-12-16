"use server";

import { createHash } from "node:crypto";
import { createAdminClient } from "@/lib/supabase/admin";
import { requireAdmin, requireUser } from "@/lib/supabase/server";
import { chunk } from "@/lib/supabase/paginate";
import { logActivity } from "@/lib/utils/activity-log";
import { cleanReason, isVote, type FeedbackVote } from "@/lib/briefing/feedback";
import { saveFeedback, type SaveFeedbackResult } from "@/lib/briefing/feedback-store";
import { fetchPublicPaper } from "@/lib/briefing/public-reader";

/**
 * 논문 추천 / 비추천 (2026-12-16 사용자 결정).
 *
 * 누르는 곳이 둘이다:
 *  - 앱(로그인): `setPaperFeedback` — 직원 한 사람이 논문 1건에 한 줄
 *  - 공개 링크 /b(로그인 없음): `sendPublicFeedback` — 브라우저마다 한 줄. 누구인지는 모른다
 * 어느 쪽이든 **지금 직원에게 보이는(발행된) 논문에만** 받는다 — 공개 열람과 같은 조건(`fetchPublicPaper`)으로 확인한다.
 * 표(`briefing_feedback`)는 정책이 없어 service_role 로 쓴다 → 여기서 확인한 뒤에만 쓴다.
 *
 * 모인 기록은 논문을 고르는 AI 가 참고한다 (lib/briefing/feedback-store.ts loadFeedbackNote).
 */
export type FeedbackResult = { ok: true } | { ok: false; error: string };

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** 공개 링크 브라우저가 만든 값 (genId — uuid 또는 그 대체값) */
const VOTER_RE = /^[A-Za-z0-9_-]{16,64}$/;

const toResult = (res: SaveFeedbackResult): FeedbackResult =>
  res.ok
    ? { ok: true }
    : {
        ok: false,
        error: res.reason === "not-ready" ? "아직 준비 중이에요. 조금 뒤에 다시 눌러 주세요." : res.reason === "full" ? "이 논문은 의견을 충분히 받았어요. 고맙습니다." : "보내지 못했어요. 잠시 뒤 다시 눌러 주세요.",
      };

/** 발행된 논문인가 (공개 열람과 같은 조건) */
async function isPublished(paperId: string): Promise<boolean> {
  if (!UUID_RE.test(paperId)) return false;
  return !!(await fetchPublicPaper(paperId).catch(() => null));
}

/** 앱에서 누르기. vote = null 이면 누른 것을 취소한다 */
export async function setPaperFeedback(paperId: string, vote: FeedbackVote | null, reason?: string | null): Promise<FeedbackResult> {
  const { supabase, userId } = await requireUser();
  if (vote !== null && !isVote(vote)) return { ok: false, error: "다시 눌러 주세요." };
  // 세미나실 화면 계정은 의견을 남기지 않는다
  const { data: me } = await supabase.from("profiles").select("role").eq("id", userId).maybeSingle();
  if (!me || (me as { role?: string }).role === "display") return { ok: false, error: "이 계정으로는 누를 수 없어요." };
  if (!(await isPublished(paperId))) return { ok: false, error: "아직 나가지 않은 논문이에요." };
  return toResult(await saveFeedback(createAdminClient(), { userId }, paperId, vote, reason));
}

/** 공개 링크에서 누르기 (로그인 없음). voterId 는 그 브라우저가 만들어 기억하는 값 */
export async function sendPublicFeedback(paperId: string, voterId: string, vote: FeedbackVote | null, reason?: string | null): Promise<FeedbackResult> {
  if (typeof voterId !== "string" || !VOTER_RE.test(voterId)) return { ok: false, error: "다시 눌러 주세요." };
  if (vote !== null && !isVote(vote)) return { ok: false, error: "다시 눌러 주세요." };
  if (!(await isPublished(paperId))) return { ok: false, error: "아직 나가지 않은 논문이에요." };
  const voterKey = createHash("sha256").update(`bf-feedback:${voterId}`).digest("hex");
  return toResult(await saveFeedback(createAdminClient(), { voterKey }, paperId, vote, reason));
}

// ── 관리자: 모아 보기 ────────────────────────────────────────────

export type FeedbackEntry = { id: string; vote: FeedbackVote; reason: string | null; /** 직원 이름, 공개 링크면 null */ who: string | null; at: string };
export type FeedbackBoardItem = { paperId: string; headline: string; category: string | null; /** 나간 날짜 */ date: string | null; up: number; down: number; entries: FeedbackEntry[] };
export type FeedbackBoard = { ready: boolean; items: FeedbackBoardItem[]; up: number; down: number; /** 최근 것만 보여 주고 있다 (더 오래된 기록이 있음) */ truncated: boolean };

const BOARD_LIMIT = 500;

/** 최근 반응을 논문별로 (최근 반응이 있는 논문부터) */
export async function fetchFeedbackBoard(): Promise<FeedbackBoard> {
  await requireAdmin();
  const sb = createAdminClient();
  const { data, error } = await sb.from("briefing_feedback").select("id, paper_id, user_id, vote, reason, updated_at").order("updated_at", { ascending: false }).order("id").limit(BOARD_LIMIT);
  if (error) return { ready: false, items: [], up: 0, down: 0, truncated: false };
  const rows = ((data as { id: string; paper_id: string; user_id: string | null; vote: string; reason: string | null; updated_at: string }[] | null) ?? []).filter((r) => isVote(r.vote));

  const papers = new Map<string, { headline: string | null; category: string | null; issue_id: string }>();
  for (const ids of chunk([...new Set(rows.map((r) => r.paper_id))], 100)) {
    const res = await sb.from("briefing_papers").select("id, headline, category, issue_id").in("id", ids);
    for (const p of (res.data as { id: string; headline: string | null; category: string | null; issue_id: string }[] | null) ?? []) papers.set(p.id, p);
  }
  const dates = new Map<string, string>();
  for (const ids of chunk([...new Set([...papers.values()].map((p) => p.issue_id))], 100)) {
    const res = await sb.from("briefing_issues").select("id, issue_date").in("id", ids);
    for (const i of (res.data as { id: string; issue_date: string }[] | null) ?? []) dates.set(i.id, i.issue_date);
  }
  const names = new Map<string, string>();
  for (const ids of chunk([...new Set(rows.map((r) => r.user_id).filter((x): x is string => !!x))], 100)) {
    const res = await sb.from("profiles").select("id, full_name").in("id", ids);
    for (const p of (res.data as { id: string; full_name: string | null }[] | null) ?? []) names.set(p.id, p.full_name ?? "직원");
  }

  const by = new Map<string, FeedbackBoardItem>();
  for (const r of rows) {
    const p = papers.get(r.paper_id);
    if (!p) continue;
    let item = by.get(r.paper_id);
    if (!item) {
      item = { paperId: r.paper_id, headline: p.headline ?? "(제목 없음)", category: p.category, date: dates.get(p.issue_id) ?? null, up: 0, down: 0, entries: [] };
      by.set(r.paper_id, item);
    }
    const vote = r.vote as FeedbackVote;
    if (vote === "up") item.up += 1;
    else item.down += 1;
    item.entries.push({ id: r.id, vote, reason: cleanReason(r.reason), who: r.user_id ? (names.get(r.user_id) ?? "직원") : null, at: r.updated_at });
  }
  const items = [...by.values()];
  return { ready: true, items, up: items.reduce((n, i) => n + i.up, 0), down: items.reduce((n, i) => n + i.down, 0), truncated: rows.length >= BOARD_LIMIT };
}

/** 기록 한 줄 지우기 (엉뚱한 사유 등). 지우면 AI 가 더는 참고하지 않는다 */
export async function deleteFeedback(id: string): Promise<FeedbackResult> {
  const { userId, userName } = await requireAdmin();
  if (!UUID_RE.test(id)) return { ok: false, error: "다시 눌러 주세요." };
  const sb = createAdminClient();
  const { data: row } = await sb.from("briefing_feedback").select("vote, reason").eq("id", id).maybeSingle();
  if (!row) return { ok: false, error: "이미 지워진 기록이에요. 화면을 새로 고쳐 주세요." };
  const { error } = await sb.from("briefing_feedback").delete().eq("id", id);
  if (error) return { ok: false, error: "지우지 못했어요. 잠시 뒤 다시 눌러 주세요." };
  const r = row as { vote: string; reason: string | null };
  logActivity({ userId, userName, category: "briefing", action: "feedback_deleted", description: `공부합시다 ${r.vote === "down" ? "비추천" : "추천"} 기록 지움${r.reason ? ` (${r.reason})` : ""}` });
  return { ok: true };
}
