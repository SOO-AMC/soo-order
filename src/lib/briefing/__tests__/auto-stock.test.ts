import { describe, expect, it } from "vitest";
import { daysToCover, fillOrder, prefindPlan, shortageTarget, stockTarget, weekTarget } from "../auto-stock";
import { buildRefillMessage, buildReviewMessage } from "../review-stock";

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

describe("못 찾은 분야 대신 다른 분야로", () => {
  it("계획한 분야 먼저, 그다음은 지금 가장 적은 분야부터", () => {
    // 2026-12-07 14:00: 내과 1 · 외과 1 · 영상 2 · 응급 1 에서 내과를 못 찾았다 → 외과·응급(같으면 앞 분야) → 영상
    expect(fillOrder("internal", { internal: 1, surgery: 1, imaging: 2, emergency: 1 })).toEqual(["internal", "surgery", "emergency", "imaging"]);
    expect(fillOrder("imaging", { internal: 3, emergency: 1 })).toEqual(["imaging", "surgery", "emergency", "internal"]);
  });

  it("이번에 이미 못 찾은 분야는 다시 찾지 않는다", () => {
    expect(fillOrder("internal", {}, ["internal"])).toEqual(["surgery", "imaging", "emergency"]);
    expect(fillOrder("surgery", { imaging: 0, emergency: 2 }, ["internal", "emergency"])).toEqual(["surgery", "imaging"]);
    expect(fillOrder("internal", {}, ["internal", "surgery", "imaging", "emergency"])).toEqual([]);
  });
});

describe("빠진 만큼 채우기 (이번 주기에 남은 날만큼)", () => {
  // 2026-12-07 = 월요일 (한국시간)
  const kst = (s: string) => new Date(`${s}+09:00`);

  it("월요일 오후에는 화요일~다음 월요일 7일", () => {
    expect(daysToCover(kst("2026-12-07T14:00:00"))).toBe(7);
    expect(shortageTarget(1, kst("2026-12-07T14:00:00"))).toBe(7);
  });

  it("날마다 하루씩 줄어든다 — 나가서 줄어드는 것은 모자란 게 아니다", () => {
    expect(daysToCover(kst("2026-12-08T14:00:00"))).toBe(6); // 화 오후: 수~월
    expect(daysToCover(kst("2026-12-10T14:00:00"))).toBe(4); // 목 오후: 금~월
    expect(daysToCover(kst("2026-12-13T14:00:00"))).toBe(1); // 일 오후: 월
  });

  it("그날 08:30 전이면 오늘도 센다", () => {
    expect(daysToCover(kst("2026-12-08T07:00:00"))).toBe(7); // 화 아침: 화~월
    expect(daysToCover(kst("2026-12-07T05:00:00"))).toBe(1); // 월 새벽: 월 (한 주 채우기는 월요일 루틴이 한다)
  });

  it("월요일 새벽 채우기는 8건(오늘 아침 1건 + 화~다음 월 7건) — 08:30 뒤에 누르면 7건", () => {
    expect(weekTarget(1, kst("2026-12-07T05:00:00"))).toBe(8);
    expect(weekTarget(1, kst("2026-12-07T08:29:00"))).toBe(8);
    expect(weekTarget(1, kst("2026-12-07T08:30:00"))).toBe(7);
    expect(weekTarget(2, kst("2026-12-07T05:00:00"))).toBe(16);
  });

  it("새벽에 8건으로 채우면 그날 오후에 더 채울 게 없다 — 원장님께 알림이 한 번만 간다", () => {
    const dawn = kst("2026-12-07T05:00:00");
    // 지난주에 승인해 둔 오늘 것 1건만 남은 월요일 새벽 → 7건을 새로 찾는다
    expect(prefindPlan({ perDay: 1, total: 1, byCategory: {}, target: weekTarget(1, dawn) })).toHaveLength(7);
    // 08:30 에 1건이 나가 7건이 남은 오후
    const afternoon = kst("2026-12-07T14:00:00");
    expect(prefindPlan({ perDay: 1, total: 7, byCategory: {}, target: shortageTarget(1, afternoon) })).toEqual([]);
  });

  it("목요일 오후에 4건 있으면 그대로, 원장님이 2건 빼서 2건이면 2건만 다시 찾는다", () => {
    const now = kst("2026-12-10T14:00:00");
    const target = shortageTarget(1, now);
    expect(prefindPlan({ perDay: 1, total: 4, byCategory: {}, target })).toEqual([]);
    expect(prefindPlan({ perDay: 1, total: 2, byCategory: {}, target })).toHaveLength(2);
    // 같은 날 "7건이 되도록"이면 5건을 찾는다 — 날마다 누르는 버튼에 쓰면 안 되는 이유
    expect(prefindPlan({ perDay: 1, total: 2, byCategory: {} })).toHaveLength(5);
  });
});

describe("원장님께 보내는 글", () => {
  const link = "https://example.test/review/abc";

  it("검수 알림: 검수할 게 없으면 보내지 않는다", () => {
    expect(buildReviewMessage({ pending: 0, scheduledDays: 3 }, link)).toBeNull();
    expect(buildReviewMessage({ pending: 5, scheduledDays: 0 }, link)).toContain("검수할 논문 5건이 있어요");
  });

  it("다시 채움 알림: 새로 넣은 게 있을 때만, 몇 건 넣었고 모두 몇 건인지", () => {
    expect(buildRefillMessage({ added: 0, pending: 4, scheduledDays: 2 }, link)).toBeNull();
    expect(buildRefillMessage({ added: 2, pending: 0, scheduledDays: 2 }, link)).toBeNull();
    const text = buildRefillMessage({ added: 2, pending: 4, scheduledDays: 2 }, link)!;
    expect(text.split(String.fromCharCode(10))[0]).toBe("[공부합시다] 부족한 만큼 논문 2건을 새로 넣었어요.");
    expect(text).toContain("모두 4건");
    expect(text).toContain("2일치가 예약");
    expect(text.endsWith(link)).toBe(true);
  });
});
