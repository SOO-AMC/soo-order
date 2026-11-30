import { describe, expect, it } from "vitest";
import { prefindPlan, stockTarget } from "../auto-stock";

describe("미리 찾기 건수", () => {
  it("하루 1건이면 7일치 + 여유 2건 = 9건을 채운다", () => {
    expect(stockTarget(1)).toBe(9);
    expect(prefindPlan({ perDay: 1, total: 9, byCategory: {} })).toEqual([]);
    expect(prefindPlan({ perDay: 1, total: 8, byCategory: {} })).toHaveLength(1);
  });

  it("한 번에 최대 건수까지만, 가장 적은 분야부터 고르게", () => {
    const plan = prefindPlan({ perDay: 1, total: 3, byCategory: { internal: 2, surgery: 1 } });
    expect(plan).toEqual(["imaging", "emergency", "surgery", "imaging"]);
  });

  it("하루 건수가 늘면 목표도 는다", () => {
    expect(stockTarget(2)).toBe(16);
    expect(prefindPlan({ perDay: 2, total: 15, byCategory: {}, max: 10 })).toHaveLength(1);
  });
});
