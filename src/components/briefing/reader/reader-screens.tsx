"use client";

import { useState } from "react";
import { ListSkeleton, Skeleton, StaleNotice } from "@/components/workspace/feedback";
import { BriefingHeader, TodayPage } from "@/components/briefing/reader/today-page";
import { ArchivePage } from "@/components/briefing/reader/archive-page";
import { BookmarksPage } from "@/components/briefing/reader/bookmarks-page";
import { BriefingLoadError } from "@/components/briefing/reader/load-error";
import { useAuth } from "@/hooks/use-auth";
import { useCachedLoad } from "@/hooks/use-cached-load";
import { fetchBookmarkedPapers, fetchTodayBriefing, searchBriefing } from "@/lib/actions/briefing-reader-actions";
import { isPastPublishTime, kstDate } from "@/lib/briefing/kst";
import { screenKey } from "@/lib/utils/screen-cache";

/**
 * 공부합시다 읽는 화면(오늘 · 지난 논문 · 북마크)의 자료 읽기 (2026-12-04 속도 개선).
 *
 * 예전에는 서버 페이지가 자료를 읽어서 화면과 함께 보냈다 — 탭을 오갈 때마다 서버를 기다렸다.
 * 이제는 화면이 뜬 뒤 읽고, 조금 전에 본 것이 있으면 먼저 보여 준 다음 뒤에서 항상 새로 읽어 바꾼다.
 * 읽는 조건(발행된 것만 · 본인 읽음/북마크)은 서버 액션이 그대로 지킨다.
 */

/** 오늘 발행 시각이 지났는지는 읽은 그 시각 기준으로 같이 담아 둔다 */
const loadToday = () => fetchTodayBriefing().then((r) => ({ ...r, past: isPastPublishTime(r.today) }));
const loadArchive = () => searchBriefing();

function ReaderSkeleton() {
  return (
    <div className="mx-auto max-w-md space-y-4 p-4 md:max-w-2xl lg:max-w-6xl lg:px-6" aria-label="불러오는 중">
      <Skeleton className="h-40 rounded-2xl" />
      <ListSkeleton rows={4} />
    </div>
  );
}

const noticeWrap = "mx-auto max-w-md px-4 pt-3 md:max-w-2xl lg:max-w-4xl lg:px-6";

/** 오늘의 논문 */
export function TodayScreen() {
  const { userId, isAdmin } = useAuth();
  const { data, error, stale } = useCachedLoad(screenKey("briefing-today", userId), loadToday);
  if (!data) {
    return (
      <>
        <BriefingHeader isAdmin={isAdmin} />
        {error ? <BriefingLoadError /> : <ReaderSkeleton />}
      </>
    );
  }
  return <TodayPage today={data.today} issue={data.issue} isAdmin={isAdmin} past={data.past} notice={stale ? <StaleNotice /> : undefined} />;
}

/** 지난 논문 · 검색 */
export function ArchiveScreen() {
  const { userId, isAdmin } = useAuth();
  const [today] = useState(() => kstDate());
  const { data, error, stale } = useCachedLoad(screenKey("briefing-archive", userId), loadArchive);
  return (
    <>
      <BriefingHeader isAdmin={isAdmin} />
      {stale && (
        <div className={noticeWrap}>
          <StaleNotice />
        </div>
      )}
      {data ? <ArchivePage initial={data} today={today} /> : error ? <BriefingLoadError /> : <ReaderSkeleton />}
    </>
  );
}

/** 내 북마크 */
export function BookmarksScreen() {
  const { userId, isAdmin } = useAuth();
  const { data, error, stale } = useCachedLoad(screenKey("briefing-bookmarks", userId), fetchBookmarkedPapers);
  return (
    <>
      <BriefingHeader isAdmin={isAdmin} />
      {stale && (
        <div className={noticeWrap}>
          <StaleNotice />
        </div>
      )}
      {data ? <BookmarksPage papers={data} /> : error ? <BriefingLoadError /> : <ReaderSkeleton />}
    </>
  );
}
