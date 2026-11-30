import { checkFidelity, type FidelityWarning } from "./fidelity";
import type { CardBlock, CardDetail, PaperCardContent } from "./schema";

/**
 * 검수 화면 "카드 위에서 바로 고치기"의 순수 함수 (2026-11-30 사용자 결정).
 * 한 문단형(brief) 카드의 글 칸을 꺼내고 바꾸고, 저장 전에 빈칸을 정리한다. 칸 길이 제한은 schema.ts 와 같다.
 */

/** 칸별 글자 수 상한 — schema.ts 의 zod 제한과 같아야 한다 */
export const EDIT_LIMITS = {
  headline: 110,
  summary: 600,
  paragraph: 800,
  detailClinical: 1200,
  clinical: 320,
  caution: 320,
  lead: 220,
  roundingLine: 200,
  roundingLines: 5,
  paragraphs: 6,
} as const;

/** 휴대폰 카드 요약 권장 길이 (인스타 브리핑 틀) */
export const SUMMARY_RECOMMENDED = { min: 150, max: 230 } as const;

type TextKind = "keyPoint" | "clinical" | "caution";

/** 카드 위에서 바로 고칠 수 있는 카드인가 — 자동으로 찾은 논문의 한 문단형만. 나머지는 고치기 창 */
export function canInlineEdit(card: PaperCardContent): boolean {
  return card.layoutVariant === "brief";
}

export function blockText(card: PaperCardContent, kind: TextKind): string {
  const b = card.blocks.find((x) => x.kind === kind);
  return b && "text" in b ? b.text : "";
}

/** 그 종류의 첫 구역 글을 바꾼다. 없으면 제자리(요약은 맨 앞, 주의는 맨 끝, 임상적 의미는 주의 앞)에 새로 넣는다 */
export function withBlockText(card: PaperCardContent, kind: TextKind, text: string): PaperCardContent {
  const i = card.blocks.findIndex((x) => x.kind === kind);
  if (i >= 0) return { ...card, blocks: card.blocks.map((b, j) => (j === i && "text" in b ? ({ ...b, text } as CardBlock) : b)) };
  if (!text.trim()) return card;
  const block: CardBlock = kind === "keyPoint" ? { kind, label: "요약", text } : { kind, text };
  const blocks = [...card.blocks];
  if (kind === "keyPoint") blocks.unshift(block);
  else if (kind === "caution") blocks.push(block);
  else {
    const c = blocks.findIndex((x) => x.kind === "caution");
    blocks.splice(c >= 0 ? c : blocks.length, 0, block);
  }
  return { ...card, blocks };
}

/** 라운딩(TV) 짧은 줄 — 한 줄에 하나 */
export function roundingText(card: PaperCardContent): string {
  const b = card.blocks.find((x) => x.kind === "bullets");
  return b && b.kind === "bullets" ? b.items.join("\n") : "";
}

export function withRoundingText(card: PaperCardContent, text: string): PaperCardContent {
  const items = text.split("\n");
  const i = card.blocks.findIndex((x) => x.kind === "bullets");
  if (i >= 0) return { ...card, blocks: card.blocks.map((b, j) => (j === i && b.kind === "bullets" ? { ...b, items } : b)) };
  if (!text.trim()) return card;
  const blocks = [...card.blocks];
  const k = blocks.findIndex((x) => x.kind === "keyPoint");
  blocks.splice(k + 1, 0, { kind: "bullets", label: "라운딩", items });
  return { ...card, blocks };
}

const emptyDetail: CardDetail = { paragraphs: [], clinical: null, author: null };

export function withDetail(card: PaperCardContent, patch: Partial<CardDetail>): PaperCardContent {
  return { ...card, detail: { ...(card.detail ?? emptyDetail), ...patch } };
}

/** 해설에 보이는 임상적 의미 = 해설의 긴 글, 없으면 카드의 짧은 글 (PaperDetail 과 같은 규칙) */
export function detailClinicalIsLong(card: PaperCardContent): boolean {
  return !!card.detail?.clinical;
}

/** 저장 전 정리: 앞뒤 공백, 빈 구역·빈 문단·빈 줄 빼기 */
export function finalizeDraft(card: PaperCardContent): PaperCardContent {
  const blocks = card.blocks
    .map((b): CardBlock | null => {
      if (b.kind === "bullets") {
        const items = b.items.map((t) => t.trim()).filter(Boolean);
        return items.length > 0 ? { ...b, items } : null;
      }
      if ("text" in b) {
        const text = b.text.trim();
        return text ? ({ ...b, text } as CardBlock) : null;
      }
      return b;
    })
    .filter((b): b is CardBlock => b !== null);
  const lead = card.lead?.trim() || null;
  const detail = card.detail
    ? { ...card.detail, paragraphs: card.detail.paragraphs.map((t) => t.trim()).filter(Boolean), clinical: card.detail.clinical?.trim() || null }
    : null;
  return { ...card, headline: card.headline.trim(), lead, blocks, detail };
}

/** 넘친 칸 (저장 버튼을 막는다) — 사람 말 */
export function overLimits(card: PaperCardContent): string[] {
  const out: string[] = [];
  const over = (label: string, text: string | null | undefined, max: number) => {
    if (text && text.trim().length > max) out.push(`${label} ${text.trim().length}/${max}자`);
  };
  over("제목", card.headline, EDIT_LIMITS.headline);
  over("요약", blockText(card, "keyPoint"), EDIT_LIMITS.summary);
  over("카드의 임상적 의미", blockText(card, "clinical"), EDIT_LIMITS.clinical);
  over("주의", blockText(card, "caution"), EDIT_LIMITS.caution);
  over("한 줄 핵심", card.lead, EDIT_LIMITS.lead);
  card.detail?.paragraphs.forEach((p, i) => over(`해설 ${i + 1}문단`, p, EDIT_LIMITS.paragraph));
  over("해설의 임상적 의미", card.detail?.clinical, EDIT_LIMITS.detailClinical);
  const lines = roundingText(card)
    .split("\n")
    .map((t) => t.trim())
    .filter(Boolean);
  if (lines.length > EDIT_LIMITS.roundingLines) out.push(`라운딩 줄 ${lines.length}/${EDIT_LIMITS.roundingLines}줄`);
  lines.forEach((t, i) => t.length > EDIT_LIMITS.roundingLine && out.push(`라운딩 ${i + 1}번째 줄 ${t.length}/${EDIT_LIMITS.roundingLine}자`));
  if (!card.headline.trim()) out.push("제목이 비어 있어요");
  return out;
}

/** 칸 하나의 글에서 원문에 없는 숫자·영문 용어 (고치는 동안 칸 밑에 바로 보여 준다) */
export function textWarnings(raw: string, text: string, adminMeta: string[] = []): FidelityWarning[] {
  if (!text.trim()) return [];
  const probe: PaperCardContent = {
    schemaVersion: 1,
    category: null,
    headline: text,
    lead: null,
    layoutVariant: "brief",
    blocks: [],
    source: { journal: null, year: null, studyType: null, title: null, doi: null, url: null } as PaperCardContent["source"],
    attribution: [],
    flags: [],
    detail: null,
  };
  return checkFidelity(raw, probe, adminMeta).filter((w) => w.type !== "source");
}
