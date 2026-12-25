import { CATEGORY_LABEL } from "./schema";
import type { FindCategory } from "./finder/sources";

/**
 * 논문 추천 / 비추천 (2026-12-16 사용자 결정) — 순수 함수만 둔다.
 *
 * 나간 논문에 읽은 사람이 추천·비추천을 누르고, 비추천이면 사유를 짧게 적는다(안 적어도 된다).
 * 이 기록과 검수자가 논문을 뺄 때 적은 사유를 모아, 다음 논문을 고르는 AI 에게 "지금까지의 반응"으로 건넨다.
 * AI 는 기억이 없으므로 고를 때마다 이 글을 새로 만들어 붙인다(`buildFeedbackNote`).
 *
 * 분야·증례/실험 논문만 싣는 규칙이 먼저다. 추천·비추천은 참고이고, 검수에서 뺀 사유는 지킬 기준이다(2026-12-25, choose.ts 기준 5).
 */
export type FeedbackVote = "up" | "down";
export type FeedbackState = { vote: FeedbackVote; reason: string | null };

/** 사유 최대 글자 수 (DB 제약과 같아야 한다) */
export const REASON_MAX = 200;
/** AI 에게 건넬 때 참고하는 기간 */
export const FEEDBACK_DAYS = 120;
/** AI 에게 건넬 글의 구획 이름 */
export const FEEDBACK_TAG = "reader_feedback";

export function isVote(v: unknown): v is FeedbackVote {
  return v === "up" || v === "down";
}

/** 사유 다듬기: 줄바꿈·제어 문자를 띄어쓰기로, 앞뒤 공백 제거, 200자까지. 비면 null */
export function cleanReason(text: unknown): string | null {
  if (typeof text !== "string") return null;
  const t = text
    .replace(/[\u0000-\u001f\u007f]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  return t ? [...t].slice(0, REASON_MAX).join("") : null;
}

export type FeedbackRow = { paper_id: string; vote: FeedbackVote; reason: string | null; updated_at: string };
export type FeedbackPaper = { id: string; headline: string | null; title: string | null; category: string | null };

/** 논문 1건의 반응 합계 */
export type PaperReaction = {
  paperId: string;
  headline: string;
  /** 원제 (영어) — AI 가 후보와 견주는 데 쓴다 */
  title: string | null;
  category: string | null;
  up: number;
  down: number;
  /** 비추천 사유 (최근 것부터, 같은 글은 한 번만) */
  reasons: string[];
  /** 가장 최근 반응 시각 */
  last: string;
};

/** 검수에서 뺀 논문 (사유가 있는 것만) */
export type RejectedPaper = { headline: string; title: string | null; category: string | null; note: string; at: string };

/** 줄 단위 기록을 논문별로 모은다 (논문 정보가 없는 줄은 버린다). 최근 반응 순 */
export function tallyFeedback(rows: FeedbackRow[], papers: FeedbackPaper[]): PaperReaction[] {
  const info = new Map(papers.map((p) => [p.id, p]));
  const by = new Map<string, PaperReaction>();
  const sorted = [...rows].sort((a, b) => b.updated_at.localeCompare(a.updated_at));
  for (const r of sorted) {
    const p = info.get(r.paper_id);
    if (!p) continue;
    let t = by.get(r.paper_id);
    if (!t) {
      t = { paperId: p.id, headline: p.headline ?? "", title: p.title, category: p.category, up: 0, down: 0, reasons: [], last: r.updated_at };
      by.set(r.paper_id, t);
    }
    if (r.vote === "up") t.up += 1;
    else {
      t.down += 1;
      const reason = cleanReason(r.reason);
      if (reason && !t.reasons.includes(reason)) t.reasons.push(reason);
    }
  }
  return [...by.values()];
}

const MAX_DISLIKED = 12;
const MAX_REJECTED = 12;
const MAX_LIKED = 8;
const MAX_REASONS = 3;
const REASON_IN_NOTE = 120;

/** 구획을 닫거나 새 구획을 여는 글자를 뺀다 — 사유는 누구나 적을 수 있는 글이다 */
const safe = (s: string, max = 200) => {
  const t = s.replace(/[<>]/g, " ").replace(/\s+/g, " ").trim();
  return [...t].length > max ? `${[...t].slice(0, max).join("")}…` : t;
};

const fieldOf = (category: string | null) => {
  const label = category ? (CATEGORY_LABEL as Record<string, { ko: string } | undefined>)[category] : undefined;
  return label?.ko ?? "기타";
};

const nameOf = (p: { title: string | null; headline: string }) => (p.title ? `${safe(p.title, 220)} (${safe(p.headline, 80)})` : safe(p.headline, 120));

/**
 * AI 에게 건넬 "지금까지의 반응" 글. 건넬 것이 없으면 null.
 *  - 비추천이 추천보다 많은 논문 → 비추천 목록 (사유 포함)
 *  - 검수에서 사유를 적고 뺀 논문 → 제외 목록
 *  - 추천이 비추천보다 많은 논문 → 추천 목록
 * 지금 찾는 분야의 것을 앞에 두고, 그다음은 반응이 큰 순 → 최근 순.
 */
export function buildFeedbackNote(category: FindCategory, reactions: PaperReaction[], rejected: RejectedPaper[]): string | null {
  const same = (c: string | null) => (c === category ? 0 : 1);
  const disliked = reactions
    .filter((r) => r.down > r.up)
    .sort((a, b) => same(a.category) - same(b.category) || b.down - b.up - (a.down - a.up) || b.last.localeCompare(a.last))
    .slice(0, MAX_DISLIKED);
  const liked = reactions
    .filter((r) => r.up > r.down)
    .sort((a, b) => same(a.category) - same(b.category) || b.up - b.down - (a.up - a.down) || b.last.localeCompare(a.last))
    .slice(0, MAX_LIKED);
  const out = rejected
    .filter((r) => cleanReason(r.note))
    .sort((a, b) => same(a.category) - same(b.category) || b.at.localeCompare(a.at))
    .slice(0, MAX_REJECTED);
  if (disliked.length + liked.length + out.length === 0) return null;

  const lines: string[] = [];
  if (disliked.length > 0) {
    lines.push("[읽은 수의사들이 비추천한 논문]");
    for (const r of disliked) {
      const reasons = r.reasons.slice(0, MAX_REASONS).map((x) => `"${safe(x, REASON_IN_NOTE)}"`);
      lines.push(`- (${fieldOf(r.category)}) ${nameOf(r)} — 비추천 ${r.down} · 추천 ${r.up}${reasons.length > 0 ? ` — 사유: ${reasons.join(" / ")}` : ""}`);
    }
  }
  if (out.length > 0) {
    if (lines.length > 0) lines.push("");
    lines.push("[검수자가 싣지 않기로 하고 뺀 논문]");
    for (const r of out) lines.push(`- (${fieldOf(r.category)}) ${nameOf(r)} — 사유: "${safe(cleanReason(r.note) ?? "", REASON_IN_NOTE)}"`);
  }
  if (liked.length > 0) {
    if (lines.length > 0) lines.push("");
    lines.push("[읽은 수의사들이 추천한 논문]");
    for (const r of liked) lines.push(`- (${fieldOf(r.category)}) ${nameOf(r)} — 추천 ${r.up} · 비추천 ${r.down}`);
  }
  return `<${FEEDBACK_TAG}>\n${lines.join("\n")}\n</${FEEDBACK_TAG}>`;
}
