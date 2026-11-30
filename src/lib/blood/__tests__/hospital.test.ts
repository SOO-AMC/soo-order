import { describe, expect, it } from "vitest";
import { bloodHospitalKey, findSameHospital, hospitalCore, hospitalMatches, isHubCase, needsSettlement, settlementChoices, similarHospitals } from "../hospital";

const H = [
  { id: "bn", name: "비엔동물의료센터", dog_hub: true, aliases: ["비엔동물전문의료센터", "부천비엔", "비엔"] },
  { id: "hx", name: "헬릭스동물메디컬센터", dog_hub: true, aliases: ["헬릭스"] },
  { id: "kabb", name: "한국동물혈액은행", dog_hub: false, aliases: ["KABB"] },
  { id: "kc", name: "한국고양이혈액센터", dog_hub: false, aliases: [] },
  { id: "cb", name: "고양이혈액은행", dog_hub: false, aliases: [] },
];

describe("bloodHospitalKey (DB blood_hospital_key 와 같은 규칙)", () => {
  it("띄어쓰기·기호·대소문자를 뺀다", () => {
    expect(bloodHospitalKey("부천 비엔")).toBe("부천비엔");
    expect(bloodHospitalKey("Kabb")).toBe("kabb");
    expect(bloodHospitalKey(" 노원 N ")).toBe("노원n");
    expect(bloodHospitalKey("고양이 혈액은행")).toBe("고양이혈액은행");
    expect(bloodHospitalKey(null)).toBe("");
  });
});

describe("findSameHospital", () => {
  it("표준 이름·다른 이름을 표기 차이 없이 찾는다", () => {
    expect(findSameHospital("부천 비엔", H)?.id).toBe("bn");
    expect(findSameHospital("kabb", H)?.id).toBe("kabb");
    expect(findSameHospital("고양이 혈액은행", H)?.id).toBe("cb");
  });
  it("비슷하기만 한 이름은 같은 병원으로 보지 않는다", () => {
    expect(findSameHospital("부천비엔동물병원", H)).toBeNull();
    expect(findSameHospital("", H)).toBeNull();
  });
});

describe("similarHospitals (새 병원 등록 전 후보)", () => {
  it("이름 뒤 말을 떼고 핵심 글자가 겹치면 후보", () => {
    expect(hospitalCore("부천비엔동물병원")).toBe("부천비엔");
    expect(similarHospitals("부천비엔동물병원", H).map((h) => h.id)).toEqual(["bn"]);
    expect(similarHospitals("헬릭스 동물병원", H).map((h) => h.id)).toEqual(["hx"]);
  });
  it("한국고양이혈액센터와 고양이혈액은행은 서로 다른 곳 — 둘 다 후보로만 보여 준다", () => {
    expect(similarHospitals("고양이혈액센터", H).map((h) => h.id)).toEqual(["kc", "cb"]);
  });
  it("한 글자는 후보를 찾지 않는다", () => {
    expect(similarHospitals("넬", H)).toEqual([]);
  });
});

describe("hospitalMatches", () => {
  it("다른 이름으로도 검색된다", () => {
    expect(hospitalMatches(H[0], "부천")).toBe(true);
    expect(hospitalMatches(H[2], "kabb")).toBe(true);
    expect(hospitalMatches(H[3], "비엔")).toBe(false);
  });
});

describe("거점 규칙 — 거점병원에서 받은 강아지 혈액만", () => {
  const hub = { dog_hub: true };
  const normal = { dog_hub: false };
  it("거점병원 + 강아지 + 수령 → 거점", () => {
    expect(isHubCase({ type: "received", animal_type: "dog" }, hub)).toBe(true);
  });
  it("고양이 혈액은 거점이 없다", () => {
    expect(isHubCase({ type: "received", animal_type: "cat" }, hub)).toBe(false);
  });
  it("거점병원으로 보낼 때는 정산한다", () => {
    expect(isHubCase({ type: "sent", animal_type: "dog" }, hub)).toBe(false);
  });
  it("거점이 아닌 병원", () => {
    expect(isHubCase({ type: "received", animal_type: "dog" }, normal)).toBe(false);
    expect(isHubCase({ type: "received", animal_type: "dog" }, null)).toBe(false);
  });
  it("확인 처리 선택지: 거점 건만 '거점'이 맨 앞", () => {
    expect(settlementChoices({ type: "received" }, true)).toEqual(["hub", "invoice", "transfer", "confirm_only"]);
    expect(settlementChoices({ type: "received" }, false)).toEqual(["invoice", "transfer", "confirm_only"]);
    expect(settlementChoices({ type: "sent" }, false)).toEqual(["invoice", "transfer"]);
  });
  it("정산 챙길 것 = 미확인 + 거점 아님", () => {
    expect(needsSettlement({ type: "received", animal_type: "dog", status: "pending" }, hub)).toBe(false);
    expect(needsSettlement({ type: "received", animal_type: "cat", status: "pending" }, hub)).toBe(true);
    expect(needsSettlement({ type: "sent", animal_type: "dog", status: "pending" }, hub)).toBe(true);
    expect(needsSettlement({ type: "received", animal_type: "cat", status: "confirmed" }, normal)).toBe(false);
  });
});
