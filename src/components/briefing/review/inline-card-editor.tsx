"use client";

import { useEffect, useLayoutEffect, useRef } from "react";
import { BookOpen, FileText, Plus, Stethoscope, TriangleAlert, X } from "lucide-react";
import { cn } from "@/lib/utils";
import { CategoryChip, sourceLine } from "@/components/briefing/paper-card";
import {
  EDIT_LIMITS,
  SUMMARY_RECOMMENDED,
  blockText,
  detailClinicalIsLong,
  roundingText,
  textWarnings,
  withBlockText,
  withDetail,
  withRoundingText,
} from "@/lib/briefing/card-edit";
import type { PaperCardContent } from "@/lib/briefing/schema";
import "@/components/briefing/briefing.css";

/**
 * 검수 화면 "카드 위에서 바로 고치기"(2026-11-30 사용자 결정) — 한 문단형(brief) 카드 전용.
 * 직원이 보는 카드·해설과 같은 모양 그대로, 글 칸만 점선 테두리의 입력칸으로 바꾼다.
 * 휴대폰 한글 입력(조합)이 튀지 않게 contentEditable 대신 저절로 늘어나는 textarea 를 쓴다.
 * 칸마다 글자 수와 "원문에 없는 숫자·용어"를 바로 보여 준다(저장할 때 서버가 다시 검사한다).
 */

type Props = {
  draft: PaperCardContent;
  onChange: (next: PaperCardContent) => void;
  /** 원문(초록) — 숫자·용어 대조용 */
  raw: string;
  /** 원문 말고 근거로 치는 값 (원문 주소·DOI) */
  meta: string[];
};

/** 글 길이에 맞춰 저절로 늘어나는 입력칸 (칸 안 스크롤 없음) */
function AutoText({ value, onChange, className, label, placeholder }: { value: string; onChange: (v: string) => void; className?: string; label: string; placeholder?: string }) {
  const ref = useRef<HTMLTextAreaElement>(null);
  const fit = () => {
    const el = ref.current;
    if (!el) return;
    // 접힌 "더 보기" 안에서는 잴 수 없다 — 펼칠 때 다시 잰다(details onToggle → resize)
    if (el.offsetParent === null) return;
    el.style.height = "auto";
    // scrollHeight 에는 테두리가 빠져 있다. 테두리 있는 칸은 한 번 더 재야 글 아래가 안 잘린다
    const border = el.offsetHeight - el.clientHeight;
    el.style.height = `${el.scrollHeight + border}px`;
    if (el.scrollHeight > el.clientHeight) el.style.height = `${el.scrollHeight + border}px`;
  };
  useLayoutEffect(fit, [value]);
  useEffect(() => {
    window.addEventListener("resize", fit);
    return () => window.removeEventListener("resize", fit);
  }, []);
  return (
    <textarea
      ref={ref}
      rows={1}
      value={value}
      aria-label={label}
      placeholder={placeholder}
      onChange={(e) => onChange(e.target.value)}
      className={cn("block w-full resize-none overflow-hidden bg-transparent outline-none placeholder:opacity-50", className)}
    />
  );
}

/** 점선 테두리 칸 + 아래 줄(글자 수·원문 대조) */
function Field({
  children,
  value,
  max,
  raw,
  meta,
  dark,
  hint,
  className,
}: {
  children: React.ReactNode;
  value: string;
  max: number;
  raw: string;
  meta: string[];
  dark?: boolean;
  /** 글자 수 옆 안내 (예: 휴대폰 권장 길이) */
  hint?: React.ReactNode;
  className?: string;
}) {
  const len = value.trim().length;
  const over = len > max;
  const warn = textWarnings(raw, value, meta);
  const showCount = over || hint || len > max * 0.8;
  return (
    <div className={className}>
      <div
        className={cn(
          "rounded-lg outline-2 outline-offset-[5px] outline-dashed transition-[outline-color] focus-within:outline-solid",
          dark ? "outline-[var(--bf-gold-300)]/55 focus-within:outline-[var(--bf-gold-300)]" : "outline-[var(--bf-teal-700)]/35 focus-within:outline-[var(--bf-teal-700)]",
          over && "outline-[#c2410c] focus-within:outline-[#c2410c]"
        )}
      >
        {children}
      </div>
      {(showCount || warn.length > 0) && (
        <div className={cn("mt-2.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-[12px] font-semibold", dark ? "text-white/75" : "text-[var(--bf-slate-500)]")}>
          {showCount && (
            <span className={cn("tabular-nums", over && (dark ? "text-[#fdba74]" : "text-[#c2410c]"))}>
              {len}/{max}자{hint ? <> · {hint}</> : null}
            </span>
          )}
          {warn.length > 0 && (
            <span className={dark ? "text-[#fdba74]" : "text-[#c2410c]"}>원문에 없음: {warn.map((w) => w.token).join(", ")}</span>
          )}
        </div>
      )}
    </div>
  );
}

/** 휴대폰 카드 모양 그대로 — 제목·요약을 바로 고친다 */
export function EditableBriefCard({ draft, onChange, raw, meta, className }: Props & { className?: string }) {
  const summary = blockText(draft, "keyPoint");
  const len = summary.trim().length;
  const fits = len >= SUMMARY_RECOMMENDED.min && len <= SUMMARY_RECOMMENDED.max;
  return (
    <article className={cn("bf bf-text overflow-hidden rounded-[22px] bg-[var(--bf-ivory-50)] text-[var(--bf-ink)] shadow-[0_18px_40px_-24px_rgb(8_35_68/0.45)] ring-2 ring-[var(--bf-teal-700)]/40", className)}>
      <header className="bf-navy-surface relative overflow-hidden px-5 pb-6 pt-5 text-white">
        <div className="text-[12px] font-semibold tracking-[0.08em] text-[var(--bf-gold-300)]">SOO AMC · DAILY JOURNAL</div>
        <div className="mt-4">
          <CategoryChip card={draft} className="text-[12px]" />
        </div>
        <Field value={draft.headline} max={EDIT_LIMITS.headline} raw={raw} meta={meta} dark className="mt-3">
          <AutoText label="제목" value={draft.headline} onChange={(headline) => onChange({ ...draft, headline })} className="text-[23px] font-extrabold leading-[1.35] tracking-tight text-white" />
        </Field>
      </header>
      <div className="px-5 py-5">
        <Field
          value={summary}
          max={EDIT_LIMITS.summary}
          raw={raw}
          meta={meta}
          hint={
            <span className={fits ? "text-[var(--bf-teal-700)]" : "text-[#8a6426]"}>
              휴대폰 권장 {SUMMARY_RECOMMENDED.min}~{SUMMARY_RECOMMENDED.max}자{fits ? " ✓" : len < SUMMARY_RECOMMENDED.min ? " (짧아요)" : " (길어요)"}
            </span>
          }
        >
          <AutoText label="요약" value={summary} placeholder="요약 한 문단" onChange={(t) => onChange(withBlockText(draft, "keyPoint", t))} className="text-[16px] leading-[1.8] text-[var(--bf-ink)]" />
        </Field>
        <footer className="mt-6 flex items-center gap-2 border-t border-[var(--bf-line)] pt-4 text-[13px] text-[var(--bf-slate-500)]">
          <BookOpen className="size-4 shrink-0" aria-hidden="true" />
          <span className="min-w-0 flex-1 truncate">{sourceLine(draft)}</span>
        </footer>
      </div>
    </article>
  );
}

const smallField = "w-full rounded-lg border border-[var(--bf-line)] bg-white px-3 py-2 text-[14px] outline-none focus-visible:ring-2 focus-visible:ring-[var(--bf-teal-700)]/40";
/** 점선 칸 안의 작은 글 칸 (점선이 테두리 노릇을 하므로 테두리 없음) */
const smallArea = "rounded-lg bg-white px-3 py-2 text-[14px] leading-[1.6]";

/** 해설 모양 그대로 — 해설 문단·임상적 의미·주의를 바로 고치고, TV·출처는 "더 보기"에 */
export function EditableBriefDetail({ draft, onChange, raw, meta, className }: Props & { className?: string }) {
  const paragraphs = draft.detail?.paragraphs ?? [];
  const longClinical = detailClinicalIsLong(draft);
  const clinical = longClinical ? (draft.detail?.clinical ?? "") : blockText(draft, "clinical");
  const setClinical = (t: string) => onChange(longClinical ? withDetail(draft, { clinical: t }) : withBlockText(draft, "clinical", t));
  const caution = blockText(draft, "caution");
  const setParagraph = (i: number, t: string) => onChange(withDetail(draft, { paragraphs: paragraphs.map((p, j) => (j === i ? t : p)) }));
  const s = draft.source;
  const setSource = (k: "journal" | "year" | "studyType" | "doi" | "url", v: string) => onChange({ ...draft, source: { ...s, [k]: v.trim() ? v : null } });

  return (
    <section className={cn("bf bf-text rounded-[22px] bg-[var(--bf-ivory-50)] px-5 py-6 text-[var(--bf-ink)] ring-2 ring-[var(--bf-teal-700)]/40 lg:px-8 lg:py-7", className)}>
      <h2 className="flex items-center gap-2 text-[17px] font-extrabold">
        <FileText className="size-[18px] text-[var(--bf-teal-700)]" aria-hidden="true" /> 해설
      </h2>
      <div className="mt-4 grid gap-6">
        {paragraphs.map((p, i) => (
          <div key={i} className="relative">
            <Field value={p} max={EDIT_LIMITS.paragraph} raw={raw} meta={meta}>
              <AutoText label={`해설 ${i + 1}문단`} value={p} onChange={(t) => setParagraph(i, t)} className="pr-7 text-[16px] leading-[1.85] lg:text-[17px]" />
            </Field>
            <button
              type="button"
              aria-label={`해설 ${i + 1}문단 빼기`}
              title="이 문단 빼기"
              onClick={() => onChange(withDetail(draft, { paragraphs: paragraphs.filter((_, j) => j !== i) }))}
              className="absolute -right-1 -top-1 grid size-7 place-items-center rounded-full text-[var(--bf-slate-500)] hover:bg-[#fde8e1] hover:text-[#c2410c]"
            >
              <X className="size-4" />
            </button>
          </div>
        ))}
        {paragraphs.length < EDIT_LIMITS.paragraphs && (
          <button
            type="button"
            onClick={() => onChange(withDetail(draft, { paragraphs: [...paragraphs, ""] }))}
            className="inline-flex w-fit items-center gap-1 rounded-full px-3 py-1.5 text-[13px] font-bold text-[var(--bf-teal-700)] ring-1 ring-[var(--bf-teal-700)]/30 hover:bg-[var(--bf-teal-100)]"
          >
            <Plus className="size-3.5" /> 문단 더하기
          </button>
        )}
      </div>

      <div className="mt-6 rounded-2xl bg-[var(--bf-teal-100)] px-4 py-4">
        <h3 className="mb-2.5 flex items-center gap-1.5 text-[14px] font-bold text-[var(--bf-teal-700)]">
          <Stethoscope className="size-4" aria-hidden="true" /> 임상적 의미
        </h3>
        <Field value={clinical} max={longClinical ? EDIT_LIMITS.detailClinical : EDIT_LIMITS.clinical} raw={raw} meta={meta}>
          <AutoText label="임상적 의미" value={clinical} placeholder="임상적 의미 (선택)" onChange={setClinical} className="text-[16px] leading-[1.85] lg:text-[17px]" />
        </Field>
      </div>

      <div className="mt-5 flex gap-2">
        <TriangleAlert className="mt-[0.35em] size-4 shrink-0 text-[#8a6426]" aria-hidden="true" />
        <div className="min-w-0 flex-1">
          <b className="mb-1.5 block text-[15px] font-bold text-[#8a6426]">주의</b>
          <Field value={caution} max={EDIT_LIMITS.caution} raw={raw} meta={meta}>
            <AutoText label="주의" value={caution} placeholder="주의·한계 (선택, 비우면 빠져요)" onChange={(t) => onChange(withBlockText(draft, "caution", t))} className="text-[15px] leading-[1.8] text-[var(--bf-slate-700)] lg:text-[16px]" />
          </Field>
        </div>
      </div>

      <details className="group mt-6 border-t border-[var(--bf-line)] pt-4" onToggle={() => window.dispatchEvent(new Event("resize"))}>
        <summary className="cursor-pointer list-none text-[14px] font-bold text-[var(--bf-slate-500)] marker:hidden">
          <span className="inline-block transition-transform group-open:rotate-90">›</span> 더 보기 — 세미나실 TV 글 · {longClinical ? "PC 카드의 짧은 임상적 의미 · " : ""}출처
        </summary>
        <div className="mt-4 grid gap-4 text-[14px]">
          <label className="grid gap-1.5">
            <span className="font-semibold text-[var(--bf-slate-500)]">한 줄 핵심 (TV 라운딩 화면 맨 위)</span>
            <Field value={draft.lead ?? ""} max={EDIT_LIMITS.lead} raw={raw} meta={meta}>
              <AutoText label="한 줄 핵심" value={draft.lead ?? ""} onChange={(t) => onChange({ ...draft, lead: t })} className={smallArea} />
            </Field>
          </label>
          <label className="grid gap-1.5">
            <span className="font-semibold text-[var(--bf-slate-500)]">라운딩 짧은 줄 (TV, 한 줄에 하나 · 최대 {EDIT_LIMITS.roundingLines}줄)</span>
            <Field value={roundingText(draft)} max={EDIT_LIMITS.roundingLine * EDIT_LIMITS.roundingLines} raw={raw} meta={meta}>
              <AutoText label="라운딩 짧은 줄" value={roundingText(draft)} onChange={(t) => onChange(withRoundingText(draft, t))} className={smallArea} />
            </Field>
          </label>
          {longClinical && (
            <label className="grid gap-1.5">
              <span className="font-semibold text-[var(--bf-slate-500)]">PC 카드·TV 의 짧은 임상적 의미</span>
              <Field value={blockText(draft, "clinical")} max={EDIT_LIMITS.clinical} raw={raw} meta={meta}>
                <AutoText label="짧은 임상적 의미" value={blockText(draft, "clinical")} onChange={(t) => onChange(withBlockText(draft, "clinical", t))} className={smallArea} />
              </Field>
            </label>
          )}
          <div className="grid gap-1.5">
            <span className="font-semibold text-[var(--bf-slate-500)]">출처 (원문에 있는 그대로)</span>
            <div className="grid grid-cols-2 gap-2">
              <input aria-label="저널" value={s.journal ?? ""} onChange={(e) => setSource("journal", e.target.value)} placeholder="저널" className={smallField} />
              <input aria-label="연도" value={s.year ?? ""} onChange={(e) => setSource("year", e.target.value)} placeholder="연도" className={cn(smallField, "tabular-nums")} />
              <input aria-label="근거 수준" value={s.studyType ?? ""} onChange={(e) => setSource("studyType", e.target.value)} placeholder="근거 수준 (예: 증례 보고)" className={cn(smallField, "col-span-2")} />
              <input aria-label="DOI" value={s.doi ?? ""} onChange={(e) => setSource("doi", e.target.value)} placeholder="DOI" className={smallField} />
              <input aria-label="원문 주소" value={s.url ?? ""} onChange={(e) => setSource("url", e.target.value)} placeholder="https://…" className={smallField} />
            </div>
          </div>
        </div>
      </details>
    </section>
  );
}
