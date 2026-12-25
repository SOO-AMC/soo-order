import { createHash } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { configuredProvider } from "@/lib/briefing/designer";
import { loadFeedbackNote } from "@/lib/briefing/feedback-store";
import { findPaper } from "@/lib/briefing/finder/find-paper";
import { autoMemo, recentDays, type FindCategory } from "@/lib/briefing/finder/sources";
import { kstDate } from "@/lib/briefing/kst";
import { ensureIssue, loadPlanConfig, syncPlan } from "@/lib/briefing/plan-sync";
import { isIssueVisible } from "@/lib/briefing/publish-rules";
import { CATEGORY_LABEL } from "@/lib/briefing/schema";
import { QUEUE_DATE, type BriefingIssue, type BriefingPaper } from "@/lib/briefing/types";

/**
 * 한 분야의 논문을 찾아 검수 대기(날짜 미정, date_pinned = false)에 넣는다 ("use server" 밖 — 관리자 버튼·매일 미리 찾기·빼면 대체 찾기가 같이 쓴다).
 * 호출하는 쪽이 권한을 확인한 뒤에 부른다 (관리자 requireAdmin, 크론 CRON_SECRET, 검수 링크 getReviewer).
 *
 * PubMed 에서 최근 논문을 찾고 → AI 가 고르고 → 초록을 한국어 카드로 요약한다. 30초 안팎 걸린다.
 * replaceId 가 있으면 그 논문(아직 검수 전)을 같은 자리에서 다른 논문으로 바꾼다.
 */

export type QueueFindOk = {
  paper: BriefingPaper;
  /** 수의학 / 사람 의학 */
  kind: "vet" | "human";
  journal: string;
  title: string;
  /** AI 가 고른 이유 (AI 를 안 썼으면 null) */
  reason: string | null;
  /** true = AI 카드, false = AI 없이 초록 문장 그대로 만든 카드(검수 때 고쳐서 승인하는 게 좋다) */
  ready: boolean;
};
export type QueueFindResult = { ok: true; data: QueueFindOk } | { ok: false; error: string; reason?: "no-candidates" | "search-failed" | "failed"; /** 카드를 못 만든 이유 코드 (후보마다) */ detail?: string[]; /** 카드를 못 만든 논문의 DOI (다시 찾을 때 skip 으로 넘긴다) */ tried?: string[] };

export const PAPER_COLS =
  "id, issue_id, display_order, raw_summary_text, raw_text_hash, headline, card_content, previous_card_content, layout_variant, category, source_url, doi, admin_memo, generation_status, ai_provider_info, review_status, reviewed_by, reviewed_at, created_by, created_at, updated_at";
const NOT_READY = "아직 준비되지 않았어요. supabase/migrate-briefing-planner.sql 을 먼저 실행해 주세요.";
const hashOf = (text: string) => createHash("sha256").update(text).digest("hex");

export async function findIntoQueue(sb: SupabaseClient, opts: { category: FindCategory; userId: string | null; replaceId?: string | null; /** 이번에는 건너뛸 논문의 DOI (방금 카드를 못 만든 것) */ skip?: string[] }): Promise<QueueFindResult> {
  const { category, userId } = opts;
  if (!(await loadPlanConfig(sb)).ready) return { ok: false, error: NOT_READY };
  const label = CATEGORY_LABEL[category].ko;

  const queue = await ensureIssue(sb, QUEUE_DATE, userId);
  if (!queue) return { ok: false, error: "검수 대기 묶음을 만들지 못했어요. 잠시 뒤 다시 눌러 주세요." };

  let old: { id: string; card_content: BriefingPaper["card_content"]; issue_id: string } | undefined;
  if (opts.replaceId) {
    const { data } = await sb.from("briefing_papers").select("id, card_content, issue_id, review_status").eq("id", opts.replaceId).maybeSingle();
    const row = data as { id: string; card_content: BriefingPaper["card_content"]; issue_id: string; review_status: string } | null;
    if (!row) return { ok: false, error: "바꿀 논문을 찾지 못했어요. 화면을 새로 고쳐 주세요." };
    if (row.review_status === "reviewed") return { ok: false, error: "이미 검수한 논문은 바꿀 수 없어요." };
    const { data: iss } = await sb.from("briefing_issues").select("status, scheduled_at").eq("id", row.issue_id).maybeSingle();
    if (iss && isIssueVisible(iss as Pick<BriefingIssue, "status" | "scheduled_at">)) return { ok: false, error: "이미 발행된 논문이에요." };
    old = row;
  }

  // 이미 쓴 논문(뺀 논문 포함)은 다시 고르지 않는다 (바꾸기면 지금 논문도 빠진다)
  const { data: usedRows } = await sb.from("briefing_papers").select("doi, stitle:card_content->source->>title").limit(5000);
  const used = (usedRows as { doi: string | null; stitle: string | null }[] | null) ?? [];

  // 지금까지의 추천·비추천과 검수에서 뺀 사유 — AI 가 고를 때 참고한다 (AI 를 안 쓰면 읽지 않는다)
  const provider = configuredProvider();
  const feedback = provider === "anthropic" ? await loadFeedbackNote(sb, category) : null;

  const found = await findPaper(
    category,
    { today: kstDate(), used: { dois: used.map((u) => u.doi ?? "").filter(Boolean), titles: used.map((u) => u.stitle ?? "").filter(Boolean) }, skip: opts.skip, feedback },
    { provider }
  );
  if (!found.ok) {
    const reason = found.reason === "no-candidates" ? "no-candidates" : found.reason === "search-failed" ? "search-failed" : "failed";
    const msg =
      reason === "no-candidates"
        ? `최근 ${recentDays(category)}일 안에 나온 ${label} 논문 중 기준에 맞는 새 논문을 찾지 못했어요.`
        : reason === "search-failed"
          ? "논문 데이터베이스(PubMed)에 연결하지 못했어요. 잠시 뒤 다시 눌러 주세요."
          : "카드를 만들지 못했어요. 다시 눌러 주세요.";
    return { ok: false, error: msg, reason, ...(found.reason === "card-failed" && found.detail?.length ? { detail: found.detail } : {}), ...(found.reason === "card-failed" && found.tried?.length ? { tried: found.tried } : {}) };
  }

  // 같은 논문은 두 번 들어가지 않는다: 찾는 동안(30초 안팎) 다른 창·크론이 같은 논문을 넣었을 수 있어 저장 직전에 한 번 더 본다
  if (found.candidate.doi) {
    const { data: dup } = await sb.from("briefing_papers").select("id").ilike("doi", found.candidate.doi).neq("id", old?.id ?? "00000000-0000-0000-0000-000000000000").limit(1);
    if (dup && dup.length > 0) return { ok: false, error: `방금 같은 ${label} 논문이 다른 곳에서 먼저 들어갔어요. 다시 눌러 주세요.`, reason: "failed" };
  }

  const fields = {
    raw_summary_text: found.raw,
    raw_text_hash: hashOf(found.raw),
    headline: found.card.headline,
    card_content: found.card,
    layout_variant: found.card.layoutVariant,
    category,
    source_url: found.candidate.url,
    doi: found.candidate.doi,
    admin_memo: autoMemo(found.candidate, category),
    generation_status: found.design.mode,
    ai_provider_info: found.design.providerInfo,
    // 검수를 거친다(2026-11-30): AI 카드도 검수 대기로 들어간다. 날짜는 검수 뒤 앱이 정한다
    review_status: "draft",
    reviewed_by: null,
    reviewed_at: null,
    date_pinned: false,
    rejected_at: null,
    review_note: null,
  };

  let saved;
  if (old) {
    saved = await sb.from("briefing_papers").update({ ...fields, previous_card_content: old.card_content }).eq("id", old.id).select(PAPER_COLS).single();
  } else {
    const { data: last } = await sb.from("briefing_papers").select("display_order").eq("issue_id", queue.id).order("display_order", { ascending: false }).limit(1);
    const lastOrder = ((last as { display_order: number }[] | null) ?? [])[0]?.display_order ?? 0;
    saved = await sb.from("briefing_papers").insert({ ...fields, issue_id: queue.id, display_order: lastOrder + 1, created_by: userId }).select(PAPER_COLS).single();
  }
  if (saved.error || !saved.data) return { ok: false, error: "논문을 저장하지 못했어요. 다시 눌러 주세요.", reason: "failed" };

  // 바꾼 논문이 날짜에 있었으면 검수 전이 됐으니 그날 예약을 다시 맞춘다
  if (old) await syncPlan(sb);
  return {
    ok: true,
    data: {
      paper: saved.data as BriefingPaper,
      kind: found.candidate.kind,
      journal: found.candidate.journal,
      title: found.candidate.title,
      reason: found.choice.reason,
      ready: found.design.mode === "ai",
    },
  };
}
