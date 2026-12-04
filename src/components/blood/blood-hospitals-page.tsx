"use client";

import { useMemo, useState } from "react";
import { GitMerge, Loader2, Pencil, Plus, X } from "lucide-react";
import { PageHeader } from "@/components/page-header";
import { BackButton } from "@/components/back-button";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { SearchableSelect } from "@/components/ui/searchable-select";
import { SearchField } from "@/components/workspace/filter-bar";
import { ListSkeleton, EmptyState, StaleNotice } from "@/components/workspace/feedback";
import { useAuth } from "@/hooks/use-auth";
import { useCachedLoad } from "@/hooks/use-cached-load";
import { screenKey } from "@/lib/utils/screen-cache";
import { HubBadge } from "@/components/blood/hub-badge";
import { cn } from "@/lib/utils";
import { hospitalMatches } from "@/lib/blood/hospital";
import {
  addBloodHospitalAlias,
  fetchBloodHospitalDirectory,
  mergeBloodHospitals,
  removeBloodHospitalAlias,
  renameBloodHospital,
  setBloodHospitalHub,
} from "@/lib/actions/blood-hospital-actions";
import type { BloodActionResult, BloodHospitalEntry } from "@/lib/types/blood";

/** 병원 목록 읽기 — 실패는 오류로 던져 화면 기억(useCachedLoad)이 구분하게 한다 */
const loadHospitals = () =>
  fetchBloodHospitalDirectory().then((res) => {
    if (!res.ok) throw new Error(res.error);
    return res.data;
  });

/**
 * 혈액 병원 관리 (관리자). 같은 병원이 여러 이름으로 갈라졌으면 합치고, 강아지 혈액 거점병원을 지정한다.
 * 거점병원에서 받은 강아지 혈액은 명세서·금액을 챙기지 않는다 (고양이 혈액·출고는 정산).
 */
export function BloodHospitalsPage() {
  const { userId } = useAuth();
  // 조금 전에 본 목록이 있으면 먼저 보여 주고, 뒤에서 항상 새로 읽어 바꾼다
  const { data: list, error: loadError, stale, reload } = useCachedLoad<BloodHospitalEntry[]>(screenKey("blood-hospitals", userId), loadHospitals);
  const [query, setQuery] = useState("");
  const visible = useMemo(
    () => (list ?? []).filter((h) => hospitalMatches({ name: h.name, aliases: h.aliases.map((a) => a.alias) }, query)),
    [list, query],
  );

  return (
    <div className="mx-auto max-w-md md:max-w-2xl lg:max-w-3xl">
      <PageHeader title="혈액 병원 관리" leading={<BackButton fallbackHref="/blood" />} description={list ? `${list.length}곳` : undefined} />
      <div className="space-y-3 p-4 lg:px-6">
        <p className="rounded-xl bg-card px-4 py-3 text-[13px] leading-relaxed text-subtle-foreground ring-1 ring-border">
          <HubBadge long className="mr-1 align-[1px]" /> 병원에서 <b className="text-foreground">받은 강아지 혈액</b>은 거래명세서·금액을 챙기지 않아요.
          고양이 혈액과 보낸 혈액은 거점병원이어도 정산해요. 같은 병원이 따로 보이면 <b className="text-foreground">합치기</b>로 하나로 묶어 주세요.
        </p>
        <SearchField id="hospital-search" value={query} onChange={setQuery} placeholder="병원 이름 검색" />

        {stale && <StaleNotice />}
        {loadError ? (
          <div className="rounded-xl bg-card ring-1 ring-border">
            <EmptyState title="병원 목록을 불러오지 못했어요" description={loadError} />
          </div>
        ) : !list ? (
          <ListSkeleton rows={6} />
        ) : visible.length === 0 ? (
          <div className="rounded-xl bg-card ring-1 ring-border">
            <EmptyState title="맞는 병원이 없어요" description="검색어를 바꿔 보세요." />
          </div>
        ) : (
          <ul className="space-y-2">
            {visible.map((h) => (
              <HospitalCard key={h.id} h={h} all={list} onChanged={reload} />
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}

function HospitalCard({ h, all, onChanged }: { h: BloodHospitalEntry; all: BloodHospitalEntry[]; onChanged: () => void }) {
  const [mode, setMode] = useState<"none" | "rename" | "alias" | "merge">("none");
  const [text, setText] = useState("");
  const [target, setTarget] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const run = async (fn: () => Promise<BloodActionResult<unknown>>) => {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      const res = await fn();
      if (!res.ok) {
        setError(res.error);
        return;
      }
      setMode("none");
      setText("");
      setTarget(null);
      onChanged();
    } catch {
      setError("처리하지 못했어요. 잠시 뒤 다시 눌러 주세요.");
    } finally {
      setBusy(false);
    }
  };

  const open = (m: typeof mode) => {
    setMode(mode === m ? "none" : m);
    setText(m === "rename" ? h.name : "");
    setTarget(null);
    setError("");
  };

  const targetEntry = all.find((x) => x.id === target);

  return (
    <li className="rounded-xl bg-card px-4 py-3.5 ring-1 ring-border">
      <div className="flex items-start gap-2">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-[15px] font-bold">{h.name}</span>
            {h.dog_hub && <HubBadge long />}
          </div>
          <p className="mt-0.5 text-[13px] tabular-nums text-muted-foreground">기록 {h.records}건</p>
        </div>
        <Button
          type="button"
          variant={h.dog_hub ? "outline" : "secondary"}
          disabled={busy}
          onClick={() => run(() => setBloodHospitalHub(h.id, !h.dog_hub))}
          className="h-8 shrink-0 rounded-lg px-2.5 text-[12px]"
        >
          {h.dog_hub ? "거점 해제" : "강아지 거점으로"}
        </Button>
      </div>

      <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
        {h.aliases.map((a) => (
          <span key={a.id} className="inline-flex items-center gap-1 rounded-full bg-muted py-1 pl-2.5 pr-1 text-[12px] text-subtle-foreground ring-1 ring-border">
            {a.alias}
            <button
              type="button"
              aria-label={`다른 이름 ${a.alias} 지우기`}
              disabled={busy}
              onClick={() => run(() => removeBloodHospitalAlias(a.id))}
              className="grid size-4 place-items-center rounded-full hover:bg-background hover:text-foreground"
            >
              <X className="size-3" />
            </button>
          </span>
        ))}
        <ToolButton on={mode === "alias"} onClick={() => open("alias")} icon={Plus}>
          다른 이름
        </ToolButton>
        <ToolButton on={mode === "rename"} onClick={() => open("rename")} icon={Pencil}>
          이름 바꾸기
        </ToolButton>
        <ToolButton on={mode === "merge"} onClick={() => open("merge")} icon={GitMerge}>
          합치기
        </ToolButton>
      </div>

      {(mode === "alias" || mode === "rename") && (
        <form
          className="mt-2.5 flex gap-1.5"
          onSubmit={(e) => {
            e.preventDefault();
            run(() => (mode === "alias" ? addBloodHospitalAlias(h.id, text) : renameBloodHospital(h.id, text)));
          }}
        >
          <Input
            autoFocus
            value={text}
            onChange={(e) => setText(e.target.value)}
            placeholder={mode === "alias" ? "예: 부천비엔" : "새 이름"}
            aria-label={mode === "alias" ? "다른 이름" : "새 이름"}
            className="h-9"
          />
          <Button type="submit" disabled={busy || !text.trim()} className="h-9 shrink-0 rounded-lg px-3 text-[13px]">
            {busy ? <Loader2 className="size-4 animate-spin" /> : mode === "alias" ? "더하기" : "바꾸기"}
          </Button>
        </form>
      )}

      {mode === "merge" && (
        <div className="mt-2.5 space-y-2 rounded-lg bg-muted/60 p-2.5">
          <p className="text-[13px] text-subtle-foreground">
            <b className="text-foreground">{h.name}</b>을(를) 어느 병원으로 합칠까요?
          </p>
          <SearchableSelect
            value={target}
            onChange={setTarget}
            placeholder="합칠 병원 고르기"
            options={all
              .filter((x) => x.id !== h.id)
              .map((x) => ({ value: x.id, label: `${x.name}${x.dog_hub ? " (거점)" : ""}`, keywords: x.aliases.map((a) => a.alias).join(" ") }))}
          />
          {targetEntry && (
            <div className="flex flex-wrap items-center gap-2">
              <p className="min-w-0 flex-1 text-[13px] leading-relaxed">
                기록 {h.records}건이 <b>{targetEntry.name}</b>(으)로 옮겨지고, &quot;{h.name}&quot;은 다른 이름으로 남아요.
                {h.dog_hub !== targetEntry.dog_hub && (
                  <span className="block text-status-ask">거점 표시는 {targetEntry.name} 기준({targetEntry.dog_hub ? "거점" : "거점 아님"})을 따라요.</span>
                )}
              </p>
              <Button type="button" disabled={busy} onClick={() => run(() => mergeBloodHospitals(h.id, targetEntry.id))} className="h-9 rounded-lg px-3 text-[13px]">
                {busy ? <Loader2 className="size-4 animate-spin" /> : "합치기"}
              </Button>
            </div>
          )}
        </div>
      )}

      {error && (
        <p role="alert" className="mt-2 text-[13px] font-medium text-status-late">
          {error}
        </p>
      )}
    </li>
  );
}

function ToolButton({ on, onClick, icon: Icon, children }: { on: boolean; onClick: () => void; icon: typeof Plus; children: React.ReactNode }) {
  return (
    <button
      type="button"
      aria-pressed={on}
      onClick={onClick}
      className={cn(
        "inline-flex h-7 items-center gap-1 rounded-full px-2.5 text-[12px] font-semibold transition-colors",
        on ? "bg-foreground text-background" : "text-muted-foreground hover:bg-muted hover:text-foreground",
      )}
    >
      <Icon className="size-3.5" aria-hidden="true" />
      {children}
    </button>
  );
}
