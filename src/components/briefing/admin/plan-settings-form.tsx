"use client";

import { useState } from "react";
import { Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { savePlanSettings } from "@/lib/actions/briefing-planner-actions";
import { PER_DAY_RANGE, type PlanSettings } from "@/lib/briefing/types";

/**
 * 하루 기본 건수 (관리자): 검수한 논문을 날마다 몇 건씩 넣을지(날짜별로는 검수 화면에서 따로 정한다) + 올리기 화면의 처음 칸 수.
 */
export function PlanSettingsForm({ initial }: { initial: PlanSettings }) {
  const [saved, setSaved] = useState(initial);
  const [perDay, setPerDay] = useState(initial.perDay);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const counts = Array.from({ length: PER_DAY_RANGE.max - PER_DAY_RANGE.min + 1 }, (_, i) => PER_DAY_RANGE.min + i);

  const save = async () => {
    if (busy) return;
    setBusy(true);
    setMessage(null);
    try {
      const res = await savePlanSettings({ perDay });
      if (!res.ok) return setMessage({ ok: false, text: res.error });
      setSaved(res.data);
      setMessage({ ok: true, text: `하루 ${res.data.perDay}건씩 나가요.` });
    } catch {
      setMessage({ ok: false, text: "저장하지 못했어요. 잠시 뒤 다시 눌러 주세요." });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="px-4 py-3.5">
      <div className="flex flex-wrap items-end gap-x-5 gap-y-3">
        <label className="grid gap-1.5">
          <span className="text-[13px] font-semibold text-subtle-foreground">하루 기본 건수</span>
          <select className="h-10 rounded-lg border border-input bg-background px-3 text-[15px] font-semibold tabular-nums" value={perDay} disabled={busy} onChange={(e) => setPerDay(Number(e.target.value))}>
            {counts.map((n) => (
              <option key={n} value={n}>
                {n}건
              </option>
            ))}
          </select>
        </label>
        <Button className="h-10 rounded-lg px-4" disabled={busy || perDay === saved.perDay} onClick={save}>
          {busy && <Loader2 className="size-4 animate-spin" />} 저장
        </Button>
      </div>
      <p className="mt-2 text-[13px] text-muted-foreground">
        검수한 논문을 하루 {perDay}건씩 비어 있는 날에 넣어요. 날짜마다 다르게 하려면 검수 화면의 &quot;발행 일정&quot;에서 바꿔요(0건 = 그날은 쉼, 하루 {PER_DAY_RANGE.max}건까지). 직접 붙여넣을 때도 칸이 {perDay}개 먼저 열려요.
      </p>
      {message && (
        <p role={message.ok ? "status" : "alert"} className={message.ok ? "mt-2 text-[13px] font-medium text-status-done" : "mt-2 text-[13px] font-medium text-status-late"}>
          {message.text}
        </p>
      )}
    </div>
  );
}
