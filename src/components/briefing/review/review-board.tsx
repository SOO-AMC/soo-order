"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { CalendarDays, CheckCircle2, ChevronLeft, ChevronRight, CircleAlert, ClipboardCheck, FileText, Loader2, Minus, Pencil, Plus, RotateCcw, Undo2, X } from "lucide-react";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { PaperCard } from "@/components/briefing/paper-card";
import { PaperDetail } from "@/components/briefing/paper-detail";
import { CardEditDialog } from "@/components/briefing/admin/card-edit-dialog";
import { EditSaveBar, EditableBriefCard, EditableBriefDetail, useInlineCardEdit } from "@/components/briefing/review/inline-card-editor";
import { canInlineEdit } from "@/lib/briefing/card-edit";
import {
  approveReviewPaper,
  fetchReviewBoard,
  moveReviewPaper,
  rejectReviewPaper,
  resetReviewPaper,
  saveReviewCard,
  setReviewDayCount,
  type ReviewBoard as Board,
  type ReviewPaper,
  type ScheduleDay,
  type ScheduleItem,
} from "@/lib/actions/briefing-review-actions";
import { formatIssueDate } from "@/lib/briefing/kst";
import { CATEGORY_LABEL, type CategoryKey, type PaperCardContent } from "@/lib/briefing/schema";
import { PER_DAY_RANGE } from "@/lib/briefing/types";

/** "2026.11.16 (월)" → "11.16 (월)" */
const shortDate = (d: string) => formatIssueDate(d).slice(5);
const catLabel = (c: string | null) => (c && c in CATEGORY_LABEL ? CATEGORY_LABEL[c as CategoryKey].ko : null);

type Tab = "pending" | "schedule" | "rejected";
/** 빼기: 성공하면 true (note = 뺀 이유, replace = 같은 분야 새 후보 찾기) */
type RejectFn = (id: string, note: string, replace: boolean) => Promise<boolean>;

/**
 * 공부합시다 검수 화면 — 검수 링크(/review/…, 계정 없이)와 관리자(/briefing/admin/review)가 같이 쓴다.
 * token = 링크 비밀값, null = 로그인한 관리자.
 *
 * ① 검수 대기: 한 장씩 보고 승인 / 카드 고치기 / 빼기. 승인할 때 날짜를 고르면 그날, 안 고르면 가장 가까운 빈 날.
 * ② 발행 일정: 날짜별 건수(− +, 0 = 쉼)와 들어간 논문. 논문마다 날짜 바꾸기·자동·보류·승인 취소·빼기(승인한 논문도 뺄 수 있다 — 모자란 만큼 새로 찾는다).
 * ③ 뺀 논문: 사유와 되살리기.
 */
export function ReviewBoard({
  token,
  initialPaperId = null,
  initialEdit = false,
}: {
  token: string | null;
  /** 이 논문부터 연다 (관리 탭 목록에서 누른 논문) */
  initialPaperId?: string | null;
  /** 그 논문을 고치는 상태로 연다 (관리 탭 "글 고치기") */
  initialEdit?: boolean;
}) {
  const [board, setBoard] = useState<Board | null>(null);
  const [loadError, setLoadError] = useState("");
  const [tab, setTab] = useState<Tab>("pending");
  const [idx, setIdx] = useState(0);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  /** 열자마자 고치는 상태로 열 논문 — 앞뒤로 넘기면 끈다 */
  const [autoEditId, setAutoEditId] = useState<string | null>(initialEdit ? initialPaperId : null);

  const reload = useCallback(async () => {
    try {
      const res = await fetchReviewBoard(token);
      if (res.ok) {
        setBoard(res.data);
        setLoadError("");
      } else setLoadError(res.error);
    } catch {
      setLoadError("불러오지 못했어요. 잠시 뒤 다시 열어 주세요.");
    }
  }, [token]);

  useEffect(() => {
    let active = true;
    fetchReviewBoard(token)
      .then((res) => {
        if (!active) return;
        if (!res.ok) return setLoadError(res.error);
        setBoard(res.data);
        if (initialPaperId) {
          const i = res.data.pending.findIndex((p) => p.id === initialPaperId);
          if (i >= 0) setIdx(i);
          else {
            setAutoEditId(null);
            setNotice("고르신 논문은 이미 검수했거나 뺀 논문이에요. 발행 일정·뺀 논문 탭에서 찾아 주세요.");
          }
        }
      })
      .catch(() => active && setLoadError("불러오지 못했어요. 잠시 뒤 다시 열어 주세요."));
    return () => {
      active = false;
    };
  }, [token, initialPaperId]);

  /** 서버 호출 공통: 하나씩, 실패하면 문구, 성공하면 목록 다시 읽기 */
  const act = async <T,>(key: string, fn: () => Promise<{ ok: true; data: T } | { ok: false; error: string }>, done?: (data: T) => string | void) => {
    if (busy) return false;
    setBusy(key);
    setError("");
    setNotice("");
    try {
      const res = await fn();
      if (!res.ok) {
        setError(res.error);
        return false;
      }
      const msg = done?.(res.data);
      if (msg) setNotice(msg);
      await reload();
      return true;
    } catch {
      setError("처리하지 못했어요. 잠시 뒤 다시 눌러 주세요.");
      return false;
    } finally {
      setBusy(null);
    }
  };

  if (loadError && !board) {
    return (
      <div className="rounded-2xl bg-card px-5 py-12 text-center ring-1 ring-border">
        <CircleAlert className="mx-auto size-8 text-status-late" />
        <p className="mt-3 text-[15px] font-semibold">{loadError}</p>
      </div>
    );
  }
  if (!board) {
    return (
      <div className="grid place-items-center py-20 text-muted-foreground">
        <Loader2 className="size-6 animate-spin" />
      </div>
    );
  }

  const pending = board.pending;
  const cur = pending[Math.min(idx, Math.max(0, pending.length - 1))] ?? null;
  const upcoming = board.days.filter((d) => !d.locked);
  const nextEmpty = upcoming.find((d) => d.date >= board.firstDate && d.count > 0 && d.papers.length < d.count);

  /** 승인·빼기 뒤에는 다음 논문과 위쪽 안내 문구가 보이게 맨 위로 */
  const toTop = (ok: boolean) => {
    if (ok) window.scrollTo({ top: 0, behavior: "smooth" });
    return ok;
  };

  return (
    // @container: 2단은 화면 폭이 아니라 이 칸의 폭으로 정한다(관리자 화면은 사이드바만큼 좁다)
    <div className="@container space-y-4">
      {/* 한 줄 상황 */}
      <div className={cn("flex flex-wrap items-center gap-x-3 gap-y-1 rounded-xl px-4 py-3 text-sm", board.stock <= 2 ? "bg-status-ask-bg text-status-ask" : "bg-status-done-bg text-status-done")}>
        {board.stock <= 2 ? <CircleAlert className="size-[18px] shrink-0" /> : <CheckCircle2 className="size-[18px] shrink-0" />}
        <b className="font-bold">{board.stock === 0 ? "검수 끝난 논문이 예약돼 있지 않아요" : `앞으로 ${board.stock}일치가 예약됐어요`}</b>
        <span className="text-[13px] font-medium opacity-90">
          하루 기본 {board.perDay}건 · 검수 대기 {pending.length}건{nextEmpty ? ` · 다음 빈 날 ${shortDate(nextEmpty.date)}` : ""}
        </span>
      </div>

      {/* 탭 */}
      <div className="flex rounded-lg bg-muted p-0.5" role="tablist">
        {(
          [
            ["pending", `검수 대기 ${pending.length}`],
            ["schedule", "발행 일정"],
            ["rejected", `뺀 논문 ${board.rejected.length}`],
          ] as const
        ).map(([k, label]) => (
          <button
            key={k}
            type="button"
            role="tab"
            aria-selected={tab === k}
            onClick={() => setTab(k)}
            className={cn("flex-1 rounded-md px-3 py-2 text-[13px] font-semibold transition-colors", tab === k ? "bg-card text-foreground shadow-sm" : "text-muted-foreground")}
          >
            {label}
          </button>
        ))}
      </div>

      {error && (
        <p role="alert" className="rounded-xl bg-status-late-bg px-4 py-3 text-sm font-medium text-status-late">
          {error}
        </p>
      )}
      {notice && (
        <p role="status" className="rounded-xl bg-status-doing-bg px-4 py-3 text-sm font-medium text-status-doing">
          {notice}
        </p>
      )}

      {tab === "pending" &&
        (cur ? (
          <PendingView
            key={cur.id}
            paper={cur}
            index={Math.min(idx, pending.length - 1)}
            total={pending.length}
            firstDate={board.firstDate}
            busy={busy}
            startEditing={autoEditId === cur.id}
            onPrev={() => {
              setAutoEditId(null);
              setIdx((i) => Math.max(0, i - 1));
            }}
            onNext={() => {
              setAutoEditId(null);
              setIdx((i) => Math.min(pending.length - 1, i + 1));
            }}
            onApprove={async (date) =>
              toTop(await act(`approve-${cur.id}`, () => approveReviewPaper(token, cur.id, date), (d) => (d.date ? `승인했어요. ${formatIssueDate(d.date)} 08:30에 나가요.` : "승인했어요. 비어 있는 날이 생기면 들어가요.")))
            }
            onReject={async (note, replace) =>
              toTop(await act(`reject-${cur.id}`, () => rejectReviewPaper(token, cur.id, note, replace), (d) =>
                d.replacing ? "뺐어요. 같은 분야 새 후보를 찾고 있어요 — 1분쯤 뒤 화면을 새로 고치면 검수 대기에 들어와 있어요." : "뺐어요. \"뺀 논문\"에서 되살릴 수 있어요."
              ))
            }
            onSaveCard={async (card) => {
              try {
                const res = await saveReviewCard(token, cur.id, card);
                if (!res.ok) return { error: res.error, warnings: 0 };
                setNotice(res.data.warnings.length > 0 ? `고쳤어요. 원문과 다를 수 있는 곳이 ${res.data.warnings.length}군데 있어요.` : "고쳤어요. 확인하고 승인해 주세요.");
                await reload();
                return { error: null, warnings: res.data.warnings.length };
              } catch {
                return { error: "저장하지 못했어요. 잠시 뒤 다시 눌러 주세요.", warnings: 0 };
              }
            }}
          />
        ) : (
          <div className="rounded-2xl bg-card px-5 py-12 text-center ring-1 ring-border">
            <ClipboardCheck className="mx-auto size-9 text-status-done" />
            <p className="mt-3 text-lg font-bold">검수할 논문이 없어요</p>
            <p className="mt-1 text-sm text-muted-foreground">새 논문이 들어오면 여기에 쌓여요.</p>
          </div>
        ))}

      {tab === "schedule" && (
        <ScheduleView
          board={board}
          busy={busy}
          onCount={(date, count) => act(`count-${date}`, () => setReviewDayCount(token, date, count))}
          onMove={(id, target) =>
            act(`move-${id}`, () => moveReviewPaper(token, id, target), (d) => (target === "hold" ? "날짜 미정에 잡아 뒀어요. 나가지 않아요." : d.date ? `${formatIssueDate(d.date)}로 옮겼어요.` : "비어 있는 날이 생기면 들어가요."))
          }
          onReset={(id) => act(`reset-${id}`, () => resetReviewPaper(token, id), () => "승인을 취소했어요. 검수 대기로 돌아갔어요.")}
          onReject={(id, note, replace) =>
            act(`reject-${id}`, () => rejectReviewPaper(token, id, note, replace), (d) =>
              d.replacing
                ? "발행 일정에서 뺐어요. 같은 분야 새 후보를 찾고 있어요 — 1분쯤 뒤 화면을 새로 고치면 검수 대기에 들어와 있어요."
                : "발행 일정에서 뺐어요. 모자란 만큼은 다음 채우기(매일 오후 2시) 때 새 논문이 검수 대기에 들어와요. \"뺀 논문\"에서 되살릴 수 있어요."
            )
          }
        />
      )}

      {tab === "rejected" && (
        <section className="rounded-xl bg-card ring-1 ring-border">
          {board.rejected.length === 0 ? (
            <p className="px-5 py-10 text-center text-sm text-muted-foreground">뺀 논문이 없어요.</p>
          ) : (
            <ul>
              {board.rejected.map((r, i) => (
                <li key={r.id} className={cn("flex items-start gap-3 px-4 py-3", i > 0 && "border-t border-border")}>
                  <span className="min-w-0 flex-1">
                    <span className="block text-sm font-semibold">{r.headline ?? "(제목 없음)"}</span>
                    <span className="mt-0.5 block text-xs text-muted-foreground">
                      {shortDate(r.at.slice(0, 10))} {r.by ? `· ${r.by}` : ""} {r.note ? `· ${r.note}` : ""}
                    </span>
                  </span>
                  <Button variant="outline" size="sm" className="h-8 shrink-0 gap-1 px-2.5 text-xs" disabled={!!busy} onClick={() => act(`reset-${r.id}`, () => resetReviewPaper(token, r.id), () => "검수 대기로 되살렸어요.")}>
                    <RotateCcw className="size-3.5" /> 되살리기
                  </Button>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}
    </div>
  );
}

// ── 검수 대기: 한 장씩 ─────────────────────────────────────────────────

function PendingView({
  paper,
  index,
  total,
  firstDate,
  busy,
  onPrev,
  onNext,
  onApprove,
  onReject,
  onSaveCard,
  startEditing = false,
}: {
  paper: ReviewPaper;
  index: number;
  total: number;
  firstDate: string;
  busy: string | null;
  onPrev: () => void;
  onNext: () => void;
  onApprove: (date: string | null) => Promise<boolean>;
  onReject: (note: string, replace: boolean) => Promise<boolean>;
  /** 저장. error = 사람 말 오류(없으면 null), warnings = 저장한 글에서 원문에 없는 숫자·용어 수 */
  onSaveCard: (card: PaperCardContent) => Promise<{ error: string | null; warnings: number }>;
  /** 열자마자 고치는 상태로 (관리 탭 "글 고치기") */
  startEditing?: boolean;
}) {
  /** null = 자동(가장 가까운 빈 날) */
  const [date, setDate] = useState<string | null>(paper.pinned ? paper.date : null);
  const [rejecting, setRejecting] = useState(false);
  const [note, setNote] = useState("");
  /** 빼면 같은 분야 새 후보 찾기 (자동으로 찾은 논문만) */
  const [replace, setReplace] = useState(true);
  const card = paper.card;
  /** 한 문단형이 아닌 카드(직접 붙여넣은 논문 등)는 예전 고치기 창 */
  const [editOpen, setEditOpen] = useState(() => startEditing && !!card && !canInlineEdit(card));
  /** 카드 위에서 바로 고치기 (inline-card-editor.tsx) */
  /** 방금 저장한 글의 경고 수 (저장하고 승인이 바로 승인해도 되는지 본다) */
  const savedWarnings = useRef(0);
  const saveCard = async (next: PaperCardContent) => {
    const res = await onSaveCard(next);
    savedWarnings.current = res.warnings;
    return res.error;
  };
  const edit = useInlineCardEdit({ paperId: paper.id, card, onSave: saveCard, startEditing });
  const draft = edit.draft;
  const editing = edit.editing;
  const [rawOpen, setRawOpen] = useState(startEditing);
  /** 방금 저장했다 → 승인 칸을 눈에 띄게 (고친 뒤 무엇을 누를지 바로 보이게) */
  const [justSaved, setJustSaved] = useState(false);
  const [approving, setApproving] = useState(false);
  const working = !!busy || editing;
  const meta = [paper.sourceUrl ?? "", paper.doi ?? ""];

  const startEdit = () => {
    setJustSaved(false);
    if (edit.start()) setRawOpen(true);
    else if (card) setEditOpen(true);
  };
  /**
   * 저장하고 승인: 고친 글을 저장한 뒤 바로 승인한다 (고친 곳이 없으면 그대로 승인).
   * 저장한 글에 원문에 없는 숫자·용어가 있으면 승인하지 않고 멈춘다 — 위 안내를 보고 직접 승인을 누르게.
   */
  const saveAndApprove = async () => {
    if (approving) return;
    setApproving(true);
    try {
      if (edit.dirty) {
        if (!(await edit.save())) return;
        if (savedWarnings.current > 0) {
          setJustSaved(true);
          return;
        }
      } else edit.cancel();
      await onApprove(date);
    } finally {
      setApproving(false);
    }
  };
  const editBar = (className: string) => (
    <EditSaveBar edit={edit} className={className} approve={{ run: saveAndApprove, busy: approving || !!busy }} onSaved={() => setJustSaved(true)} />
  );

  /** 승인 · 고치기 · 빼기 — 휴대폰은 화면 아래에 붙이고(엄지로), PC 는 카드 밑에 둔다 */
  const actionBar = (className: string) => (
    <div className={cn("space-y-2 rounded-2xl bg-card p-3", justSaved ? "ring-2 ring-primary/50" : "ring-1 ring-border", className)}>
      {justSaved && (
        <p role="status" className="flex items-center gap-1.5 text-[13px] font-semibold text-primary">
          <CheckCircle2 className="size-3.5" /> 저장했어요. {paper.warnings.length > 0 ? "위 안내(원문과 다를 수 있는 곳)를 확인하고" : "내용을 확인하고"} 승인을 눌러 주세요.
        </p>
      )}
      <div className="flex flex-wrap items-center gap-2 text-[13px]">
        <CalendarDays className="size-4 text-subtle-foreground" />
        <span className="font-semibold text-subtle-foreground">나갈 날</span>
        <select
          aria-label="나갈 날"
          value={date === null ? "auto" : "pick"}
          disabled={working}
          onChange={(e) => setDate(e.target.value === "auto" ? null : (date ?? firstDate))}
          className="h-8 min-w-0 rounded-lg border border-input bg-background px-2 text-[13px] font-semibold"
        >
          <option value="auto">자동 (가장 가까운 빈 날)</option>
          <option value="pick">날짜 고르기</option>
        </select>
        {date !== null && (
          <input
            type="date"
            aria-label="날짜"
            value={date}
            min={firstDate}
            disabled={working}
            onChange={(e) => setDate(e.target.value || null)}
            className="h-8 rounded-lg border border-input bg-background px-2 text-[13px] font-semibold tabular-nums"
          />
        )}
      </div>

      {rejecting ? (
        <form
          className="flex flex-wrap gap-2"
          onSubmit={async (e) => {
            e.preventDefault();
            if (await onReject(note, paper.auto && replace)) setRejecting(false);
          }}
        >
          <input
            autoFocus
            value={note}
            onChange={(e) => setNote(e.target.value)}
            placeholder="뺀 이유 (선택)"
            aria-label="뺀 이유"
            maxLength={300}
            className="h-11 min-w-0 flex-1 rounded-xl border border-input bg-background px-3 text-[15px]"
          />
          <Button type="submit" variant="destructive" className="h-11 rounded-xl px-4 font-bold" disabled={working}>
            {busy?.startsWith("reject") ? <Loader2 className="size-4 animate-spin" /> : "빼기"}
          </Button>
          <Button type="button" variant="ghost" className="h-11 rounded-xl px-3" onClick={() => setRejecting(false)} aria-label="빼기 취소">
            <X className="size-4" />
          </Button>
          {paper.auto && (
            <label className="flex w-full items-center gap-2 text-[13px] text-subtle-foreground">
              <input type="checkbox" checked={replace} onChange={(e) => setReplace(e.target.checked)} className="size-4" />
              같은 분야({catLabel(paper.category) ?? "같은 분야"}) 새 후보 찾아 넣기
            </label>
          )}
        </form>
      ) : (
        <div className="grid grid-cols-[1fr_auto_auto] gap-2">
          <Button className="h-11 rounded-xl text-[16px] font-bold" disabled={working || !card} onClick={() => onApprove(date)}>
            {busy?.startsWith("approve") ? <Loader2 className="size-5 animate-spin" /> : <CheckCircle2 className="size-5" />} 승인
          </Button>
          <Button variant="outline" className="h-11 rounded-xl px-3.5 font-semibold" disabled={working || !card} onClick={startEdit}>
            <Pencil className="size-4" /> 고치기
          </Button>
          <Button variant="outline" className="h-11 rounded-xl px-3.5 font-semibold text-status-late" disabled={working} onClick={() => setRejecting(true)}>
            <X className="size-4" /> 빼기
          </Button>
        </div>
      )}
    </div>
  );

  return (
    <section className="space-y-3 @[880px]:grid @[880px]:grid-cols-[400px_minmax(0,1fr)] @[880px]:items-start @[880px]:gap-6 @[880px]:space-y-0">
      {/* 왼쪽(넓은 칸): 승인 칸 + 직원 휴대폰에 보이는 카드 — 해설을 내려 읽는 동안 따라온다.
          승인 칸을 카드 위에 둬야 낮은 노트북 화면에서도 늘 보인다. */}
      <div className="space-y-3 @[880px]:sticky @[880px]:top-[var(--review-sticky-top,1rem)]">
        <div className="flex items-center gap-2">
          <Button variant="outline" size="icon" className="size-9 rounded-lg" aria-label="앞 논문" disabled={index === 0 || working} onClick={onPrev}>
            <ChevronLeft className="size-4" />
          </Button>
          <p className="flex-1 text-center text-sm font-semibold tabular-nums">
            {index + 1} / {total}
            {catLabel(paper.category) && <span className="ml-2 text-muted-foreground">{catLabel(paper.category)}</span>}
          </p>
          <Button variant="outline" size="icon" className="size-9 rounded-lg" aria-label="다음 논문" disabled={index >= total - 1 || working} onClick={onNext}>
            <ChevronRight className="size-4" />
          </Button>
        </div>

        {paper.ruleCard && (
          <p className="rounded-xl bg-status-ask-bg px-4 py-2.5 text-[13px] font-medium text-status-ask">AI 없이 초록 문장 그대로 만든 카드예요. 카드를 고쳐서 승인하거나 빼 주세요.</p>
        )}
        {paper.warnings.length > 0 && (
          <div className="rounded-xl bg-status-ask-bg px-4 py-2.5 text-[13px] text-status-ask">
            <b className="font-bold">원문과 다를 수 있는 곳 {paper.warnings.length}군데</b>
            <span className="mt-0.5 block">{paper.warnings.map((w) => `"${w.token}"`).join(", ")} — 원문에서 찾지 못했어요. 원문과 맞는지 봐 주세요.</span>
          </div>
        )}
        {editing ? editBar("hidden shadow-card @[880px]:block") : actionBar("hidden shadow-card @[880px]:block")}
        {draft ? (
          <EditableBriefCard draft={draft} onChange={edit.change} raw={paper.raw} meta={meta} className="mx-auto w-full max-w-[420px]" />
        ) : card ? (
          <PaperCard card={card} variant="mobile" className="mx-auto w-full max-w-[420px]" />
        ) : (
          <p className="rounded-xl bg-muted px-4 py-10 text-center text-sm text-muted-foreground">아직 카드가 없어요. 관리자에게 알려 주세요.</p>
        )}
      </div>

      {/* 오른쪽(넓은 칸): 해설(직원이 "해설 보기"에서 보는 내용) + 원문 */}
      <div className="space-y-3">
        {draft ? <EditableBriefDetail draft={draft} onChange={edit.change} raw={paper.raw} meta={meta} className="w-full" /> : card && <PaperDetail card={card} className="w-full" />}
        <div className="rounded-xl bg-card ring-1 ring-border">
          <button type="button" aria-expanded={rawOpen} onClick={() => setRawOpen((o) => !o)} className="flex w-full items-center gap-2 px-4 py-3 text-left text-sm font-semibold">
            <FileText className="size-4 text-subtle-foreground" /> 원문(초록) 보기
            <ChevronRight className={cn("ml-auto size-4 text-muted-foreground transition-transform", rawOpen && "rotate-90")} />
          </button>
          {rawOpen && <p className="whitespace-pre-wrap border-t border-border px-4 py-3 text-[13px] leading-relaxed text-subtle-foreground">{paper.raw}</p>}
        </div>
      </div>

      {editing ? editBar("sticky bottom-3 z-10 shadow-lg @[880px]:hidden") : actionBar("sticky bottom-3 z-10 shadow-lg @[880px]:hidden")}

      {card && editOpen && (
        <CardEditDialog
          open={editOpen}
          onOpenChange={setEditOpen}
          card={card}
          rawText={paper.raw}
          onSave={async (next) => {
            const error = await saveCard(next);
            if (!error) setJustSaved(true);
            return error;
          }}
        />
      )}
    </section>
  );
}

// ── 발행 일정 ─────────────────────────────────────────────────────────

function ScheduleView({
  board,
  busy,
  onCount,
  onMove,
  onReset,
  onReject,
}: {
  board: Board;
  busy: string | null;
  onCount: (date: string, count: number | null) => void;
  onMove: (id: string, target: string) => void;
  onReset: (id: string) => void;
  onReject: RejectFn;
}) {
  const targets = board.days.filter((d) => !d.locked).map((d) => d.date);
  return (
    <div className="space-y-3">
      <p className="px-1 text-[13px] leading-relaxed text-muted-foreground">
        날마다 몇 건 나갈지 정해요(0 = 그날은 쉼). <b className="text-foreground">자동</b> 논문은 비어 있는 가장 가까운 날부터, 같은 분야가 이틀 연속 나가지 않게 알아서 놓여요(다른 논문을 승인하면 날짜가 바뀔 수 있어요). <b className="text-foreground">고정</b> 논문은 그 날에 그대로 있어요.
        <br />
        승인한 논문도 발행 전이면 뺄 수 있어요: <Undo2 className="inline size-3.5 align-[-2px]" /> = 승인 취소(검수 대기로) · <X className="inline size-3.5 align-[-2px] text-status-late" /> = 빼기(발행하지 않고, 모자란 만큼 새 논문을 찾아요).
      </p>
      <ul className="overflow-hidden rounded-xl bg-card ring-1 ring-border">
        {board.days.map((d, i) => (
          <DayRow key={d.date} day={d} today={board.today} first={i === 0} targets={targets} busy={busy} onCount={onCount} onMove={onMove} onReset={onReset} onReject={onReject} />
        ))}
      </ul>
      {board.held.length > 0 && (
        <section className="rounded-xl bg-card ring-1 ring-border">
          <h3 className="px-4 pt-3 text-sm font-bold">날짜 미정 (승인했지만 잡아 둔 것)</h3>
          <ul className="px-4 pb-2">
            {board.held.map((p) => (
              <PaperRow key={p.id} p={p} from={null} targets={targets} busy={busy} onMove={onMove} onReset={onReset} onReject={onReject} />
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}

function DayRow({
  day,
  today,
  first,
  targets,
  busy,
  onCount,
  onMove,
  onReset,
  onReject,
}: {
  day: ScheduleDay;
  today: string;
  first: boolean;
  targets: string[];
  busy: string | null;
  onCount: (date: string, count: number | null) => void;
  onMove: (id: string, target: string) => void;
  onReset: (id: string) => void;
  onReject: RejectFn;
}) {
  const working = !!busy;
  const short = day.papers.length < day.count;
  const status = day.locked
    ? { text: "발행됨", cls: "bg-muted text-muted-foreground" }
    : day.count === 0 && day.papers.length === 0
      ? { text: "쉼", cls: "bg-muted text-muted-foreground" }
      : day.status === "scheduled"
        ? { text: short ? `예약 · ${day.count - day.papers.length}건 빔` : "예약", cls: short ? "bg-status-ask-bg text-status-ask" : "bg-status-done-bg text-status-done" }
        : day.papers.length === 0
          ? { text: "비어 있음", cls: "bg-status-ask-bg text-status-ask" }
          : { text: "검수 전 포함", cls: "bg-status-ask-bg text-status-ask" };
  return (
    <li className={cn("px-4 py-3", !first && "border-t border-border", day.locked && "bg-muted/40")}>
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-[15px] font-bold tabular-nums">{shortDate(day.date)}</span>
        {day.date === today && <span className="text-xs font-semibold text-primary">오늘</span>}
        <span className={cn("rounded-full px-2 py-0.5 text-xs font-semibold", status.cls)}>{status.text}</span>
        {!day.locked && (
          <span className="ml-auto flex items-center gap-1">
            <Button variant="outline" size="icon" className="size-8 rounded-lg" aria-label={`${shortDate(day.date)} 건수 줄이기`} disabled={working || day.count <= 0} onClick={() => onCount(day.date, day.count - 1)}>
              <Minus className="size-3.5" />
            </Button>
            <span className="w-12 text-center text-sm font-semibold tabular-nums">{day.count}건</span>
            <Button variant="outline" size="icon" className="size-8 rounded-lg" aria-label={`${shortDate(day.date)} 건수 늘리기`} disabled={working || day.count >= PER_DAY_RANGE.max} onClick={() => onCount(day.date, day.count + 1)}>
              <Plus className="size-3.5" />
            </Button>
            {day.custom && (
              <button type="button" className="ml-1 text-xs font-semibold text-primary hover:underline" disabled={working} onClick={() => onCount(day.date, null)}>
                기본
              </button>
            )}
          </span>
        )}
      </div>
      {day.papers.length > 0 && (
        <ul className="mt-1.5">
          {day.papers.map((p) => (
            <PaperRow key={p.id} p={p} from={day.date} locked={day.locked} targets={targets} busy={busy} onMove={onMove} onReset={onReset} onReject={onReject} />
          ))}
        </ul>
      )}
    </li>
  );
}

function PaperRow({
  p,
  from,
  locked,
  targets,
  busy,
  onMove,
  onReset,
  onReject,
}: {
  p: ScheduleItem;
  from: string | null;
  locked?: boolean;
  targets: string[];
  busy: string | null;
  onMove: (id: string, target: string) => void;
  onReset: (id: string) => void;
  onReject: RejectFn;
}) {
  const working = !!busy;
  /** 승인한 논문 빼기 — 한 번 더 확인하는 칸을 줄 아래에 연다 */
  const [rejecting, setRejecting] = useState(false);
  const [note, setNote] = useState("");
  const [replace, setReplace] = useState(true);
  return (
    <li className="py-1.5">
      <div className="flex items-start gap-2">
        <span className="min-w-0 flex-1">
          <span className="block text-[13px] font-semibold leading-snug">{p.headline ?? "(제목 없음)"}</span>
          <span className="mt-0.5 flex flex-wrap gap-x-2 text-[11px] text-muted-foreground">
            {catLabel(p.category) && <span>{catLabel(p.category)}</span>}
            {!p.reviewed ? <span className="font-semibold text-status-ask">검수 전</span> : <span>{p.pinned ? "고정" : "자동"}</span>}
            {p.reviewed && p.reviewerLabel && <span>검수 {p.reviewerLabel}</span>}
          </span>
        </span>
        {!locked && p.reviewed && (
          <>
            <select
              aria-label="날짜 바꾸기"
              value=""
              disabled={working}
              onChange={(e) => e.target.value && onMove(p.id, e.target.value)}
              className="h-8 w-[96px] shrink-0 rounded-md border border-input bg-background px-1.5 text-xs text-subtle-foreground"
            >
              <option value="">날짜 바꾸기</option>
              {p.pinned && <option value="auto">자동으로</option>}
              {from !== null && <option value="hold">날짜 미정</option>}
              {targets
                .filter((d) => d !== from)
                .map((d) => (
                  <option key={d} value={d}>
                    {shortDate(d)}
                  </option>
                ))}
            </select>
            <Button variant="ghost" size="icon" className="size-8 shrink-0 text-muted-foreground" aria-label="승인 취소" title="승인 취소 (검수 대기로)" disabled={working} onClick={() => onReset(p.id)}>
              <Undo2 className="size-4" />
            </Button>
            <Button
              variant="ghost"
              size="icon"
              className="size-8 shrink-0 text-status-late"
              aria-label="발행 일정에서 빼기"
              title="빼기 (발행하지 않고, 모자란 만큼 새 논문을 찾아요)"
              aria-expanded={rejecting}
              disabled={working}
              onClick={() => setRejecting((v) => !v)}
            >
              <X className="size-4" />
            </Button>
          </>
        )}
      </div>
      {rejecting && !locked && (
        <form
          className="mt-1.5 flex flex-wrap items-center gap-2 rounded-lg bg-muted/60 p-2.5"
          onSubmit={async (e) => {
            e.preventDefault();
            if (await onReject(p.id, note, p.auto && replace)) setRejecting(false);
          }}
        >
          <p className="w-full text-[13px] font-medium text-foreground">
            이 논문을 {from ? `${shortDate(from)} 발행에서` : "발행 일정에서"} 뺄까요? 발행되지 않고 &quot;뺀 논문&quot;으로 가요(되살릴 수 있어요). 모자란 만큼은 새 논문을 찾아 검수 대기에 넣어요.
          </p>
          <input
            autoFocus
            value={note}
            onChange={(e) => setNote(e.target.value)}
            placeholder="뺀 이유 (선택)"
            aria-label="뺀 이유"
            maxLength={300}
            className="h-10 min-w-0 flex-1 rounded-lg border border-input bg-background px-3 text-sm"
          />
          <Button type="submit" variant="destructive" className="h-10 rounded-lg px-4 font-bold" disabled={working}>
            {busy === `reject-${p.id}` ? <Loader2 className="size-4 animate-spin" /> : "빼기"}
          </Button>
          <Button type="button" variant="ghost" className="h-10 rounded-lg px-3" onClick={() => setRejecting(false)} aria-label="빼기 취소">
            취소
          </Button>
          {p.auto && (
            <label className="flex w-full items-center gap-2 text-[13px] text-subtle-foreground">
              <input type="checkbox" checked={replace} onChange={(e) => setReplace(e.target.checked)} className="size-4" />
              같은 분야({catLabel(p.category) ?? "같은 분야"}) 새 후보를 지금 바로 찾아 넣기
            </label>
          )}
        </form>
      )}
    </li>
  );
}
