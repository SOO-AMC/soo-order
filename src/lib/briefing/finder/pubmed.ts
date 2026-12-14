import type { DetailAuthor } from "../schema";
import { buildQuery, parsePmcBody, parsePmcCorresp, parsePubmedXml, type Candidate, type FindCategory } from "./sources";

/**
 * PubMed 검색 (서버 전용). NCBI E-utilities — 무료·키 없음(초당 3번까지).
 * 보내는 것은 검색식과 날짜뿐이다. 사용자·병원 정보는 보내지 않는다.
 * https://www.ncbi.nlm.nih.gov/books/NBK25499/
 */
const EUTILS = "https://eutils.ncbi.nlm.nih.gov/entrez/eutils/";
const TOOL = "briefing-finder";

export type FetchLike = (url: string, init?: { signal?: AbortSignal }) => Promise<{ ok: boolean; status: number; text(): Promise<string> }>;

export class FinderSearchError extends Error {
  constructor(readonly status: string) {
    super(`pubmed: ${status}`);
    this.name = "FinderSearchError";
  }
}

const ymd = (d: string) => d.replace(/-/g, "/");

async function get(doFetch: FetchLike, url: string): Promise<string> {
  // 초당 횟수 제한(429)·일시 오류는 쉬었다 다시 (1.5초, 3초)
  for (let attempt = 0; attempt < 3; attempt++) {
    let res: Awaited<ReturnType<FetchLike>>;
    try {
      res = await doFetch(url, { signal: AbortSignal.timeout(20_000) });
    } catch {
      if (attempt < 2) continue;
      throw new FinderSearchError("network");
    }
    if (res.ok) return res.text();
    if (attempt < 2 && (res.status === 429 || res.status >= 500)) {
      await new Promise((r) => setTimeout(r, 1500 * (attempt + 1)));
      continue;
    }
    throw new FinderSearchError(String(res.status));
  }
  throw new FinderSearchError("network");
}

/**
 * 한 분야·한 종류(수의학/사람 의학)의 최근 논문 후보. PubMed 에 최근에 올라온 순(기본 정렬).
 * 발행일 순(sort=pub_date)으로 받지 말 것(2026-12-14): 호 날짜가 미래로 찍히는 저널(Vet J·J Vet Cardiol 의 "2027 Jan" 호)이 앞을 차지하고
 * 발행일에 연도만 적는 저널은 뒤로 밀린다 — 내과 대표 저널 J Vet Intern Med 가 60일 145건 중 45건인데 49번째부터 나와, 앞 15건만 보는 후보에 한 번도 못 들었다.
 */
export async function searchCandidates(
  category: FindCategory,
  kind: "vet" | "human",
  range: { from: string; to: string },
  opts: { max?: number; fetchImpl?: FetchLike } = {}
): Promise<Candidate[]> {
  const doFetch: FetchLike = opts.fetchImpl ?? ((url, init) => fetch(url, { ...init, cache: "no-store" }));
  const search = new URLSearchParams({
    db: "pubmed",
    term: buildQuery(category, kind),
    retmode: "json",
    retmax: String(opts.max ?? 15),
    datetype: "edat",
    mindate: ymd(range.from),
    maxdate: ymd(range.to),
    tool: TOOL,
  });
  let ids: string[];
  try {
    const json = JSON.parse(await get(doFetch, `${EUTILS}esearch.fcgi?${search}`)) as { esearchresult?: { idlist?: unknown } };
    const list = json.esearchresult?.idlist;
    ids = Array.isArray(list) ? list.filter((v): v is string => typeof v === "string" && /^\d+$/.test(v)) : [];
  } catch (e) {
    if (e instanceof FinderSearchError) throw e;
    throw new FinderSearchError("bad-response");
  }
  if (ids.length === 0) return [];
  const fetchParams = new URLSearchParams({ db: "pubmed", id: ids.join(","), retmode: "xml", tool: TOOL });
  const xml = await get(doFetch, `${EUTILS}efetch.fcgi?${fetchParams}`);
  return parsePubmedXml(xml, kind, ids);
}

/**
 * 무료 원문(PubMed Central): 본문 발췌 + 교신저자. 못 받으면 둘 다 null — 그때는 초록만으로 요약한다.
 * (출판사가 본문 XML 을 막은 논문은 본문만 null 이고 교신저자는 나올 수 있다)
 */
export async function fetchPmc(pmcid: string, opts: { fetchImpl?: FetchLike } = {}): Promise<{ body: string | null; corresp: DetailAuthor | null }> {
  const none = { body: null, corresp: null };
  const id = pmcid.replace(/^PMC/i, "");
  if (!/^\d+$/.test(id)) return none;
  const doFetch: FetchLike = opts.fetchImpl ?? ((url, init) => fetch(url, { ...init, cache: "no-store" }));
  try {
    const xml = await get(doFetch, `${EUTILS}efetch.fcgi?${new URLSearchParams({ db: "pmc", id, retmode: "xml", tool: TOOL })}`);
    return { body: parsePmcBody(xml), corresp: parsePmcCorresp(xml) };
  } catch {
    return none;
  }
}
