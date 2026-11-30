import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { getSessionProfile } from "@/lib/supabase/server";
import { BloodHospitalsPage } from "@/components/blood/blood-hospitals-page";

export const metadata: Metadata = {
  title: "혈액 병원 관리",
};

export default async function BloodHospitalsRoute() {
  const { isAdmin } = await getSessionProfile();
  if (!isAdmin) redirect("/blood");

  return <BloodHospitalsPage />;
}
