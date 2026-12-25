import type { AiMessagesClient } from "../ai-designer";
import { designCard, type DesignResult } from "../designer";
import { addDays } from "../kst";
import { parseCard, type PaperCardContent } from "../schema";
import { chooseCandidate, type ChooseResult } from "./choose";
import { FinderSearchError, fetchPmc, searchCandidates, type FetchLike } from "./pubmed";
import { fetchPdfText, lookupUnpaywall, unpaywallEmail } from "./unpaywall";
import { candidateRawText, candidateSource, excludeUsed, recentDays, type Candidate, type FindCategory } from "./sources";

/**
 * 한 분야의 오늘 논문 1건: 찾기 → 고르기 → 카드 만들기. DB 는 건드리지 않는다(저장은 호출자).
 * 던지지 않고 결과/실패 이유를 돌려준다.
 */
export type FindPaperResult =
  | {
      ok: true;
      candidate: Candidate;
      choice: ChooseResult;
      card: PaperCardContent;
      raw: string;
      /** 무료 원문 본문까지 읽고 요약했나 */
      fullText: boolean;
      design: Pick<DesignResult, "mode" | "providerInfo" | "warnings">;
      /** 검색된 후보 수 (이미 쓴 논문 뺀 뒤) */
      pool: { vet: number; human: number };
    }
  | { ok: false; reason: "no-candidates" | "search-failed" | "card-failed"; /** card-failed 일 때: 후보마다 카드가 버려진 이유 코드 (예: "unverified-number") — 활동 로그에 남긴다 */ detail?: string[]; /** card-failed 일 때: 카드를 못 만든 논문의 DOI — 같은 분야를 다시 찾을 때 skip 으로 넘기면 다른 후보를 본다 */ tried?: string[] };

export type FindPaperDeps = {
  provider: "rule" | "anthropic";
  client?: AiMessagesClient;
  fetchImpl?: FetchLike;
  /** Unpaywall 에 보낼 이메일. 없으면 환경변수 UNPAYWALL_EMAIL, 그것도 없으면 Unpaywall 을 쓰지 않는다 (null = 끔) */
  unpaywallEmail?: string | null;
};

export async function findPaper(
  category: FindCategory,
  ctx: { today: string; used: { dois: string[]; titles: string[] }; skip?: string[]; /** 지금까지의 추천·비추천·반려 사유 글 — AI 가 고를 때 참고한다 */ feedback?: string | null },
  deps: FindPaperDeps
): Promise<FindPaperResult> {
  const range = { from: addDays(ctx.today, -recentDays(category)), to: ctx.today };
  const email = deps.unpaywallEmail === undefined ? unpaywallEmail() : deps.unpaywallEmail;
  let vet: Candidate[];
  let human: Candidate[];
  try {
    // 차례로 (PubMed 는 초당 3번까지)
    // 이미 쓴 논문(뺀 것 포함)을 빼고도 고를 것이 넉넉히 남게 깊이 받는다
    vet = await searchCandidates(category, "vet", range, { max: VET_SEARCH_MAX, fetchImpl: deps.fetchImpl });
    human = await searchCandidates(category, "human", range, { max: 8, fetchImpl: deps.fetchImpl });
  } catch (e) {
    console.error("[briefing-finder] 검색 실패:", e instanceof FinderSearchError ? e.status : "unknown");
    return { ok: false, reason: "search-failed" };
  }
  const used = { dois: [...ctx.used.dois, ...(ctx.skip ?? [])], titles: ctx.used.titles };
  vet = excludeUsed(vet, used).slice(0, VET_POOL_MAX);
  human = excludeUsed(human, used).slice(0, 5);
  const pool = [...vet, ...human];
  if (pool.length === 0) return { ok: false, reason: "no-candidates" };

  const useAi = deps.provider === "anthropic";
  let choice = await chooseCandidate(category, pool, { useAi, client: deps.client, feedback: ctx.feedback });
  if (!choice) return { ok: false, reason: "no-candidates" };
  // AI 를 쓰는데 카드가 실패하면(초록에 없는 숫자 등) 영어 문장 카드를 남기지 않고 다른 후보로 (최대 3건).
  // 다음 후보도 남은 목록에서 AI 가 다시 고른다 — 차례대로 집으면 증례·실험 논문만 싣는 조건(choose.ts)이 빠진다
  let left = pool;
  /** 후보마다 카드가 버려진 이유 코드 */
  const whyFailed: string[] = [];
  const tried: string[] = [];
  const maxTries = useAi ? MAX_TRIES : 1;
  for (let i = 0; i < maxTries; i++) {
    const c = choice.candidate;
    // 무료 원문이 있으면 본문 발췌까지 넣는다 (못 받으면 초록만):
    // PubMed 의 PMC 번호 → 없으면 Unpaywall 이 아는 PMC 번호 → 그것도 없으면 Unpaywall 이 알려 준 PDF
    const oa = !c.pmcid && c.doi && email ? await lookupUnpaywall(c.doi, email, { fetchImpl: deps.fetchImpl }) : null;
    const pmcid = c.pmcid ?? oa?.pmcid ?? null;
    const pmc = pmcid ? await fetchPmc(pmcid, { fetchImpl: deps.fetchImpl }) : null;
    const pdfText = !pmc?.body && oa?.pdfUrl && !deps.fetchImpl ? await fetchPdfText(oa.pdfUrl, { email }) : null;
    const fullText = pmc?.body ?? pdfText;
    const raw = candidateRawText(c, fullText);
    const design = await designCard(raw, { category, doi: c.doi, sourceUrl: c.url }, { provider: deps.provider, client: deps.client, kind: "abstract" });
    // 해설의 저자는 데이터베이스 값: 무료 원문의 교신저자 → PubMed 의 교신저자/제1저자
    const detail = design.card.detail ? { ...design.card.detail, author: pmc?.corresp ?? c.contact } : null;
    // 출처는 데이터베이스 값으로, 분야는 찾은 분야로 고정한다
    const parsed = useAi && design.mode !== "ai" ? null : parseCard({ ...design.card, category, detail, source: candidateSource(c, design.card.source.studyType, !!fullText) });
    if (parsed?.ok) {
      return {
        ok: true,
        candidate: c,
        choice,
        card: parsed.card,
        raw,
        fullText: !!fullText,
        design: { mode: design.mode, providerInfo: design.providerInfo, warnings: design.warnings },
        pool: { vet: vet.length, human: human.length },
      };
    }
    whyFailed.push(design.mode === "ai" ? "invalid-card" : (design.providerInfo.note ?? "ai-off").replace(/^ai-failed:/, ""));
    if (c.doi) tried.push(c.doi);
    left = left.filter((p) => p !== c);
    if (i + 1 >= maxTries) break;
    const next = await chooseCandidate(category, left, { useAi, client: deps.client, feedback: ctx.feedback });
    if (!next) break;
    choice = next;
  }
  return { ok: false, reason: "card-failed", detail: whyFailed, tried };
}

/**
 * PubMed 에서 받는 수의학 논문 수 · AI 에게 보여 주는 후보 수.
 * 예전에는 20건을 받아 12건을 보여 줬다 — 뺀 논문이 쌓이면서 응급은 2~3건만 남아 1마리 증례가 계속 들어오다가
 * 아예 못 찾았다(2026-12-23). 80건을 받으면 응급 39건(120일), 다른 분야는 57건 넘게 남는다.
 */
const VET_SEARCH_MAX = 80;
const VET_POOL_MAX = 30;

/** AI 카드가 실패할 때 시도할 후보 수 (분야 하나에 길어야 1~2분) */
const MAX_TRIES = 3;
