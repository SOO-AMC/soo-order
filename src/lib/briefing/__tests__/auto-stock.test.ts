import { describe, expect, it } from "vitest";
import { prefindPlan, stockTarget } from "../auto-stock";

describe("미리 찾기 건수", () => {
  it("하루 1건이면 7일치 = 7건을 채운다", () => {
    expect(stockTarget(1)).toBe(7);
    expect(prefindPlan({ perDay: 1, total: 7, byCategory: {} })).toEqual([]);
    expect(prefindPlan({ perDay: 1, total: 6, byCategory: {} })).toHaveLength(1);
  });

  it("비어 있으면 한 번에 7건 — 분야는 2·2·2·1로 고르게", () => {
    const plan = prefindPlan({ perDay: 1, total: 0, byCategory: {} });
    expect(plan).toHaveLength(7);
    expect(plan.filter((c) => c === "internal")).toHaveLength(2);
    expect(new Set(plan).size).toBe(4);
  });

  it("최대 건수까지만, 가장 적은 분야부터 고르게", () => {
    const plan = prefindPlan({ perDay: 1, total: 3, byCategory: { internal: 2, surgery: 1 }, max: 4 });
    expect(plan).toEqual(["imaging", "emergency", "surgery", "imaging"]);
  });

  it("하루 건수가 늘면 목표도 는다", () => {
    expect(stockTarget(2)).toBe(14);
    expect(prefindPlan({ perDay: 2, total: 0, byCategory: {} })).toHaveLength(14);
  });
});
