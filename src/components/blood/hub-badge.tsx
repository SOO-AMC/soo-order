import { cn } from "@/lib/utils";

/** 강아지 혈액 거점병원 표시 */
export function HubBadge({ className, long }: { className?: string; long?: boolean }) {
  return (
    <span
      className={cn(
        "inline-flex shrink-0 items-center rounded-full bg-status-done-bg px-1.5 py-0.5 text-[11px] font-bold leading-none text-status-done",
        className,
      )}
      title="강아지 혈액 거점병원 — 받은 강아지 혈액은 명세서·금액을 챙기지 않아요"
    >
      {long ? "강아지 거점" : "거점"}
    </span>
  );
}
