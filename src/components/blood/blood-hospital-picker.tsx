"use client";

import { useId, useMemo, useState } from "react";
import { Check, ChevronsUpDown, Loader2, Plus, Search } from "lucide-react";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { registerBloodHospital } from "@/lib/actions/blood-hospital-actions";
import { bloodHospitalKey, findSameHospital, hospitalMatches, similarHospitals } from "@/lib/blood/hospital";
import type { BloodHospital } from "@/lib/types/blood";
import { HubBadge } from "@/components/blood/hub-badge";

/**
 * 혈액 거래 병원 고르기. 이름을 손으로 적지 않고 병원 목록에서 고른다 → 같은 병원이 여러 이름으로 갈라지지 않는다.
 * 다른 이름(부천비엔 등)으로도 찾아지고, 목록에 없을 때만 새 병원으로 등록한다 — 그 전에 비슷한 병원을 먼저 보여 준다.
 */
export function BloodHospitalPicker({
  value,
  label,
  hospitals,
  onPick,
  onRegistered,
  id,
}: {
  /** 고른 병원 id */
  value: string | null;
  /** 버튼에 보일 이름 (고른 병원 이름, 예전 기록이면 적혀 있던 이름) */
  label: string;
  hospitals: BloodHospital[];
  onPick: (h: BloodHospital) => void;
  onRegistered: (h: BloodHospital) => void;
  id?: string;
}) {
  const listId = useId();
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const [active, setActive] = useState(-1);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const filtered = useMemo(() => hospitals.filter((h) => hospitalMatches(h, q)).slice(0, 100), [hospitals, q]);
  const same = useMemo(() => (q.trim() ? findSameHospital(q, hospitals) : null), [hospitals, q]);
  const canRegister = bloodHospitalKey(q).length >= 2 && !same;
  /** 검색 결과에 안 나왔지만 이름이 비슷한 병원 (예: "부천비엔동물병원" → 비엔동물의료센터) */
  const similar = useMemo(
    () => (canRegister ? similarHospitals(q, hospitals).filter((h) => !filtered.some((f) => f.id === h.id)) : []),
    [canRegister, q, hospitals, filtered],
  );
  const rows = useMemo(() => [...filtered, ...similar], [filtered, similar]);
  const optionId = (i: number) => `${listId}-opt-${i}`;

  const pick = (h: BloodHospital) => {
    onPick(h);
    setOpen(false);
  };

  const register = async () => {
    if (busy || !canRegister) return;
    setBusy(true);
    setError("");
    try {
      const res = await registerBloodHospital(q);
      if (!res.ok) {
        setError(res.error);
        return;
      }
      const { existed: _existed, ...h } = res.data;
      void _existed;
      onRegistered(h);
      pick(h);
    } catch {
      setError("등록하지 못했어요. 잠시 뒤 다시 눌러 주세요.");
    } finally {
      setBusy(false);
    }
  };

  const Row = ({ h, i }: { h: BloodHospital; i: number }) => (
    <button
      id={optionId(i)}
      type="button"
      role="option"
      aria-selected={i === active}
      tabIndex={-1}
      onClick={() => pick(h)}
      onMouseMove={() => {
        if (active !== i) setActive(i);
      }}
      className={cn(
        "flex w-full items-center gap-2 rounded-md px-3 py-2.5 text-left text-[15px]",
        i === active ? "bg-accent ring-1 ring-inset ring-primary/40" : h.id === value && "bg-accent/60",
      )}
    >
      {h.id === value ? <Check className="size-4 shrink-0 text-primary" /> : <span className="w-4 shrink-0" />}
      <span className="min-w-0 flex-1">
        <span className="flex items-center gap-1.5">
          <span className="truncate font-medium">{h.name}</span>
          {h.dog_hub && <HubBadge />}
        </span>
        {h.aliases.length > 0 && <span className="block truncate text-xs text-muted-foreground">{h.aliases.join(", ")}</span>}
      </span>
    </button>
  );

  return (
    <Popover
      open={open}
      onOpenChange={(o) => {
        setOpen(o);
        if (!o) {
          setQ("");
          setError("");
        }
        setActive(-1);
      }}
    >
      <PopoverTrigger asChild>
        <Button
          id={id}
          type="button"
          variant="outline"
          role="combobox"
          aria-expanded={open}
          className="h-11 w-full justify-between gap-2 px-3 text-base font-normal"
        >
          <span className={cn("min-w-0 truncate", !label && "text-muted-foreground")}>{label || "병원 고르기"}</span>
          <span className="flex shrink-0 items-center gap-1.5">
            {hospitals.find((h) => h.id === value)?.dog_hub && <HubBadge />}
            <ChevronsUpDown className="size-4 opacity-50" />
          </span>
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-[min(26rem,calc(100vw-2rem))] p-0" align="start">
        <div className="flex items-center gap-2 border-b px-3 py-2">
          <Search className="size-4 shrink-0 text-muted-foreground" />
          <input
            autoFocus
            value={q}
            onChange={(e) => {
              setQ(e.target.value);
              setActive(e.target.value.trim() ? 0 : -1);
            }}
            onKeyDown={(e) => {
              if (e.key === "ArrowDown" || e.key === "ArrowUp") {
                e.preventDefault();
                if (rows.length === 0) return;
                const step = e.key === "ArrowDown" ? 1 : -1;
                const next = active < 0 ? (step > 0 ? 0 : rows.length - 1) : (active + step + rows.length) % rows.length;
                setActive(next);
                requestAnimationFrame(() => document.getElementById(optionId(next))?.scrollIntoView({ block: "nearest" }));
                return;
              }
              if (e.key !== "Enter" || e.nativeEvent.isComposing) return;
              e.preventDefault();
              if (active >= 0 && rows[active]) pick(rows[active]);
              else if (rows.length === 1) pick(rows[0]);
              else if (rows.length === 0 && canRegister) register();
            }}
            placeholder="병원 이름 검색 (예: 비엔, KABB)"
            aria-label="병원 이름 검색"
            role="combobox"
            aria-expanded
            aria-controls={listId}
            aria-autocomplete="list"
            aria-activedescendant={active >= 0 && rows[active] ? optionId(active) : undefined}
            className="flex-1 bg-transparent text-base outline-none placeholder:text-muted-foreground"
          />
        </div>
        <div id={listId} role="listbox" aria-label="병원" className="max-h-72 overflow-y-auto py-1">
          {filtered.map((h, i) => (
            <Row key={h.id} h={h} i={i} />
          ))}
          {similar.length > 0 && (
            <>
              <p className="px-3 pb-1 pt-2 text-xs font-semibold text-status-ask">혹시 이 병원인가요?</p>
              {similar.map((h, j) => (
                <Row key={h.id} h={h} i={filtered.length + j} />
              ))}
            </>
          )}
          {rows.length === 0 && !canRegister && <p className="px-3 py-4 text-center text-sm text-muted-foreground">맞는 병원이 없어요</p>}
        </div>
        {canRegister && (
          <div className="border-t p-1">
            <button
              type="button"
              onClick={register}
              disabled={busy}
              className="flex w-full items-center gap-2 rounded-md px-3 py-2.5 text-left text-sm font-semibold text-primary hover:bg-accent disabled:opacity-60"
            >
              {busy ? <Loader2 className="size-4 shrink-0 animate-spin" /> : <Plus className="size-4 shrink-0" />}
              <span className="min-w-0 truncate">&quot;{q.trim()}&quot; 새 병원으로 등록</span>
            </button>
          </div>
        )}
        {error && (
          <p role="alert" className="border-t px-3 py-2 text-[13px] font-medium text-status-late">
            {error}
          </p>
        )}
      </PopoverContent>
    </Popover>
  );
}
