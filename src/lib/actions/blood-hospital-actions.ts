"use server";

import { requireAdmin, requireUser } from "@/lib/supabase/server";
import { logActivity } from "@/lib/utils/activity-log";
import { bloodHospitalKey, findSameHospital } from "@/lib/blood/hospital";
import type { BloodActionResult, BloodHospital, BloodHospitalEntry } from "@/lib/types/blood";

/*
 * 혈액 대장 병원 목록 (supabase/migrate-blood-hospitals.sql).
 * 직원 누구나: 목록 읽기 · 새 병원 등록(거점 지정 없이). 관리자: 거점 켜기/끄기 · 이름 바꾸기 · 다른 이름 · 합치기.
 */

const ok = <T,>(data: T): BloodActionResult<T> => ({ ok: true, data });
const fail = (error: string): BloodActionResult<never> => ({ ok: false, error });

const NOT_READY = "병원 목록이 아직 준비되지 않았어요. 관리자에게 supabase/migrate-blood-hospitals.sql 실행을 부탁해 주세요.";
/** 표가 없을 때(마이그레이션 전) PostgREST/Postgres 오류 */
const missingTable = (code?: string) => code === "42P01" || code === "PGRST205" || code === "PGRST200";

type Db = Awaited<ReturnType<typeof requireUser>>["supabase"];

async function loadAll(supabase: Db) {
  const [h, a] = await Promise.all([
    supabase.from("blood_hospitals").select("id, name, dog_hub").order("name"),
    supabase.from("blood_hospital_aliases").select("id, hospital_id, alias").order("alias"),
  ]);
  if (h.error || a.error) return { error: h.error ?? a.error } as const;
  return { hospitals: h.data ?? [], aliases: a.data ?? [] } as const;
}

/** 혈액 등록 화면의 병원 고르기 목록 */
export async function fetchBloodHospitals(): Promise<BloodActionResult<BloodHospital[]>> {
  const { supabase } = await requireUser();
  const res = await loadAll(supabase);
  if ("error" in res) return fail(missingTable(res.error?.code) ? NOT_READY : "병원 목록을 불러오지 못했어요.");
  return ok(
    res.hospitals.map((h) => ({
      id: h.id,
      name: h.name,
      dog_hub: h.dog_hub,
      aliases: res.aliases.filter((x) => x.hospital_id === h.id).map((x) => x.alias),
    })),
  );
}

/** 목록에 없는 병원을 새로 등록 — 표기만 다른 같은 병원이 있으면 그 병원을 돌려준다 */
export async function registerBloodHospital(name: string): Promise<BloodActionResult<BloodHospital & { existed: boolean }>> {
  const { supabase, userId } = await requireUser();
  const trimmed = name.trim().replace(/\s+/g, " ");
  if (bloodHospitalKey(trimmed).length < 2) return fail("병원 이름을 두 글자 이상 적어 주세요.");

  const list = await fetchBloodHospitals();
  if (!list.ok) return list;
  const same = findSameHospital(trimmed, list.data);
  if (same) return ok({ ...same, existed: true });

  const { data, error } = await supabase.from("blood_hospitals").insert({ name: trimmed }).select("id, name, dog_hub").single();
  if (error || !data) {
    if (error?.code === "23505") {
      const again = await fetchBloodHospitals();
      const found = again.ok ? findSameHospital(trimmed, again.data) : null;
      if (found) return ok({ ...found, existed: true });
    }
    return fail("병원을 등록하지 못했어요. 잠시 뒤 다시 눌러 주세요.");
  }
  const { data: me } = await supabase.from("profiles").select("full_name").eq("id", userId).maybeSingle();
  void logActivity({
    userId, userName: me?.full_name ?? "알 수 없음", category: "blood", action: "create_blood_hospital",
    description: `혈액 병원 등록: ${trimmed}`, metadata: { hospitalId: data.id },
  });
  return ok({ id: data.id, name: data.name, dog_hub: data.dog_hub, aliases: [], existed: false });
}

// ── 관리자: 병원 관리 ───────────────────────────────────────

/** 병원 관리 화면 — 병원마다 다른 이름(id 포함)과 기록 수 */
export async function fetchBloodHospitalDirectory(): Promise<BloodActionResult<BloodHospitalEntry[]>> {
  const { supabase } = await requireAdmin();
  const [res, recs] = await Promise.all([loadAll(supabase), supabase.from("blood_records").select("hospital_id").limit(10000)]);
  if ("error" in res) return fail(missingTable(res.error?.code) ? NOT_READY : "병원 목록을 불러오지 못했어요.");
  const counts = new Map<string, number>();
  for (const r of recs.data ?? []) if (r.hospital_id) counts.set(r.hospital_id, (counts.get(r.hospital_id) ?? 0) + 1);
  return ok(
    res.hospitals
      .map((h) => ({
        id: h.id,
        name: h.name,
        dog_hub: h.dog_hub,
        aliases: res.aliases.filter((x) => x.hospital_id === h.id).map((x) => ({ id: x.id, alias: x.alias })),
        records: counts.get(h.id) ?? 0,
      }))
      .sort((a, b) => Number(b.dog_hub) - Number(a.dog_hub) || b.records - a.records || a.name.localeCompare(b.name, "ko")),
  );
}

async function log(admin: Awaited<ReturnType<typeof requireAdmin>>, action: string, description: string, metadata: Record<string, unknown>) {
  void logActivity({ userId: admin.userId, userName: admin.userName, category: "blood", action, description, metadata });
}

/** 강아지 혈액 거점 켜기/끄기 */
export async function setBloodHospitalHub(hospitalId: string, dogHub: boolean): Promise<BloodActionResult> {
  const admin = await requireAdmin();
  const { data, error } = await admin.supabase.from("blood_hospitals").update({ dog_hub: dogHub }).eq("id", hospitalId).select("name").maybeSingle();
  if (error || !data) return fail("바꾸지 못했어요. 잠시 뒤 다시 눌러 주세요.");
  await log(admin, "blood_hospital_hub", `혈액 병원 거점 ${dogHub ? "지정" : "해제"}: ${data.name}`, { hospitalId, dogHub });
  return ok(undefined);
}

const RPC_ERROR: Record<string, string> = {
  NAME_TAKEN: "그 이름은 다른 병원이 이미 쓰고 있어요. 같은 병원이면 합치기를 써 주세요.",
  EMPTY_NAME: "병원 이름을 적어 주세요.",
  NOT_FOUND: "병원을 찾을 수 없어요. 화면을 새로 고쳐 주세요.",
  SAME_HOSPITAL: "같은 병원끼리는 합칠 수 없어요.",
  NOT_ADMIN: "관리자만 할 수 있어요.",
};
const rpcError = (message?: string) => {
  const code = Object.keys(RPC_ERROR).find((k) => message?.includes(k));
  return code ? RPC_ERROR[code] : "처리하지 못했어요. 잠시 뒤 다시 눌러 주세요.";
};

/** 이름 바꾸기 — 예전 이름은 다른 이름으로 남고, 기록의 병원 이름도 바뀐다 */
export async function renameBloodHospital(hospitalId: string, name: string): Promise<BloodActionResult> {
  const admin = await requireAdmin();
  const trimmed = name.trim().replace(/\s+/g, " ");
  if (!bloodHospitalKey(trimmed)) return fail(RPC_ERROR.EMPTY_NAME);
  const { error } = await admin.supabase.rpc("rename_blood_hospital", { p_id: hospitalId, p_name: trimmed });
  if (error) return fail(rpcError(error.message));
  await log(admin, "blood_hospital_rename", `혈액 병원 이름 변경: ${trimmed}`, { hospitalId, name: trimmed });
  return ok(undefined);
}

/** 다른 이름 더하기 (예: 부천비엔 → 비엔동물의료센터) — 앞으로 이 이름으로 적어도 이 병원으로 묶인다. 이미 따로 있는 병원이면 합치기를 쓴다 */
export async function addBloodHospitalAlias(hospitalId: string, alias: string): Promise<BloodActionResult> {
  const admin = await requireAdmin();
  const trimmed = alias.trim().replace(/\s+/g, " ");
  const key = bloodHospitalKey(trimmed);
  if (!key) return fail("다른 이름을 적어 주세요.");
  const list = await fetchBloodHospitals();
  if (!list.ok) return list;
  const same = findSameHospital(trimmed, list.data);
  if (same) {
    return fail(same.id === hospitalId ? "이미 이 병원으로 찾아지는 이름이에요." : `"${same.name}" 병원이 이미 쓰는 이름이에요. 같은 병원이면 합치기를 써 주세요.`);
  }
  const { error } = await admin.supabase.from("blood_hospital_aliases").insert({ hospital_id: hospitalId, alias: trimmed });
  if (error) return fail(error.code === "23505" ? "이미 등록된 다른 이름이에요." : "더하지 못했어요. 잠시 뒤 다시 눌러 주세요.");
  await log(admin, "blood_hospital_alias", `혈액 병원 다른 이름 추가: ${trimmed}`, { hospitalId, alias: trimmed });
  return ok(undefined);
}

export async function removeBloodHospitalAlias(aliasId: string): Promise<BloodActionResult> {
  const admin = await requireAdmin();
  const { data, error } = await admin.supabase.from("blood_hospital_aliases").delete().eq("id", aliasId).select("alias").maybeSingle();
  if (error) return fail("지우지 못했어요. 잠시 뒤 다시 눌러 주세요.");
  await log(admin, "blood_hospital_alias_remove", `혈액 병원 다른 이름 삭제: ${data?.alias ?? ""}`, { aliasId });
  return ok(undefined);
}

/** 두 병원 합치기: from 의 기록·다른 이름이 into 로 옮겨지고 from 은 없어진다 */
export async function mergeBloodHospitals(fromId: string, intoId: string): Promise<BloodActionResult<number>> {
  const admin = await requireAdmin();
  const { data, error } = await admin.supabase.rpc("merge_blood_hospitals", { p_from: fromId, p_into: intoId });
  if (error) return fail(rpcError(error.message));
  await log(admin, "blood_hospital_merge", `혈액 병원 합치기 (${data ?? 0}건 이동)`, { fromId, intoId });
  return ok(Number(data ?? 0));
}
