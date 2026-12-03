import { describe, expect, it } from "vitest";
import { summarizeMyOrders } from "../my-orders";
import { toLastVendorMap } from "../last-vendors";
import type { Order } from "@/lib/types/order";

const order = (p: Partial<Order>): Order => ({ id: "o", requester_id: "me", return_requested_by: null, status: "pending", ...p }) as Order;

describe("내 현황 자료", () => {
  it("내가 요청한 진행 중 주문과, 내가 신청한 반품만 센다", () => {
    const d = summarizeMyOrders(
      [
        order({ id: "a", status: "pending" }),
        order({ id: "b", status: "ordered" }),
        order({ id: "c", status: "out_of_stock" }),
        // 내가 요청했지만 반품 단계 — 반품을 신청한 사람 쪽에서 센다
        order({ id: "d", status: "return_requested" }),
        // 남이 요청한 주문에 내가 반품 신청
        order({ id: "e", requester_id: "other", return_requested_by: "me", status: "return_requested" }),
        // 남이 요청했고 내가 반품 신청했지만 아직 반품 단계가 아님
        order({ id: "f", requester_id: "other", return_requested_by: "me", status: "ordered" }),
      ],
      [order({ id: "z", status: "inspecting" })],
      "me",
    );
    expect(d.activeOrders.map((o) => o.id)).toEqual(["a", "b", "c", "e"]);
    expect(d.counts).toEqual({ pending: 1, ordered: 1, out_of_stock: 1, return_requested: 1, inspecting: 1 });
    expect(d.recentCompleted).toHaveLength(1);
  });

  it("아무것도 없으면 빈 현황", () => {
    expect(summarizeMyOrders([], [], "me")).toEqual({ counts: {}, activeOrders: [], recentCompleted: [] });
  });
});

describe("품목별 지난번 업체", () => {
  it("새 방식(객체 하나)과 옛 방식(행 목록)을 모두 읽는다", () => {
    expect(toLastVendorMap({ 가바펜틴100mg: "화영" })).toEqual({ 가바펜틴100mg: "화영" });
    expect(toLastVendorMap([{ item_key: "a", vendor_name: "화영" }, { item_key: "", vendor_name: "x" }, { item_key: "b" }])).toEqual({ a: "화영" });
    expect(toLastVendorMap(null)).toEqual({});
  });
});
