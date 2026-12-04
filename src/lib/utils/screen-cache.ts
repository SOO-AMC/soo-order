/**
 * 화면이 마지막으로 받은 자료를 이 기기의 메모리에 잠깐 기억해 둔다 (2026-12-03 속도 개선).
 * 화면을 다시 열면 기억해 둔 것을 먼저 보여 주고, 뒤에서 새로 읽어 바꾼다 — 탭을 오갈 때마다 빈 화면을 기다리지 않는다.
 *
 * 지켜야 할 것:
 *  - 메모리에만 둔다(새로고침하거나 앱을 닫으면 사라진다). 가격·지출처럼 관리자만 보는 자료가 기기에 남지 않게.
 *  - 열쇠에 사용자 id 를 넣는다(`screenKey`) — 같은 탭에서 다른 사람이 로그인해도 섞이지 않는다.
 *  - 기억은 "먼저 보여 주기"용이다. 화면은 항상 뒤에서 새로 읽고, 새로 읽은 것만 기억에 넣는다
 *    (기억해 둔 것을 다시 넣으면 묵은 자료가 계속 새것처럼 보인다).
 *  - 새로 읽지 못했으면 화면이 그 사실을 알려야 한다(조용히 묵은 숫자를 보여 주지 않는다).
 */
const store = new Map<string, { at: number; value: unknown }>();

/** 실시간으로 바뀌는 목록(주문·검수·반품·품절·혈액)을 먼저 보여 줄 수 있는 시간 — 이보다 묵었으면 빈 틀에서 새로 읽는다 */
export const LIST_CACHE_MS = 5 * 60_000;

/** 가장 오래된 것부터 버린다 — 화면 종류만큼만 쌓이지만 안전장치로 둔다 */
const MAX_ENTRIES = 40;

export function screenKey(name: string, userId: string | null | undefined): string {
  return `${name}:${userId ?? "-"}`;
}

/** 기억해 둔 자료. 없거나 maxAgeMs 보다 묵었으면 null. 서버에서는 항상 null (서버 메모리에 사람별 자료를 두지 않는다) */
export function readScreenCache<T>(key: string, maxAgeMs: number): T | null {
  if (typeof window === "undefined") return null;
  const hit = store.get(key);
  if (!hit) return null;
  if (Date.now() - hit.at > maxAgeMs) {
    store.delete(key);
    return null;
  }
  return hit.value as T;
}

export function writeScreenCache<T>(key: string, value: T): void {
  if (typeof window === "undefined") return;
  store.delete(key);
  store.set(key, { at: Date.now(), value });
  if (store.size > MAX_ENTRIES) {
    const oldest = store.keys().next().value;
    if (oldest !== undefined) store.delete(oldest);
  }
}

/** 로그아웃할 때 비운다 */
export function clearScreenCache(): void {
  store.clear();
}
