import type { Metadata } from "next";
import { BackButton } from "@/components/back-button";
import { BloodListPage } from "@/components/blood/blood-list-page";
import { createClient } from "@/lib/supabase/server";
import type { BloodRecordWithCreator } from "@/lib/types/blood";
import { selectWithHospital } from "@/lib/blood/select";

export const metadata: Metadata = {
  title: "혈액 대장",
};

export default async function BloodPage() {
  const supabase = await createClient();
  const { data } = await selectWithHospital<BloodRecordWithCreator[]>((sel) => supabase.from("blood_records").select(sel).order("record_date", { ascending: false }));
  const initialRecords = (data as BloodRecordWithCreator[] | null) ?? [];

  // 상단바(PageHeader)는 수령/출고 건수가 필요해 BloodListPage 안에서 그린다
  return (
    <div className="mx-auto max-w-md md:max-w-2xl lg:max-w-full">
      <BloodListPage
        initialRecords={initialRecords}
        headerLeading={
          <div className="lg:hidden">
            <BackButton fallbackHref="/more" />
          </div>
        }
      />
    </div>
  );
}
