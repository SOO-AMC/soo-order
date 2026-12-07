"use client";

import { useState } from "react";
import { CheckCircle2, CircleAlert, ExternalLink, Loader2, PackagePlus, Plus, RefreshCw, Search } from "lucide-react";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { findBriefingPaper, prefindCategories } from "@/lib/actions/briefing-finder-actions";
import { fillOrder } from "@/lib/briefing/auto-stock";
import { FIND_CATEGORIES, RECENT_DAYS, type FindCategory } from "@/lib/briefing/finder/sources";
import { CATEGORY_LABEL } from "@/lib/briefing/schema";

type Found = { paperId: string; headline: string | null; ai: boolean; detail: string; reason: string | null; url: string | null };
type Row = { working: boolean; error: string; found: Found[] };

const empty = (): Record<FindCategory, Row> => ({
  internal: { working: false, error: "", found: [] },
  surgery: { working: false, error: "", found: [] },
  imaging: { working: false, error: "", found: [] },
  emergency: { working: false, error: "", found: [] },
});

/**
 * 검수할 논문 찾기 — 내과·외과·영상·응급 분야마다 최근 논문을 1건씩 찾아 카드로 만들어 **검수 대기**에 넣는다.
 * 날짜는 정하지 않는다: 검수에서 승인하면 앱이 자리가 남은 가장 가까운 날에 넣는다(2026-11-30~).
 * 분야마다 서버를 한 번씩 차례로 부른다(분야당 30초 안팎).
 */
export function AutoFinder({
  pendingCount,
  disabled,
  onBusyChange,
  onChanged,
}: {
  /** 지금 검수 대기 건수 */
  pendingCount: number;
  disabled: boolean;
  onBusyChange: (busy: boolean) => void;
  onChanged: () => Promise<void> | void;
}) {
  const [rows, setRows] = useState<Record<FindCategory, Row>>(empty);
  const [busy, setBusy] = useState(false);
  /** 모자란 만큼 채우기 결과 (Aside 루틴이 읽는다) */
  const [fillNote, setFillNote] = useState("");
  const working = busy || disabled;
  const setRow = (c: FindCategory, patch: Partial<Row>) => setRows((r) => ({ ...r, [c]: { ...r[c], ...patch } }));

  /** 찾았으면 null, 못 찾았으면 그 이유 */
  const findOne = async (category: FindCategory, replaceId?: string): Promise<string | null> => {
    setRow(category, { working: true, error: "" });
    try {
      const res = await findBriefingPaper(category, replaceId ?? null);
      if (!res.ok) {
        setRow(category, { working: false, error: res.error });
        return res.error;
      }
      const d = res.data;
      const item: Found = {
        paperId: d.paper.id,
        headline: d.paper.headline,
        ai: d.ready,
        detail: `${d.kind === "vet" ? "수의학" : "사람 의학"} · ${d.journal}`,
        reason: d.reason,
        url: d.paper.source_url,
      };
      setRows((r) => {
        const list = replaceId ? r[category].found.map((f) => (f.paperId === replaceId ? item : f)) : [...r[category].found, item];
        return { ...r, [category]: { working: false, error: "", found: list } };
      });
      return null;
    } catch {
      const error = "처리하지 못했어요. 다시 눌러 주세요.";
      setRow(category, { working: false, error });
      return error;
    }
  };

  /** 찾는 동안 다른 버튼을 막고, 끝나면 목록을 새로 읽는다 */
  const whileBusy = async <T,>(job: () => Promise<T>): Promise<T> => {
    setBusy(true);
    onBusyChange(true);
    try {
      const out = await job();
      await onChanged();
      return out;
    } finally {
      setBusy(false);
      onBusyChange(false);
    }
  };

  const run = async (list: { category: FindCategory; replaceId?: string }[]) => {
    if (working || list.length === 0) return;
    await whileBusy(async () => {
      for (const item of list) await findOne(item.category, item.replaceId);
    });
  };

  /** week = 7일치가 되도록(월요일 새벽이면 오늘 것까지 8건) · shortage = 이번 주에 빠진 만큼만(주중) */
  const fill = async (mode: "week" | "shortage" = "week") => {
    if (working) return;
    setFillNote("");
    try {
      const res = await prefindCategories(mode);
      if (!res.ok) return setFillNote(res.error);
      const { have, target, categories } = res.data;
      if (categories.length === 0) return setFillNote(`이미 충분해요. 검수 대기 + 승인 예정 ${have}건 (목표 ${target}건)`);
      setFillNote(`${categories.length}건 찾는 중… (지금 ${have}건, 목표 ${target}건)`);
      const counts = { ...res.data.byCategory };
      /** 이번에 못 찾은 분야와 그 이유 — 그 분야는 다시 찾지 않고 다른 분야로 자리를 채운다(fillOrder) */
      const failed = new Map<FindCategory, string>();
      const ok = await whileBusy(async () => {
        let found = 0;
        for (const [i, planned] of categories.entries()) {
          for (const c of fillOrder(planned, counts, [...failed.keys()])) {
            const error = await findOne(c);
            if (error) {
              failed.set(c, error);
              continue;
            }
            counts[c] = (counts[c] ?? 0) + 1;
            found++;
            break;
          }
          // 네 분야 모두 못 찾았으면 남은 자리도 못 채운다
          if (failed.size === FIND_CATEGORIES.length) break;
          if (i + 1 < categories.length) setFillNote(`찾는 중… ${i + 1}/${categories.length}건 (1건에 30초쯤, 끝나면 이 줄이 "채우기 끝"으로 바뀌어요)`);
        }
        return found;
      });
      const short = (c: FindCategory) => CATEGORY_LABEL[c].ko.replace("·중환자", "");
      const missed = categories.length - ok;
      const tail =
        missed > 0
          ? ` (${missed}건은 못 찾았어요 — ${[...failed].map(([c, error]) => `${short(c)}: ${error}`).join(" / ")})`
          : failed.size > 0
            ? ` (${[...failed.keys()].map(short).join("·")} 분야는 못 찾아 다른 분야로 채웠어요)`
            : "";
      setFillNote(`채우기 끝: ${ok}건을 검수 대기에 넣었어요${tail}.`);
    } catch {
      setFillNote("채우지 못했어요. 잠시 뒤 다시 눌러 주세요.");
    }
  };

  return (
    <section className="rounded-xl bg-card p-4 ring-1 ring-border lg:p-5">
      <h2 className="flex items-center gap-2 text-base font-bold">
        <Search className="size-[18px] text-subtle-foreground" /> 검수할 논문 찾기
      </h2>
      <p className="mt-1 text-[13px] text-muted-foreground">
        분야마다 최근 {RECENT_DAYS}일 안에 나온 논문을 1건씩 찾아 한국어 카드로 요약해 <b className="text-foreground">검수 대기</b>에 넣어요. 수의학 논문을 먼저 찾고, 맞는 게 없을 때만 사람 의학 논문을 써요.
        검수에서 승인한 것만 직원에게 나가요. 지금 검수 대기 <b className="tabular-nums text-foreground">{pendingCount}건</b>.
      </p>

      <ul className="mt-3 overflow-hidden rounded-xl ring-1 ring-border">
        {FIND_CATEGORIES.map((c, i) => {
          const row = rows[c];
          return (
            <li key={c} className={cn("flex items-start gap-3 px-3.5 py-3", i > 0 && "border-t border-border")}>
              <span className="mt-0.5 w-12 shrink-0 text-[13px] font-bold text-subtle-foreground">{CATEGORY_LABEL[c].ko.replace("·중환자", "")}</span>
              <span className="min-w-0 flex-1 space-y-2">
                {row.found.length === 0 && !row.working && !row.error && <span className="text-[13px] text-muted-foreground">이번에 찾은 논문이 없어요</span>}
                {row.found.map((f) => (
                  <span key={f.paperId} className="flex items-start gap-2">
                    <span className="min-w-0 flex-1">
                      <span className="flex items-start gap-1.5 text-sm font-semibold">
                        {f.ai ? <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-status-done" /> : <CircleAlert className="mt-0.5 size-4 shrink-0 text-status-ask" />}
                        <span className="min-w-0">{f.headline ?? "(제목 없음)"}</span>
                      </span>
                      <span className="mt-0.5 flex items-center gap-1 text-xs text-muted-foreground">
                        {f.detail}
                        {f.url && (
                          <a href={f.url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-0.5 font-semibold text-primary hover:underline">
                            원문 <ExternalLink className="size-3" />
                          </a>
                        )}
                      </span>
                      {f.reason && <span className="mt-0.5 block text-xs text-subtle-foreground">고른 이유: {f.reason}</span>}
                      {!f.ai && <span className="mt-0.5 block text-xs font-medium text-status-ask">AI 없이 초록 문장 그대로 만든 카드예요. 검수 때 고쳐서 승인해 주세요.</span>}
                    </span>
                    <Button variant="ghost" size="sm" className="h-8 shrink-0 gap-1 px-2 text-xs text-muted-foreground" disabled={working} onClick={() => run([{ category: c, replaceId: f.paperId }])}>
                      <RefreshCw className="size-3.5" /> 다른 논문
                    </Button>
                  </span>
                ))}
                {row.working && (
                  <span className="inline-flex items-center gap-1.5 text-[13px] font-medium text-status-doing">
                    <Loader2 className="size-4 animate-spin" /> 논문을 찾고 요약하는 중… (30초쯤 걸려요)
                  </span>
                )}
                {row.error && (
                  <span className="inline-flex items-start gap-1.5 text-[13px] font-medium text-status-late">
                    <CircleAlert className="mt-0.5 size-4 shrink-0" /> {row.error}
                  </span>
                )}
              </span>
              <Button variant="ghost" size="sm" className="h-8 shrink-0 gap-1 px-2 text-xs" disabled={working} onClick={() => run([{ category: c }])}>
                <Plus className="size-3.5" /> 1건
              </Button>
            </li>
          );
        })}
      </ul>

      <div className="mt-3 flex flex-wrap items-center gap-3">
        <Button className="h-11 rounded-xl px-5 text-[15px] font-bold" disabled={working} onClick={() => fill("week")} aria-label="모자란 만큼 채우기">
          {busy ? <Loader2 className="size-5 animate-spin" /> : <PackagePlus className="size-5" />}
          모자란 만큼 채우기
        </Button>
        <Button variant="outline" className="h-11 rounded-xl px-4 text-[14px] font-semibold" disabled={working} onClick={() => fill("shortage")} aria-label="빠진 만큼 채우기">
          {busy ? <Loader2 className="size-4 animate-spin" /> : <PackagePlus className="size-4" />}
          빠진 만큼 채우기
        </Button>
        <Button variant="outline" className="h-11 rounded-xl px-4 text-[14px] font-semibold" disabled={working} onClick={() => run(FIND_CATEGORIES.map((category) => ({ category })))}>
          {busy ? <Loader2 className="size-4 animate-spin" /> : <Search className="size-4" />}
          4개 분야 1건씩
        </Button>
        <span className="text-[13px] text-muted-foreground">PubMed에 등록된 논문만 고르고, 출처는 PubMed 정보 그대로 적어요.</span>
      </div>
      <p className="mt-2 text-[13px] text-muted-foreground">
        모자란 만큼 채우기 = 검수 대기 + 승인 예정이 &quot;일주일치&quot;(하루 1건이면 7건, 오늘 아침 것이 아직 안 나갔으면 그것까지 8건)가 되도록 적은 분야부터 고르게 찾아요. 한 분야에서 못 찾으면 다른 분야로 그 자리를 채워요. 1건에 30초쯤 걸려요. Aside 루틴이 월요일 새벽 이 버튼을 눌러요.
        <br />
        빠진 만큼 채우기 = 검수에서 빼서 이번 주(다음 월요일까지) 나갈 논문이 모자랄 때만 그 차이만큼 찾아요. 날마다 1건씩 나가며 줄어드는 것은 채우지 않아요. Aside 루틴이 매일 이 버튼을 누르고, 새로 넣은 게 있으면 원장님께 알려요.
      </p>
      {fillNote && (
        <p role="status" data-fill-result className="mt-2 text-[13px] font-semibold text-status-doing">
          {fillNote}
        </p>
      )}
    </section>
  );
}
