"use client";

import { useEffect, useState } from "react";
import { Check, Copy, Link2, Loader2, Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { createReviewLink, listReviewLinks, revokeReviewLink, type ReviewLinkInfo } from "@/lib/actions/briefing-review-actions";
import { formatKstDateTime, kstDate } from "@/lib/briefing/kst";
import { copyText } from "@/lib/utils/clipboard";

const PERIODS = [30, 90, 180, 365] as const;

/**
 * 공부합시다 검수 링크 관리 (관리자). 링크를 받은 사람은 수오더 계정 없이 검수 화면을 연다.
 * 링크 주소는 만들 때 한 번만 보여 준다(서버에는 해시만 남는다) — 잃어버리면 새로 만들고 예전 것은 끈다.
 */
export function ReviewLinksPanel() {
  const [links, setLinks] = useState<ReviewLinkInfo[] | null>(null);
  const [error, setError] = useState("");
  const [label, setLabel] = useState("원장님");
  const [days, setDays] = useState<number>(180);
  const [forMessage, setForMessage] = useState(true);
  const [busy, setBusy] = useState<string | null>(null);
  const [created, setCreated] = useState<{ url: string; label: string } | null>(null);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    let active = true;
    listReviewLinks()
      .then((res) => {
        if (!active) return;
        if (res.ok) setLinks(res.data);
        else setError(res.error);
      })
      .catch(() => active && setError("링크 목록을 불러오지 못했어요."));
    return () => {
      active = false;
    };
  }, []);

  const create = async () => {
    if (busy) return;
    setBusy("create");
    setError("");
    setCopied(false);
    try {
      const res = await createReviewLink(label, days, forMessage);
      if (!res.ok) return setError(res.error);
      setCreated({ url: `${window.location.origin}/review/${res.data.token}`, label: res.data.info.label });
      setLinks((l) => [res.data.info, ...(l ?? [])]);
    } catch {
      setError("링크를 만들지 못했어요. 잠시 뒤 다시 눌러 주세요.");
    } finally {
      setBusy(null);
    }
  };

  const revoke = async (id: string) => {
    if (busy) return;
    setBusy(id);
    setError("");
    try {
      const res = await revokeReviewLink(id);
      if (!res.ok) return setError(res.error);
      setLinks((l) => (l ?? []).map((x) => (x.id === id ? { ...x, active: false, revokedAt: new Date().toISOString() } : x)));
    } catch {
      setError("링크를 끄지 못했어요.");
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="space-y-3 px-4 py-3.5">
      <p className="text-[13px] text-muted-foreground">
        링크를 받은 사람은 로그인 없이 검수 대기 논문을 승인·고치기·빼기하고, 날짜와 하루 건수를 정할 수 있어요. 수오더의 다른 화면은 열 수 없어요. 링크가 퍼지면 누구나 검수할 수 있으니 받을 사람에게만 보내 주세요.
        &quot;알림 메시지에 넣을 링크&quot;로 만들면 <a href="/briefing/admin/review/message" target="_blank" rel="noreferrer" className="font-semibold text-primary hover:underline">검수 알림 글</a>에 이 링크가 들어가요(가장 최근 것). Aside 루틴이 이 글을 네이버웍스로 원장님께 보내요.
      </p>

      <div className="flex flex-wrap items-end gap-2">
        <label className="grid gap-1">
          <span className="text-[12px] font-semibold text-subtle-foreground">받을 사람</span>
          <input value={label} onChange={(e) => setLabel(e.target.value)} maxLength={30} className="h-10 w-36 rounded-lg border border-input bg-background px-3 text-[15px]" />
        </label>
        <label className="grid gap-1">
          <span className="text-[12px] font-semibold text-subtle-foreground">쓸 수 있는 기간</span>
          <select value={days} onChange={(e) => setDays(Number(e.target.value))} className="h-10 rounded-lg border border-input bg-background px-3 text-[15px]">
            {PERIODS.map((d) => (
              <option key={d} value={d}>
                {d === 365 ? "1년" : `${d}일`}
              </option>
            ))}
          </select>
        </label>
        <label className="flex h-10 items-center gap-2 text-[13px] font-semibold text-subtle-foreground">
          <input type="checkbox" checked={forMessage} onChange={(e) => setForMessage(e.target.checked)} className="size-4" />
          알림 메시지에 넣을 링크
        </label>
        <Button className="h-10 rounded-lg px-4" disabled={!!busy || !label.trim()} onClick={create}>
          {busy === "create" ? <Loader2 className="size-4 animate-spin" /> : <Plus className="size-4" />} 링크 만들기
        </Button>
      </div>

      {created && (
        <div className="rounded-xl bg-status-done-bg px-3.5 py-3 text-[13px] text-status-done">
          <p className="font-bold">{created.label} 검수 링크를 만들었어요. 이 주소는 지금 한 번만 보여요.</p>
          <div className="mt-2 flex items-center gap-2">
            <code className="min-w-0 flex-1 truncate rounded-md bg-background px-2 py-1.5 text-[12px] text-foreground ring-1 ring-border">{created.url}</code>
            <Button
              size="sm"
              variant="outline"
              className="h-8 shrink-0 gap-1 px-2.5 text-xs"
              onClick={async () => {
                setCopied(await copyText(created.url));
              }}
            >
              {copied ? <Check className="size-3.5" /> : <Copy className="size-3.5" />} {copied ? "복사됨" : "복사"}
            </Button>
          </div>
        </div>
      )}

      {error && (
        <p role="alert" className="text-[13px] font-medium text-status-late">
          {error}
        </p>
      )}

      {links && links.length > 0 && (
        <ul className="divide-y divide-border rounded-lg ring-1 ring-border">
          {links.map((l) => (
            <li key={l.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2.5">
              <Link2 className="size-4 text-subtle-foreground" />
              <span className="text-sm font-semibold">{l.label}</span>
              <span className="text-xs text-muted-foreground">
                {l.active ? `${kstDate(new Date(l.expiresAt)).replace(/-/g, ".")}까지` : l.revokedAt ? "꺼짐" : "기간 지남"}
                {l.lastUsedAt ? ` · 마지막 사용 ${formatKstDateTime(l.lastUsedAt)}` : " · 아직 안 씀"}
                {l.forMessage ? " · 알림 메시지용" : ""}
              </span>
              {l.active && (
                <Button variant="ghost" size="sm" className="ml-auto h-8 px-2.5 text-xs text-status-late" disabled={!!busy} onClick={() => revoke(l.id)}>
                  {busy === l.id ? <Loader2 className="size-3.5 animate-spin" /> : "끄기"}
                </Button>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
