/**
 * 약품 설명 (성분 · 분류 · 제형 · 한 줄 설명) — 규칙과 순수 함수.
 *
 * 설명은 `product_info` 표에 품목 한 개당 한 줄로 둔다(supabase/migrate-product-info.sql).
 * AI 가 초안을 쓰고(확신이 낮으면 웹 검색), 관리자가 확인한다. 확인 전 설명도 쓰되 "확인 전"이라고 알린다.
 * 서버·화면 양쪽에서 부르므로 "use client"/"use server" 파일에 두지 않는다.
 */

/** 제형 — AI·사람 모두 이 목록에서만 고른다 ("물어보기"가 제형으로 찾을 때 글자가 흔들리지 않게) */
export const FORMS = [
  "정제",
  "캡슐",
  "산제·과립",
  "경구 액제",
  "주사제",
  "수액",
  "점안액",
  "안연고",
  "점이제",
  "연고·크림·겔",
  "외용액·스프레이",
  "패치",
  "흡입제",
  "좌제",
  "소모품·기구",
  "기타",
  "알 수 없음",
] as const;
export type ProductForm = (typeof FORMS)[number];

/** 분류(무엇에 쓰는가) — 이 목록에서만 고른다 */
export const CATEGORIES = [
  "항생제",
  "항진균제",
  "항바이러스제",
  "구충·기생충",
  "소염·진통제",
  "스테로이드",
  "면역·알레르기",
  "마취·진정",
  "항암제",
  "심혈관",
  "이뇨제",
  "호흡기",
  "소화기",
  "간·담도",
  "신장·비뇨기",
  "내분비·호르몬",
  "신경·항경련",
  "안과",
  "귀·피부",
  "수액·전해질",
  "영양·비타민",
  "혈액·응고",
  "백신",
  "응급·해독",
  "소독·세정",
  "진단·검사",
  "소모품",
  "수술 기구·임플란트",
  "사료·보조제",
  "기타",
  "알 수 없음",
] as const;
export type ProductCategory = (typeof CATEGORIES)[number];

export const UNKNOWN = "알 수 없음";

export const INFO_LIMITS = { ingredient: 120, summary: 160, urls: 3 } as const;

export type InfoSource = "ai" | "web" | "manual";
export type InfoStatus = "draft" | "confirmed";
export type SearchState = "none" | "needed" | "done" | "failed";

/** 설명 네 칸 */
export interface InfoFields {
  ingredient: string;
  category: string;
  form: string;
  summary: string;
}

export interface ProductInfo extends InfoFields {
  id: string;
  confidence: "high" | "low";
  source: InfoSource;
  sourceUrls: string[];
  searchState: SearchState;
  status: InfoStatus;
  updatedAt: string;
}

/** 설명을 달 품목: 표준 품목, 또는 표준 품목에 아직 연결하지 않은 업체 가격표 품목 */
export interface ProductTarget {
  /** "u:<표준 품목 id>" 또는 "v:<업체 품목 id>" */
  key: string;
  kind: "standard" | "vendor";
  id: string;
  name: string;
  /** 업체 품목이면 그 업체 이름 */
  vendor: string | null;
}

export interface CatalogPrice {
  vendor: string;
  won: number;
}

export interface CatalogEntry extends ProductTarget {
  info: ProductInfo | null;
  /** 지금 가격표의 업체별 단가(할인후, 싼 순). 0원·빈 값은 뺀다 */
  prices: CatalogPrice[];
}

export const targetKey = (kind: "standard" | "vendor", id: string) => `${kind === "standard" ? "u" : "v"}:${id}`;

export function parseTargetKey(key: unknown): { kind: "standard" | "vendor"; id: string } | null {
  if (typeof key !== "string") return null;
  const m = key.match(/^([uv]):([0-9a-f-]{36})$/i);
  return m ? { kind: m[1] === "u" ? "standard" : "vendor", id: m[2] } : null;
}

const oneLine = (v: unknown, max: number): string =>
  typeof v === "string"
    ? v
        .replace(/[\u0000-\u001f\u007f]+/g, " ")
        .replace(/\s+/g, " ")
        .trim()
        .slice(0, max)
    : "";

const pick = <T extends string>(list: readonly T[], v: unknown): T | null => {
  const s = oneLine(v, 40);
  return (list as readonly string[]).includes(s) ? (s as T) : null;
};

export const isForm = (v: unknown): v is ProductForm => pick(FORMS, v) !== null;
export const isCategory = (v: unknown): v is ProductCategory => pick(CATEGORIES, v) !== null;

/**
 * 설명 네 칸을 저장할 수 있는 모양으로 다듬는다.
 * 분류·제형이 목록에 없는 값이면 "알 수 없음"으로 둔다(AI 가 지어낸 분류가 그대로 저장되지 않게).
 */
export function cleanInfoFields(raw: Partial<Record<keyof InfoFields, unknown>>): InfoFields {
  return {
    ingredient: oneLine(raw.ingredient, INFO_LIMITS.ingredient),
    category: pick(CATEGORIES, raw.category) ?? UNKNOWN,
    form: pick(FORMS, raw.form) ?? UNKNOWN,
    summary: oneLine(raw.summary, INFO_LIMITS.summary),
  };
}

/** 참고 주소: http(s) 만, 최대 3개. allowed 를 주면 그 안에 있는 주소만 남긴다(AI 가 지어낸 주소를 버린다) */
export function cleanUrls(raw: unknown, allowed?: Iterable<string>): string[] {
  if (!Array.isArray(raw)) return [];
  const ok = allowed ? new Set([...allowed].map(urlKey)) : null;
  const out: string[] = [];
  for (const u of raw) {
    if (typeof u !== "string" || u.length > 500) continue;
    let parsed: URL;
    try {
      parsed = new URL(u.trim());
    } catch {
      continue;
    }
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") continue;
    if (ok && !ok.has(urlKey(parsed.href))) continue;
    if (!out.includes(parsed.href)) out.push(parsed.href);
    if (out.length >= INFO_LIMITS.urls) break;
  }
  return out;
}

/** 주소 비교용: 끝의 / 와 #… 를 뺀다 */
function urlKey(u: string): string {
  return u.trim().replace(/#.*$/, "").replace(/\/+$/, "").toLowerCase();
}

/** 설명이 사실상 비어 있는가 (무엇인지 모르는 품목) */
export function isBlankInfo(f: InfoFields): boolean {
  return !f.ingredient && !f.summary && f.category === UNKNOWN && f.form === UNKNOWN;
}

/** 사람이 봐야 하는 설명: 아직 확인 전인데 AI 가 확신하지 못했거나 무엇인지 모르는 것 */
export function needsReview(info: ProductInfo): boolean {
  return info.status !== "confirmed" && (info.confidence === "low" || info.category === UNKNOWN || info.form === UNKNOWN);
}

// ── AI 초안 ─────────────────────────────────────────────

export interface AiDraft extends InfoFields {
  /** 이 품목이 무엇인지 확신하는가 */
  sure: boolean;
  /** 웹 검색으로 확인할 가치가 있는가 (약으로 보이는데 확신이 없을 때만) */
  search: boolean;
}

/**
 * AI 가 돌려준 초안 묶음을 번호(i)로 품목에 맞춘다. 번호가 없거나 범위를 벗어난 줄, 두 번 나온 번호는 버린다.
 * 확신하면 검색하지 않는다. 약이 아닌 것(소모품·기구)도 검색하지 않는다.
 */
export function parseAiDrafts(json: unknown, count: number): Map<number, AiDraft> {
  const out = new Map<number, AiDraft>();
  const items = (json as { items?: unknown } | null)?.items;
  if (!Array.isArray(items)) return out;
  for (const raw of items) {
    if (!raw || typeof raw !== "object") continue;
    const r = raw as Record<string, unknown>;
    const i = r.i;
    if (typeof i !== "number" || !Number.isInteger(i) || i < 0 || i >= count || out.has(i)) continue;
    const fields = cleanInfoFields(r);
    const sure = r.sure === true && !isBlankInfo(fields);
    const supply = fields.category === "소모품" || fields.category === "수술 기구·임플란트" || fields.form === "소모품·기구";
    out.set(i, { ...fields, sure, search: !sure && !supply && r.search === true });
  }
  return out;
}

// ── 찾기 ("물어보기"와 관리 화면이 같이 쓴다) ─────────────

/** 비교용: 소문자 + 공백 제거 */
export const foldText = (s: string): string => s.toLowerCase().replace(/\s+/g, "");

function haystack(e: CatalogEntry): string {
  const i = e.info;
  return foldText([e.name, i?.ingredient ?? "", i?.category ?? "", i?.form ?? "", i?.summary ?? ""].join("|"));
}

export interface CatalogQuery {
  /** 하나라도 들어 있으면 맞는 것으로 본다 (이름·성분·분류·제형·설명에서 찾는다) */
  keywords?: string[];
  forms?: string[];
  categories?: string[];
}

/**
 * 품목 찾기. 조건끼리는 "그리고"(낱말 조건 ∧ 제형 ∧ 분류), 한 조건 안의 값끼리는 "또는".
 * 조건이 하나도 없으면 빈 목록.
 */
export function searchCatalog(entries: CatalogEntry[], q: CatalogQuery): CatalogEntry[] {
  const words = (q.keywords ?? []).map(foldText).filter((w) => w.length >= 1);
  const forms = (q.forms ?? []).filter(isForm);
  const cats = (q.categories ?? []).filter(isCategory);
  if (words.length === 0 && forms.length === 0 && cats.length === 0) return [];
  return entries
    .filter((e) => {
      if (forms.length > 0 && !(e.info && (forms as string[]).includes(e.info.form))) return false;
      if (cats.length > 0 && !(e.info && (cats as string[]).includes(e.info.category))) return false;
      if (words.length > 0) {
        const hay = haystack(e);
        if (!words.some((w) => hay.includes(w))) return false;
      }
      return true;
    })
    .sort((a, b) => a.name.localeCompare(b.name, "ko"));
}

/** 가장 싼 값 */
export const lowestPrice = (e: CatalogEntry): CatalogPrice | null => e.prices[0] ?? null;

export interface CatalogCounts {
  total: number;
  /** 설명이 있는 품목 */
  filled: number;
  confirmed: number;
  /** 확인 전 */
  draft: number;
  /** 확인 전 중에 꼭 봐야 하는 것 */
  review: number;
  /** 아직 설명이 없는 품목 */
  empty: number;
  /** 웹 검색을 기다리는 것 */
  searchNeeded: number;
}

export function countCatalog(entries: CatalogEntry[]): CatalogCounts {
  const c: CatalogCounts = { total: entries.length, filled: 0, confirmed: 0, draft: 0, review: 0, empty: 0, searchNeeded: 0 };
  for (const e of entries) {
    if (!e.info) {
      c.empty += 1;
      continue;
    }
    c.filled += 1;
    if (e.info.status === "confirmed") c.confirmed += 1;
    else c.draft += 1;
    if (needsReview(e.info)) c.review += 1;
    if (e.info.searchState === "needed" && e.info.status !== "confirmed") c.searchNeeded += 1;
  }
  return c;
}
