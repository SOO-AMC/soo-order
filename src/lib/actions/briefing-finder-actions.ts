"use server";

import { revalidatePath } from "next/cache";
import { requireAdmin } from "@/lib/supabase/server";
import { logActivity } from "@/lib/utils/activity-log";
import { findIntoQueue, type QueueFindOk } from "@/lib/briefing/finder/queue-find";
import { isFindCategory, type FindCategory } from "@/lib/briefing/finder/sources";
import { prefindPlan, shortageTarget, weekTarget } from "@/lib/briefing/auto-stock";
import { loadPlanConfig } from "@/lib/briefing/plan-sync";
import { readStock } from "@/lib/briefing/review-stock";
import { CATEGORY_LABEL } from "@/lib/briefing/schema";

/**
 * 논문 자동 찾기 (관리자 버튼).
 *
 * 분야 1개 = 호출 1번: PubMed 에서 최근 논문을 찾고 → AI 가 1건을 골라 → 초록을 한국어 카드로 요약해 검수 대기에 넣는다.
 * 화면이 분야마다 차례로 부른다(진행을 보여 줄 수 있고, 한 번의 호출이 길어지지 않는다). 실제 일은 finder/queue-find.ts.
 *
 * 검수를 거친다(2026-11-30 사용자 결정 — 11-25 "검수 없음"을 되돌림): 찾은 논문은 전부 검수 대기(날짜 미정)로 들어간다.
 * 검수자가 승인하면(briefing-review-actions.ts) 앱이 날짜를 정해 08:30 발행을 예약한다. 직원에게는 검수 끝난 것만 나간다.
 * 모자란 만큼 미리 찾기는 "모자란 만큼 채우기" 버튼(prefindCategories → 화면이 분야마다 findBriefingPaper) — Aside 루틴이 매일 아침 누른다.
 */

export type FinderResult<T> = { ok: true; data: T } | { ok: false; error: string };
export type FoundPaper = QueueFindOk;

/**
 * 모자란 만큼 채우기: "검수 대기 + 승인했고 안 나간 것"이 7일 × 하루 건수(그날 08:30 전이면 오늘 몫을 더해 8일치)보다 적으면 모자란 만큼, 적은 분야부터(auto-stock.ts).
 * 찾지는 않고 어느 분야를 몇 번 찾을지만 돌려준다 — 화면이 분야마다 findBriefingPaper 를 차례로 부른다(한 번의 호출이 길어지지 않게).
 */
export async function prefindCategories(
  mode: "week" | "shortage" = "week"
): Promise<FinderResult<{ have: number; target: number; categories: FindCategory[]; /** 지금 분야별 건수 — 못 찾은 분야 대신 어느 분야를 찾을지 화면이 고른다(fillOrder) */ byCategory: Partial<Record<FindCategory, number>> }>> {
  const { supabase } = await requireAdmin();
  const config = await loadPlanConfig(supabase);
  if (!config.ready) return { ok: false, error: "아직 준비되지 않았어요." };
  const s = await readStock(supabase);
  const have = s.pending + s.approved;
  // week = 7일치 + 오늘 아침에 아직 안 나간 몫(월요일 새벽이면 8건) · shortage = 이번 주기에 남은 날만큼(주중에 빠진 것만 다시 채운다)
  const target = mode === "shortage" ? shortageTarget(config.settings.perDay) : weekTarget(config.settings.perDay);
  return { ok: true, data: { have, target, categories: prefindPlan({ perDay: config.settings.perDay, total: have, byCategory: s.byCategory, target }), byCategory: s.byCategory } };
}

/** 한 분야의 논문을 찾아 검수 대기에 넣는다. replacePaperId 가 있으면 그 논문(아직 검수 전)을 다른 논문으로 바꾼다 */
export async function findBriefingPaper(category: string, replacePaperId?: string | null): Promise<FinderResult<FoundPaper>> {
  const { supabase, userId, userName } = await requireAdmin();
  if (!isFindCategory(category)) return { ok: false, error: "분야가 올바르지 않아요." };
  const res = await findIntoQueue(supabase, { category, userId, replaceId: replacePaperId ?? null });
  if (!res.ok) {
    // 못 찾은 이유를 남긴다 (2026-12-07): 화면에만 잠깐 뜨고 사라져, 루틴이 누른 날 왜 1건이 비었는지 알 수 없었다
    logActivity({
      userId,
      userName,
      category: "briefing",
      action: "find_paper_failed",
      description: `${CATEGORY_LABEL[category].ko} 논문을 찾지 못함: ${res.error}`,
      metadata: { category, reason: res.reason ?? "not-ready", replace: !!replacePaperId },
    });
    return { ok: false, error: res.error };
  }
  logActivity({
    userId,
    userName,
    category: "briefing",
    action: replacePaperId ? "replace_found_paper" : "find_paper",
    description: `검수 대기에 ${CATEGORY_LABEL[category].ko} 논문 ${replacePaperId ? "바꿔 넣음" : "자동으로 찾아 넣음"}: ${res.data.paper.headline ?? ""}`,
  });
  revalidatePath("/briefing/admin");
  return { ok: true, data: res.data };
}
