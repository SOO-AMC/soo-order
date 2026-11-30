import type { AnimalType, BloodHospital, BloodType, SettlementType } from "@/lib/types/blood";

/**
 * 병원 이름 비교용 열쇠: 띄어쓰기·기호·대소문자를 뺀 글자.
 * DB 의 blood_hospital_key() (supabase/migrate-blood-hospitals.sql) 와 반드시 같은 규칙이어야 한다.
 */
export function bloodHospitalKey(name: string | null | undefined): string {
  return (name ?? "").normalize("NFKC").toLowerCase().replace(/[^0-9a-z가-힣]/g, "");
}

/** 병원 이름 뒤에 붙는 말 — 비슷한 병원을 찾을 때만 뗀다 (같은 병원으로 자동으로 묶지는 않는다) */
const SUFFIX = /(동물전문의료센터|동물의료센터|동물메디컬센터|동물의료원|메디컬센터|의료센터|동물병원|병원|센터)$/;

/** "부천비엔동물병원" → "부천비엔", "비엔동물의료센터" → "비엔" */
export function hospitalCore(name: string): string {
  return bloodHospitalKey(name).replace(SUFFIX, "");
}

/** 적힌 이름과 같은 병원 (표준 이름 또는 다른 이름이 표기만 다른 경우) */
export function findSameHospital<T extends Pick<BloodHospital, "name" | "aliases">>(name: string, hospitals: T[]): T | null {
  const k = bloodHospitalKey(name);
  if (!k) return null;
  return hospitals.find((h) => bloodHospitalKey(h.name) === k) ?? hospitals.find((h) => h.aliases.some((a) => bloodHospitalKey(a) === k)) ?? null;
}

/**
 * 새 병원으로 등록하기 전에 "혹시 이 병원인가요?" 하고 보여 줄 후보.
 * 이름 뒤 말(동물병원·의료센터…)을 뗀 핵심 글자가 서로 들어 있으면 후보 (예: "부천 비엔" ↔ 비엔동물의료센터).
 */
export function similarHospitals<T extends Pick<BloodHospital, "name" | "aliases">>(name: string, hospitals: T[], limit = 3): T[] {
  const core = hospitalCore(name);
  if (core.length < 2) return [];
  return hospitals
    .filter((h) =>
      [h.name, ...h.aliases].some((n) => {
        const c = hospitalCore(n);
        return c.length >= 2 && (c.includes(core) || core.includes(c));
      }),
    )
    .slice(0, limit);
}

/** 검색어에 맞는 병원인가 (이름·다른 이름, 표기 차이 무시) */
export function hospitalMatches(h: Pick<BloodHospital, "name" | "aliases">, query: string): boolean {
  const text = query.trim().toLowerCase();
  if (!text) return true;
  const k = bloodHospitalKey(query);
  return [h.name, ...h.aliases].some((n) => n.toLowerCase().includes(text) || (k.length > 0 && bloodHospitalKey(n).includes(k)));
}

/**
 * 거점 처리 대상인가 — 거점병원에서 **받은 강아지** 혈액만.
 * 고양이 혈액은 거점이 없고, 거점병원으로 보낸 혈액은 정산한다 (2026-11-27 사용자 확인).
 */
export function isHubCase(
  record: { type: BloodType; animal_type: AnimalType },
  hospital: { dog_hub: boolean } | null | undefined,
): boolean {
  return record.type === "received" && record.animal_type === "dog" && !!hospital?.dog_hub;
}

/** 확인 처리 때 고를 수 있는 결제 방식 (거점 건이면 "거점"을 맨 앞에, 아니면 "거점" 없음) */
export function settlementChoices(record: { type: BloodType }, hubCase: boolean): SettlementType[] {
  const base: SettlementType[] = record.type === "received" ? ["invoice", "transfer", "confirm_only"] : ["invoice", "transfer"];
  return hubCase ? ["hub", ...base] : base;
}

/** 아직 명세서·금액을 챙겨야 하는 기록 (미확인 + 거점 아님) */
export function needsSettlement(
  record: { type: BloodType; animal_type: AnimalType; status: string },
  hospital: { dog_hub: boolean } | null | undefined,
): boolean {
  return record.status === "pending" && !isHubCase(record, hospital);
}
