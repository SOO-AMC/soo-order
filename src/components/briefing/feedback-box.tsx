"use client";

import { useId, useState, useSyncExternalStore } from "react";
import { Loader2, ThumbsDown, ThumbsUp } from "lucide-react";
import { cn } from "@/lib/utils";
import { sendPublicFeedback, setPaperFeedback } from "@/lib/actions/briefing-feedback-actions";
import { REASON_MAX, cleanReason, isVote, type FeedbackState, type FeedbackVote } from "@/lib/briefing/feedback";
import { genId } from "@/lib/utils/uid";

/**
 * 논문 추천 / 비추천 (2026-12-16 사용자 결정).
 * 누르면 바로 저장된다. 비추천이면 사유를 짧게 적는 칸이 열린다(안 적어도 된다). 같은 버튼을 다시 누르면 취소.
 * 모인 기록은 다음 논문을 고르는 AI 가 참고한다.
 *
 *  - mode "app": 로그인한 직원. 내가 누른 것은 서버에서 온다(initial)
 *  - mode "public": 공개 링크(/b, 로그인 없음). 이 브라우저가 누른 것은 이 브라우저에만 기억한다(서버에서 읽지 않는다)
 */
const STORE_KEY = "bf-feedback";
const VOTER_KEY = "bf-voter";
const STORE_EVENT = "bf-feedback-change";

function readStore(): string | null {
  try {
    return window.localStorage.getItem(STORE_KEY);
  } catch {
    return null;
  }
}
function subscribe(cb: () => void) {
  window.addEventListener("storage", cb);
  window.addEventListener(STORE_EVENT, cb);
  return () => {
    window.removeEventListener("storage", cb);
    window.removeEventListener(STORE_EVENT, cb);
  };
}
function parseStore(raw: string | null): Record<string, FeedbackState> {
  if (!raw) return {};
  try {
    const v = JSON.parse(raw) as unknown;
    return v && typeof v === "object" ? (v as Record<string, FeedbackState>) : {};
  } catch {
    return {};
  }
}
function writeStore(paperId: string, state: FeedbackState | null) {
  try {
    const all = parseStore(readStore());
    if (state) all[paperId] = state;
    else delete all[paperId];
    // 오래 쌓이지 않게 최근 200건만
    const keys = Object.keys(all);
    for (const k of keys.slice(0, Math.max(0, keys.length - 200))) delete all[k];
    window.localStorage.setItem(STORE_KEY, JSON.stringify(all));
    window.dispatchEvent(new Event(STORE_EVENT));
  } catch {
    // 저장소를 못 쓰는 브라우저: 이번 화면에서만 기억한다
  }
}
/** 이 브라우저의 값 (없으면 만든다). 저장소를 못 쓰면 이번 화면에서만 쓰는 값 */
function voterId(): string {
  try {
    const saved = window.localStorage.getItem(VOTER_KEY);
    if (saved && /^[A-Za-z0-9_-]{16,64}$/.test(saved)) return saved;
    const id = genId();
    window.localStorage.setItem(VOTER_KEY, id);
    return id;
  } catch {
    return genId();
  }
}

export function FeedbackBox({
  paperId,
  mode,
  initial = null,
  onChange,
  className,
}: {
  paperId: string;
  mode: "app" | "public";
  /** 앱: 내가 이미 누른 것 */
  initial?: FeedbackState | null;
  onChange?: (state: FeedbackState | null) => void;
  className?: string;
}) {
  const fieldId = useId();
  const raw = useSyncExternalStore(
    subscribe,
    () => (mode === "public" ? readStore() : null),
    () => null
  );
  const stored = mode === "public" ? (parseStore(raw)[paperId] ?? null) : null;
  /** 이 화면에서 방금 바꾼 값 (undefined = 아직 안 바꿈) */
  const [local, setLocal] = useState<FeedbackState | null | undefined>(undefined);
  const base = mode === "public" ? (stored && isVote(stored.vote) ? stored : null) : initial;
  const current = local !== undefined ? local : base;
  const [draft, setDraft] = useState<string | null>(null);
  const [busy, setBusy] = useState<"up" | "down" | "reason" | null>(null);
  const [error, setError] = useState("");
  const [sent, setSent] = useState(false);

  const text = draft ?? current?.reason ?? "";
  const cleaned = cleanReason(text);
  const reasonChanged = cleaned !== (current?.reason ?? null);

  /** 저장. 실패하면 보여 줄 글을 돌려준다 (서버가 던진 영어 오류는 그대로 보여 주지 않는다 — 로그인이 풀렸을 때 등) */
  const save = async (vote: FeedbackVote | null, reason: string | null): Promise<string | null> => {
    try {
      const res = mode === "app" ? await setPaperFeedback(paperId, vote, reason) : await sendPublicFeedback(paperId, voterId(), vote, reason);
      return res.ok ? null : res.error;
    } catch {
      return "보내지 못했어요. 잠시 뒤 다시 눌러 주세요.";
    }
  };

  const apply = (next: FeedbackState | null) => {
    setLocal(next);
    if (mode === "public") writeStore(paperId, next);
    onChange?.(next);
  };

  const press = async (vote: FeedbackVote) => {
    if (busy) return;
    const prev = current;
    const next: FeedbackState | null = prev?.vote === vote ? null : { vote, reason: null };
    setBusy(vote);
    setError("");
    setSent(false);
    setDraft(null);
    apply(next);
    const failed = await save(next?.vote ?? null, null);
    if (failed) {
      apply(prev);
      setError(failed);
    }
    setBusy(null);
  };

  const sendReason = async () => {
    if (busy || current?.vote !== "down" || !reasonChanged) return;
    setBusy("reason");
    setError("");
    const failed = await save("down", cleaned);
    if (failed) setError(failed);
    else {
      apply({ vote: "down", reason: cleaned });
      setDraft(null);
      setSent(true);
    }
    setBusy(null);
  };

  const btn = "inline-flex h-11 flex-1 items-center justify-center gap-1.5 rounded-xl text-[15px] font-semibold ring-1 ring-inset transition-colors disabled:opacity-60";
  const idle = "bg-transparent text-foreground ring-border hover:bg-muted/60";

  return (
    <section data-feedback={paperId} className={cn("rounded-2xl p-4 ring-1", mode === "public" ? "bg-white ring-[var(--bf-line)]" : "bg-card ring-border", className)} aria-label="이 논문 추천·비추천">
      <h2 className="text-[14px] font-semibold">이 논문, 도움이 됐나요?</h2>
      <p className="mt-0.5 text-[13px] text-muted-foreground">누른 의견은 다음 논문을 고를 때 참고해요.</p>
      <div className="mt-3 flex gap-2">
        <button
          type="button"
          aria-pressed={current?.vote === "up"}
          disabled={!!busy}
          onClick={() => press("up")}
          className={cn(btn, current?.vote === "up" ? "bg-status-done-bg text-status-done ring-status-done/40" : idle)}
        >
          {busy === "up" ? <Loader2 className="size-4 animate-spin" /> : <ThumbsUp className="size-4" />} 추천
        </button>
        <button
          type="button"
          aria-pressed={current?.vote === "down"}
          disabled={!!busy}
          onClick={() => press("down")}
          className={cn(btn, current?.vote === "down" ? "bg-status-late-bg text-status-late ring-status-late/40" : idle)}
        >
          {busy === "down" ? <Loader2 className="size-4 animate-spin" /> : <ThumbsDown className="size-4" />} 비추천
        </button>
      </div>

      {current?.vote === "up" && !error && (
        <p role="status" className="mt-2.5 text-[13px] font-medium text-status-done">
          추천했어요. 고맙습니다.
        </p>
      )}

      {current?.vote === "down" && (
        <div className="mt-3">
          <label htmlFor={fieldId} className="text-[13px] font-semibold text-subtle-foreground">
            어떤 점이 아쉬웠나요? <span className="font-normal text-muted-foreground">(안 적어도 돼요)</span>
          </label>
          <textarea
            id={fieldId}
            value={text}
            onChange={(e) => {
              setDraft(e.target.value);
              setSent(false);
            }}
            maxLength={REASON_MAX}
            rows={2}
            placeholder="예: 우리 병원에서 볼 일이 거의 없는 주제예요"
            className="mt-1.5 block w-full resize-none rounded-xl bg-transparent px-3 py-2 text-[15px] leading-6 outline-none ring-1 ring-inset ring-border placeholder:text-muted-foreground focus:ring-2 focus:ring-primary"
          />
          <div className="mt-2 flex items-center gap-3">
            <span className="text-xs tabular-nums text-muted-foreground">
              {[...text].length}/{REASON_MAX}
            </span>
            {sent && !reasonChanged && (
              <span role="status" className="min-w-0 flex-1 text-[13px] font-medium text-status-done">
                사유를 보냈어요. 고맙습니다.
              </span>
            )}
            <button
              type="button"
              onClick={sendReason}
              disabled={!!busy || !reasonChanged}
              className="ml-auto inline-flex h-9 shrink-0 items-center gap-1.5 rounded-lg bg-primary px-3.5 text-[13px] font-semibold text-primary-foreground disabled:opacity-50"
            >
              {busy === "reason" && <Loader2 className="size-3.5 animate-spin" />}
              {current.reason ? "사유 고쳐 보내기" : "사유 보내기"}
            </button>
          </div>
        </div>
      )}

      {error && (
        <p role="alert" className="mt-2.5 text-[13px] font-medium text-status-late">
          {error}
        </p>
      )}
    </section>
  );
}
