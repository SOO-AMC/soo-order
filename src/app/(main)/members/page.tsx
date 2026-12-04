import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { getSessionProfile } from "@/lib/supabase/server";
import { StaffManagement } from "@/components/account/staff-management";

export const metadata: Metadata = {
  title: "직원 관리",
};

export default async function MembersPage() {
  const { isAdmin } = await getSessionProfile();
  if (!isAdmin) redirect("/dashboard");

  // 직원 목록은 화면이 뜬 뒤 한 번만 읽는다 (여기서도 읽으면 같은 조회가 두 번 돌고 화면 이동이 멈춘다)
  return <StaffManagement />;
}
