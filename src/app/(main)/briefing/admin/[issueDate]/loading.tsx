import { Skeleton } from "@/components/workspace/feedback";

/** 날짜별 작업 화면을 여는 동안 — 누르자마자 바로 보이게(서버가 묶음을 읽는 0.5~1초 동안 화면이 멈춘 것처럼 보였다) */
export default function BriefingIssueLoading() {
  return (
    <div className="mx-auto max-w-md space-y-4 p-4 md:max-w-2xl lg:max-w-6xl lg:px-6" aria-label="불러오는 중">
      <Skeleton className="h-9 w-48 rounded-lg" />
      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
        <Skeleton className="h-[420px] rounded-2xl" />
        <Skeleton className="h-[420px] rounded-2xl" />
      </div>
    </div>
  );
}
