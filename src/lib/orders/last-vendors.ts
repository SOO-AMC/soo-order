import type { SupabaseClient } from "@supabase/supabase-js";
import { normalizeItemName } from "@/lib/utils/normalize-item-name";
import { shareInflight } from "@/lib/utils/inflight";

/**
 * 품목별 "지난번 발주한 업체" { 정규화한 품목명: 업체명 } — 주문 화면의 힌트.
 *
 * 품목이 수천 개라 통째로 받으면 150KB 가 넘는다. 예전에는 주문 화면을 열 때마다 서버가 화면과 함께 보냈다
 * (화면이 그만큼 늦게 떴다). 이제는 화면이 뜬 뒤 브라우저가 따로 읽고, 이 기기에 10분 기억한다(2026-12-03).
 * 힌트라서 조금 묵어도 된다. 업체 이름뿐이고 가격은 없다(가격은 관리자만 본다).
 */
const TTL_MS = 10 * 60_000;
const STORAGE_KEY = "soo-last-vendors-v1";

type Entry = { at: number; map: Record<string, string> };
let memory: Entry | null = null;

const fresh = (e: Entry | null): e is Entry => !!e && Date.now() - e.at < TTL_MS;

function readStored(): Entry | null {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const e = JSON.parse(raw) as Entry;
    return e && typeof e.at === "number" && e.map && typeof e.map === "object" ? e : null;
  } catch {
    return null;
  }
}

/** RPC 결과(신버전 = 객체 1개, 구버전 = 행 목록) → { 품목 열쇠: 업체명 } */
export function toLastVendorMap(data: unknown): Record<string, string> {
  if (Array.isArray(data)) {
    const out: Record<string, string> = {};
    for (const row of data as { item_key?: string; vendor_name?: string }[]) {
      if (row?.item_key && row.vendor_name) out[row.item_key] = row.vendor_name;
    }
    return out;
  }
  return data && typeof data === "object" ? (data as Record<string, string>) : {};
}

async function load(supabase: SupabaseClient): Promise<Record<string, string>> {
  const rpc = await supabase.rpc("latest_vendor_by_item");
  if (!rpc.error && rpc.data) return toLastVendorMap(rpc.data);
  // 폴백: RPC 미적용(마이그레이션 전)이면 최근 주문에서 직접 고른다
  const { data } = await supabase
    .from("orders")
    .select("item_name, vendor_name, created_at")
    .eq("type", "order")
    .neq("vendor_name", "")
    .order("created_at", { ascending: false })
    .limit(1000);
  const out: Record<string, string> = {};
  for (const row of (data as { item_name: string; vendor_name: string }[] | null) ?? []) {
    const key = normalizeItemName(row.item_name);
    if (key && !(key in out)) out[key] = row.vendor_name;
  }
  return out;
}

/** 브라우저에서만 부른다 (화면이 뜬 뒤 effect 안에서) */
export async function getLastVendors(supabase: SupabaseClient): Promise<Record<string, string>> {
  if (fresh(memory)) return memory.map;
  const stored = readStored();
  if (fresh(stored)) {
    memory = stored;
    return stored.map;
  }
  return shareInflight("last-vendors", async () => {
    const map = await load(supabase);
    // 빈 결과는 기억하지 않는다 (일시적인 실패일 수 있다)
    if (Object.keys(map).length > 0) {
      memory = { at: Date.now(), map };
      try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(memory));
      } catch {
        // 저장 공간이 없으면 메모리에만 둔다
      }
    }
    return map;
  });
}
