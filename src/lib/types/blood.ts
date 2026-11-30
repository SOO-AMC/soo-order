export type BloodType = "received" | "sent";
export type BloodStatus = "pending" | "confirmed";
export type AnimalType = "dog" | "cat";
export type SettlementType = "invoice" | "transfer" | "confirm_only" | "hub";

export interface BloodRecord {
  id: string;
  type: BloodType;
  record_date: string;
  /** 표준 이름 (DB 장치가 저장할 때 맞춘다) */
  hospital_name: string;
  /** 병원 목록(blood_hospitals)의 병원. supabase/migrate-blood-hospitals.sql 실행 전 기록은 없을 수 있음 */
  hospital_id?: string | null;
  /** 표준 이름으로 바꾸기 전에 적혀 있던 이름 */
  hospital_name_raw?: string | null;
  animal_type: AnimalType;
  blood_type: string;
  volume_ml: number;
  collection_date: string;
  receiver: string | null;
  shipper: string | null;
  status: BloodStatus;
  settlement_type: SettlementType | null;
  confirmed_by: string | null;
  confirmed_at: string | null;
  created_by: string;
  created_at: string;
  updated_at: string;
  notes: string;
}

export interface BloodRecordWithCreator extends BloodRecord {
  creator: {
    full_name: string | null;
  };
  confirmer: {
    full_name: string | null;
  } | null;
  hospital?: { id: string; name: string; dog_hub: boolean } | null;
}

/** 혈액 거래 병원 (병원 목록) */
export interface BloodHospital {
  id: string;
  name: string;
  /** 강아지 혈액 거점병원 — 여기서 받은 강아지 혈액은 명세서·금액을 챙기지 않는다 */
  dog_hub: boolean;
  aliases: string[];
}

export const BLOOD_TYPE_LABEL: Record<BloodType, string> = {
  received: "수령",
  sent: "출고",
};

export const BLOOD_STATUS_LABEL: Record<BloodStatus, string> = {
  pending: "미확인",
  confirmed: "확인완료",
};

export const SETTLEMENT_TYPE_LABEL: Record<SettlementType, string> = {
  invoice: "거래명세서 돌림",
  transfer: "병원으로 입금",
  confirm_only: "확인",
  hub: "거점 (정산 없음)",
};

export const SETTLEMENT_TYPE_RECEIVED_ONLY: SettlementType[] = ["confirm_only"];

export const ANIMAL_TYPE_LABEL: Record<AnimalType, string> = {
  dog: "개",
  cat: "고양이",
};

/** 병원 관리 화면용 — 다른 이름의 id, 기록 수까지 */
export interface BloodHospitalEntry {
  id: string;
  name: string;
  dog_hub: boolean;
  aliases: { id: string; alias: string }[];
  /** 이 병원으로 묶인 기록 수 */
  records: number;
}

export type BloodActionResult<T = undefined> = { ok: true; data: T } | { ok: false; error: string };
