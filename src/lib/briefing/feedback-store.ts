import type { SupabaseClient } from "@supabase/supabase-js";
import { createAdminClient } from "@/lib/supabase/admin";
import { chunk } from "@/lib/supabase/paginate";
import { serverMemo } from "@/lib/utils/server-memo";
import type { FindCategory } from "./finder/sources";
import { FEEDBACK_DAYS, buildFeedbackNote, cleanReason, isVote, tallyFeedback, type FeedbackPaper, type FeedbackRow, type FeedbackState, type FeedbackVote, type RejectedPaper } from "./feedback";

/**
 * 추천·비추천 기록 읽고 쓰기 ("use server" 밖 — 서버에서만 부른다).
 * `briefing_feedback` 은 정책이 없어 service_role 로만 읽고 쓴다. **부르는 쪽이 로그인·공개 여부를 먼저 확인한다.**
 *
 * 표가 아직 없을 수 있다(supabase/migrate-briefing-feedback.sql 실행 전): 읽기는 "없음"으로 넘기고, 쓰기는 not-ready 를 돌려준다.
 */
type Sb = SupabaseClient;
const TABLE = "briefing_feedback";

/** 표가 아직 없다 (SQL 실행 전) */
const isMissingTable = (e: { code?: string; message?: string } | null) => !!e && (e.code === "42P01" || e.code === "PGRST205" || (/briefing_feedback/.test(e.message ?? "") && /not exist|not find|schema cache/i.test(e.message ?? "")));

/**
 * 표가 있는가 — 공개 화면이 버튼을 보여 줄지 정할 때 쓴다 (기록 자체는 읽지 않는다).
 * 있다고 확인되면 5분 동안 다시 묻지 않는다. 없으면 기억하지 않아 SQL 을 실행한 직후부터 버튼이 나온다.
 */
export function feedbackReady(): Promise<boolean> {
  return serverMemo(
    "briefing-feedback-ready",
    5 * 60_000,
    async () => {
      const { error } = await createAdminClient().from(TABLE).select("id").limit(1);
      return !error;
    },
    (ready) => ready
  ).catch(() => false);
}

/** 내가 누른 것 (앱). 표가 없거나 읽지 못하면 null → 화면은 버튼을 숨긴다 */
export async function readOwnFeedback(sb: Sb, userId: string, paperIds: string[]): Promise<Map<string, FeedbackState> | null> {
  const out = new Map<string, FeedbackState>();
  for (const ids of chunk(paperIds, 100)) {
    const { data, error } = await sb.from(TABLE).select("paper_id, vote, reason").eq("user_id", userId).in("paper_id", ids);
    if (error) return null;
    for (const r of (data as { paper_id: string; vote: string; reason: string | null }[] | null) ?? []) {
      if (isVote(r.vote)) out.set(r.paper_id, { vote: r.vote, reason: r.reason });
    }
  }
  return out;
}

export type SaveFeedbackResult = { ok: true } | { ok: false; reason: "not-ready" | "failed" | "full" };

/** 공개 링크로 들어온 기록은 논문 1건에 이만큼까지만 받는다 (누구나 누를 수 있는 주소라 끝없이 쌓이지 않게) */
const MAX_ANON_PER_PAPER = 300;

/**
 * 추천·비추천 저장. vote 가 null 이면 지운다(누른 것을 취소).
 * who 는 앱 직원(userId) 또는 공개 링크 브라우저(voterKey) 중 하나.
 */
export async function saveFeedback(sb: Sb, who: { userId: string } | { voterKey: string }, paperId: string, vote: FeedbackVote | null, reason: unknown): Promise<SaveFeedbackResult> {
  const col = "userId" in who ? "user_id" : "voter_key";
  const val = "userId" in who ? who.userId : who.voterKey;
  if (vote === null) {
    const { error } = await sb.from(TABLE).delete().eq("paper_id", paperId).eq(col, val);
    return error ? { ok: false, reason: isMissingTable(error) ? "not-ready" : "failed" } : { ok: true };
  }
  if (col === "voter_key") {
    const { count, error } = await sb.from(TABLE).select("id", { head: true, count: "exact" }).eq("paper_id", paperId).not("voter_key", "is", null).neq("voter_key", val);
    if (error) return { ok: false, reason: isMissingTable(error) ? "not-ready" : "failed" };
    if ((count ?? 0) >= MAX_ANON_PER_PAPER) return { ok: false, reason: "full" };
  }
  const row = { paper_id: paperId, [col]: val, vote, reason: vote === "down" ? cleanReason(reason) : null, updated_at: new Date().toISOString() };
  const { error } = await sb.from(TABLE).upsert(row, { onConflict: `paper_id,${col}` });
  return error ? { ok: false, reason: isMissingTable(error) ? "not-ready" : "failed" } : { ok: true };
}

/**
 * 논문을 고르는 AI 에게 건넬 "지금까지의 반응" 글 (없으면 null).
 * 최근 120일의 추천·비추천 + 검수에서 사유를 적고 뺀 논문. 읽지 못해도 논문 찾기는 그대로 진행한다(null).
 */
export async function loadFeedbackNote(sb: Sb, category: FindCategory, now: Date = new Date()): Promise<string | null> {
  try {
    const since = new Date(now.getTime() - FEEDBACK_DAYS * 86_400_000).toISOString();
    const fb = await sb.from(TABLE).select("paper_id, vote, reason, updated_at").gte("updated_at", since).order("updated_at", { ascending: false }).limit(1000);
    const rows = fb.error ? [] : (((fb.data as { paper_id: string; vote: string; reason: string | null; updated_at: string }[] | null) ?? []).filter((r) => isVote(r.vote)) as FeedbackRow[]);

    const papers: FeedbackPaper[] = [];
    for (const ids of chunk([...new Set(rows.map((r) => r.paper_id))], 100)) {
      const { data } = await sb.from("briefing_papers").select("id, headline, category, title:card_content->source->>title").in("id", ids);
      papers.push(...((data as FeedbackPaper[] | null) ?? []));
    }

    const rej = await sb
      .from("briefing_papers")
      .select("headline, category, review_note, rejected_at, title:card_content->source->>title")
      .not("rejected_at", "is", null)
      .not("review_note", "is", null)
      .gte("rejected_at", since)
      .order("rejected_at", { ascending: false })
      .limit(40);
    const rejected: RejectedPaper[] = (((rej.error ? [] : rej.data) as { headline: string | null; category: string | null; review_note: string | null; rejected_at: string; title: string | null }[] | null) ?? []).map((r) => ({
      headline: r.headline ?? "",
      title: r.title,
      category: r.category,
      note: r.review_note ?? "",
      at: r.rejected_at,
    }));

    return buildFeedbackNote(category, tallyFeedback(rows, papers), rejected);
  } catch (e) {
    console.error("[briefing-feedback] 반응 기록을 읽지 못함:", e instanceof Error ? e.name : "unknown");
    return null;
  }
}
