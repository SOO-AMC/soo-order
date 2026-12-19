"use client";

import { useState } from "react";
import Link from "next/link";
import { ChevronDown } from "lucide-react";
import { cn } from "@/lib/utils";
import { NOT_PRODUCT } from "@/lib/products/info";
import { NO_CATEGORY, type CategorySpend } from "@/lib/products/spend";

/**
 * 분류별 지출 (단가 분석 > 기간 비교). 두 기간의 명세서 금액을 약품 설명의 분류로 묶어 보여 준다.
 * 금액은 명세서 줄 금액 그대로라 거래처원장과 같은 숫자다. 분류는 약품 설명에서 오므로 확인 전 설명이면 그렇다고 알린다.
 */

const FOLDED = 6;
const won = (n: number) => `${Math.round(n).toLocaleString("ko-KR")}원`;
const signed = (n: number) => `${n > 0 ? "+" : ""}${Math.round(n).toLocaleString("ko-KR")}원`;
/** 지출이 늘면 빨강, 줄면 초록 */
const deltaColor = (n: number) => (n > 0 ? "text-status-late" : n < 0 ? "text-status-done" : "text-muted-foreground");

export function CategorySpendSection({ spend }: { spend: CategorySpend | undefined }) {
  const [all, setAll] = useState(false);
  const [open, setOpen] = useState<string | null>(null);
  if (!spend || spend.rows.length === 0) return null;

  const max = Math.max(1, ...spend.rows.map((r) => Math.max(r.a, r.b)));
  const rows = all ? spend.rows : spend.rows.slice(0, FOLDED);
  const unlinked = spend.rows.find((r) => r.category === NO_CATEGORY);

  return (
    <section data-category-spend className="overflow-hidden rounded-xl bg-card ring-1 ring-border">
      <div className="border-b border-border bg-muted px-4 py-2.5">
        <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
          <h3 className="text-[13px] font-semibold text-subtle-foreground">분류별 지출</h3>
          <span className="text-[13px] tabular-nums text-muted-foreground">
            기간 A {won(spend.totalA)} → 기간 B {won(spend.totalB)} <b className={cn("font-semibold", deltaColor(spend.totalB - spend.totalA))}>{signed(spend.totalB - spend.totalA)}</b>
          </span>
        </div>
        <p className="mt-0.5 text-xs text-muted-foreground">
          명세서 금액(할인후)을 약품 설명의 분류로 묶었어요.{spend.hasUnverified && " 확인 전 설명으로 나눈 것이 섞여 있어요."} 줄을 누르면 기간 B에 많이 산 품목이 나와요.
        </p>
      </div>

      <ul>
        {rows.map((r, i) => {
          const delta = r.b - r.a;
          const isOpen = open === r.category;
          const real = r.category !== NO_CATEGORY && r.category !== NOT_PRODUCT;
          return (
            <li key={r.category} className={cn(i > 0 && "border-t border-border")}>
              <button
                type="button"
                aria-expanded={isOpen}
                onClick={() => setOpen(isOpen ? null : r.category)}
                className="grid w-full grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1 px-4 py-2.5 text-left hover:bg-muted/60 lg:grid-cols-[10rem_minmax(0,1fr)_8rem_8rem_8rem]"
              >
                <span className="flex min-w-0 items-center gap-1.5">
                  <ChevronDown className={cn("size-3.5 shrink-0 text-muted-foreground transition-transform", isOpen && "rotate-180")} />
                  <span className={cn("truncate text-sm font-semibold", !real && "text-muted-foreground")}>{r.category}</span>
                </span>
                {/* 막대: 위 = 기간 A(옅게), 아래 = 기간 B */}
                <span className="order-last col-span-2 space-y-0.5 lg:order-none lg:col-span-1" aria-hidden>
                  <span className="block h-1.5 rounded-full bg-primary/25" style={{ width: `${Math.max(0, (r.a / max) * 100)}%` }} />
                  <span className="block h-1.5 rounded-full bg-primary" style={{ width: `${Math.max(0, (r.b / max) * 100)}%` }} />
                </span>
                <span className="hidden text-right text-[13px] tabular-nums text-muted-foreground lg:block">{won(r.a)}</span>
                <span className="text-right text-sm font-bold tabular-nums">
                  <span className="mr-1 text-xs font-normal text-muted-foreground lg:hidden">{won(r.a)} →</span>
                  {won(r.b)}
                </span>
                <span className={cn("hidden text-right text-[13px] font-semibold tabular-nums lg:block", deltaColor(delta))}>{signed(delta)}</span>
              </button>
              {isOpen && (
                <div className="border-t border-border bg-muted/40 px-4 py-2.5">
                  {r.top.length === 0 ? (
                    <p className="text-[13px] text-muted-foreground">기간 B에는 이 분류로 산 것이 없어요.</p>
                  ) : (
                    <ul className="space-y-1">
                      {r.top.map((t) => (
                        <li key={t.name} className="flex items-baseline justify-between gap-3 text-[13px]">
                          <Link href={`/items?name=${encodeURIComponent(t.name)}`} className="min-w-0 truncate hover:underline">
                            {t.name}
                          </Link>
                          <span className="shrink-0 tabular-nums text-subtle-foreground">{won(t.amount)}</span>
                        </li>
                      ))}
                    </ul>
                  )}
                  <p className="mt-2 text-xs text-muted-foreground">
                    <span className={cn("font-semibold lg:hidden", deltaColor(delta))}>기간 A보다 {signed(delta)} · </span>
                    {r.category === NO_CATEGORY ? (
                      <>
                        약품 설명과 이름이 맞지 않는 명세서 줄이에요.{" "}
                        <Link href="/items/info" className="underline underline-offset-2 hover:text-foreground">
                          약품 설명
                        </Link>
                        에서 설명을 채우거나 분류를 고치면 여기서 빠져요.
                      </>
                    ) : r.category === NOT_PRODUCT ? (
                      "마일리지·할인·배송비처럼 물건이 아닌 줄이에요."
                    ) : (
                      <Link href={`/items?cat=${encodeURIComponent(r.category)}`} className="underline underline-offset-2 hover:text-foreground">
                        {r.category} 품목 모두 보기
                      </Link>
                    )}
                  </p>
                </div>
              )}
            </li>
          );
        })}
      </ul>

      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border px-4 py-2.5 text-xs text-muted-foreground">
        <span>
          옅은 막대 = 기간 A, 진한 막대 = 기간 B.
          {unlinked && spend.totalB > 0 && unlinked.b > 0 && ` 기간 B의 ${Math.round((unlinked.b / spend.totalB) * 100)}%는 분류를 찾지 못했어요.`}
        </span>
        {spend.rows.length > FOLDED && (
          <button type="button" onClick={() => setAll((v) => !v)} className="font-semibold text-primary hover:underline">
            {all ? "접기" : `분류 ${spend.rows.length}개 모두 보기`}
          </button>
        )}
      </div>
    </section>
  );
}
