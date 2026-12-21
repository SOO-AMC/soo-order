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
  "품목 아님",
  "알 수 없음",
] as const;
export type ProductCategory = (typeof CATEGORIES)[number];

/**
 * 둘러보기 화면에서 분류를 묶어 보여 주는 무리 (화면용 — 저장하는 값이 아니다).
 * "품목 아님"을 뺀 모든 분류가 꼭 한 무리에 든다 (테스트가 확인한다 — 분류를 더하면 여기에도 넣을 것).
 * 순서는 화면이 세로 단(2~4단)으로 흘릴 때 단 높이가 고르게 나오도록 잡았다.
 */
export const CATEGORY_GROUPS: readonly { title: string; categories: readonly ProductCategory[] }[] = [
  { title: "감염·예방", categories: ["항생제", "항진균제", "항바이러스제", "구충·기생충", "백신"] },
  { title: "마취·응급", categories: ["마취·진정", "응급·해독"] },
  { title: "염증·통증·면역", categories: ["소염·진통제", "스테로이드", "면역·알레르기", "항암제"] },
  { title: "수액·영양", categories: ["수액·전해질", "영양·비타민", "혈액·응고", "사료·보조제"] },
  { title: "장기별", categories: ["심혈관", "이뇨제", "호흡기", "소화기", "간·담도", "신장·비뇨기", "내분비·호르몬", "신경·항경련", "안과", "귀·피부"] },
  { title: "소모품·기구", categories: ["소모품", "수술 기구·임플란트", "진단·검사", "소독·세정"] },
  { title: "그 밖", categories: ["기타", "알 수 없음"] },
];

export const UNKNOWN = "알 수 없음";
/** 물건이 아닌 줄 (마일리지·할인·배송비·적립금). 명세서에서 품목처럼 들어온 것 — 목록·둘러보기·물어보기에서 뺀다 */
export const NOT_PRODUCT = "품목 아님";

/** 이름만 보고 물건이 아닌 줄 같은지 (권하는 용도 — 표시는 사람이 누른다). "사이토포인트" 같은 약 이름은 걸리지 않는다 */
export function looksLikeNonProduct(name: string): boolean {
  return /마일리지|적립금|배송비|택배비|운임|할인|에누리|포인트\s*결제|수수료/.test(name ?? "");
}

/** 약이 아닌 물건의 분류 */
const SUPPLY_CATEGORIES: readonly string[] = ["소모품", "수술 기구·임플란트", "진단·검사"];
const SUPPLY_FORM = "소모품·기구";

/** 품목의 큰 구분 — 약 / 소모품·기구 / 품목 아님 / 모름(설명이 없거나 무엇인지 모름) */
export type ProductKind = "drug" | "supply" | "none" | "unknown";
export const KIND_LABEL: Record<ProductKind, string> = { drug: "약", supply: "소모품·기구", none: "품목 아님", unknown: "구분 모름" };

export function productKind(info: Pick<InfoFields, "category" | "form"> | null | undefined): ProductKind {
  if (!info) return "unknown";
  if (info.category === NOT_PRODUCT) return "none";
  if (info.form === SUPPLY_FORM) return "supply";
  // 진단·검사에 쓰는 주사제·정제(예: 자극 시험용 주사)는 약이다 — 제형이 약 제형이면 약으로 본다
  const doseForm = !!info.form && info.form !== UNKNOWN && info.form !== "기타";
  if (info.category === "진단·검사" && doseForm) return "drug";
  if (SUPPLY_CATEGORIES.includes(info.category)) return "supply";
  if ((!info.category || info.category === UNKNOWN) && (!info.form || info.form === UNKNOWN)) return "unknown";
  return "drug";
}

/** 성분은 DB 가 받는 200자까지 (예전에는 120자에서 잘라 복합제의 뒤쪽 성분이 잘렸다 — CUT_LENGTHS 참고) */
export const INFO_LIMITS = { ingredient: 200, summary: 160, urls: 3 } as const;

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
 * 성분 글자를 저장 길이 안에 맞춘다. 성분이 많은 복합제는 "한글(영문)"을 다 적으면 길이를 넘는다 —
 * 그대로 자르면 뒤쪽 성분이 끊기므로, 넘칠 때는 괄호 속 영문 이름을 빼고 한글 이름만 남긴다.
 * 그래도 넘치면(드물다) 길이에서 자른다 — 잘린 줄은 ingredientKeys 가 알아본다.
 */
export function fitIngredient(text: string, limit: number = INFO_LIMITS.ingredient): string {
  if (text.length <= limit) return text;
  const parts = text
    .split(/\s*\+\s*/)
    .map((p) => p.trim())
    .filter(Boolean);
  if (parts.length >= 2) {
    // 한글 이름이 있는 성분만 괄호 속 영문을 뺀다 (영문만 적힌 성분은 그대로 둔다)
    const short = parts
      .map((p) => {
        const bare = p.replace(/\s*\([^()]*[A-Za-z][^()]*\)/g, "").trim();
        return /[가-힣]/.test(bare) ? bare : p;
      })
      .join(" + ");
    if (short.length <= limit) return short;
    return short.slice(0, limit);
  }
  return text.slice(0, limit);
}

/**
 * 설명 네 칸을 저장할 수 있는 모양으로 다듬는다.
 * 분류·제형이 목록에 없는 값이면 "알 수 없음"으로 둔다(AI 가 지어낸 분류가 그대로 저장되지 않게).
 */
export function cleanInfoFields(raw: Partial<Record<keyof InfoFields, unknown>>): InfoFields {
  return {
    ingredient: fitIngredient(oneLine(raw.ingredient, 2000)),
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
    // 소모품·기구와 물건이 아닌 줄(마일리지·할인)은 웹에서 찾지 않는다
    const supply = fields.category === "소모품" || fields.category === "수술 기구·임플란트" || fields.form === "소모품·기구" || fields.category === NOT_PRODUCT;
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
  // 물건이 아닌 줄(마일리지·할인)은 그 분류를 콕 집어 찾을 때만 나온다
  const wantNonProduct = (cats as string[]).includes(NOT_PRODUCT);
  return entries
    .filter((e) => {
      if (!wantNonProduct && e.info?.category === NOT_PRODUCT) return false;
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

// ── 같은 성분 찾기 ─────────────────────────────────────

/** 성분 이름 끝에 붙는 염·수화물 표시 (같은 성분으로 본다: cefovecin sodium = cefovecin) */
const SALT_WORDS = new Set([
  "sodium", "disodium", "potassium", "calcium", "hydrochloride", "dihydrochloride", "hcl", "sulfate", "sulphate", "phosphate", "acetate", "maleate",
  "tartrate", "bitartrate", "citrate", "besylate", "besilate", "mesylate", "succinate", "fumarate", "bromide", "hydrobromide", "chloride", "nitrate",
  "hydrate", "monohydrate", "dihydrate", "trihydrate", "tetrahydrate", "pentahydrate", "hexahydrate", "heptahydrate", "hemihydrate", "anhydrous",
]);
/** 이 낱말로 시작하는 두 낱말 성분은 뒤를 떼지 않는다 (sodium chloride 를 sodium 으로 줄이면 다른 약과 섞인다) */
const CATION_WORDS = new Set(["sodium", "potassium", "calcium", "magnesium", "zinc", "ammonium", "aluminum", "aluminium", "ferrous", "ferric", "silver", "lithium"]);
const KO_SALTS = /(나트륨|칼륨|칼슘|염산염|황산염|인산염|수화물|일수화물|이수화물|말레산염|타르타르산염|아세트산염|시트르산염|숙신산염|푸마르산염|메실산염|베실산염|브롬화물)+$/;
const KO_HYDRATE = /[일이삼사오육칠반]?수화물$/;
/** 떼고 남은 글이 이렇게 끝나면 떼지 않는다 — "염화나트륨"·"탄산수소나트륨"·"글루콘산칼슘"은 금속 이름까지가 성분이다 */
const KO_ANION_END = /(화|산|수소|산염)$/;

export interface IngredientKeys {
  /** 영문 성분 열쇠 (성분이 여럿이면 가나다순으로 + 로 이음). 없으면 빈 문자열 */
  en: string;
  /** 한글 성분 열쇠 */
  ko: string;
  /**
   * 성분 글자가 길이 제한에서 잘린 복합제일 때만 있다: 온전한 성분들(list)과 잘린 마지막 조각(tail).
   * 이때 en·ko 는 온전한 성분만 잇고 끝에 "+…" 를 붙인다 (정렬용 — 비교는 sameIngredient 가 list·tail 로 한다).
   */
  cut?: { list: string[]; tail: string };
}

/** 저장할 때 성분을 자르던 길이 (예전 120자, 지금 200자). 글자 수가 딱 이 길이면 잘린 것으로 본다 */
const CUT_LENGTHS = [120, INFO_LIMITS.ingredient];
const CUT_MARK = "+…";

function latinKey(part: string): string {
  // 괄호 안의 영문 이름을 쓴다. 없으면 한글이 없는 글 전체
  const inParens = [...part.matchAll(/\(([^()]*[A-Za-z][^()]*)\)/g)].map((m) => m[1]);
  const raw = inParens.length > 0 ? inParens[inParens.length - 1] : /[가-힣]/.test(part) ? "" : part;
  const words = raw
    .toLowerCase()
    .replace(/[^a-z0-9\s-]/g, " ")
    .split(/[\s-]+/)
    .filter(Boolean);
  while (words.length > 1 && SALT_WORDS.has(words[words.length - 1]) && !(words.length === 2 && CATION_WORDS.has(words[0]))) words.pop();
  const key = words.join(" ");
  // "VLP" 같은 짧은 약어는 열쇠로 쓰지 않는다 (엉뚱한 품목과 같아진다)
  return key.replace(/\s/g, "").length >= 4 ? key : "";
}

function koreanKey(part: string): string {
  const text = part.replace(/\([^()]*\)/g, "").replace(/[^가-힣0-9A-Za-z]/g, "");
  if (!/[가-힣]/.test(text)) return "";
  // 수화물 표시는 언제나 뗀다 ("염화칼슘수화물" = "염화칼슘"). 염 이름은 떼고 남는 글이 성분일 때만 뗀다
  const hydrateless = text.replace(KO_HYDRATE, "");
  const base = hydrateless.length >= 3 ? hydrateless : text;
  const stripped = base.replace(KO_SALTS, "");
  return (stripped.length >= 3 && !KO_ANION_END.test(stripped) ? stripped : base).toLowerCase();
}

/** 성분 글자 → 비교용 열쇠. "세포베신 나트륨(cefovecin sodium)" → en "cefovecin", ko "세포베신" */
export function ingredientKeys(ingredient: string): IngredientKeys {
  const text = ingredient ?? "";
  const parts = text
    .split(/\s*\+\s*/)
    .map((p) => p.trim())
    .filter(Boolean);
  // 잘린 복합제: 마지막 조각은 믿을 수 없으니 온전한 성분과 따로 둔다
  const last = parts[parts.length - 1] ?? "";
  const wasCut = parts.length >= 2 && (CUT_LENGTHS.includes(text.length) || (last.match(/\(/g)?.length ?? 0) > (last.match(/\)/g)?.length ?? 0));
  if (wasCut) {
    const whole = parts.slice(0, -1);
    const list = [...new Set(whole.map(koreanKey))];
    // 잘린 조각은 괄호 앞의 한글 이름만 쓴다 ("니코틴산아미드(nicotina" → "니코틴산아미드")
    const tail = last.split("(")[0].replace(/[^가-힣0-9A-Za-z]/g, "").toLowerCase();
    if (list.every(Boolean) && /[가-힣]/.test(tail)) {
      const enWhole = whole.map(latinKey);
      return {
        en: enWhole.every(Boolean) ? [...new Set(enWhole)].sort().join("+") + CUT_MARK : "",
        ko: [...list].sort().join("+") + CUT_MARK,
        cut: { list, tail },
      };
    }
  }
  const en = parts.map(latinKey);
  const ko = parts.map(koreanKey);
  return {
    en: en.length > 0 && en.every(Boolean) ? [...new Set(en)].sort().join("+") : "",
    ko: ko.length > 0 && ko.every(Boolean) ? [...new Set(ko)].sort().join("+") : "",
  };
}

/** 앞부분이 같은가 (잘린 글자 비교용. 너무 짧은 글자는 우연히 겹치므로 3자부터) */
const startsAlike = (x: string, y: string) => x.length >= 3 && y.length >= 3 && (x.startsWith(y) || y.startsWith(x));

/**
 * 잘린 복합제끼리, 또는 잘린 것과 온전한 것의 비교. 한쪽의 온전한 성분이 모두 다른 쪽에 있고(다른 쪽의 잘린 조각과 앞부분이 같아도 된다),
 * 잘린 조각도 다른 쪽의 성분이나 잘린 조각과 앞부분이 같아야 한다. 성분 순서가 달라 서로 다른 곳에서 잘린 것도 알아본다.
 */
function sameCut(a: IngredientKeys, b: IngredientKeys): boolean {
  const side = (k: IngredientKeys) => k.cut ?? { list: k.ko ? k.ko.split("+") : [], tail: "" };
  const [x, y] = [side(a), side(b)];
  if (x.list.length === 0 || y.list.length === 0) return false;
  const covered = (comp: string, o: { list: string[]; tail: string }) => o.list.includes(comp) || (!!o.tail && startsAlike(comp, o.tail));
  const tailOk = (t: string, o: { list: string[]; tail: string }) => !t || (!!o.tail && startsAlike(t, o.tail)) || o.list.some((c) => startsAlike(c, t));
  return x.list.every((c) => covered(c, y)) && y.list.every((c) => covered(c, x)) && tailOk(x.tail, y) && tailOk(y.tail, x);
}

/** 두 품목의 성분이 같은가 — 영문 열쇠가 같거나 한글 열쇠가 같으면 같다. 복합제는 성분 구성이 모두 같아야 한다 */
export function sameIngredient(a: IngredientKeys, b: IngredientKeys): boolean {
  if (a.cut || b.cut) return sameCut(a, b);
  return (!!a.en && a.en === b.en) || (!!a.ko && a.ko === b.ko);
}

// ── 분류로 둘러보기 ────────────────────────────────────

/** 목록 한 줄 (약품 한눈에 보기의 분류 둘러보기 · 같은 성분 다른 제품) */
export interface BrowseItem {
  key: string;
  kind: "standard" | "vendor";
  id: string;
  name: string;
  category: string;
  form: string;
  ingredient: string;
  summary: string;
  /** 관리자가 확인한 설명인가 */
  verified: boolean;
  /** 확인 전인데 AI 가 확신하지 못한 설명 */
  review: boolean;
  /** 가장 싼 값 (가격표 기준, 할인후) */
  low: CatalogPrice | null;
  /** 가격이 있는 업체 수 */
  vendorCount: number;
}

export function toBrowseItem(e: CatalogEntry & { info: ProductInfo }): BrowseItem {
  return {
    key: e.key,
    kind: e.kind,
    id: e.id,
    name: e.name,
    category: e.info.category || UNKNOWN,
    form: e.info.form || UNKNOWN,
    ingredient: e.info.ingredient,
    summary: e.info.summary,
    verified: e.info.status === "confirmed",
    review: needsReview(e.info),
    low: e.prices[0] ?? null,
    vendorCount: new Set(e.prices.map((p) => p.vendor)).size,
  };
}

/** 이름 비교용 (띄어쓰기·대소문자 무시) */
const nameKey = (name: string) => name.toLowerCase().replace(/\s+/g, "");

/**
 * 이름이 같은 줄을 하나로 합친다. 가격 비교표 밖 품목은 업체마다 한 줄씩이라 같은 이름이 여러 번 나온다
 * (이름으로 여는 화면은 어차피 하나다). 표준 품목이 있으면 그 줄을 남기고, 가격은 가장 싼 것, 업체 수는 더한다.
 * skipName 과 이름이 같은 줄은 뺀다 (지금 보고 있는 품목 자신).
 */
export function mergeSameName(items: BrowseItem[], skipName?: string): BrowseItem[] {
  const skip = skipName ? nameKey(skipName) : null;
  const byName = new Map<string, { item: BrowseItem; vendors: Set<string>; most: number }>();
  for (const item of items) {
    const key = nameKey(item.name);
    if (key === skip) continue;
    const hit = byName.get(key);
    if (!hit) {
      byName.set(key, { item, vendors: new Set(item.low ? [item.low.vendor] : []), most: item.vendorCount });
      continue;
    }
    // 표준 품목 줄을 남긴다 (둘 다 같은 종류면 먼저 나온 줄)
    const keep = hit.item.kind !== "standard" && item.kind === "standard" ? item : hit.item;
    const lows = [hit.item.low, item.low].filter((x): x is CatalogPrice => x !== null).sort((a, b) => a.won - b.won);
    if (item.low) hit.vendors.add(item.low.vendor);
    hit.most = Math.max(hit.most, item.vendorCount);
    hit.item = { ...keep, low: lows[0] ?? null };
  }
  return [...byName.values()].map(({ item, vendors, most }) => ({ ...item, vendorCount: Math.max(most, vendors.size) }));
}

export interface BrowsePick {
  category: string | null;
  form: string | null;
}

/** 고른 분류·제형에 맞는 품목. 같은 성분끼리 붙어 나오게 성분 → 이름 순 (성분이 없는 것은 뒤) */
export function filterBrowse(items: BrowseItem[], pick: BrowsePick): BrowseItem[] {
  const sortKey = (i: BrowseItem) => {
    const k = ingredientKeys(i.ingredient);
    return k.en || k.ko;
  };
  return items
    .filter((i) => (!pick.category || i.category === pick.category) && (!pick.form || i.form === pick.form))
    .map((i) => ({ i, k: sortKey(i) }))
    .sort((a, b) => (a.k ? 0 : 1) - (b.k ? 0 : 1) || a.k.localeCompare(b.k) || a.i.name.localeCompare(b.i.name, "ko"))
    .map((x) => x.i);
}

export interface IngredientGroup {
  key: string;
  /** 무리의 성분 글자 (첫 품목 것). 성분을 모르는 품목은 빈 문자열이고 하나씩 따로 묶인다 */
  ingredient: string;
  items: BrowseItem[];
}

/** 목록(filterBrowse 순서)에서 붙어 있는 같은 성분 품목을 한 무리로 묶는다 — 화면이 성분을 줄마다 되풀이해 적지 않게 */
export function groupByIngredient(items: BrowseItem[]): IngredientGroup[] {
  const groups: IngredientGroup[] = [];
  let lastKeys: IngredientKeys | null = null;
  for (const item of items) {
    const k = item.ingredient ? ingredientKeys(item.ingredient) : null;
    const keys = k && (k.en || k.ko) ? k : null;
    const last = groups[groups.length - 1];
    if (keys && last && lastKeys && sameIngredient(lastKeys, keys)) last.items.push(item);
    else {
      groups.push({ key: item.key, ingredient: item.ingredient, items: [item] });
      lastKeys = keys;
    }
  }
  return groups;
}

/** 성분 글자를 화면에 적기 좋게 나눈다: "아목시실린(amoxicillin) + 클라불란산(clavulanic acid)" → [{ko, en}, …] */
export function ingredientParts(ingredient: string): { name: string; latin: string }[] {
  return (ingredient ?? "")
    .split(/\s*\+\s*/)
    .map((p) => p.trim())
    .filter(Boolean)
    .map((p) => {
      const m = p.match(/^(.*?)\s*\(([^()]*[A-Za-z][^()]*)\)\s*$/);
      return m && m[1] ? { name: m[1], latin: m[2] } : { name: p, latin: "" };
    });
}

/**
 * 단추에 적을 수. 분류 단추의 수는 고른 제형 안에서, 제형 단추의 수는 고른 분류 안에서 센다
 * (누르면 몇 개가 나올지 그대로 보이게). 목록 순서는 CATEGORIES·FORMS 순서.
 */
export function browseFacets(items: BrowseItem[], pick: BrowsePick): { categories: { value: string; count: number }[]; forms: { value: string; count: number }[] } {
  const count = (list: readonly string[], field: "category" | "form", other: "category" | "form", otherPick: string | null) =>
    list
      .map((value) => ({ value, count: items.filter((i) => i[field] === value && (!otherPick || i[other] === otherPick)).length }))
      .filter((x) => x.count > 0 || pick[field] === x.value);
  return { categories: count(CATEGORIES, "category", "form", pick.form), forms: count(FORMS, "form", "category", pick.category) };
}

// ── 대체품 후보 (같은 분류·제형의 다른 성분) ───────────

/** 대체품을 보여 줄 만한 품목인가 — 약이고, 분류와 제형을 둘 다 아는 것 ("기타"끼리는 서로 대신할 수 있는 사이가 아니다) */
export function canHaveAlternatives(info: Pick<InfoFields, "category" | "form">): boolean {
  return productKind(info) === "drug" && ![UNKNOWN, "기타", ""].includes(info.category) && ![UNKNOWN, "기타", ""].includes(info.form);
}

/**
 * 같은 분류·제형 품목 가운데 보여 줄 것을 고른다: 성분마다 하나씩(가장 싼 것, 가격 없는 것은 뒤), 싼 순으로 max 개.
 * 같은 성분 제품이 목록을 다 차지하지 않게 — 그건 "같은 성분 다른 제품"에 따로 나온다. 성분을 모르는 품목은 넣지 않는다.
 */
export function pickAlternatives(items: BrowseItem[], max: number): BrowseItem[] {
  const price = (i: BrowseItem) => i.low?.won ?? Infinity;
  const best = new Map<string, BrowseItem>();
  for (const item of items) {
    const k = ingredientKeys(item.ingredient);
    const key = k.en || k.ko;
    if (!key) continue;
    const hit = [...best.entries()].find(([, other]) => sameIngredient(k, ingredientKeys(other.ingredient)));
    if (!hit) best.set(key, item);
    else if (price(item) < price(hit[1])) best.set(hit[0], item);
  }
  return [...best.values()].sort((a, b) => price(a) - price(b) || a.name.localeCompare(b.name, "ko")).slice(0, max);
}
