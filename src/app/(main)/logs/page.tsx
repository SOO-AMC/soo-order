import { redirect } from "next/navigation";
import { getSessionProfile } from "@/lib/supabase/server";
import { ActivityLogList } from "@/components/logs/activity-log-list";

export default async function LogsPage() {
  const { isAdmin } = await getSessionProfile();
  if (!isAdmin) redirect("/orders");

  // 기록은 화면이 뜬 뒤 브라우저가 읽는다 (여기서도 읽으면 화면 이동이 그만큼 멈춘다)
  return <ActivityLogList />;
}
