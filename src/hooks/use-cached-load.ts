"use client";

import { useCallback, useEffect, useState } from "react";
import { shareInflight } from "@/lib/utils/inflight";
import { readScreenCache, writeScreenCache } from "@/lib/utils/screen-cache";

/** 기억해 둔 화면 자료를 먼저 보여 줄 수 있는 시간 (이보다 묵었으면 빈 화면에서 새로 읽는다) */
export const SCREEN_CACHE_MS = 10 * 60_000;

/**
 * 화면을 열 때 읽는 자료: 기억해 둔 것이 있으면 먼저 보여 주고, 뒤에서 항상 새로 읽어 바꾼다.
 *
 * - `key` 는 `screenKey("이름", userId)` 로 만든다 (사람별로 따로 기억).
 * - `load` 는 바뀌지 않는 함수여야 한다 (서버 액션 그대로, 또는 useCallback).
 * - `stale` = 새로 읽지 못해서 기억해 둔 것을 보여 주는 중. 화면에 알려야 한다.
 * - `error` 는 보여 줄 것이 아무것도 없을 때만 찬다.
 */
export function useCachedLoad<T>(key: string, load: () => Promise<T>, maxAgeMs: number = SCREEN_CACHE_MS) {
  const [data, setData] = useState<T | null>(() => readScreenCache<T>(key, maxAgeMs));
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [stale, setStale] = useState(false);

  const accept = useCallback(
    (value: T) => {
      writeScreenCache(key, value);
      setData(value);
      setError("");
      setStale(false);
    },
    [key],
  );

  useEffect(() => {
    let active = true;
    shareInflight(key, load)
      .then((value) => {
        if (active) accept(value);
      })
      .catch((e: unknown) => {
        if (!active) return;
        setStale(true);
        setError(e instanceof Error ? e.message : "불러오지 못했어요");
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [key, load, accept]);

  /** 추가·수정 뒤에 다시 읽기 (항상 새로 읽는다) */
  const reload = useCallback(
    () =>
      load()
        .then(accept)
        .catch((e: unknown) => {
          setStale(true);
          setError(e instanceof Error ? e.message : "불러오지 못했어요");
        }),
    [load, accept],
  );

  /** 화면에서 바로 고친 값 반영 (서버에는 이미 저장한 뒤에 부른다) */
  const mutate = useCallback(
    (update: (current: T) => T) => {
      setData((current) => {
        if (current === null) return current;
        const next = update(current);
        writeScreenCache(key, next);
        return next;
      });
    },
    [key],
  );

  return {
    data,
    /** 처음 읽는 중이고 보여 줄 것이 없다 */
    loading: loading && data === null,
    /** 보여 줄 것이 없는데 읽지 못했다 */
    error: data === null ? error : "",
    /** 기억해 둔 것을 보여 주는데 새로 읽지 못했다 */
    stale: data !== null && stale,
    reload,
    mutate,
  };
}
