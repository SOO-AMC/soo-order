import { createAdminClient } from "@/lib/supabase/admin";
import { requireAdmin } from "@/lib/supabase/server";
import { publicAppUrl } from "@/lib/briefing/public-meta";
import { openReviewToken } from "@/lib/briefing/review-access";
import { buildReviewMessage, readStock } from "@/lib/briefing/review-stock";

export const dynamic = "force-dynamic";

/**
 * 공부합시다 검수 알림 글 (순수 텍스트, 관리자만). Aside 루틴이 이 글을 그대로 복사해 네이버웍스로 원장님께 보낸다.
 * 첫 줄이 "보낼 것 없음"이면 보내지 않는다(검수할 논문이 없거나 알림용 링크가 없을 때).
 * 링크는 설정의 "알림 메시지에 넣을 링크"로 만든 것 중 가장 최근 것 — 그 링크만 비밀값을 암호화해 둔다(token_enc).
 * 글에 검수 링크(비밀값)가 들어가므로 로그인한 관리자에게만 보여 준다.
 */
const text = (body: string, status = 200) =>
  new Response(body, { status, headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" } });

export async function GET(req: Request) {
  try {
    await requireAdmin();
  } catch {
    return text("관리자만 볼 수 있어요.", 403);
  }
  const sb = createAdminClient();
  const now = new Date();
  const { data } = await sb
    .from("briefing_review_links")
    .select("token_enc, expires_at")
    .is("revoked_at", null)
    .not("token_enc", "is", null)
    .gt("expires_at", now.toISOString())
    .order("created_at", { ascending: false })
    .limit(1);
  const token = openReviewToken((data as { token_enc: string | null }[] | null)?.[0]?.token_enc);
  if (!token) return text("보낼 것 없음 — 알림 메시지에 넣을 검수 링크가 없어요. 공부합시다 설정 > 검수 링크에서 만들어 주세요.");

  const base = publicAppUrl() ?? new URL(req.url).origin;
  const message = buildReviewMessage(await readStock(sb, now), `${base}/review/${token}`);
  return text(message ?? "보낼 것 없음 — 검수할 논문이 없어요.");
}
