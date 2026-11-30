import { describe, expect, it } from "vitest";
import { blockText, canInlineEdit, finalizeDraft, overLimits, roundingText, textWarnings, withBlockText, withDetail, withRoundingText } from "../card-edit";
import { parseCard, type PaperCardContent } from "../schema";

const base = (): PaperCardContent => {
  const r = parseCard({
    schemaVersion: 1,
    category: "internal",
    headline: "제목입니다",
    lead: "핵심",
    layoutVariant: "brief",
    blocks: [
      { kind: "keyPoint", label: "요약", text: "요약 문단" },
      { kind: "bullets", label: "라운딩", items: ["한 줄"] },
      { kind: "clinical", text: "짧은 임상" },
    ],
    source: { journal: "Can Vet J", year: "2026", studyType: null, title: null, doi: null, url: null },
    detail: { paragraphs: ["첫 문단", "둘째 문단"], clinical: "긴 임상", author: null },
  });
  if (!r.ok) throw new Error(r.error);
  return r.card;
};

describe("카드 위에서 바로 고치기", () => {
  it("한 문단형만 바로 고친다", () => {
    expect(canInlineEdit(base())).toBe(true);
    expect(canInlineEdit({ ...base(), layoutVariant: "editorial" })).toBe(false);
  });

  it("요약·주의 글을 바꾸고, 없던 주의는 맨 끝에 넣는다", () => {
    let c = withBlockText(base(), "keyPoint", "새 요약");
    expect(blockText(c, "keyPoint")).toBe("새 요약");
    c = withBlockText(c, "caution", "주의 글");
    expect(c.blocks.at(-1)).toEqual({ kind: "caution", text: "주의 글" });
    // 빈 글로 없는 구역을 만들지 않는다
    expect(withBlockText(base(), "caution", "  ").blocks).toHaveLength(3);
  });

  it("라운딩 줄은 한 줄에 하나", () => {
    const c = withRoundingText(base(), "가\n나\n");
    expect(roundingText(c)).toBe("가\n나\n");
    expect(finalizeDraft(c).blocks.find((b) => b.kind === "bullets")).toMatchObject({ items: ["가", "나"] });
  });

  it("저장 전 빈 칸·빈 문단을 빼고 저장 형식에 맞는다", () => {
    let c = withBlockText(base(), "clinical", "   ");
    c = withDetail(c, { paragraphs: ["  첫 문단 ", "", "셋째"] });
    c = { ...c, lead: " " };
    const f = finalizeDraft(c);
    expect(f.blocks.some((b) => b.kind === "clinical")).toBe(false);
    expect(f.detail?.paragraphs).toEqual(["첫 문단", "셋째"]);
    expect(f.lead).toBeNull();
    expect(parseCard(f).ok).toBe(true);
  });

  it("넘친 칸을 사람 말로 알려 준다", () => {
    expect(overLimits(base())).toEqual([]);
    const c = withBlockText(base(), "keyPoint", "가".repeat(601));
    expect(overLimits(c)).toEqual(["요약 601/600자"]);
    expect(overLimits({ ...base(), headline: " " })).toContain("제목이 비어 있어요");
  });

  it("칸 하나에서 원문에 없는 숫자를 찾는다", () => {
    const raw = "Five dogs received 2.5 mg/kg of maropitant.";
    expect(textWarnings(raw, "개 5마리에게 2.5 mg/kg 투여")).toEqual([]);
    expect(textWarnings(raw, "개 7마리").map((w) => w.token)).toEqual(["7"]);
  });
});
