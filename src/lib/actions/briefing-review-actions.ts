"use server";

import { revalidatePath } from "next/cache";
import { after } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { requireAdmin } from "@/lib/supabase/server";
import { logActivity } from "@/lib/utils/activity-log";
import { checkFidelity, type FidelityWarning } from "@/lib/briefing/fidelity";
import { findIntoQueue } from "@/lib/briefing/finder/queue-find";
import { parseAutoMemo } from "@/lib/briefing/finder/sources";
import { addDays, formatIssueDate, kstDate } from "@/lib/briefing/kst";
import { ensureIssue, loadPlanConfig, syncPlan } from "@/lib/briefing/plan-sync";
import { firstAutoDate } from "@/lib/briefing/planner";
import { isIssueVisible } from "@/lib/briefing/publish-rules";
import { REVIEW_ACCESS_MESSAGE, getReviewer, hashReviewToken, newReviewToken, sealReviewToken, type ReviewLinkRow, type Reviewer } from "@/lib/briefing/review-access";
import { parseCard, type PaperCardContent } from "@/lib/briefing/schema";
import { PER_DAY_RANGE, QUEUE_DATE, type BriefingIssue, type GenerationStatus, type IssueStatus } from "@/lib/briefing/types";

/**
 * 공부합시다 검수 (2026-11-30 사용자 요청).
 *
 * 흐름: 자동으로 찾은 논문은 "검수 대기"(날짜 미정)로 들어온다 → 검수자가 카드를 보고 승인·고쳐서 승인·빼기
 *       → 승인할 때 날짜를 고르면 그날, 안 고르면 자리가 남은 가장 가까운 날에 들어간다(planner.ts 자동 배치)
 *       → 그날 논문이 전부 검수돼 있으면 08:30 발행 예약. 직원에게는 검수 끝난 것만 보인다.
 *
 * 모든 액션의 첫 인자 token: 검수 링크의 비밀값(수오더 계정 없이), 또는 null = 로그인한 관리자.
 * 링크로 들어오면 서버(service_role)가 대신 쓰므로 RLS 가 막아 주지 않는다 → 이미 직원에게 보이는 날의 논문은
 * 여기서 직접 막는다(isLocked).
 */

export type ReviewResult<T> = { ok: true; data: T } | { ok: false; error: string };

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const isRealDate = (d: unknown): d is string => typeof d === "string" && DATE_RE.test(d) && !Number.isNaN(new Date(`${d}T00:00:00Z`).getTime());
const COLS =
  "id, issue_id, display_order, raw_summary_text, headline, card_content, category, source_url, doi, generation_status, admin_memo, review_status, reviewed_at, created_at, date_pinned, rejected_at, review_note, reviewer_label";
/** 검수 화면에 보여 주는 앞으로의 날 수 */
const SCHEDULE_DAYS = 28;
const NOT_READY = "검수 기능이 아직 준비되지 않았어요. 관리자에게 알려 주세요.";

type Row = {
  id: string;
  issue_id: string;
  display_order: number;
  raw_summary_text: string;
  headline: string | null;
  card_content: PaperCardContent | null;
  category: string | null;
  source_url: string | null;
  doi: string | null;
  generation_status: GenerationStatus;
  admin_memo: string | null;
  review_status: string;
  reviewed_at: string | null;
  created_at: string;
  date_pinned: boolean;
  rejected_at: string | null;
  review_note: string | null;
  reviewer_label: string | null;
};
type IssueRow = Pick<BriefingIssue, "id" | "issue_date" | "status" | "scheduled_at"> & { planned_count: number | null };

export type ReviewPaper = {
  id: string;
  headline: string | null;
  category: string | null;
  card: PaperCardContent | null;
  raw: string;
  sourceUrl: string | null;
  doi: string | null;
  /** 날짜 (날짜 미정이면 null) */
  date: string | null;
  /** 사람이 둔 날짜인가 (false = 앱이 자동으로 넣는다) */
  pinned: boolean;
  /** 원문과 다를 수 있는 곳 */
  warnings: FidelityWarning[];
  /** AI 없이 만든 카드(초록 문장 그대로) — 고쳐서 승인하는 게 좋다 */
  ruleCard: boolean;
  /** 자동으로 찾은 논문 (빼면 같은 분야 새 후보를 찾을 수 있다) */
  auto: boolean;
};
export type ScheduleItem = {
  id: string;
  headline: string | null;
  category: string | null;
  reviewed: boolean;
  pinned: boolean;
  reviewerLabel: string | null;
  /** 자동으로 찾은 논문 (발행 일정에서 빼면 같은 분야 새 후보를 찾을 수 있다) */
  auto: boolean;
};
export type ScheduleDay = {
  date: string;
  /** 이 날 넣을 건수 (날짜별 지정 또는 기본) */
  count: number;
  /** 날짜별로 따로 정했는가 */
  custom: boolean;
  /** 발행됐거나 이미 직원에게 보이는 날 — 바꿀 수 없다 */
  locked: boolean;
  status: IssueStatus | "empty";
  papers: ScheduleItem[];
};
export type RejectedItem = { id: string; headline: string | null; note: string | null; at: string; by: string | null };
export type ReviewBoard = {
  reviewer: string;
  viaLink: boolean;
  perDay: number;
  today: string;
  /** 자동으로 넣기 시작하는 날 (오늘 08:30 전이면 오늘) */
  firstDate: string;
  pending: ReviewPaper[];
  days: ScheduleDay[];
  /** 승인했지만 날짜 미정에 잡아 둔 논문 */
  held: ScheduleItem[];
  rejected: RejectedItem[];
  /** 앞으로 예약된(검수 끝난) 날 수 */
  stock: number;
};

type Gate = { ok: true; r: Reviewer } | { ok: false; error: string };
async function gate(token: string | null): Promise<Gate> {
  const res = await getReviewer(token);
  return res.ok ? { ok: true, r: res.reviewer } : { ok: false, error: REVIEW_ACCESS_MESSAGE[res.error] };
}

const isLocked = (i: Pick<BriefingIssue, "status" | "scheduled_at"> | null | undefined, now = new Date()) => !!i && isIssueVisible(i, now);

async function loadRow(r: Reviewer, paperId: string): Promise<{ row: Row; issue: IssueRow } | null> {
  if (typeof paperId !== "string" || !/^[0-9a-f-]{36}$/i.test(paperId)) return null;
  const { data } = await r.sb.from("briefing_papers").select(COLS).eq("id", paperId).maybeSingle();
  const row = data as Row | null;
  if (!row) return null;
  const { data: issue } = await r.sb.from("briefing_issues").select("id, issue_date, status, scheduled_at, planned_count").eq("id", row.issue_id).maybeSingle();
  return issue ? { row, issue: issue as IssueRow } : null;
}

function log(r: Reviewer, action: string, description: string) {
  if (!r.logUserId) return;
  void logActivity({ userId: r.logUserId, userName: r.viaLink ? `${r.label} (검수 링크)` : r.label, category: "briefing", action, description });
}

function touch(token: string | null) {
  revalidatePath("/briefing/admin");
  revalidatePath("/briefing");
  if (token) revalidatePath(`/review/${token}`);
}

/** 옮길 수 있는 날짜인가: 오늘 이후, 잠기지 않았고, 하루 최대 건수 안 */
async function checkTarget(r: Reviewer, date: string, paperId: string): Promise<string | null> {
  if (!isRealDate(date) || date === QUEUE_DATE) return "날짜가 올바르지 않아요.";
  if (date < kstDate()) return "지난 날짜는 고를 수 없어요.";
  if (date < firstAutoDate(new Date())) return "오늘 08:30이 지났어요. 내일부터 고를 수 있어요.";
  const { data: to } = await r.sb.from("briefing_issues").select("id, status, scheduled_at").eq("issue_date", date).maybeSingle();
  if (!to) return null;
  if (isLocked(to as IssueRow)) return `${formatIssueDate(date)}은 이미 발행됐어요. 다른 날짜를 골라 주세요.`;
  const { data: rows } = await r.sb.from("briefing_papers").select("id").eq("issue_id", (to as IssueRow).id);
  const others = ((rows as { id: string }[] | null) ?? []).filter((x) => x.id !== paperId).length;
  if (others >= PER_DAY_RANGE.max) return `${formatIssueDate(date)}에는 이미 ${PER_DAY_RANGE.max}건이 있어요. 하루 ${PER_DAY_RANGE.max}건까지예요.`;
  return null;
}

async function settleAfter(r: Reviewer, moves: { id: string; date: string }[] = []): Promise<string | null> {
  const res = await syncPlan(r.sb, { moves });
  if (!res.ready) return NOT_READY;
  if (res.error === "locked") return "그사이 발행된 날짜가 있어요. 화면을 새로 고쳐 주세요.";
  if (res.error) return "날짜를 맞추지 못했어요. 잠시 뒤 다시 해 주세요.";
  return null;
}

// ── 읽기 ────────────────────────────────────────────────────────────────

export async function fetchReviewBoard(token: string | null): Promise<ReviewResult<ReviewBoard>> {
  const g = await gate(token);
  if (!g.ok) return g;
  const { r } = g;
  const now = new Date();
  const today = kstDate(now);
  const config = await loadPlanConfig(r.sb);
  if (!config.ready) return { ok: false, error: NOT_READY };
  // 열 때마다 예약 상태를 맞춘다 (08:30이 지난 예약, 앞 날짜가 빈 자리 등)
  const sync = await syncPlan(r.sb, { now, config });
  if (!sync.ready) return { ok: false, error: NOT_READY };

  const { data: issueRows, error: issueErr } = await r.sb
    .from("briefing_issues")
    .select("id, issue_date, status, scheduled_at, planned_count")
    .or(`status.neq.published,issue_date.gte.${today}`)
    .order("issue_date");
  if (issueErr) return { ok: false, error: issueErr.code === "42703" ? NOT_READY : "목록을 불러오지 못했어요. 잠시 뒤 다시 열어 주세요." };
  const issues = (issueRows as IssueRow[] | null) ?? [];
  const ids = issues.map((i) => i.id);
  const { data: paperRows, error: paperErr } = ids.length > 0 ? await r.sb.from("briefing_papers").select(COLS).in("issue_id", ids).order("display_order") : { data: [], error: null };
  if (paperErr) return { ok: false, error: paperErr.code === "42703" ? NOT_READY : "목록을 불러오지 못했어요. 잠시 뒤 다시 열어 주세요." };
  const papers = (paperRows as Row[] | null) ?? [];
  const issueById = new Map(issues.map((i) => [i.id, i]));
  const item = (p: Row): ScheduleItem => ({ id: p.id, headline: p.headline, category: p.category, reviewed: p.review_status === "reviewed", pinned: p.date_pinned, reviewerLabel: p.reviewer_label, auto: !!parseAutoMemo(p.admin_memo) });

  const pending: ReviewPaper[] = [];
  const held: ScheduleItem[] = [];
  const rejected: RejectedItem[] = [];
  const byDate = new Map<string, Row[]>();
  for (const p of papers) {
    const issue = issueById.get(p.issue_id);
    if (!issue) continue;
    const locked = isLocked(issue, now);
    if (p.rejected_at) {
      rejected.push({ id: p.id, headline: p.headline, note: p.review_note, at: p.rejected_at, by: p.reviewer_label });
      continue;
    }
    if (!locked && p.review_status !== "reviewed") {
      pending.push({
        id: p.id,
        headline: p.headline,
        category: p.category,
        card: p.card_content,
        raw: p.raw_summary_text,
        sourceUrl: p.source_url,
        doi: p.doi,
        date: issue.issue_date === QUEUE_DATE ? null : issue.issue_date,
        pinned: p.date_pinned,
        warnings: p.card_content ? checkFidelity(p.raw_summary_text, p.card_content, [p.source_url ?? "", p.doi ?? ""]) : [],
        ruleCard: p.generation_status === "rule",
        auto: !!parseAutoMemo(p.admin_memo),
      });
    }
    if (issue.issue_date === QUEUE_DATE) {
      if (p.review_status === "reviewed") held.push(item(p));
      continue;
    }
    const arr = byDate.get(issue.issue_date) ?? [];
    arr.push(p);
    byDate.set(issue.issue_date, arr);
  }
  // 검수 대기: 날짜가 정해진 것 먼저(날짜순), 그다음 날짜 미정(들어온 순)
  const createdOf = new Map(papers.map((p) => [p.id, p.created_at]));
  pending.sort((a, b) => (a.date ?? "9999").localeCompare(b.date ?? "9999") || (createdOf.get(a.id) ?? "").localeCompare(createdOf.get(b.id) ?? ""));
  rejected.sort((a, b) => b.at.localeCompare(a.at));

  const issueByDate = new Map(issues.map((i) => [i.issue_date, i]));
  const last = [...byDate.keys()].sort().pop() ?? today;
  const end = last > addDays(today, SCHEDULE_DAYS - 1) ? last : addDays(today, SCHEDULE_DAYS - 1);
  const days: ScheduleDay[] = [];
  const first = firstAutoDate(now);
  for (let d = today, guard = 0; d <= end && guard < 400; d = addDays(d, 1), guard++) {
    const issue = issueByDate.get(d);
    // 08:30이 지난 오늘은 더 나갈 수 없다 — 이미 발행됐거나 논문이 있을 때만 보여 준다
    if (d < first && !(issue && (isLocked(issue, now) || byDate.has(d)))) continue;
    const custom = typeof issue?.planned_count === "number";
    days.push({
      date: d,
      count: custom ? (issue!.planned_count as number) : config.settings.perDay,
      custom,
      locked: isLocked(issue, now) || d < first,
      status: issue ? (isLocked(issue, now) ? "published" : issue.status) : "empty",
      papers: (byDate.get(d) ?? []).map(item),
    });
  }

  return {
    ok: true,
    data: {
      reviewer: r.label,
      viaLink: r.viaLink,
      perDay: config.settings.perDay,
      today,
      firstDate: firstAutoDate(now),
      pending,
      days,
      held,
      rejected: rejected.slice(0, 20),
      stock: days.filter((d) => d.date >= today && d.status === "scheduled").length,
    },
  };
}

// ── 검수 ────────────────────────────────────────────────────────────────

/** 승인. date 를 주면 그날(날짜 고정), null 이면 자리가 남은 가장 가까운 날에 앱이 넣는다 */
export async function approveReviewPaper(token: string | null, paperId: string, date: string | null): Promise<ReviewResult<{ date: string | null }>> {
  const g = await gate(token);
  if (!g.ok) return g;
  const { r } = g;
  const found = await loadRow(r, paperId);
  if (!found) return { ok: false, error: "논문을 찾지 못했어요. 화면을 새로 고쳐 주세요." };
  if (isLocked(found.issue)) return { ok: false, error: "이미 발행된 논문이에요." };
  if (!found.row.card_content) return { ok: false, error: "아직 카드가 없는 논문이에요. 관리자에게 알려 주세요." };
  if (date !== null) {
    const bad = await checkTarget(r, date, paperId);
    if (bad) return { ok: false, error: bad };
  }

  const { error } = await r.sb
    .from("briefing_papers")
    .update({
      review_status: "reviewed",
      reviewed_by: r.userId,
      reviewed_at: new Date().toISOString(),
      reviewer_label: r.label,
      rejected_at: null,
      review_note: null,
      date_pinned: date !== null,
    })
    .eq("id", paperId);
  if (error) return { ok: false, error: "승인하지 못했어요. 잠시 뒤 다시 눌러 주세요." };
  if (date !== null) await ensureIssue(r.sb, date, r.userId);
  const bad = await settleAfter(r, date !== null ? [{ id: paperId, date }] : []);
  if (bad) return { ok: false, error: bad };

  // 실제로 들어간 날짜
  const after = await loadRow(r, paperId);
  const placed = after && after.issue.issue_date !== QUEUE_DATE ? after.issue.issue_date : null;
  log(r, "review_approve", `공부합시다 검수 승인${placed ? ` → ${placed}` : ""}: ${found.row.headline ?? ""}`);
  touch(token);
  return { ok: true, data: { date: placed } };
}

/**
 * 빼기 (사유 한 줄). 논문은 지우지 않고 남긴다 — 같은 논문을 다시 찾아오지 않게.
 * 검수 대기뿐 아니라 **이미 승인해 날짜에 들어간 논문도 뺄 수 있다**(2026-12-08 사용자 요청, 발행 일정 탭의 ✕): 승인이 풀리고 날짜 미정의 "뺀 논문"으로 가며,
 * 뒤 날짜의 자동 논문이 그 자리로 당겨진다(settlePlan). 뺀 논문은 재고(readStock)에서 빠지므로 모자란 만큼은 "빠진 만큼 채우기"(매일 14:00 루틴)가 새로 찾는다.
 * 이미 직원에게 보이는 날의 논문은 못 뺀다(isLocked).
 * replace = true 면 응답을 먼저 돌려준 뒤(after) 같은 분야의 새 후보를 찾아 검수 대기에 넣는다(30초 안팎, 자동 찾기 논문만).
 */
export async function rejectReviewPaper(token: string | null, paperId: string, note: string, replace = false): Promise<ReviewResult<{ id: string; replacing: boolean }>> {
  const g = await gate(token);
  if (!g.ok) return g;
  const { r } = g;
  const found = await loadRow(r, paperId);
  if (!found) return { ok: false, error: "논문을 찾지 못했어요. 화면을 새로 고쳐 주세요." };
  if (isLocked(found.issue)) return { ok: false, error: "이미 발행된 논문이에요." };
  const reason = (typeof note === "string" ? note : "").trim().slice(0, 300);

  const { error } = await r.sb
    .from("briefing_papers")
    .update({ review_status: "draft", reviewed_by: null, reviewed_at: null, rejected_at: new Date().toISOString(), review_note: reason || null, reviewer_label: r.label, date_pinned: false })
    .eq("id", paperId);
  if (error) return { ok: false, error: "빼지 못했어요. 잠시 뒤 다시 눌러 주세요." };
  const bad = await settleAfter(r);
  if (bad) return { ok: false, error: bad };
  const wasApproved = found.row.review_status === "reviewed";
  const from = wasApproved && found.issue.issue_date !== QUEUE_DATE ? ` ${found.issue.issue_date}` : "";
  log(r, "review_reject", `공부합시다 ${wasApproved ? `발행 일정${from}에서` : "검수에서"} 뺌${reason ? ` (${reason})` : ""}: ${found.row.headline ?? ""}`);
  touch(token);

  const category = parseAutoMemo(found.row.admin_memo)?.category;
  const replacing = !!replace && !!category && process.env.BRIEFING_AUTO_FIND !== "off";
  if (replacing && category) {
    // 화면을 기다리게 하지 않는다: 응답을 보낸 뒤 서버가 마저 찾는다. 서버 권한(service_role)으로 — 위에서 이미 검수자를 확인했다
    after(async () => {
      try {
        const res = await findIntoQueue(createAdminClient(), { category, userId: r.userId });
        if (res.ok) log(r, "review_replace", `뺀 논문 대신 같은 분야 새 후보: ${res.data.paper.headline ?? ""}`);
        else {
          console.error("[briefing] 대체 후보 찾기 실패:", res.error);
          log(r, "review_replace_failed", `뺀 논문 대신 같은 분야 새 후보를 찾지 못함: ${res.error}${res.detail ? ` (${res.detail.join(", ")})` : ""}`);
        }
      } catch (e) {
        console.error("[briefing] 대체 후보 찾기 오류:", e instanceof Error ? e.message : e);
      }
    });
  }
  return { ok: true, data: { id: paperId, replacing } };
}

/** 승인 취소 · 뺀 것 되살리기 → 다시 검수 대기 */
export async function resetReviewPaper(token: string | null, paperId: string): Promise<ReviewResult<{ id: string }>> {
  const g = await gate(token);
  if (!g.ok) return g;
  const { r } = g;
  const found = await loadRow(r, paperId);
  if (!found) return { ok: false, error: "논문을 찾지 못했어요. 화면을 새로 고쳐 주세요." };
  if (isLocked(found.issue)) return { ok: false, error: "이미 발행된 논문은 되돌릴 수 없어요." };
  const { error } = await r.sb
    .from("briefing_papers")
    .update({ review_status: "draft", reviewed_by: null, reviewed_at: null, rejected_at: null, review_note: null, date_pinned: false })
    .eq("id", paperId);
  if (error) return { ok: false, error: "되돌리지 못했어요. 잠시 뒤 다시 눌러 주세요." };
  const bad = await settleAfter(r);
  if (bad) return { ok: false, error: bad };
  log(r, "review_reset", `공부합시다 검수 대기로 되돌림: ${found.row.headline ?? ""}`);
  touch(token);
  return { ok: true, data: { id: paperId } };
}

/** 카드 글 고치기 (고쳐서 승인의 "고치기"). 고치면 다시 검수 대기가 된다 — 승인은 따로 누른다 */
export async function saveReviewCard(token: string | null, paperId: string, card: unknown): Promise<ReviewResult<{ card: PaperCardContent; warnings: FidelityWarning[] }>> {
  const g = await gate(token);
  if (!g.ok) return g;
  const { r } = g;
  const found = await loadRow(r, paperId);
  if (!found) return { ok: false, error: "논문을 찾지 못했어요. 화면을 새로 고쳐 주세요." };
  if (isLocked(found.issue)) return { ok: false, error: "이미 발행된 논문이에요. 관리자에게 알려 주세요." };
  const parsed = parseCard(card);
  if (!parsed.ok) return { ok: false, error: `카드 형식이 맞지 않아요 (${parsed.error})` };

  const wasReviewed = found.row.review_status === "reviewed";
  const { error } = await r.sb
    .from("briefing_papers")
    .update({
      card_content: parsed.card,
      previous_card_content: found.row.card_content,
      headline: parsed.card.headline,
      layout_variant: parsed.card.layoutVariant,
      category: parsed.card.category ?? found.row.category,
      ...(wasReviewed ? { review_status: "draft", reviewed_by: null, reviewed_at: null } : {}),
    })
    .eq("id", paperId);
  if (error) return { ok: false, error: "카드를 저장하지 못했어요." };
  if (wasReviewed) {
    const bad = await settleAfter(r);
    if (bad) return { ok: false, error: bad };
  }
  log(r, "review_edit", `공부합시다 검수 중 카드 수정: ${parsed.card.headline}`);
  touch(token);
  return { ok: true, data: { card: parsed.card, warnings: checkFidelity(found.row.raw_summary_text, parsed.card, [found.row.source_url ?? "", found.row.doi ?? ""]) } };
}

// ── 날짜 ────────────────────────────────────────────────────────────────

/**
 * 승인한 논문의 날짜 바꾸기.
 *  - target = "YYYY-MM-DD": 그날로 (날짜 고정)
 *  - target = "auto": 자리가 남은 가장 가까운 날에 앱이 넣는다
 *  - target = "hold": 날짜 미정에 잡아 둔다 (나가지 않는다)
 */
export async function moveReviewPaper(token: string | null, paperId: string, target: string): Promise<ReviewResult<{ date: string | null }>> {
  const g = await gate(token);
  if (!g.ok) return g;
  const { r } = g;
  const found = await loadRow(r, paperId);
  if (!found) return { ok: false, error: "논문을 찾지 못했어요. 화면을 새로 고쳐 주세요." };
  if (isLocked(found.issue)) return { ok: false, error: "이미 발행된 논문은 옮길 수 없어요." };
  if (found.row.review_status !== "reviewed") return { ok: false, error: "먼저 승인해 주세요." };
  const auto = target === "auto";
  const hold = target === "hold";
  if (!auto && !hold) {
    const bad = await checkTarget(r, target, paperId);
    if (bad) return { ok: false, error: bad };
    await ensureIssue(r.sb, target, r.userId);
  }
  const { error } = await r.sb.from("briefing_papers").update({ date_pinned: !auto }).eq("id", paperId);
  if (error) return { ok: false, error: "옮기지 못했어요. 잠시 뒤 다시 눌러 주세요." };
  const bad = await settleAfter(r, auto ? [] : [{ id: paperId, date: hold ? QUEUE_DATE : target }]);
  if (bad) return { ok: false, error: bad };
  const after = await loadRow(r, paperId);
  const placed = after && after.issue.issue_date !== QUEUE_DATE ? after.issue.issue_date : null;
  log(r, "review_move", `공부합시다 날짜 ${hold ? "미정으로 잡아 둠" : placed ? `→ ${placed}` : "자동"}: ${found.row.headline ?? ""}`);
  touch(token);
  return { ok: true, data: { date: placed } };
}

/** 그날 넣을 건수 (null = 기본 건수로, 0 = 그날은 쉼) */
export async function setReviewDayCount(token: string | null, date: string, count: number | null): Promise<ReviewResult<{ date: string; count: number | null }>> {
  const g = await gate(token);
  if (!g.ok) return g;
  const { r } = g;
  if (!isRealDate(date) || date === QUEUE_DATE) return { ok: false, error: "날짜가 올바르지 않아요." };
  if (date < firstAutoDate(new Date())) return { ok: false, error: "지난 날짜(오늘 08:30이 지났으면 오늘도)는 바꿀 수 없어요." };
  const n = count === null ? null : Math.floor(Number(count));
  if (n !== null && (!Number.isFinite(n) || n < 0 || n > PER_DAY_RANGE.max)) return { ok: false, error: `0~${PER_DAY_RANGE.max}건 사이로 정해 주세요.` };
  const issue = await ensureIssue(r.sb, date, r.userId);
  if (!issue) return { ok: false, error: "날짜를 만들지 못했어요. 잠시 뒤 다시 해 주세요." };
  if (isLocked(issue)) return { ok: false, error: `${formatIssueDate(date)}은 이미 발행됐어요.` };
  const { error } = await r.sb.from("briefing_issues").update({ planned_count: n }).eq("id", issue.id);
  if (error) return { ok: false, error: error.code === "42703" ? NOT_READY : "건수를 바꾸지 못했어요." };
  const bad = await settleAfter(r);
  if (bad) return { ok: false, error: bad };
  log(r, "review_day_count", `공부합시다 ${date} 건수 ${n === null ? "기본으로" : `${n}건`}`);
  touch(token);
  return { ok: true, data: { date, count: n } };
}

// ── 검수 링크 관리 (관리자) ───────────────────────────────────────────────

export type ReviewLinkInfo = { id: string; label: string; createdAt: string; expiresAt: string; revokedAt: string | null; lastUsedAt: string | null; active: boolean; /** 알림 메시지(/briefing/admin/review/message)에 넣는 링크 */ forMessage: boolean };

type LinkRowFull = ReviewLinkRow & { token_enc?: string | null };
const linkInfo = (l: LinkRowFull, now = Date.now()): ReviewLinkInfo => ({
  id: l.id,
  label: l.label,
  createdAt: l.created_at,
  expiresAt: l.expires_at,
  revokedAt: l.revoked_at,
  lastUsedAt: l.last_used_at,
  active: !l.revoked_at && new Date(l.expires_at).getTime() > now,
  forMessage: !!l.token_enc,
});
const NO_TABLE = "supabase/migrate-briefing-review.sql 을 먼저 실행해 주세요.";
const isNoTable = (code?: string) => code === "42P01" || code === "PGRST205";

export async function listReviewLinks(): Promise<ReviewResult<ReviewLinkInfo[]>> {
  await requireAdmin();
  // 알림 칸(migrate-briefing-review-notify.sql)이 아직 없어도 읽히게 전체 칸을 읽고, 비밀값 관련 칸은 내보내지 않는다
  const { data, error } = await createAdminClient().from("briefing_review_links").select("*").order("created_at", { ascending: false }).limit(20);
  if (error) return { ok: false, error: isNoTable(error.code) ? NO_TABLE : "링크 목록을 불러오지 못했어요." };
  return { ok: true, data: ((data as LinkRowFull[] | null) ?? []).map((l) => linkInfo(l)) };
}

/**
 * 새 검수 링크. 비밀값은 이때 한 번만 돌려준다(DB 에는 해시만) — 잃어버리면 새로 만든다.
 * forMessage = true 면 알림 메시지 페이지(/briefing/admin/review/message, Aside 루틴이 네이버웍스로 보낸다)에 이 링크를 넣는다 — 이때만 비밀값을 서버 키로 암호화해 둔다.
 */
export async function createReviewLink(label: string, days: number, forMessage = false): Promise<ReviewResult<{ token: string; info: ReviewLinkInfo }>> {
  const { userId, userName } = await requireAdmin();
  const name = (typeof label === "string" ? label : "").trim().slice(0, 30);
  if (!name) return { ok: false, error: "누구에게 줄 링크인지 이름을 적어 주세요. (예: 원장님)" };
  const d = Math.floor(Number(days));
  if (![30, 90, 180, 365].includes(d)) return { ok: false, error: "기간을 골라 주세요." };
  const token = newReviewToken();
  const sealed = forMessage ? sealReviewToken(token) : null;
  if (forMessage && !sealed) return { ok: false, error: "알림용 링크를 만들지 못했어요. 서버 설정을 확인해 주세요." };
  const expires = new Date(Date.now() + d * 24 * 60 * 60 * 1000).toISOString();
  const row: Record<string, unknown> = { token_hash: hashReviewToken(token), label: name, created_by: userId, expires_at: expires };
  if (sealed) row.token_enc = sealed;
  const { data, error } = await createAdminClient().from("briefing_review_links").insert(row).select("*").single();
  if (error || !data) {
    if (error?.code === "PGRST204" || error?.code === "42703") return { ok: false, error: "알림 메시지용 링크를 만들려면 supabase/migrate-briefing-review-notify.sql 을 먼저 실행해 주세요." };
    return { ok: false, error: isNoTable(error?.code) ? NO_TABLE : "링크를 만들지 못했어요." };
  }
  void logActivity({ userId, userName, category: "briefing", action: "review_link_create", description: `공부합시다 검수 링크 만듦: ${name} (${d}일${sealed ? ", 알림 메시지용" : ""})` });
  revalidatePath("/briefing/admin/settings");
  return { ok: true, data: { token, info: linkInfo(data as LinkRowFull) } };
}

export async function revokeReviewLink(id: string): Promise<ReviewResult<{ id: string }>> {
  const { userId, userName } = await requireAdmin();
  const { data, error } = await createAdminClient().from("briefing_review_links").update({ revoked_at: new Date().toISOString() }).eq("id", id).is("revoked_at", null).select("label").maybeSingle();
  if (error) return { ok: false, error: "링크를 끄지 못했어요." };
  if (data) void logActivity({ userId, userName, category: "briefing", action: "review_link_revoke", description: `공부합시다 검수 링크 끔: ${(data as { label: string }).label}` });
  revalidatePath("/briefing/admin/settings");
  return { ok: true, data: { id } };
}
