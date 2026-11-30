/**
 * 혈액 기록 조회 열 — 등록자·확인자 이름과 병원(거점 여부)까지.
 * 병원은 supabase/migrate-blood-hospitals.sql 실행 후에 생긴다.
 */
export const BLOOD_RECORD_SELECT =
  "*, creator:profiles!created_by(full_name), confirmer:profiles!confirmed_by(full_name), hospital:blood_hospitals(id, name, dog_hub)";

/** SQL 실행 전 (병원 표가 없을 때) */
export const BLOOD_RECORD_SELECT_LEGACY = "*, creator:profiles!created_by(full_name), confirmer:profiles!confirmed_by(full_name)";

type Res<T> = { data: T | null; error: { code?: string; message: string } | null };

/**
 * 병원까지 읽고, 병원 표가 아직 없으면(SQL 실행 전 배포) 예전 열로 다시 읽는다 — 혈액 탭이 통째로 안 열리는 일을 막는다.
 */
export async function selectWithHospital<T>(run: (select: string) => PromiseLike<Res<unknown>>): Promise<Res<T>> {
  let res = await run(BLOOD_RECORD_SELECT);
  if (res.error && ["PGRST200", "PGRST205", "42P01", "42703"].includes(res.error.code ?? "")) res = await run(BLOOD_RECORD_SELECT_LEGACY);
  return res as Res<T>;
}
