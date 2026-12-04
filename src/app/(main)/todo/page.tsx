import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { getSessionProfile } from "@/lib/supabase/server";
import { TodoPage } from "@/components/todo/todo-page";

export const metadata: Metadata = {
  title: "처리할 일",
};

export default async function TodoRoute() {
  const { isAdmin } = await getSessionProfile();
  if (!isAdmin) redirect("/dashboard");

  // 밀린 일은 화면이 뜬 뒤 브라우저가 읽는다 (여기서도 읽으면 같은 조회가 두 번 돌고 화면 이동이 멈춘다)
  return <TodoPage />;
}
