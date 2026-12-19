import { describe, expect, it } from "vitest";
import { browseFacets, filterBrowse, ingredientKeys, mergeSameName, sameIngredient, type BrowseItem } from "../info";
import { UNKNOWN, cleanInfoFields, cleanUrls, countCatalog, needsReview, parseAiDrafts, parseTargetKey, searchCatalog, targetKey, type CatalogEntry, type ProductInfo } from "../info";
import { draftInfos, searchInfo, type InfoMessagesClient } from "../info-ai";

const info = (over: Partial<ProductInfo> = {}): ProductInfo => ({
  id: "i1",
  ingredient: "",
  category: "항생제",
  form: "안연고",
  summary: "",
  confidence: "high",
  source: "ai",
  sourceUrls: [],
  searchState: "none",
  status: "draft",
  updatedAt: "",
  ...over,
});
const entry = (name: string, i: ProductInfo | null, over: Partial<CatalogEntry> = {}): CatalogEntry => ({ key: `u:${name}`, kind: "standard", id: name, name, vendor: null, info: i, prices: [], ...over });

describe("설명 다듬기", () => {
  it("목록에 없는 분류·제형은 '알 수 없음'으로 둔다 (AI 가 지어낸 분류를 저장하지 않는다)", () => {
    const f = cleanInfoFields({ ingredient: "  오플록사신(ofloxacin)\n ", category: "눈약", form: "안연고", summary: "x" });
    expect(f).toEqual({ ingredient: "오플록사신(ofloxacin)", category: UNKNOWN, form: "안연고", summary: "x" });
  });
  it("글자가 아닌 값·너무 긴 글은 비우거나 자른다", () => {
    const f = cleanInfoFields({ ingredient: 3, summary: "가".repeat(500) });
    expect(f.ingredient).toBe("");
    expect(f.summary).toHaveLength(160);
  });
  it("참고 주소는 http(s) 만, 3개까지, 검색 결과에 있던 것만 남긴다", () => {
    const seen = ["https://nedrug.mfds.go.kr/a/", "https://b.example/x"];
    expect(cleanUrls(["https://nedrug.mfds.go.kr/a", "javascript:alert(1)", "https://made-up.example/", 5, "https://b.example/x#top"], seen)).toEqual(["https://nedrug.mfds.go.kr/a", "https://b.example/x#top"]);
    expect(cleanUrls(["https://a.example/1", "https://a.example/2", "https://a.example/3", "https://a.example/4"])).toHaveLength(3);
    expect(cleanUrls("https://a.example")).toEqual([]);
  });
  it("품목 열쇠", () => {
    const id = "123e4567-e89b-12d3-a456-426614174000";
    expect(parseTargetKey(targetKey("standard", id))).toEqual({ kind: "standard", id });
    expect(parseTargetKey(targetKey("vendor", id))).toEqual({ kind: "vendor", id });
    expect(parseTargetKey("u:1")).toBeNull();
    expect(parseTargetKey(null)).toBeNull();
  });
});

describe("AI 초안 읽기", () => {
  const row = (i: number, over: Record<string, unknown> = {}) => ({ i, ingredient: "오플록사신(ofloxacin)", category: "항생제", form: "안연고", summary: "항생제 안연고", sure: true, search: false, ...over });
  it("번호로 품목에 맞추고, 범위를 벗어나거나 두 번 나온 번호는 버린다", () => {
    const m = parseAiDrafts({ items: [row(0), row(2), row(2, { summary: "두 번째" }), row(5), row(-1), { i: "1" }] }, 3);
    expect([...m.keys()]).toEqual([0, 2]);
    expect(m.get(2)?.summary).toBe("항생제 안연고");
  });
  it("확신하면 검색하지 않는다", () => {
    expect(parseAiDrafts({ items: [row(0, { sure: true, search: true })] }, 1).get(0)).toMatchObject({ sure: true, search: false });
  });
  it("확신이 없는 약만 검색 대상이다 — 소모품·기구는 검색하지 않는다", () => {
    const m = parseAiDrafts({ items: [row(0, { sure: false, search: true }), row(1, { sure: false, search: true, category: "소모품", form: "소모품·기구", ingredient: "" })] }, 2);
    expect(m.get(0)?.search).toBe(true);
    expect(m.get(1)?.search).toBe(false);
  });
  it("아무것도 못 채웠으면 확신으로 치지 않는다", () => {
    expect(parseAiDrafts({ items: [row(0, { ingredient: "", category: "?", form: "?", summary: "", sure: true })] }, 1).get(0)?.sure).toBe(false);
  });
  it("모양이 다른 답은 빈 결과", () => {
    expect(parseAiDrafts(null, 3).size).toBe(0);
    expect(parseAiDrafts({ items: "x" }, 3).size).toBe(0);
  });
});

describe("품목 찾기", () => {
  const entries = [
    entry("퀴노비드안연고 5g", info({ ingredient: "오플록사신(ofloxacin)", summary: "세균성 결막염에 쓰는 항생제 안연고" })),
    entry("(냉장)알카인0.5%점안액 15ml", info({ category: "마취·진정", form: "점안액", ingredient: "프로파라카인(proparacaine)" })),
    entry("세파졸린주 1g", info({ category: "항생제", form: "주사제", ingredient: "세파졸린(cefazolin)" })),
    entry("듀라티얼즈안연고 3.5G", null),
    entry("인슐린주사기", info({ category: "소모품", form: "소모품·기구" })),
  ];
  const names = (q: Parameters<typeof searchCatalog>[1]) => searchCatalog(entries, q).map((e) => e.name);

  it("제형으로 찾는다 (설명이 없는 품목은 제형 조건에 걸리지 않는다)", () => {
    expect(names({ forms: ["안연고"] })).toEqual(["퀴노비드안연고 5g"]);
    expect(names({ forms: ["안연고", "점안액"] })).toEqual(["(냉장)알카인0.5%점안액 15ml", "퀴노비드안연고 5g"]);
  });
  it("낱말은 이름·성분·설명 어디에 있어도 찾는다 — 설명이 없어도 이름으로는 찾아진다", () => {
    expect(names({ keywords: ["안연고"] })).toEqual(["듀라티얼즈안연고 3.5G", "퀴노비드안연고 5g"]);
    expect(names({ keywords: ["OFLOXACIN"] })).toEqual(["퀴노비드안연고 5g"]);
    expect(names({ keywords: ["cefazolin", "프로파라카인"] })).toHaveLength(2);
  });
  it("조건끼리는 그리고", () => {
    expect(names({ categories: ["항생제"], forms: ["주사제"] })).toEqual(["세파졸린주 1g"]);
    expect(names({ categories: ["항생제"], keywords: ["안연고"] })).toEqual(["퀴노비드안연고 5g"]);
  });
  it("조건이 없거나 목록에 없는 값뿐이면 빈 목록", () => {
    expect(names({})).toEqual([]);
    expect(names({ forms: ["눈약"] })).toEqual([]);
    expect(names({ keywords: ["  "] })).toEqual([]);
  });
});

describe("세기", () => {
  it("확인 필요 = 확인 전인데 확신이 낮거나 무엇인지 모르는 것", () => {
    expect(needsReview(info({ confidence: "low" }))).toBe(true);
    expect(needsReview(info({ form: UNKNOWN }))).toBe(true);
    expect(needsReview(info())).toBe(false);
    expect(needsReview(info({ confidence: "low", status: "confirmed" }))).toBe(false);
  });
  it("묶음별 수", () => {
    const c = countCatalog([entry("a", null), entry("b", info()), entry("c", info({ status: "confirmed", searchState: "needed" })), entry("d", info({ confidence: "low", searchState: "needed" }))]);
    expect(c).toEqual({ total: 4, filled: 3, confirmed: 1, draft: 2, review: 1, empty: 1, searchNeeded: 1 });
  });
});

describe("AI 부르기 (가짜 응답)", () => {
  const usage = { input_tokens: 10, output_tokens: 5, server_tool_use: { web_search_requests: 1, web_fetch_requests: 0 } };
  const client = (responses: unknown[]): InfoMessagesClient & { calls: unknown[] } => {
    const calls: unknown[] = [];
    return {
      calls,
      create: (async (body: unknown) => {
        calls.push(body);
        return responses[Math.min(calls.length - 1, responses.length - 1)];
      }) as unknown as InfoMessagesClient["create"],
    };
  };

  it("초안: 이름에 번호를 붙여 보내고 답을 번호로 맞춘다", async () => {
    const c = client([{ stop_reason: "end_turn", usage, content: [{ type: "text", text: JSON.stringify({ items: [{ i: 1, ingredient: "세파졸린(cefazolin)", category: "항생제", form: "주사제", summary: "항생제 주사", sure: true, search: false }] }) }] }]);
    const m = await draftInfos(["(냉장)모르는약", "세파졸린주 1g"], { client: c });
    expect([...m.keys()]).toEqual([1]);
    const sent = (c.calls[0] as { messages: { content: string }[] }).messages[0].content;
    expect(sent).toContain("0\t(냉장)모르는약");
    expect(sent).toContain("1\t세파졸린주 1g");
  });
  it("초안: 읽을 수 없는 답이면 오류", async () => {
    await expect(draftInfos(["a"], { client: client([{ stop_reason: "end_turn", usage, content: [{ type: "text", text: "모르겠어요" }] }]) })).rejects.toThrow();
  });

  const searchResult = { type: "web_search_tool_result", tool_use_id: "s1", content: [{ type: "web_search_result", url: "https://nedrug.mfds.go.kr/pbp/CCBBB01/getItemDetail?itemSeq=1", title: "t", encrypted_content: "", page_age: null }] };
  const save = (input: Record<string, unknown>) => ({ type: "tool_use", id: "t1", name: "save_product_info", input });
  const found = { found: true, ingredient: "오플록사신(ofloxacin)", category: "항생제", form: "안연고", summary: "항생제 안연고", sure: true };

  it("검색: 실제 검색 결과에 있던 주소만 남긴다", async () => {
    const c = client([{ stop_reason: "tool_use", usage, content: [searchResult, save({ ...found, sources: ["https://nedrug.mfds.go.kr/pbp/CCBBB01/getItemDetail?itemSeq=1", "https://made-up.example/x"] })] }]);
    const u = { inputTokens: 0, outputTokens: 0, searches: 0 };
    const r = await searchInfo("퀴노비드안연고 5g", { client: c, usage: u });
    expect(r).toEqual({ fields: { ingredient: "오플록사신(ofloxacin)", category: "항생제", form: "안연고", summary: "항생제 안연고" }, sure: true, urls: ["https://nedrug.mfds.go.kr/pbp/CCBBB01/getItemDetail?itemSeq=1"] });
    expect(u).toEqual({ inputTokens: 10, outputTokens: 5, searches: 1 });
  });
  it("검색: 근거 주소가 하나도 없으면 확신으로 치지 않는다", async () => {
    const c = client([{ stop_reason: "tool_use", usage, content: [save({ ...found, sources: ["https://made-up.example/x"] })] }]);
    expect(await searchInfo("x", { client: c })).toMatchObject({ sure: false, urls: [] });
  });
  it("검색: 못 찾았다고 하면 null", async () => {
    const c = client([{ stop_reason: "tool_use", usage, content: [searchResult, save({ ...found, found: false, sources: [] })] }]);
    expect(await searchInfo("x", { client: c })).toBeNull();
  });
  it("검색: 저장하지 않고 말로만 끝내면 한 번 더 시키고, 끝내 안 하면 null", async () => {
    const c = client([{ stop_reason: "end_turn", usage, content: [{ type: "text", text: "찾아봤어요" }] }]);
    expect(await searchInfo("x", { client: c })).toBeNull();
    expect(c.calls.length).toBe(4);
  });
  it("검색: 멈췄다가(pause_turn) 이어서 저장하면 그 결과를 쓴다", async () => {
    const c = client([
      { stop_reason: "pause_turn", usage, content: [searchResult] },
      { stop_reason: "tool_use", usage, content: [save({ ...found, sources: ["https://nedrug.mfds.go.kr/pbp/CCBBB01/getItemDetail?itemSeq=1"] })] },
    ]);
    const r = await searchInfo("x", { client: c });
    expect(r?.urls).toHaveLength(1);
    expect(c.calls.length).toBe(2);
  });
});

describe("같은 성분", () => {
  const same = (a: string, b: string) => sameIngredient(ingredientKeys(a), ingredientKeys(b));
  it("염·수화물 표시와 띄어쓰기가 달라도 같은 성분이다", () => {
    expect(ingredientKeys("세포베신 나트륨(cefovecin sodium)")).toEqual({ en: "cefovecin", ko: "세포베신" });
    expect(same("세포베신 나트륨(cefovecin sodium)", "세포베신나트륨(cefovecin)")).toBe(true);
    expect(same("디클로페낙나트륨(diclofenac sodium)", "디클로페낙(diclofenac)")).toBe(true);
    expect(same("부토르파놀 타르타르산염(butorphanol tartrate)", "부토르파놀(Butorphanol)")).toBe(true);
  });
  it("영문이 없는 쪽이 있어도 한글 이름이 같으면 같다", () => {
    expect(same("괭생이모자반 추출물", "괭생이모자반 추출물(Sargassum horneri extract)")).toBe(true);
    expect(same("오플록사신", "오플록사신(ofloxacin)")).toBe(true);
  });
  it("다른 성분은 다르다 — 앞 글자가 비슷해도", () => {
    expect(same("오플록사신(ofloxacin)", "레보플록사신(levofloxacin)")).toBe(false);
    expect(same("프레드니솔론(prednisolone)", "메틸프레드니솔론(methylprednisolone)")).toBe(false);
    expect(same("세파졸린(cefazolin)", "세포베신(cefovecin)")).toBe(false);
  });
  it("염화나트륨·염화칼륨처럼 금속 이름으로 시작하는 성분은 줄이지 않는다", () => {
    expect(ingredientKeys("염화나트륨(sodium chloride)").en).toBe("sodium chloride");
    expect(same("염화나트륨(sodium chloride)", "염화칼륨(potassium chloride)")).toBe(false);
    expect(same("염화나트륨(sodium chloride)", "탄산수소나트륨(sodium bicarbonate)")).toBe(false);
    expect(same("탄산수소나트륨", "탄산수소칼륨")).toBe(false);
    expect(same("글루콘산칼슘(calcium gluconate)", "글루콘산나트륨(sodium gluconate)")).toBe(false);
  });
  it("복합제는 성분 구성이 모두 같아야 한다 (순서는 상관없다)", () => {
    const a = "덱사메타손(dexamethasone) + 네오마이신(neomycin) + 폴리믹신B(polymyxin B)";
    expect(same(a, "네오마이신(neomycin sulfate) + 폴리믹신B(polymyxin B sulfate) + 덱사메타손(dexamethasone)")).toBe(true);
    expect(same(a, "덱사메타손(dexamethasone)")).toBe(false);
    expect(same("아목시실린(amoxicillin) + 클라불란산(clavulanic acid)", "아목시실린(amoxicillin)")).toBe(false);
  });
  it("성분이 없거나 짧은 약어뿐이면 아무것과도 같지 않다", () => {
    expect(ingredientKeys("")).toEqual({ en: "", ko: "" });
    expect(same("", "")).toBe(false);
    expect(ingredientKeys("개 인플루엔자 바이러스 유사입자(VLP) 항원").en).toBe("");
  });
});

describe("분류로 둘러보기", () => {
  const item = (name: string, category: string, form: string, ingredient = ""): BrowseItem => ({ key: name, kind: "standard", id: name, name, category, form, ingredient, summary: "", verified: false, review: false, low: null, vendorCount: 0 });
  const items = [
    item("세파졸린주", "항생제", "주사제", "세파졸린(cefazolin)"),
    item("컨베니아", "항생제", "주사제", "세포베신 나트륨(cefovecin sodium)"),
    item("셀리녹스", "항생제", "주사제", "세포베신나트륨(cefovecin)"),
    item("오큐프록스안연고", "항생제", "안연고", "오플록사신(ofloxacin)"),
    item("가", "항생제", "주사제"),
    item("알카인점안액", "안과", "점안액", "프로파라카인(proparacaine)"),
  ];
  it("고른 분류·제형으로 거르고, 같은 성분끼리 붙여 놓는다 (성분 없는 것은 뒤)", () => {
    expect(filterBrowse(items, { category: "항생제", form: "주사제" }).map((i) => i.name)).toEqual(["세파졸린주", "셀리녹스", "컨베니아", "가"]);
    expect(filterBrowse(items, { category: null, form: "안연고" }).map((i) => i.name)).toEqual(["오큐프록스안연고"]);
  });
  it("단추의 수는 다른 쪽에서 고른 것 안에서 센다", () => {
    const f = browseFacets(items, { category: "항생제", form: null });
    expect(f.categories).toEqual([{ value: "항생제", count: 5 }, { value: "안과", count: 1 }]);
    expect(f.forms).toEqual([{ value: "주사제", count: 4 }, { value: "안연고", count: 1 }]);
  });
  it("이름이 같은 줄은 하나로 합친다 — 표준 품목 줄을 남기고 가장 싼 값, 업체 수는 더한다", () => {
    const v = (name: string, vendor: string, won: number): BrowseItem => ({ ...item(name, "신경·항경련", "정제"), key: `v:${vendor}`, kind: "vendor", low: { vendor, won }, vendorCount: 1 });
    const merged = mergeSameName([v("제다큐어 M 40mg", "가", 30000), v("제다큐어  m 40mg", "나", 28000), v("제다큐어 M 40mg", "가", 30000), v("제다큐어 S 10mg", "가", 15000)]);
    expect(merged.map((m) => [m.name, m.low?.won, m.low?.vendor, m.vendorCount])).toEqual([["제다큐어 M 40mg", 28000, "나", 2], ["제다큐어 S 10mg", 15000, "가", 1]]);
    const std: BrowseItem = { ...item("가바펜틴", "신경·항경련", "캡슐"), kind: "standard", low: { vendor: "다", won: 500 }, vendorCount: 3 };
    const both = mergeSameName([v("가바펜틴", "가", 400), std]);
    expect(both).toHaveLength(1);
    expect([both[0].kind, both[0].low?.won, both[0].vendorCount]).toEqual(["standard", 400, 3]);
  });
  it("지금 보는 품목과 이름이 같은 줄은 뺀다", () => {
    expect(mergeSameName(items, "컨 베니아").map((i) => i.name)).not.toContain("컨베니아");
  });
  it("고른 단추는 0개가 돼도 남긴다 (다시 눌러 풀 수 있게)", () => {
    const f = browseFacets(items, { category: "안과", form: "주사제" });
    expect(f.categories.find((c) => c.value === "안과")).toEqual({ value: "안과", count: 0 });
    expect(f.forms.find((c) => c.value === "주사제")).toEqual({ value: "주사제", count: 0 });
  });
});
