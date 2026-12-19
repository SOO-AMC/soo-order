import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { getSessionProfile } from "@/lib/supabase/server";
import { ProductInfoBoard } from "@/components/items/product-info-board";

export const metadata: Metadata = {
  title: "약품 설명",
};

export const dynamic = "force-dynamic";
// AI 가 한 묶음(20개)을 채우거나 웹에서 찾는 동안 기다린다
export const maxDuration = 300;

export default async function ProductInfoPageRoute({ searchParams }: { searchParams: Promise<{ q?: string }> }) {
  const { isAdmin } = await getSessionProfile();
  if (!isAdmin) redirect("/dashboard");

  const sp = await searchParams;
  const q = typeof sp.q === "string" ? sp.q.trim().slice(0, 60) : "";
  return <ProductInfoBoard key={q} initialQuery={q} />;
}
