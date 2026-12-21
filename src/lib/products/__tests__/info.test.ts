import { describe, expect, it } from "vitest";
import { browseFacets, canHaveAlternatives, filterBrowse, ingredientKeys, looksLikeNonProduct, mergeSameName, NOT_PRODUCT, pickAlternatives, productKind, sameIngredient, searchCatalog as findInCatalog, type BrowseItem, type CatalogEntry as Entry } from "../info";
import { buildCategorySpend, NO_CATEGORY } from "../spend";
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

describe("길이 제한에서 잘린 복합제 성분", () => {
  const same = (x: string, y: string) => sameIngredient(ingredientKeys(x), ingredientKeys(y));
  const kingA = "베르베린염화물(berberine chloride) + 설파메톡사졸나트륨(sulfamethoxazole sodium) + 설파디메톡신나트륨(sulfadimethoxine sodium) + 니코틴산아미드(nicotina";
  const kingB = "베르베린염화물수화물(berberine chloride hydrate) + 설파메톡사졸나트륨(sulfamethoxazole sodium) + 설파디메톡신나트륨(sulfadimethoxine sodium) + 니코틴산아";
  it("잘린 위치가 달라도 같은 성분으로 본다 (킹벨린주사 두 줄)", () => {
    expect(kingA.length).toBe(120);
    expect(same(kingA, kingB)).toBe(true);
    expect(pickAlternativesNames([kingA, kingB])).toEqual(["싼 것"]);
  });
  it("성분 순서가 달라 서로 다른 성분에서 잘린 것도 알아본다 (게루삼정)", () => {
    const a = "건조수산화알루미늄겔(dried aluminum hydroxide gel) + 탄산마그네슘(magnesium carbonate) + 탄산수소나트륨(sodium bicarbonate) + 침강탄산칼슘(precipitat";
    const b = "건조수산화알루미늄겔(dried aluminum hydroxide gel) + 침강탄산칼슘(precipitated calcium carbonate) + 탄산마그네슘(magnesium carbonate) + 탄산수소나트";
    expect(same(a, b)).toBe(true);
  });
  it("잘린 것과 온전한 것 — 온전한 쪽에 성분이 모두 있어야 한다", () => {
    const whole = "베르베린염화물(berberine chloride) + 설파메톡사졸나트륨(sulfamethoxazole sodium) + 설파디메톡신나트륨(sulfadimethoxine sodium) + 니코틴산아미드(nicotinamide)";
    expect(same(kingB, whole)).toBe(true);
    expect(same(kingB, "설파메톡사졸(sulfamethoxazole) + 트리메토프림(trimethoprim)")).toBe(false);
    expect(same(kingB, "베르베린염화물(berberine chloride)")).toBe(false);
  });
  it("앞 성분이 같아도 잘린 조각이 다르면 다른 성분이다", () => {
    const other = kingB.replace("니코틴산아", "리도카인염");
    expect(other.length).toBe(120);
    expect(same(kingB, other)).toBe(false);
  });
  it("잘리지 않은 성분은 예전과 같다", () => {
    expect(ingredientKeys("세포베신 나트륨(cefovecin sodium)").cut).toBeUndefined();
    expect(same("아목시실린(amoxicillin) + 클라불란산(clavulanic acid)", "아목시실린(amoxicillin)")).toBe(false);
  });
});

function pickAlternativesNames(ingredients: string[]): string[] {
  const items: BrowseItem[] = ingredients.map((ingredient, i) => ({ key: String(i), kind: "standard", id: String(i), name: i === 1 ? "싼 것" : "비싼 것", category: "항생제", form: "주사제", ingredient, summary: "", verified: false, review: false, low: { vendor: "가", won: i === 1 ? 100 : 200 }, vendorCount: 1 }));
  return pickAlternatives(items, 8).map((x) => x.name);
}

describe("약 / 소모품 / 품목 아님", () => {
  it("분류·제형으로 큰 구분을 정한다", () => {
    expect(productKind({ category: "항생제", form: "주사제" })).toBe("drug");
    expect(productKind({ category: "소모품", form: "소모품·기구" })).toBe("supply");
    expect(productKind({ category: "진단·검사", form: "기타" })).toBe("supply");
    // 진단에 쓰는 주사제는 약 쪽에 (시낙텐주)
    expect(productKind({ category: "진단·검사", form: "주사제" })).toBe("drug");
    expect(productKind({ category: "진단·검사", form: "소모품·기구" })).toBe("supply");
    expect(productKind({ category: "진단·검사", form: "알 수 없음" })).toBe("supply");
    expect(productKind({ category: "기타", form: "소모품·기구" })).toBe("supply");
    expect(productKind({ category: NOT_PRODUCT, form: "기타" })).toBe("none");
    expect(productKind({ category: "알 수 없음", form: "알 수 없음" })).toBe("unknown");
    expect(productKind(null)).toBe("unknown");
    // 분류는 몰라도 제형을 알면 약이다
    expect(productKind({ category: "알 수 없음", form: "정제" })).toBe("drug");
  });
  it("이름으로 물건이 아닌 줄을 가려낸다 — 약 이름에 든 글자는 걸리지 않는다", () => {
    for (const n of ["마일리지", "특별할인 특별할인", "배송비", "택배비(CJ대한통운)", "적립금(온힐몰)", "쇼핑몰 포인트 결제", "벳플러스 할인", "* 제품에누리 (터비덤 포밍샴푸 300g)"]) expect(looksLikeNonProduct(n), n).toBe(true);
    for (const n of ["사이토포인트 20mg", "메로페넴주500mg 10V", "운동화"]) expect(looksLikeNonProduct(n), n).toBe(false);
  });
  it("물건이 아닌 줄은 찾기에서 빠진다 — 그 분류를 콕 집을 때만 나온다", () => {
    const e = (name: string, category: string): Entry => ({ key: name, kind: "vendor", id: name, name, vendor: null, prices: [], info: { id: name, ingredient: "", category, form: "기타", summary: "", confidence: "high", source: "manual", sourceUrls: [], searchState: "none", status: "confirmed", updatedAt: "" } });
    const entries = [e("마일리지", NOT_PRODUCT), e("마일리지 카드 케이스", "소모품")];
    expect(findInCatalog(entries, { keywords: ["마일리지"] }).map((x) => x.name)).toEqual(["마일리지 카드 케이스"]);
    expect(findInCatalog(entries, { categories: [NOT_PRODUCT] }).map((x) => x.name)).toEqual(["마일리지"]);
  });
});

describe("대체품 후보", () => {
  const alt = (name: string, ingredient: string, won: number | null): BrowseItem => ({ key: name, kind: "standard", id: name, name, category: "항생제", form: "주사제", ingredient, summary: "", verified: false, review: false, low: won == null ? null : { vendor: "가", won }, vendorCount: won == null ? 0 : 1 });
  it("약이고 분류·제형을 둘 다 알 때만 보여 준다", () => {
    expect(canHaveAlternatives({ category: "항생제", form: "주사제" })).toBe(true);
    expect(canHaveAlternatives({ category: "소모품", form: "소모품·기구" })).toBe(false);
    expect(canHaveAlternatives({ category: "기타", form: "정제" })).toBe(false);
    expect(canHaveAlternatives({ category: "항생제", form: "알 수 없음" })).toBe(false);
    expect(canHaveAlternatives({ category: NOT_PRODUCT, form: "기타" })).toBe(false);
  });
  it("성분마다 가장 싼 것 하나씩, 싼 순으로 (가격 없는 것은 뒤, 성분 모르는 것은 뺀다)", () => {
    const picked = pickAlternatives(
      [alt("세파졸린주 A", "세파졸린(cefazolin)", 3000), alt("세파졸린주 B", "세파졸린나트륨(cefazolin sodium)", 2000), alt("아미카신주", "아미카신(amikacin)", 1500), alt("겐타마이신", "겐타마이신(gentamicin)", null), alt("이름 모를 주사", "", 100)],
      8,
    );
    expect(picked.map((p) => p.name)).toEqual(["아미카신주", "세파졸린주 B", "겐타마이신"]);
    expect(pickAlternatives([alt("가", "아미카신(amikacin)", 1), alt("나", "세파졸린(cefazolin)", 2), alt("다", "겐타마이신(gentamicin)", 3)], 2).map((p) => p.name)).toEqual(["가", "나"]);
  });
});

describe("분류별 지출", () => {
  const infos = [
    { unifiedProductId: "u1", name: "메로페넴주500mg 10V", category: "항생제", verified: true },
    { unifiedProductId: null, name: "Neptra 10p", category: "귀·피부", verified: false },
    { unifiedProductId: null, name: "마일리지", category: NOT_PRODUCT, verified: true },
  ];
  const line = (itemName: string, amount: number, period: "a" | "b", unifiedProductId: string | null = null) => ({ itemName, amount, unifiedProductId, inA: period === "a", inB: period === "b" });
  it("표준 품목 id → 같은 이름 → 비슷한 이름 순으로 분류를 붙이고, 못 찾으면 분류 없음", () => {
    const r = buildCategorySpend(
      [
        line("명세서에 적힌 다른 이름", 1000, "a", "u1"),
        line("메로페넴주 500mg  10v", 2000, "b"),
        line("Neptra 10p( E257884A/2027.07.02)", 500, "b"),
        line("처음 보는 물건", 300, "b"),
        line("마일리지", -100, "b"),
        line("신규가입 적립금", -50, "b"),
        line("기간 밖", 9999, "a", "u1"),
      ].map((l, i) => (i === 6 ? { ...l, inA: false } : l)),
      infos,
    );
    const by = Object.fromEntries(r.rows.map((x) => [x.category, [x.a, x.b]]));
    expect(by).toEqual({ 항생제: [1000, 2000], "귀·피부": [0, 500], [NO_CATEGORY]: [0, 300], [NOT_PRODUCT]: [0, -150] });
    expect([r.totalA, r.totalB]).toEqual([1000, 2650]);
    expect(r.fuzzyB).toBe(500);
    expect(r.hasUnverified).toBe(true);
    // 분류 없음·품목 아님은 맨 뒤
    expect(r.rows.map((x) => x.category).slice(-2)).toEqual([NO_CATEGORY, NOT_PRODUCT]);
  });
  it("마일리지·할인 줄은 설명에 '기타'로 적혀 있어도 품목 아님으로 모으고, 설명 있는 품목의 반품(음수)은 그 분류에서 뺀다", () => {
    const r = buildCategorySpend([line("배송비", 3000, "b"), line("특별할인", -500, "b"), line("메로페넴주500mg 10V", -200, "b", "u1"), line("메로페넴주500mg 10V", 1000, "b", "u1")], [...infos, { unifiedProductId: null, name: "배송비", category: "기타", verified: false }]);
    expect(Object.fromEntries(r.rows.map((x) => [x.category, x.b]))).toEqual({ 항생제: 800, [NOT_PRODUCT]: 2500 });
  });
  it("기간 B에 많이 산 품목을 금액 큰 순으로", () => {
    const r = buildCategorySpend([line("메로페넴주500mg 10V", 100, "b", "u1"), line("메로페넴주500mg 10V", 150, "b", "u1"), line("다른 이름", 900, "b", "u1")], infos);
    expect(r.rows[0].top).toEqual([{ name: "다른 이름", amount: 900 }, { name: "메로페넴주500mg 10V", amount: 250 }]);
  });
  it("설명이 모두 확인된 것이면 확인 전 표시가 없다", () => {
    expect(buildCategorySpend([line("x", 100, "b", "u1")], infos).hasUnverified).toBe(false);
  });
});

describe("성분 글자를 저장 길이에 맞추기", () => {
  it("길이 안이면 그대로 둔다", async () => {
    const { fitIngredient } = await import("../info");
    expect(fitIngredient("아목시실린(amoxicillin) + 클라불란산(clavulanic acid)")).toBe("아목시실린(amoxicillin) + 클라불란산(clavulanic acid)");
  });
  it("넘치는 복합제는 자르지 않고 괄호 속 영문을 뺀다 (성분이 끊기지 않는다)", async () => {
    const { fitIngredient } = await import("../info");
    const long = ["티아민염산염(thiamine hydrochloride)", "리보플라빈포스페이트나트륨(riboflavin sodium phosphate)", "피리독신염산염(pyridoxine hydrochloride)", "시아노코발라민(cyanocobalamin)", "덱스판테놀(dexpanthenol)", "니코틴산아미드(nicotinamide)", "비오틴(biotin)", "아스코르브산(ascorbic acid)"].join(" + ");
    expect(long.length).toBeGreaterThan(200);
    const fit = fitIngredient(long);
    expect(fit).toBe("티아민염산염 + 리보플라빈포스페이트나트륨 + 피리독신염산염 + 시아노코발라민 + 덱스판테놀 + 니코틴산아미드 + 비오틴 + 아스코르브산");
    expect(ingredientKeys(fit).cut).toBeUndefined();
    // 줄인 글과 영문이 적힌 온전한 글은 같은 성분이다
    expect(sameIngredient(ingredientKeys(fit), ingredientKeys(long.slice(0, 2000)))).toBe(true);
    // cleanInfoFields 도 같은 규칙으로 저장한다
    expect(cleanInfoFields({ ingredient: long }).ingredient).toBe(fit);
  });
  it("영문만 적힌 성분은 지우지 않는다", async () => {
    const { fitIngredient } = await import("../info");
    const parts = Array.from({ length: 12 }, (_, i) => `성분이름${i}(component name number ${i})`);
    const fit = fitIngredient([...parts, "vitamin K3 (menadione)"].join(" + "));
    expect(fit.endsWith("vitamin K3 (menadione)")).toBe(true);
  });
});

describe("수화물 표시는 같은 성분으로 본다", () => {
  it("염화칼슘수화물 = 염화칼슘, hexahydrate 도 뗀다", () => {
    const a = ingredientKeys("염화나트륨(sodium chloride) + 염화칼슘수화물(calcium chloride dihydrate) + 염화마그네슘수화물(magnesium chloride hexahydrate)");
    const b = ingredientKeys("염화나트륨(sodium chloride) + 염화칼슘(calcium chloride) + 염화마그네슘(magnesium chloride)");
    expect(sameIngredient(a, b)).toBe(true);
    expect(ingredientKeys("염화칼슘수화물").ko).toBe("염화칼슘");
    // 금속 이름까지가 성분인 것은 여전히 줄이지 않는다
    expect(ingredientKeys("염화칼슘").ko).not.toBe(ingredientKeys("염화나트륨").ko);
    expect(sameIngredient(ingredientKeys("디히드로코데인타르타르산염(dihydrocodeine bitartrate)"), ingredientKeys("디히드로코데인(dihydrocodeine tartrate)"))).toBe(true);
  });
});

describe("둘러보기 화면: 분류 무리 · 성분 묶음", () => {
  it("품목 아님을 뺀 모든 분류가 꼭 한 무리에 든다", async () => {
    const { CATEGORIES, CATEGORY_GROUPS } = await import("../info");
    const grouped = CATEGORY_GROUPS.flatMap((g) => g.categories);
    expect([...grouped].sort()).toEqual(CATEGORIES.filter((c) => c !== NOT_PRODUCT).sort());
    expect(new Set(grouped).size).toBe(grouped.length);
  });
  it("붙어 있는 같은 성분 품목을 한 무리로, 성분을 모르는 품목은 하나씩", async () => {
    const { groupByIngredient } = await import("../info");
    const item = (name: string, ingredient: string): BrowseItem => ({ key: name, kind: "standard", id: name, name, category: "항생제", form: "정제", ingredient, summary: "", verified: false, review: false, low: null, vendorCount: 0 });
    const list = filterBrowse([item("나", "아목시실린(amoxicillin) + 클라불란산(clavulanic acid)"), item("가", "클라불란산(clavulanic acid) + 아목시실린 수화물(amoxicillin hydrate)"), item("다", "세팔렉신(cefalexin)"), item("라", ""), item("마", "")], { category: "항생제", form: null });
    const groups = groupByIngredient(list);
    expect(groups.map((g) => g.items.map((i) => i.name))).toEqual([["가", "나"], ["다"], ["라"], ["마"]]);
    expect(groups[3].ingredient).toBe("");
  });
  it("성분 글자를 한글 이름과 영문 이름으로 나눈다", async () => {
    const { ingredientParts } = await import("../info");
    expect(ingredientParts("아목시실린(amoxicillin) + 클라불란산(clavulanic acid) + 비타민 B2")).toEqual([
      { name: "아목시실린", latin: "amoxicillin" },
      { name: "클라불란산", latin: "clavulanic acid" },
      { name: "비타민 B2", latin: "" },
    ]);
    expect(ingredientParts("")).toEqual([]);
  });
});
