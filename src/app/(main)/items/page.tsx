import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { getSessionProfile } from "@/lib/supabase/server";
import { ItemOverviewPage } from "@/components/items/item-overview-page";

export const metadata: Metadata = {
  title: "약품 한눈에 보기",
};

export const dynamic = "force-dynamic";

export default async function ItemsPageRoute({ searchParams }: { searchParams: Promise<{ product?: string; name?: string; cat?: string; form?: string }> }) {
  const { isAdmin } = await getSessionProfile();
  if (!isAdmin) redirect("/dashboard");

  const sp = await searchParams;
  const productId = typeof sp.product === "string" && /^[0-9a-f-]{36}$/i.test(sp.product) ? sp.product : null;
  const name = !productId && typeof sp.name === "string" && sp.name.trim() ? sp.name.trim() : null;

  // 품목이 바뀌면 화면을 새로 만든다 (이전 품목의 내용이 잠깐 남지 않게)
  // 분류로 둘러보기에서 고른 것 (품목을 열었다가 뒤로 오면 보던 목록이 그대로 나오게 주소에 적혀 있다)
  const browse = { category: typeof sp.cat === "string" ? sp.cat.slice(0, 40) : null, form: typeof sp.form === "string" ? sp.form.slice(0, 40) : null };

  return <ItemOverviewPage key={productId ?? name ?? "empty"} productId={productId} name={name} browse={browse} />;
}
